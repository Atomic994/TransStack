import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

const origin = process.env.TRANSLATOR_V6_LOCAL_ORIGIN ?? "http://localhost:8687";
const args = ["compose", "-f", "docker-compose.local.yml", ...process.argv.slice(2)];
const command = (extra: string[]) => execFileSync("docker", [...args, ...extra], { encoding: "utf8" }).trim();
assert.equal(command(["ps", "--services", "--status", "running"]), "transstack-local");
const id = command(["ps", "-q", "transstack-local"]);
const inspect = JSON.parse(execFileSync("docker", ["inspect", id], { encoding: "utf8" }))[0];
assert.equal(inspect.Mounts.length, 0);
assert.ok(inspect.Config.Env.every((value: string) => !/^(ADMIN_|DATABASE_|PROVIDER_MASTER_KEY)/.test(value)));
command(["exec", "-T", "transstack-local", "sh", "-ec", "test ! -e /data; ! command -v node; ! command -v sqlite3"]);
assert.equal((await fetch(origin + "/healthz")).status, 200);
for (const route of ["/", "/history", "/vocabulary", "/settings?section=data", "/extensions"]) {
  const response = await fetch(origin + route);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /TransStack/);
  assert.match(response.headers.get("Content-Security-Policy") ?? "", /connect-src 'self' https:/);
}
for (const route of ["/api", "/api/auth/me", "/api/extension/v1/status", "/assets/missing.js", "/_headers"]) {
  const response = await fetch(origin + route);
  assert.equal(response.status, 404, route);
  assert.doesNotMatch(await response.text(), /<div id="root">/);
}
const ocr = await fetch(origin + "/assets/ocr-v7/worker.min.js", { method: "HEAD" });
assert.equal(ocr.status, 200);
assert.match(ocr.headers.get("Content-Type") ?? "", /javascript/);
for (const [path, mime] of [
  ["/manifest.webmanifest", /application\/manifest\+json/],
  ["/sw.js", /javascript/],
  ["/icons/icon-192.png", /image\/png/],
] as const) {
  const response = await fetch(origin + path);
  assert.equal(response.status, 200, path);
  assert.match(response.headers.get("Content-Type") ?? "", mime, path);
  assert.equal(response.headers.get("Cache-Control"), "no-cache", path);
  assert.doesNotMatch(await response.text(), /<div id="root">/, path);
}
console.log("Local container serves browser routes only, with no application API, database, Node.js, secrets, or volumes.");
