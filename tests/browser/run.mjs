// Runs the browser tests: serves the app from the repository root and runs
// each *.js test in Chromium with a fresh profile.
//
//   cd tests/browser && npm install && node run.mjs [name …]
//
// CHROME_PATH: the browser (default /usr/bin/chromium).
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const wanted = process.argv.slice(2);
const tests = readdirSync(here).filter((f) => f.endsWith(".js")).map((f) => f.slice(0, -3))
  .filter((t) => !wanted.length || wanted.includes(t)).sort();

// A free port, so a server already running elsewhere doesn't get in the way
const port = await new Promise((res) => {
  const s = createServer().listen(0, () => { const p = s.address().port; s.close(() => res(p)); });
});
const server = spawn("python3", ["-m", "http.server", String(port), "--bind", "127.0.0.1"], { cwd: root, stdio: "ignore" });
const url = `http://127.0.0.1:${port}/`;
for (let i = 0; i < 50; i++) {
  if (await fetch(url).then(() => true, () => false)) break;
  await new Promise((r) => setTimeout(r, 100));
}

let failed = 0;
try {
  for (const t of tests) {
    const out = mkdtempSync(join(tmpdir(), `draupnir-${t}-`));
    const r = spawnSync("node", [join(here, `${t}.js`), out], { env: { ...process.env, DRAUPNIR_URL: url }, encoding: "utf8" });
    if (r.status === 0) {
      console.log(`ok   ${t}`);
      rmSync(out, { recursive: true, force: true });
    } else {
      failed++;
      console.log(`FAIL ${t}  (profile kept in ${out})`);
      console.log((r.stderr || r.stdout).trim().split("\n").slice(-8).map((l) => `     ${l}`).join("\n"));
    }
  }
} finally {
  server.kill();
}
console.log(`${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);
