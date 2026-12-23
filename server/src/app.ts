import { Hono } from "hono";
import { admin } from "./admin.ts";
import { authenticate, auth } from "./auth.ts";
import { Fault, settings, type App } from "./common.ts";
import { data } from "./data.ts";
import { first } from "./db/index.ts";
import { translation } from "./translation.ts";
import { learning } from "./learning.ts";
import { personal } from "./personal.ts";
import { loginBackground, publicLoginBackgroundImage, publishedLoginPhotos } from "./login-background.ts";
import { extension, extensionDevices } from "./extension.ts";
import { adminOcr, ocr } from "./ocr.ts";
import { adminSpeech, speech } from "./speech.ts";
import { adminTts, tts } from "./tts.ts";

export const api = new Hono<App>().basePath("/api");
api.onError((error, c) => {
  const fault = error instanceof Fault ? error : /UNIQUE constraint failed|FOREIGN KEY constraint failed/.test(String(error))
    ? new Fault(409, "constraint_conflict") : new Fault(503, "service_unavailable");
  return c.json({ error: { code: fault.code, message: fault.code, requestId: crypto.randomUUID() } }, fault.status);
});
api.notFound(c => c.json({ error: { code: "not_found", message: "not_found", requestId: crypto.randomUUID() } }, 404));
api.use("*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "no-referrer");
  await next();
});
api.route("/extension/v1", extension);
api.use("*", async (c, next) => {
  if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
    if (c.req.header("Origin") !== c.env.origin || c.req.header("Sec-Fetch-Site") === "cross-site") throw new Fault(403, "origin_denied");
  }
  await next();
});
api.get("/health/live", c => c.json({ ok: true }));
api.get("/health/ready", async c => {
  await first(c.env.db, "SELECT 1 FROM usage_daily LIMIT 1");
  if (!/^[A-Za-z0-9_-]{43}$/.test(c.env.masterKey.trim()) || !c.env.origin) throw new Fault(503, "configuration_missing");
  return c.json({ ok: true });
});
api.get("/login-background/images/:file", publicLoginBackgroundImage);
api.get("/site", async c => {
  const site = await settings(c.env.db);
  // Background failures have no bearing on the public registration policy.
  const loginPhotos = await publishedLoginPhotos(c.env.db).catch(() => []);
  return c.json({ name: site.name, registration: site.registration, loginPhotos,
    ...(loginPhotos[0] ? { loginPhoto: loginPhotos[0] } : {}) });
});
api.route("/auth", auth);
api.use("*", async (c, next) => {
  await authenticate(c);
  await next();
});
api.use("/admin/*", async (c, next) => {
  if (c.get("user").role !== "admin") throw new Fault(403, "administrator_required");
  await next();
});
api.route("/admin/login-background", loginBackground);
api.route("/extension-devices", extensionDevices);
api.use("/admin/ocr/*", async (c, next) => {
  if (c.get("user").role !== "admin") throw new Fault(403, "administrator_required");
  await next();
});
api.route("/admin/ocr", adminOcr);
api.route("/admin/speech", adminSpeech);
api.route("/admin/tts", adminTts);
api.route("/admin", admin);
api.route("/ocr", ocr);
api.route("/speech", speech);
api.route("/tts", tts);
api.route("/", translation);
api.route("/", data);
api.route("/", learning);
api.route("/", personal);
