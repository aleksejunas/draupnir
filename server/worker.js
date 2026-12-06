// Draupnir household sync. Stores what the app sends: the database and files,
// all encrypted on the device. The server can't read any of it; it only checks
// that the caller has the household's access key (it keeps a hash of it).
//
//   GET    /h/:id/db            the database; ETag is its version
//   PUT    /h/:id/db            If-Match: <etag> (update) or If-None-Match: *
//                               (first upload, creates the household); 412 on conflict
//   GET    /h/:id/f?prefix=a/   names of the files under a/ (JSON array)
//   GET    /h/:id/f?all=1       every file's path (for moving to a new key)
//   GET    /h/:id/f/<path>      a file
//   PUT    /h/:id/f/<path>      If-None-Match: * never overwrites (412)
//   DELETE /h/:id/f/<path>
//   DELETE /h/:id               the whole household
//
// R2 keys: h/<id>/meta (JSON: auth hash), h/<id>/db, h/<id>/f/<path>

const MAX_DB = 20 * 1024 * 1024;
const MAX_FILE = 10 * 1024 * 1024;
const MAX_TOTAL = 500 * 1024 * 1024;
const ID = /^[A-Za-z0-9_-]{22}$/;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
// Paths are encrypted on the device, so only base64url segments are expected
const PATH = /^[A-Za-z0-9_-]{1,400}(\/[A-Za-z0-9_-]{1,400}){0,4}$/;

function cors(req, env) {
  const origin = req.headers.get("Origin") || "";
  const allowed = (env.ORIGINS || "").split(",").map((s) => s.trim());
  return allowed.includes(origin) ? {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, If-Match, If-None-Match",
    "Access-Control-Expose-Headers": "ETag",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  } : { Vary: "Origin" };
}

async function sha256(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Constant-time compare of two hex strings of the same length
function same(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function listAll(bucket, prefix) {
  const out = [];
  let cursor;
  do {
    const page = await bucket.list({ prefix, cursor });
    out.push(...page.objects);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return out;
}

async function handle(req, env) {
  const url = new URL(req.url);
  const m = /^\/h\/([^/]+)(?:\/(db|f)(?:\/(.+))?)?$/.exec(url.pathname);
  if (!m || !ID.test(m[1])) return [404, "not found"];
  const [, id, kind, rest] = m;
  const base = `h/${id}/`;
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer /, "");
  if (!TOKEN.test(token)) return [401, "no key"];
  const hash = await sha256(token);
  const metaObj = await env.BUCKET.get(base + "meta");
  const meta = metaObj ? await metaObj.json() : null;
  if (meta && !same(meta.auth, hash)) return [401, "wrong key"];
  const method = req.method;

  if (!meta) {
    // Only the first upload of the database creates a household
    if (!(kind === "db" && method === "PUT" && req.headers.get("If-None-Match") === "*")) return [404, "no household"];
  }

  if (!kind) {
    if (method !== "DELETE") return [405, "method"];
    const all = await listAll(env.BUCKET, base);
    for (let i = 0; i < all.length; i += 1000) await env.BUCKET.delete(all.slice(i, i + 1000).map((o) => o.key));
    return [204];
  }

  if (kind === "db" && !rest) {
    const key = base + "db";
    if (method === "GET") {
      const obj = await env.BUCKET.get(key);
      if (!obj) return [404, "no data"];
      return [200, obj.body, { ETag: obj.httpEtag }];
    }
    if (method === "PUT") {
      const size = Number(req.headers.get("Content-Length") || 0);
      if (size > MAX_DB) return [413, "too big"];
      const body = await req.arrayBuffer();
      if (body.byteLength > MAX_DB) return [413, "too big"];
      const ifMatch = req.headers.get("If-Match");
      const cur = await env.BUCKET.head(key);
      if (ifMatch ? !cur || cur.httpEtag !== ifMatch : cur) return [412, "conflict"];
      const put = await env.BUCKET.put(key, body, ifMatch ? { onlyIf: { etagMatches: cur.etag } } : {});
      if (!put) return [412, "conflict"];
      if (!meta) await env.BUCKET.put(base + "meta", JSON.stringify({ auth: hash, created: new Date().toISOString() }));
      return [200, "", { ETag: put.httpEtag }];
    }
    return [405, "method"];
  }

  if (kind === "f") {
    if (!rest) {
      if (method !== "GET") return [405, "method"];
      if (url.searchParams.get("all") === "1") {
        const objs = await listAll(env.BUCKET, base + "f/");
        return [200, JSON.stringify(objs.map((o) => o.key.slice((base + "f/").length))), { "Content-Type": "application/json" }];
      }
      const prefix = url.searchParams.get("prefix") || "";
      if (prefix && !PATH.test(prefix.replace(/\/$/, ""))) return [400, "bad prefix"];
      const objs = await listAll(env.BUCKET, base + "f/" + prefix);
      const names = objs.map((o) => o.key.slice((base + "f/" + prefix).length)).filter((n) => n && !n.includes("/"));
      return [200, JSON.stringify(names), { "Content-Type": "application/json" }];
    }
    if (!PATH.test(rest)) return [400, "bad path"];
    const key = base + "f/" + rest;
    if (method === "GET") {
      const obj = await env.BUCKET.get(key);
      return obj ? [200, obj.body] : [404, "no file"];
    }
    if (method === "DELETE") {
      await env.BUCKET.delete(key);
      return [204];
    }
    if (method === "PUT") {
      const body = await req.arrayBuffer();
      if (body.byteLength > MAX_FILE) return [413, "too big"];
      if (req.headers.get("If-None-Match") === "*" && await env.BUCKET.head(key)) return [412, "exists"];
      const used = (await listAll(env.BUCKET, base)).reduce((s, o) => s + o.size, 0);
      if (used + body.byteLength > MAX_TOTAL) return [507, "household full"];
      await env.BUCKET.put(key, body);
      return [200, ""];
    }
    return [405, "method"];
  }
  return [404, "not found"];
}

export default {
  async fetch(req, env) {
    const headers = cors(req, env);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
    try {
      const [status, body = null, extra = {}] = await handle(req, env);
      return new Response(status === 204 ? null : body, { status, headers: { ...headers, ...extra } });
    } catch (e) {
      console.error(e);
      return new Response("error", { status: 500, headers });
    }
  },
};
