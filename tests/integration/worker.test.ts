import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { unstable_splitSqlQuery } from "wrangler";
import { DAY } from "../../server/src/common.ts";
import { digest, token } from "../../server/src/security.ts";
import { readSSE } from "../../shared/sse.ts";
import { protocols } from "../../shared/contracts.ts";
import { personalBundle } from "../../shared/personalData.ts";
import { fixtureResponse, key, masterKey, mockOrigin, mockText, origin, password } from "../fixtures.ts";
import {
  fixturePhoto,
  fixtureWebp,
  unsplashCdnOrigin,
  unsplashCollection,
  unsplashId,
  unsplashKey,
  unsplashOrigin,
} from "../unsplash-fixture.ts";

test("workerd + D1 upgrades legacy favorites, hashes passwords, serializes invites and streams four protocols", async t => {
  execFileSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "deploy", "--dry-run", "--outdir", ".wrangler/integration-bundle"], {
    stdio: "pipe", env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
  });
  const worker = new Miniflare(convertV4MiniflareOptions({
    workers: [{
      name: "translator", scriptPath: ".wrangler/integration-bundle/worker.js", modules: true,
      compatibilityDate: "2026-11-22", d1Databases: { DB: "worker-test" },
      bindings: { PUBLIC_ORIGIN: origin, PROVIDER_MASTER_KEY: masterKey, UPSTREAM_ORIGINS: mockOrigin,
        ADMIN_USERNAME: "owner", ADMIN_PASSWORD: password },
      serviceBindings: { ASSETS: () => new Response("<html>SPA fixture</html>", { headers: { "Content-Type": "text/html" } }) },
      outboundService: "fixture",
    }, {
      name: "fixture", modules: true, compatibilityDate: "2026-11-22",
      script: `
        const program = ${fixtureResponse.toString()};
        const fixtureProgram = ${((path: string) => path.endsWith("/responses") ? "openai_responses" :
          path.endsWith("/messages") ? "anthropic_messages" : path.endsWith(":streamGenerateContent") ? "google_gemini_content" : "openai_completions").toString()};
        const frames = (protocol) => allFrames[protocol];
        const allFrames = ${JSON.stringify(Object.fromEntries(await Promise.all(protocols.map(async protocol => {
          const { frames } = await import("../fixtures.ts");
          return [protocol, frames(protocol)];
        }))))};
        export default { async fetch(request) {
          const url = new URL(request.url);
          if (url.origin === "https://aip.baidubce.com") {
            if (url.pathname !== "/rest/2.0/ocr/v1/accurate"
                || request.headers.get("Authorization") !== "Bearer baidu-worker-fixture-key") {
              return new Response(null, {status: 401});
            }
            return Response.json({
              log_id: 1,
              words_result: [{ words: "Worker OCR Größe 3000 K", probability: { average: 0.96 },
                location: { left: 10, top: 20, width: 220, height: 24 } }],
            });
          }
          if (url.origin === ${JSON.stringify(unsplashOrigin)}) {
            if (request.headers.get("Authorization") !== ${JSON.stringify("Client-ID " + unsplashKey)}
                || request.headers.get("Accept-Version") !== "v1") return new Response(null, {status: 401});
            const photo = ${JSON.stringify(fixturePhoto())};
            if (url.pathname === ${JSON.stringify(`/collections/${unsplashCollection}/photos`)}) return Response.json([photo]);
            if (url.pathname === "/photos/" + photo.id) return Response.json(photo);
            if (url.pathname === "/photos/" + photo.id + "/download" && url.searchParams.get("ixid") === "fixture-tracking") {
              return new Response(null, {status: 204});
            }
            return new Response(null, {status: 404});
          }
          if (url.origin === ${JSON.stringify(unsplashCdnOrigin)}) {
            const bytes = Uint8Array.from(atob(${JSON.stringify(Buffer.from(fixtureWebp()).toString("base64"))}), char => char.charCodeAt(0));
            return new Response(bytes, {headers: {"Content-Type": "image/webp", "Content-Length": String(bytes.length)}});
          }
          if (url.origin !== ${JSON.stringify(mockOrigin)}
              && url.origin !== "https://dynamic.example"
              && url.origin !== "https://moved.example") return new Response(null, {status: 403});
          const key = request.headers.get("authorization")?.slice(7) || request.headers.get("x-api-key") || request.headers.get("x-goog-api-key");
          if (key !== ${JSON.stringify(key)}) return new Response(null, {status: 401});
          if (url.pathname === "/v1/audio/transcriptions") {
            const form = await request.formData();
            const audio = form.get("file");
            if (form.get("model") !== "worker-asr" || form.get("language") !== "en" ||
                audio?.type !== "audio/wav" || audio.size < 1000) return new Response(null, { status: 415 });
            return Response.json({ text: "Do you eat tonight?", language: "en" });
          }
          if (url.pathname.endsWith("/chat/completions")) {
            const input = await request.json();
            if (input.messages?.[0]?.content.includes("Output only a JSON array")) {
              const segments = JSON.parse(input.messages.at(-1).content);
              if (segments[0].text !== "Cancellation fixture") {
                const content = JSON.stringify(segments.slice().reverse().map(({id}) => ({id, text: "译文 " + id})));
                return new Response("data: " + JSON.stringify({choices:[{delta:{content}, finish_reason:"stop"}]}) + "\\n\\ndata: [DONE]\\n\\n",
                  {headers:{"Content-Type":"text/event-stream"}});
              }
              return program(url.pathname, request.signal, 2000);
            }
            const system = input.messages?.[0]?.content ?? "";
            const user = input.messages?.at(-1)?.content ?? "";
            const reply = (content) => new Response("data: " + JSON.stringify({choices:[{delta:{content}, finish_reason:"stop"}]}) + "\\n\\ndata: [DONE]\\n\\n",
              {headers:{"Content-Type":"text/event-stream"}});
            if (system.includes("Line structure")) {
              if (user === "Line one\\nLine two") return reply("第一行\\n第二行");
              if (user === "Line one\\n\\nLine two") return reply("第一行\\n第二行");
              if (user === "Line one\\nLine two\\nLine three") return reply("第一行第二行第三行");
              if (user.startsWith("Line 0\\n")) return reply("合并");
            }
            if (user === "Line one") return reply("第一行");
            if (user === "Line two") return reply("第二行");
            if (user === "Line three") return reply("第三行");
          }
          return program(url.pathname, request.signal, 100);
        } };
      `,
    }],
  }));
  t.after(() => worker.dispose());
  const db = await worker.getD1Database("DB", "translator");
  const migrations = readdirSync("migrations").sort();
  const personalMigration = migrations.indexOf("0009_personal_data.sql");
  const loginSecurityMigration = migrations.indexOf("0014_login_security.sql");
  assert.ok(personalMigration > 0);
  assert.ok(loginSecurityMigration > personalMigration);
  async function migrate(names: string[]) {
    for (const name of names) {
      const sql = readFileSync("migrations/" + name, "utf8");
      await db.batch(unstable_splitSqlQuery(sql).map(query => db.prepare(query)));
    }
  }
  await migrate([...migrations.slice(0, personalMigration), migrations[loginSecurityMigration]]);
  async function dispatch(path: string, method = "GET", body?: unknown, session = "", bearer?: string, owner?: string) {
    return worker.dispatchFetch(origin + path, {
      method, headers: { Origin: origin, Cookie: session, "Content-Type": "application/json",
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}), ...(owner ? { "X-Translator-Account": owner } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  const session = (response: { headers: { get(name: string): string | null } }) => response.headers.get("Set-Cookie")?.split(";")[0] ?? "";
  assert.match(await (await dispatch("/history")).text(), /SPA fixture/);
  assert.equal((await dispatch("/api/health/ready")).status, 200);
  assert.equal((await dispatch("/api/translate", "POST", {})).status, 401);
  const authStarted = performance.now();
  const login = await dispatch("/api/auth/login", "POST", { username: "owner", password });
  assert.equal(login.status, 200, await login.clone().text());
  t.diagnostic(`workerd login wall time: ${Math.round(performance.now() - authStarted)} ms`);
  const admin = session(login);
  const owner = await login.json() as { id: string; adminSetup: string };
  assert.equal(owner.adminSetup, "profile");
  assert.equal((await dispatch("/api/auth/login", "POST", { username: "ghost-worker", password: "wrong password" })).status, 401);
  const failedLogin = await db.prepare("SELECT username,ip,success FROM login_attempts WHERE success=0")
    .first<{ username: string; ip: string; success: number }>();
  assert.equal(failedLogin?.username, "ghost-worker");
  assert.equal(failedLogin?.success, 0);
  assert.ok(failedLogin?.ip);
  assert.equal((await dispatch("/api/admin/invites", "GET", undefined, admin)).status, 403);
  const complete = await dispatch("/api/auth/admin-setup", "POST", { username: "owner" }, admin);
  assert.equal(complete.status, 200);
  assert.deepEqual(await complete.json(), { signInAgain: false });
  const draftProbe = await dispatch("/api/admin/providers/test", "POST", {
    name: "Worker draft probe", protocol: "openai_completions", baseUrl: mockOrigin + "/newapi/v1",
    key, enabled: true, timeoutMs: 5000,
  }, admin);
  assert.equal(draftProbe.status, 200, await draftProbe.clone().text());
  assert.deepEqual(await draftProbe.json(), { ok: true, statusCode: 200, code: "ok", modelCount: 1, models: ["fixture-model"] });
  const blockedProbe = await dispatch("/api/admin/providers/test", "POST", {
    name: "Blocked draft probe", protocol: "openai_completions", baseUrl: "https://unapproved.example/v1",
    key, enabled: true, timeoutMs: 5000,
  }, admin);
  assert.equal(blockedProbe.status, 200, await blockedProbe.clone().text());
  assert.deepEqual(await blockedProbe.json(), { ok: false, statusCode: null, code: "upstream_origin_denied" });
  const legacyFavorite = {
    source_text: "Saved before the upgrade", output_text: "**Vor dem Upgrade gespeichert**",
    source_language: "en", detected_language: "en", target_language: "de",
    model_name: "Retired fixture model", action_id: "builtin-translate", action_name: null, domain_id: "general",
    favorite: 1, saved_automatically: 0, created_at: Date.now() - 91 * DAY, format: "markdown",
  } as const;
  const legacyRequest = crypto.randomUUID();
  const legacyModel = "retired-fixture-model";
  const legacyExpiry = legacyFavorite.created_at + 90 * DAY;
  await db.batch([
    db.prepare(`INSERT INTO translation_requests
      (user_id,request_id,model_id,started_at,lease_until,day,status,input_chars,output_chars)
      VALUES (?,?,?,?,?,?,'done',?,?)`).bind(
      owner.id, legacyRequest, legacyModel, legacyFavorite.created_at, legacyFavorite.created_at + 1000,
      Math.floor(legacyFavorite.created_at / DAY), legacyFavorite.source_text.length, legacyFavorite.output_text.length,
    ),
    db.prepare(`INSERT INTO history
      (id,user_id,request_id,source_text,output_text,source_language,detected_language,target_language,model_id,model_name,
        action_id,domain_id,favorite,created_at,expires_at,format,saved_automatically)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(
      crypto.randomUUID(), owner.id, legacyRequest, legacyFavorite.source_text, legacyFavorite.output_text,
      legacyFavorite.source_language, legacyFavorite.detected_language, legacyFavorite.target_language, legacyModel,
      legacyFavorite.model_name, legacyFavorite.action_id, legacyFavorite.domain_id, legacyFavorite.favorite,
      legacyFavorite.created_at, legacyExpiry, legacyFavorite.format, legacyFavorite.saved_automatically,
    ),
  ]);
  await migrate(migrations.slice(personalMigration).filter(name => name !== migrations[loginSecurityMigration]));
  assert.deepEqual(await (await dispatch("/api/speech/status", "GET", undefined, admin)).json(), { service: null });
  const savedSpeech = await dispatch("/api/admin/speech", "POST", {
    name: "Worker fixture", provider: "compatible", endpoint: mockOrigin + "/v1", key,
    model: "worker-asr", languageHints: true,
  }, admin);
  assert.equal(savedSpeech.status, 201, await savedSpeech.clone().text());
  const speechProfile = await savedSpeech.json() as { id: string; revision: string };
  assert.equal((await dispatch("/api/admin/speech/active", "PUT", {
    serviceId: speechProfile.id, revision: speechProfile.revision,
  }, admin)).status, 204);
  const { service: currentSpeech } = await (await dispatch("/api/speech/status", "GET", undefined, admin)).json() as {
    service: { revision: string };
  };
  const speech = await worker.dispatchFetch(origin + "/api/speech/transcribe", {
    method: "POST", headers: { Cookie: admin, Origin: origin, "Content-Type": "audio/wav",
      "X-Speech-Language": "en", "X-Speech-Revision": currentSpeech.revision },
    body: readFileSync("public/voice-test.wav"),
  });
  assert.equal(speech.status, 200, await speech.clone().text());
  assert.deepEqual(await speech.json(), { text: "Do you eat tonight?", language: "en" });
  assert.equal(speech.headers.get("cache-control"), "no-store");
  assert.equal((await dispatch("/api/admin/speech/active", "PUT", { serviceId: null }, admin)).status, 204);
  const existingSession = await dispatch("/api/auth/me", "GET", undefined, admin);
  assert.equal(existingSession.status, 200);
  assert.deepEqual(await existingSession.json(), { id: owner.id, username: "owner", role: "admin" });
  const builtinProbe = await dispatch("/api/admin/providers/test", "POST", {
    name: "Fixed OCR origin probe", protocol: "openai_completions", baseUrl: "https://api.mathpix.com/v1",
    key, enabled: true, timeoutMs: 5000,
  }, admin);
  assert.equal(builtinProbe.status, 200, await builtinProbe.clone().text());
  assert.deepEqual(await builtinProbe.json(), { ok: false, statusCode: 403, code: "upstream_auth_failed" });
  const trustedList = await dispatch("/api/admin/trusted-origins", "GET", undefined, admin);
  assert.equal(trustedList.status, 200, await trustedList.clone().text());
  const trustedPayload = await trustedList.json() as {
    builtins: { origin: string; builtin: boolean }[];
    custom: { id: string; origin: string; enabled: boolean }[];
  };
  assert.ok(trustedPayload.builtins.some(item => item.origin === "https://api.mathpix.com" && item.builtin));
  assert.ok(trustedPayload.builtins.some(item => item.origin === "https://ocr.tencentcloudapi.com" && item.builtin));
  assert.deepEqual(trustedPayload.custom, []);
  const dynamicDenied = await dispatch("/api/admin/providers/test", "POST", {
    name: "Dynamic origin probe", protocol: "openai_completions", baseUrl: "https://dynamic.example/v1",
    key, enabled: true, timeoutMs: 5000,
  }, admin);
  assert.deepEqual(await dynamicDenied.json(), { ok: false, statusCode: null, code: "upstream_origin_denied" });
  const added = await dispatch("/api/admin/trusted-origins", "POST", { origin: "https://dynamic.example/v1" }, admin);
  assert.equal(added.status, 201, await added.clone().text());
  const addedOrigin = await added.json() as { id: string; origin: string; enabled: boolean };
  assert.equal(addedOrigin.origin, "https://dynamic.example");
  assert.equal(addedOrigin.enabled, true);
  const dynamicAllowed = await dispatch("/api/admin/providers/test", "POST", {
    name: "Dynamic origin probe", protocol: "openai_completions", baseUrl: "https://dynamic.example/v1",
    key, enabled: true, timeoutMs: 5000,
  }, admin);
  assert.deepEqual(await dynamicAllowed.json(), {
    ok: true, statusCode: 200, code: "ok", modelCount: 1, models: ["fixture-model"],
  });
  assert.equal((await dispatch("/api/admin/trusted-origins/" + addedOrigin.id, "PATCH", { enabled: false }, admin)).status, 204);
  assert.deepEqual(await (await dispatch("/api/admin/providers/test", "POST", {
    name: "Dynamic origin probe", protocol: "openai_completions", baseUrl: "https://dynamic.example/v1",
    key, enabled: true, timeoutMs: 5000,
  }, admin)).json(), { ok: false, statusCode: null, code: "upstream_origin_denied" });
  assert.equal((await dispatch("/api/admin/trusted-origins/" + addedOrigin.id, "PATCH",
    { origin: "https://moved.example/v1", enabled: true }, admin)).status, 204);
  assert.deepEqual(await (await dispatch("/api/admin/providers/test", "POST", {
    name: "Moved origin probe", protocol: "openai_completions", baseUrl: "https://moved.example/v1",
    key, enabled: true, timeoutMs: 5000,
  }, admin)).json(), {
    ok: true, statusCode: 200, code: "ok", modelCount: 1, models: ["fixture-model"],
  });
  assert.equal((await dispatch("/api/admin/trusted-origins/" + addedOrigin.id, "DELETE", undefined, admin)).status, 204);
  assert.deepEqual(await (await dispatch("/api/admin/providers/test", "POST", {
    name: "Removed origin probe", protocol: "openai_completions", baseUrl: "https://moved.example/v1",
    key, enabled: true, timeoutMs: 5000,
  }, admin)).json(), { ok: false, statusCode: null, code: "upstream_origin_denied" });
  const personalEndpoint = "/api/me/personal-data";
  const personalFixture = { bundle: personalBundle({
    history: [], vocabulary: [], glossary: [{ source_lang: "en", target_lang: "de",
      source_term: "portable", target_term: "tragbar", case_sensitive: 0 }],
    preferences: { targetLanguage: "de" },
  }), includePreferences: true };
  const previewData = await dispatch(personalEndpoint + "/preview", "POST", personalFixture, admin, undefined, owner.id);
  assert.equal(previewData.status, 200, await previewData.clone().text());
  const { receipt } = await previewData.json() as { receipt: string };
  const importData = await dispatch(personalEndpoint + "/import", "POST", { ...personalFixture, receipt }, admin, undefined, owner.id);
  assert.equal(importData.status, 200, await importData.clone().text());
  const exportData = await dispatch(personalEndpoint, "GET", undefined, admin, undefined, owner.id);
  assert.equal(exportData.status, 200);
  const personalExport = await exportData.json() as typeof personalFixture.bundle;
  assert.deepEqual(personalExport.history, [legacyFavorite]);
  assert.deepEqual(personalExport.glossary, personalFixture.bundle.glossary);
  assert.equal(personalExport.preferences?.targetLanguage, "de");
  assert.equal(await db.prepare("SELECT COUNT(*) AS count FROM users").first("count"), 1);
  assert.equal((await dispatch("/api/xyz", "GET", undefined, admin)).status, 404);
  const create = async (maxUses: number) => {
    const event = await dispatch("/api/admin/invites", "POST", { maxUses }, admin);
    assert.equal(event.status, 201, await event.clone().text());
    return (await event.json() as { id: string; code: string }[])[0];
  };
  const single = await create(1);
  const register = (username: string, inviteCode: string) => dispatch("/api/auth/register", "POST", { username, password, confirmPassword: password, inviteCode });
  const registrations = await Promise.all(Array.from({ length: 20 }, (_, index) => register("worker-" + index, single.code)));
  assert.equal(registrations.filter(result => result.status === 201).length, 1, await Promise.all(registrations.map(result => result.clone().text())).then(rows => rows.map(row => row.includes("invite_unavailable") ? "-" : row.slice(0, 90)).join(" ")));
  assert.equal(await db.prepare("SELECT used_count FROM invites WHERE id=?").bind(single.id).first("used_count"), 1);
  const pair = await create(2);
  const a = session(await register("worker-alice", pair.code));
  const b = session(await register("worker-bobby", pair.code));
  assert.ok(a && b);
  const ocrSettings = { enabled: true, key: "baidu-worker-fixture-key", userScope: "all", batchPages: 2, dailyPages: 8,
    aiBatchPages: 2, aiDailyPages: 8 };
  assert.equal((await dispatch("/api/admin/ocr/baidu", "PATCH", ocrSettings, admin)).status, 200);
  const ocrPicture = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z7ZkAAAAASUVORK5CYII=";
  const ocrResponse = await dispatch("/api/ocr/baidu", "POST", {
    requestId: crypto.randomUUID(), language: "deu",
    images: [{ pageNumber: 7, dataUrl: `data:image/png;base64,${ocrPicture}` }],
  }, a);
  assert.equal(ocrResponse.status, 200, await ocrResponse.clone().text());
  const ocrResult = await ocrResponse.json() as {
    results: { pageNumber: number; paragraphs: { text: string; confidence: number }[] }[];
    errors: unknown[];
  };
  assert.equal(ocrResult.results[0]?.pageNumber, 7, JSON.stringify(ocrResult));
  assert.equal(ocrResult.results[0].paragraphs[0].text, "Worker OCR Größe 3000 K");
  assert.equal(ocrResult.results[0].paragraphs[0].confidence, 0.96);
  assert.deepEqual(ocrResult.errors, []);
  const storedOcr = await db.prepare("SELECT provider,model_id,pages,status FROM ocr_requests").first<{
    provider: string; model_id: string | null; pages: number; status: string;
  }>();
  assert.deepEqual(storedOcr, { provider: "baidu", model_id: null, pages: 1, status: "done" });
  const ocrColumns = await db.prepare("PRAGMA table_info(ocr_requests)").all<{ name: string }>();
  assert.equal(ocrColumns.results.some(column => /image|text|result|content/u.test(column.name)), false);
  const background = "/api/admin/login-background";
  assert.equal((await dispatch(background, "GET", undefined, a)).status, 403);
  const preview = await dispatch(`${background}/test`, "POST", { collectionId: unsplashCollection, accessKey: unsplashKey }, admin);
  assert.equal(preview.status, 200, await preview.clone().text());
  assert.equal(((await preview.json()) as { photos: { id: string }[] }).photos[0].id, unsplashId);
  const apply = { revision: 0, collectionId: unsplashCollection, accessKey: unsplashKey, photoId: unsplashId,
    enabled: true, attemptId: crypto.randomUUID() };
  const published = await Promise.all([dispatch(background, "PATCH", apply, admin), dispatch(background, "PATCH", apply, admin)]);
  assert.deepEqual(published.map(result => result.status).sort(), [200, 409]);
  assert.match(await db.prepare("SELECT secret FROM login_background").first<string>("secret") ?? "", /^v1\./);
  const site = await (await dispatch("/api/site")).text();
  assert.match(site, /https:\/\/images\.unsplash\.com/);
  assert.doesNotMatch(site, /fixture-unsplash-access-key|download_location|collectionId/);
  const disabled = await dispatch(background, "PATCH", { revision: 1, collectionId: unsplashCollection, enabled: false }, admin);
  assert.equal(disabled.status, 200, await disabled.clone().text());
  assert.equal(((await (await dispatch("/api/site")).json()) as { loginPhotos: unknown[] }).loginPhotos.length, 0);
  const cachePreview = await dispatch(`${background}/test`, "POST",
    { collectionId: unsplashCollection, accessKey: unsplashKey }, admin);
  assert.equal(cachePreview.status, 200, await cachePreview.clone().text());
  const cacheCandidate = ((await cachePreview.json()) as { photos: { cacheToken: string }[] }).photos[0]!;
  const cachedResponse = await dispatch(`${background}/cache`, "POST",
    { token: cacheCandidate.cacheToken, accessKey: unsplashKey }, admin);
  assert.equal(cachedResponse.status, 200, await cachedResponse.clone().text());
  const cachedPhoto = ((await cachedResponse.json()) as { photo: { id: string; imageUrl: string } }).photo;
  assert.match(cachedPhoto.imageUrl, /^\/api\/login-background\/images\/[a-f0-9]{64}\.webp$/);
  const cachedPublished = await dispatch(background, "PATCH", { revision: 2, collectionId: unsplashCollection,
    enabled: true, photoIds: [unsplashId], photoId: unsplashId }, admin);
  assert.equal(cachedPublished.status, 200, await cachedPublished.clone().text());
  const cachedSite = await (await dispatch("/api/site")).json() as {
    loginPhotos: { id: string; imageUrl: string }[];
  };
  assert.equal(cachedSite.loginPhotos[0]?.imageUrl, cachedPhoto.imageUrl);
  const cachedImage = await dispatch(cachedPhoto.imageUrl);
  assert.equal(cachedImage.status, 200, await cachedImage.clone().text());
  assert.equal(cachedImage.headers.get("Cache-Control"), "public, max-age=31536000, immutable");
  assert.deepEqual(new Uint8Array(await cachedImage.arrayBuffer()), fixtureWebp());
  assert.equal((await register("worker-alice", await create(1).then(row => row.code))).status, 409);
  assert.equal((await dispatch("/api/admin/providers", "GET", undefined, b)).status, 403);
  assert.equal((await dispatch("/api/me/preferences", "PATCH", { historyEnabled: true }, a)).status, 200);
  const times: number[] = [];
  for (const protocol of protocols) {
    const config = await dispatch("/api/admin/providers", "POST", { name: protocol, protocol,
      baseUrl: mockOrigin + "/newapi/v1", key, enabled: true, timeoutMs: 10_000 }, admin);
    assert.equal(config.status, 201, await config.clone().text());
    const { id } = await config.json() as { id: string };
    const model = await dispatch("/api/admin/models", "POST", { providerId: id, displayName: protocol, upstreamModel: "fixture",
      enabled: true, public: true, order: 0, maxInput: 1000, maxOutput: 1000 }, admin);
    assert.equal(model.status, 201, await model.clone().text());
    const { id: modelId } = await model.json() as { id: string };
    for (const current of [a, b]) {
      const started = performance.now();
      const result = await dispatch("/api/translate", "POST", { requestId: crypto.randomUUID(), text: "English test fixture input",
        sourceLanguage: "en", targetLanguage: "zh-CN", modelId }, current);
      if (result.status !== 200) assert.fail(await result.text());
      let first = true;
      const seen = [];
      for await (const event of readSSE(result.body! as unknown as ReadableStream<Uint8Array>)) {
        if (event.event === "delta" && first) { first = false; times.push(performance.now() - started); }
        seen.push(event);
      }
      assert.equal(seen.filter(event => event.event === "delta").map(event => JSON.parse(event.data).text).join(""), mockText);
      assert.equal(seen.at(-1)?.event, "done");
      assert.match(result.headers.get("Cache-Control") ?? "", /no-store/);
    }
  }
  times.sort((a, b) => a - b);
  t.diagnostic(`workerd request-to-first-delta, including 100 ms mock intervals, n=${times.length}, p50=${Math.round(times[Math.ceil(times.length * .5) - 1])} ms, p95=${Math.round(times.at(-1)!)} ms`);
  const history = await (await dispatch("/api/history", "GET", undefined, a)).json() as {
    id: string; model_id: string; model_name: string;
  }[];
  assert.equal(history.length, 4);
  assert.equal((await (await dispatch("/api/history", "GET", undefined, b)).json() as unknown[]).length, 0);
  const filters = await dispatch("/api/history/filters", "GET", undefined, a);
  assert.equal(filters.status, 200, await filters.clone().text());
  const visible = await filters.json() as { models: { name: string }[]; actions: object[] };
  assert.deepEqual(visible.models.map(model => model.name).sort(), [...protocols].sort());
  assert.deepEqual(visible.actions, [{ id: "builtin-translate", name: null }]);
  assert.deepEqual(await (await dispatch("/api/history/filters", "GET", undefined, b)).json(), { models: [], actions: [] });
  const favorite = history[0];
  assert.equal((await dispatch("/api/history/" + favorite.id, "PATCH", { favorite: true }, a)).status, 204);
  assert.deepEqual(await (await dispatch("/api/history/filters?favorite=1", "GET", undefined, a)).json(), {
    models: [{ id: favorite.model_id, name: favorite.model_name }],
    actions: [{ id: "builtin-translate", name: null }],
  });
  const usage = await dispatch("/api/admin/usage", "GET", undefined, admin);
  assert.equal(usage.status, 200, await usage.clone().text());
  const totals = await usage.json() as { today: { requests: number }; month: { requests: number } };
  assert.equal(totals.today.requests, 8);
  assert.equal(totals.month.requests, 8);
  const options = await (await dispatch("/api/admin/settings", "GET", undefined, admin)).json() as object;
  assert.equal((await dispatch("/api/admin/settings", "PATCH", { ...options, globalRequests: 9 }, admin)).status, 200);
  const competing = await Promise.all([a, b].map(session => dispatch("/api/translate", "POST", {
    requestId: crypto.randomUUID(), text: "Concurrent global quota test", sourceLanguage: "en", targetLanguage: "zh-CN",
  }, session)));
  assert.deepEqual(competing.map(result => result.status).sort(), [200, 429]);
  await Promise.all(competing.map(result => result.text()));

  assert.equal((await dispatch("/api/admin/settings", "PATCH", options, admin)).status, 200);
  const extension = "/api/extension/v1";
  const proof = token();
  const prepared = await dispatch(extension + "/pairings", "POST", { challenge: await digest(proof) });
  assert.equal(prepared.status, 201);
  const { id } = await prepared.json() as { id: string };
  const redeem = () => dispatch(`${extension}/pairings/${id}/redeem`, "POST", { verifier: proof });
  assert.equal((await redeem()).status, 409);
  assert.equal((await dispatch(`/api/extension-devices/pairings/${id}`, "POST", undefined, a)).status, 204);
  const redemptions = await Promise.all([redeem(), redeem()]);
  assert.equal(redemptions.filter(result => result.ok).length, 1);
  const { token: bearer, deviceId } = await redemptions.find(result => result.ok)!.json() as { token: string; deviceId: string };
  const catalog = await (await dispatch(extension + "/models", "GET", undefined, "", bearer)).json() as {
    account: { username: string }; models: { id: string; displayName: string }[];
  };
  assert.equal(catalog.account.username, "worker-alice");
  const modelId = catalog.models.find(item => item.displayName === "openai_completions")!.id;
  const input = { requestId: crypto.randomUUID(), modelId, sourceLanguage: "de", targetLanguage: "zh-CN",
    segments: [{ id: "one", text: "Erstes Beispiel" }, { id: "two", text: "Zweites Beispiel" }] };
  const historyBefore = await (await dispatch("/api/history", "GET", undefined, a)).json();
  const response = await dispatch(extension + "/batch", "POST", input, "", bearer);
  assert.equal(response.status, 200, await response.clone().text());
  const stream = await response.text();
  assert.deepEqual(JSON.parse(/^event: done\ndata: (.+)$/m.exec(stream)![1]).segments,
    [{ id: "one", text: "译文 one" }, { id: "two", text: "译文 two" }]);
  assert.equal((await dispatch(extension + "/batch", "POST", input, "", bearer)).status, 409);
  assert.deepEqual(await (await dispatch("/api/history", "GET", undefined, a)).json(), historyBefore);
  assert.equal((await dispatch("/api/extension-devices/" + deviceId, "DELETE", undefined, b)).status, 204);
  assert.equal((await dispatch(extension + "/models", "GET", undefined, "", bearer)).status, 200);

  const cancelId = crypto.randomUUID();
  const cancel = await dispatch(extension + "/batch", "POST",
    { ...input, requestId: cancelId, segments: [{ id: "slow", text: "Cancellation fixture" }] }, "", bearer);
  assert.equal(cancel.status, 200);
  const reader = cancel.body!.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /event: meta/);
  assert.equal((await dispatch(extension + "/cancel", "POST", { requestId: cancelId }, a)).status, 401);
  assert.equal((await dispatch(extension + "/cancel", "POST", { requestId: cancelId }, "", bearer)).status, 204);
  assert.equal(await db.prepare("SELECT status FROM translation_requests WHERE request_id=?").bind(cancelId).first("status"), "cancelled");
  assert.equal((await dispatch(extension + "/batch", "POST", { ...input, requestId: cancelId }, "", bearer)).status, 409);
  const rest = new TextDecoder().decode((await reader.read()).value);
  assert.match(rest, /event: cancelled/);
  assert.equal((await dispatch("/api/extension-devices/" + deviceId, "DELETE", undefined, a)).status, 204);
  assert.equal((await dispatch(extension + "/models", "GET", undefined, "", bearer)).status, 401);

  async function translateLines(text: string, saveHistory = false, preserveLineBreaks = true) {
    const requestId = crypto.randomUUID();
    const result = await dispatch("/api/translate", "POST", { requestId, text, saveHistory,
      preserveLineBreaks, sourceLanguage: "en", targetLanguage: "zh-CN", modelId }, a);
    assert.equal(result.status, 200, await result.clone().text());
    const events = [];
    for await (const event of readSSE(result.body! as unknown as ReadableStream<Uint8Array>)) events.push(event);
    const done = events.findLast(event => event.event === "done");
    assert.ok(done, "translation should finish");
    return { requestId, done: JSON.parse(done.data) as {
      translation: string;
      lineStructure?: { aligned: boolean; expectedLines: number; actualLines: number };
    } };
  }
  const alignedTwo = await translateLines("Line one\nLine two");
  assert.equal(alignedTwo.done.translation, "第一行\n第二行");
  assert.deepEqual(alignedTwo.done.lineStructure, { aligned: true, expectedLines: 2, actualLines: 2 });
  const blank = await translateLines("Line one\n\nLine two", true);
  assert.equal(blank.done.translation, "第一行\n\n第二行");
  assert.deepEqual(blank.done.lineStructure, { aligned: true, expectedLines: 2, actualLines: 2 });
  const saved = await (await dispatch("/api/history", "GET", undefined, a)).json() as { request_id: string; output_text: string }[];
  assert.equal(saved.find(item => item.request_id === blank.requestId)?.output_text, "第一行\n\n第二行");
  const repaired = await translateLines("Line one\nLine two\nLine three");
  assert.equal(repaired.done.translation, "第一行\n第二行\n第三行");
  assert.deepEqual(repaired.done.lineStructure, { aligned: true, expectedLines: 3, actualLines: 3 });
  const tooMany = await translateLines(Array.from({ length: 25 }, (_, index) => "Line " + index).join("\n"));
  assert.equal(tooMany.done.translation, "合并");
  assert.deepEqual(tooMany.done.lineStructure, { aligned: false, expectedLines: 25, actualLines: 1 });
  const paragraph = await translateLines("Line one\nLine two", false, false);
  assert.equal(paragraph.done.translation, "你好，世界");
  assert.equal(paragraph.done.lineStructure, undefined);
});
