// Worker: household creation with and without TURNSTILE_SECRET (siteverify stubbed)
import assert from "node:assert";
const worker = (await import(new URL("../server/worker.js", import.meta.url))).default;
const store = new Map();
const BUCKET = {
  async get(k) { return store.has(k) ? { body: store.get(k), json: async () => JSON.parse(store.get(k)), httpEtag: '"1"' } : null; },
  async head(k) { return store.has(k) ? { httpEtag: '"1"', etag: "1" } : null; },
  async put(k, v) { store.set(k, typeof v === "string" ? v : "x"); return { httpEtag: '"1"' }; },
  async list() { return { objects: [], truncated: false }; },
  async delete() {},
};
let verify = { success: true, action: "household", hostname: "aleksejunas.github.io" };
const calls = [];
globalThis.fetch = async (url, init) => { calls.push(String(init.body)); return new Response(JSON.stringify(verify)); };
const id = () => Math.random().toString(36).slice(2).padEnd(22, "a").slice(0, 22);
const put = (env, hid, token) => worker.fetch(new Request(`https://w/h/${hid}/db`, { method: "PUT", body: "abc",
  headers: { Authorization: `Bearer ${"t".repeat(43)}`, "If-None-Match": "*", ...(token ? { "X-Turnstile": token } : {}) } }), { BUCKET, ...env });
// Off: no secret, created without a token
assert.strictEqual((await put({}, id())).status, 200);
assert.strictEqual(calls.length, 0);
const on = { TURNSTILE_SECRET: "s", TURNSTILE_HOSTNAMES: "aleksejunas.github.io" };
assert.strictEqual((await put(on, id())).status, 403);               // no token
assert.strictEqual((await put(on, id(), "tok")).status, 200);        // good token
assert.ok(/secret=s&response=tok/.test(calls.at(-1)));
verify = { ...verify, action: "login" };
assert.strictEqual((await put(on, id(), "tok")).status, 403);        // wrong action
verify = { success: true, action: "household", hostname: "localhost" };
assert.strictEqual((await put(on, id(), "tok")).status, 403);        // wrong host
verify = { success: false };
assert.strictEqual((await put(on, id(), "tok")).status, 403);        // refused
// An existing household's updates need no token
const hid = id();
verify = { success: true, action: "household", hostname: "aleksejunas.github.io" };
assert.strictEqual((await put(on, hid, "tok")).status, 200);
const upd = await worker.fetch(new Request(`https://w/h/${hid}/db`, { method: "PUT", body: "abc",
  headers: { Authorization: `Bearer ${"t".repeat(43)}`, "If-Match": '"1"' } }), { BUCKET, ...on });
assert.strictEqual(upd.status, 200);
console.log("worker turnstile: OK");
