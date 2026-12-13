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
//
// Bank connections (js/bank.js), only for members of a household
// (X-Draupnir: <household id>.<access key>) listed in BANK_HOUSEHOLDS. Nothing is stored here: bank
// tokens and SpareBank 1 client secrets stay on the person's device and only
// pass through.
//
//   POST /bank/sb1/token         { client_id, client_secret, grant_type, code | refresh_token, redirect_uri }
//                                → SpareBank 1's token endpoint (form-encoded)
//   GET  /bank/sb1/api/accounts, /transactions…, POST /transfer/debit
//                                → api.sparebank1.no/personal/banking, Authorization passed on
//   GET  /bank/sb1/callback      the bank's redirect: back to the app with #sb1code=
//   ANY  /bank/eb/<path>         → Enable Banking, signed with the app's key (EB_PRIVATE_KEY, EB_APP_ID)
//   GET  /bank/eb/callback       back to the app with #ebcode=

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
    "Access-Control-Allow-Methods": "GET, PUT, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, If-Match, If-None-Match, X-Draupnir, X-Turnstile",
    "Access-Control-Expose-Headers": "ETag, Retry-After",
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

// ---- Bank connections ----

const SB1 = "https://api.sparebank1.no";
const EB = "https://api.enablebanking.com";
const USER_AGENT = "draupnir-budget/1.0 (+https://github.com/aleksejunas/draupnir)";
const SB1_API = [
  ["GET", /^accounts$/], ["GET", /^accounts\/[A-Za-z0-9_-]{1,100}$/],
  ["GET", /^transactions$/], ["GET", /^transactions\/classified$/],
  ["POST", /^transfer\/debit$/],
];
const EB_API = [
  ["GET", /^aspsps$/], ["POST", /^auth$/], ["POST", /^sessions$/],
  ["GET", /^sessions\/[A-Za-z0-9-]{1,100}$/], ["DELETE", /^sessions\/[A-Za-z0-9-]{1,100}$/],
  ["GET", /^accounts\/[A-Za-z0-9-]{1,100}\/(balances|transactions|details)$/],
];

// Spam protection when a household is created: a Turnstile token in
// X-Turnstile, checked with Cloudflare (siteverify) for the action
// "household" and one of our hostnames. Off until the secret
// TURNSTILE_SECRET is set; TURNSTILE_HOSTNAMES lists the app's hostnames.
async function humanCheck(req, env) {
  if (!env.TURNSTILE_SECRET) return true;
  const token = req.headers.get("X-Turnstile") || "";
  const hostnames = new Set((env.TURNSTILE_HOSTNAMES || "").split(",").map((h) => h.trim()).filter(Boolean));
  if (!token || token.length > 2048 || !hostnames.size) return false;
  try {
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token, remoteip: req.headers.get("CF-Connecting-IP") || "" }),
    });
    if (!r.ok) return false;
    const result = await r.json();
    return result.success === true && result.action === "household" && hostnames.has(result.hostname);
  } catch {
    return false; // fail closed
  }
}

// The caller must belong to a household: X-Draupnir: <id>.<access key>
async function member(req, env) {
  const [id, token] = (req.headers.get("X-Draupnir") || "").split(".");
  if (!ID.test(id || "") || !TOKEN.test(token || "")) return false;
  const metaObj = await env.BUCKET.get(`h/${id}/meta`);
  if (!metaObj) return false;
  return same((await metaObj.json()).auth, await sha256(token));
}

