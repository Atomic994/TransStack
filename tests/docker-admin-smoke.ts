import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";

export async function verifyDockerSite(origin: string) {
  assert.equal((await fetch(origin + "/api/health/ready")).status, 200);
  for (const path of ["/login", "/register", "/reset-password", "/settings", "/admin", "/extensions"]) {
    const response = await fetch(origin + path, { redirect: "manual" });
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get("Content-Type") ?? "", /text\/html/);
    assert.equal(response.headers.get("Cache-Control"), "no-cache");
    assert.match(response.headers.get("Content-Security-Policy") ?? "", /img-src 'self' data: https:\/\/images\.unsplash\.com/);
    const page = await response.text();
    assert.match(page, /TransStack/);
    if (path === "/login") {
      const script = page.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
      assert.ok(script, "The web entry should reference a built script");
      const asset = await fetch(origin + script, { method: "HEAD" });
      assert.equal(asset.status, 200);
      assert.match(asset.headers.get("Content-Type") ?? "", /javascript/);
      assert.match(asset.headers.get("Cache-Control") ?? "", /immutable/);
    }
  }
  for (const [path, mime] of [
    ["/theme-init.js", /javascript/], ["/login-cover/between-languages.svg", /image\/svg\+xml/],
    ["/favicon-ocean.svg", /image\/svg\+xml/], ["/favicon-rose.png", /image\/png/],
    ["/manifest.webmanifest", /application\/manifest\+json/], ["/sw.js", /javascript/],
    ["/icons/icon-192.png", /image\/png/], ["/icons/icon-maskable-512.png", /image\/png/],
  ] as const) {
    const asset = await fetch(origin + path, { method: "HEAD" });
    assert.equal(asset.status, 200);
    assert.match(asset.headers.get("Content-Type") ?? "", mime);
  }
  for (const path of ["/assets/missing.mjs", "/login-cover/missing.svg", "/_headers"]) {
    assert.equal((await fetch(origin + path)).status, 404);
  }
  console.info("Docker web entry, browser routes, asset types, caching, and CSP passed.");
}

export async function verifyDockerAdmin(origin: string, composeArgs: string[]) {
  const credentials = execFileSync("docker", ["compose", ...composeArgs, "exec", "-T", "transstack",
    "npm", "--silent", "run", "admin:initial-password"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const initialName = credentials.match(/^Username: ([\w.-]+)$/m)?.[1];
  const temporary = credentials.match(/^Temporary password: ([\w-]{43})$/m)?.[1];
  assert.ok(initialName && temporary, "The terminal should return an initial administrator and temporary password");
  const username = "release-owner";
  const password = randomBytes(24).toString("base64url");
  const request = (route: string, method: string, data?: object, cookie = "") => fetch(origin + "/api" + route, {
    method, headers: { Origin: origin, "Content-Type": "application/json", Cookie: cookie },
    body: data && JSON.stringify(data),
  });
  const login = (username: string, password: string) => request("/auth/login", "POST", { username, password });
  const session = (response: Response) => response.headers.get("set-cookie")?.split(";")[0] ?? "";

  const first = await login(initialName, temporary);
  assert.equal(first.status, 200, "Temporary administrator sign-in");
  const original = await first.json();
  assert.equal(original.adminSetup, "password");
  const restricted = session(first);
  assert.ok(restricted);
  assert.equal((await request("/admin/providers", "GET", undefined, restricted)).status, 403);
  const setup = await request("/auth/admin-setup", "POST", { username, password, confirmPassword: password }, restricted);
  assert.equal(setup.status, 200, "Complete setup with a new name and password");
  assert.deepEqual(await setup.json(), { signInAgain: true });
  assert.equal((await request("/auth/me", "GET", undefined, restricted)).status, 401);
  assert.equal((await login(initialName, temporary)).status, 401, "Replaced credentials must fail");
  const signedIn = await login(username, password);
  assert.equal(signedIn.status, 200);
  const account = await signedIn.json();
  assert.equal(account.id, original.id);
  assert.equal(account.role, "admin");
  assert.equal(account.adminSetup, undefined);
  const admin = session(signedIn);
  assert.ok(admin);
  assert.equal((await request("/admin/providers", "GET", undefined, admin)).status, 200);
  console.info("Docker administrator initialization, credential replacement, and administrator access passed.");
  return admin;
}

if (import.meta.main) {
  const origin = process.env.TRANSLATOR_TEST_ORIGIN ?? "http://localhost:8687";
  await verifyDockerSite(origin);
  await verifyDockerAdmin(origin, process.argv.slice(2));
}