// The bank sends the browser back here; on to the app (state carries the
// app's address, which must be one of ours: no open redirect)
function backToApp(url, env, key) {
  const state = url.searchParams.get("state") || "";
  let ret;
  try { ret = new URL(atob(state.split(".")[1] || "").replace(/#.*/, "")); } catch { return [400, "bad state"]; }
  const allowed = (env.RETURN_ORIGINS || env.ORIGINS || "").split(",").map((s) => s.trim());
  if (!allowed.includes(ret.origin)) return [400, "bad return"];
  const params = new URLSearchParams({ state });
  for (const k of ["code", "error", "error_description"]) if (url.searchParams.get(k)) params.set(k === "code" ? key : k, url.searchParams.get(k));
  return [302, null, { Location: `${ret.href}#${params}` }];
}

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
let ebKey = null;
async function ebJwt(env) {
  if (!ebKey) {
    const pem = (env.EB_PRIVATE_KEY || "").replace(/-----[^-]+-----|\s/g, "");
    ebKey = await crypto.subtle.importKey("pkcs8", Uint8Array.from(atob(pem), (c) => c.charCodeAt(0)),
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  }
  const now = Math.floor(Date.now() / 1000);
  const enc = (o) => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const head = enc({ typ: "JWT", alg: "RS256", kid: env.EB_APP_ID });
  const body = enc({ iss: "enablebanking.com", aud: "api.enablebanking.com", iat: now, exp: now + 3600 });
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", ebKey, new TextEncoder().encode(`${head}.${body}`));
  return `${head}.${body}.${b64url(sig)}`;
}

// Cloudflare sometimes reaches the bank over a connection the bank won't
// serve and gets 421 Misdirected Request. By definition the request was not
// processed, so a retry is safe (even for transfers).
async function upstream(url, init) {
  for (let i = 0; ; i++) {
    const res = await fetch(url, init);
    if (res.status !== 421 || i >= 3) {
      if (res.status === 421) console.log("421 from", new URL(url).host, "after", i + 1, "tries");
      return res;
    }
    await res.body?.cancel();
    await new Promise((r) => setTimeout(r, 150 * (i + 1)));
  }
}

async function pass(res) {
  const type = res.headers.get("Content-Type") || "application/json";
  const wait = res.headers.get("Retry-After"); // with 429: how long the bank wants to be left alone
  return [res.status, await res.text(), { "Content-Type": type, ...(wait ? { "Retry-After": wait } : {}) }];
}

async function bank(req, env, url) {
  const path = url.pathname.slice("/bank/".length);
  if (path === "sb1/callback") return backToApp(url, env, "sb1code");
  if (path === "eb/callback") return backToApp(url, env, "ebcode");
  if (!(await member(req, env))) return [401, "not in a household"];
  // Only the households listed in BANK_HOUSEHOLDS (a secret, comma-separated
  // ids) may use the banks: anyone can make a household, and the calls go
  // out with this app's Enable Banking key and name. Unset: open, and the id
  // is logged so it can be listed.
  const id = (req.headers.get("X-Draupnir") || "").split(".")[0];
  const banked = (env.BANK_HOUSEHOLDS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (banked.length && !banked.includes(id)) return [403, "bank not enabled for this household"];
  if (!banked.length) console.log("bank household", id);

  if (path === "sb1/token" && req.method === "POST") {
    const p = await req.json();
    const form = new URLSearchParams();
    for (const k of ["grant_type", "code", "refresh_token", "redirect_uri", "client_id", "client_secret"]) if (p[k]) form.set(k, p[k]);
    return pass(await upstream(`${env.UPSTREAM_SB1 || SB1}/oauth/token`, {
      method: "POST", body: form, headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": USER_AGENT } }));
  }
  if (path.startsWith("sb1/api/")) {
    const rest = path.slice("sb1/api/".length);
    if (!SB1_API.some(([m, re]) => m === req.method && re.test(rest))) return [403, "not allowed"];
    const body = req.method === "POST" ? await req.text() : undefined;
    return pass(await upstream(`${env.UPSTREAM_SB1 || SB1}/personal/banking/${rest}${url.search}`, {
      method: req.method,
      body,
      headers: {
        Authorization: req.headers.get("Authorization") || "",
        Accept: "application/vnd.sparebank1.v1+json; charset=utf-8",
        ...(req.method === "POST" ? { "Content-Type": "application/vnd.sparebank1.v1+json; charset=utf-8" } : {}),
        "User-Agent": USER_AGENT,
      } }));
  }
  if (path.startsWith("eb/")) {
    const rest = path.slice("eb/".length);
    if (!EB_API.some(([m, re]) => m === req.method && re.test(rest))) return [403, "not allowed"];
    if (!env.EB_PRIVATE_KEY || !env.EB_APP_ID) return [501, "Enable Banking is not set up"];
    const body = req.method === "POST" ? await req.text() : undefined;
    return pass(await upstream(`${env.UPSTREAM_EB || EB}/${rest}${url.search}`, {
      method: req.method,
      body,
      headers: { Authorization: `Bearer ${await ebJwt(env)}`, "Content-Type": "application/json", "User-Agent": USER_AGENT } }));
  }
  return [404, "not found"];
}

async function handle(req, env) {
  const url = new URL(req.url);
  if (url.pathname.startsWith("/bank/")) return bank(req, env, url);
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
    if (!(await humanCheck(req, env))) return [403, "verify"];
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
