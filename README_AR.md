<p align="center">
  <img src="public/favicon-classic.svg" width="96" height="96" alt="TransStack logo" />
</p>

<h1 align="center">TransStack</h1>

<p align="center">مساحة عمل لترجمة متعددة النماذج بالذكاء الاصطناعي للأفراد والفرق</p>

<p align="center">
  <a href="README.md">简体中文</a> · <a href="README_EN.md">English</a> · <a href="README_ES.md">Español</a> · <a href="README_PT_BR.md">Português (Brasil)</a> · <a href="README_FR.md">Français</a> · <a href="README_DE.md">Deutsch</a> · <a href="README_JA.md">日本語</a> · <a href="README_KO.md">한국어</a> · <a href="README_ID.md">Bahasa Indonesia</a> · <a href="README_HI.md">हिन्दी</a> · <a href="README_AR.md">العربية الفصحى الحديثة</a> · <a href="README_IT.md">Italiano</a> · <a href="README_NL.md">Nederlands</a> · <a href="README_RU.md">Русский</a> · <a href="README_ZH_TW.md">繁體中文（台灣）</a> · <a href="README_ZH_HK.md">繁體中文（港澳）</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue?style=flat-square" alt="License: MIT" /></a>
  <a href="https://github.com/Atomic994/TransStack/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Atomic994/TransStack/ci.yml?branch=main&amp;style=flat-square&amp;label=CI&amp;logo=githubactions&amp;logoColor=white" alt="CI status" /></a>
  <a href="package.json"><img src="https://img.shields.io/badge/Node.js-24-339933?style=flat-square&amp;logo=nodedotjs&amp;logoColor=white" alt="Node.js 24" /></a>
  <a href="https://github.com/Atomic994/TransStack/stargazers"><img src="https://img.shields.io/github/stars/Atomic994/TransStack?style=flat-square&amp;label=Stars&amp;logo=github&amp;color=0969da" alt="GitHub stars" /></a>
  <a href="https://github.com/Atomic994/TransStack/issues"><img src="https://img.shields.io/github/issues/Atomic994/TransStack?style=flat-square&amp;label=Issues&amp;color=2ea44f" alt="GitHub issues" /></a>
</p>

<p align="center">
  <a href="#editions">الإصدارات</a> ·
  <a href="#features">الميزات</a> ·
  <a href="#docker">Docker</a> ·
  <a href="#cloudflare-pages">Cloudflare Pages</a> ·
  <a href="#cloudflare-workers-and-d1">Worker + D1</a> ·
  <a href="#vercel">Vercel</a> ·
  <a href="#github-pages">GitHub Pages</a> ·
  <a href="https://github.com/Atomic994/TransStack/releases">الإصدارات المنشورة</a>
</p>

---

‏TransStack هو مساحة عمل لترجمة متعددة النماذج بالذكاء الاصطناعي، مبني على مشروع Poixe Translate المرخّص بموجب MIT وتديره Atomic994. في نسخة الخادم يضبط المسؤولون مزوّدي الخدمة والمفاتيح والحصص؛ أما النسخة الشخصية فلا تحتاج إلى حساب وتحفظ البيانات في المتصفح.

<a id="editions"></a>
## الإصدارات

| الميزة | الشخصية المحلية | الخادم |
| --- | --- | --- |
| تسجيل الدخول والدعوات والإدارة والحصص | غير متوفرة؛ يُفتح مباشرة | المستخدمون والأدوار والدعوات والنماذج والحصص وقفل تسجيل الدخول بحسب عنوان IP وتسجيل عنوان IP المصدر |
| إعداد النماذج | نقطة نهاية يمكن للمتصفح الوصول إليها ومفتاح جلسة لكل مستخدم | مفاتيح مزوّدين مشفّرة يديرها المسؤولون |
| السجل والمفضلة والمفردات والمسرد | IndexedDB في المتصفح الحالي | SQLite أو D1، مع مزامنة بين الأجهزة |
| إحصاءات الاستخدام وسجل السحابة | لا توجد تقارير من الخادم | إحصاءات استخدام؛ يمكن تعطيل سجل السحابة |
| النص وOCR وPDF ومقارنة النماذج والقاموس الذكي | مدعوم | مدعوم |
| إضافة المتصفح | غير متاحة | الاقتران وأدوات التحديد وترجمة المقالات والوصول إلى PDF |
| النشر | Docker Local أو Cloudflare Pages أو Vercel أو GitHub Pages (بلا خادم خلفي) | Docker Server أو Cloudflare Worker + D1 (مع خادم خلفي) |

يستطيع كلا الإصدارين تصدير بيانات JSON الشخصية ومعاينتها ودمجها من **الإعدادات ← البيانات الشخصية**. راجع [دليل النشر](docs/DEPLOYMENT.md) و[دليل الترحيل](docs/MIGRATION.md).

## خيارات النشر

| الإصدار | المنصة | الخادم الخلفي | ملاحظات |
| --- | --- | --- | --- |
| الشخصية (ثابتة) | Cloudflare Pages | لا يوجد | ينشر `npm run build:local` مجلد `dist-local/`؛ بلا تسجيل دخول وتبقى البيانات في المتصفح |
| الشخصية (ثابتة) | Vercel وGitHub Pages وDocker Local | لا يوجد | واجهة أمامية ثابتة فقط |
| الكاملة (واجهة أمامية + خادم خلفي) | Cloudflare Worker + D1 | يوجد | يقدّم Worker الواجهة الأمامية و`/api`، ويخزّن D1 الحسابات والسجل والحصص والإعدادات |
| الكاملة (واجهة أمامية + خادم خلفي) | Docker Server | يوجد | واجهة أمامية وAPI وحجم SQLite دائم |

‏Cloudflare Pages مخصّص للإصدار الشخصي الثابت فقط ولا يحتوي على خادم خلفي. استخدم Cloudflare Worker + D1 أو Docker Server لتسجيل الدخول والدعوات وسجل السحابة والحصص أو اقتران إضافة المتصفح.

يمكنك أيضًا أن تطلب من وكيل ذكاء اصطناعي اتباع هذه الخطوات: [`deploy-to-vercel`](https://github.com/vercel-labs/agent-skills) من Vercel، و[Cloudflare Skills](https://github.com/cloudflare/skills)، و[Copilot coding agent](https://docs.github.com/en/copilot/concepts/agents/coding-agent/about-coding-agent) من GitHub. راجع الأوامر والصلاحيات التي يقترحها الوكيل قبل تنفيذها.

<a id="features"></a>
## الميزات

### مساحة عمل الترجمة

تدعم OpenAI Chat Completions وOpenAI Responses وAnthropic Messages وGoogle Gemini والبوابات المتوافقة. وتشمل مساحة العمل السجل والمفضلة والمفردات والمسارد الخاصة ومقارنة 2–3 نماذج والقاموس الذكي ومراجعة المفردات وقصص التدريب وعرض Markdown/LaTeX.

تُدار قوالب التوجيه المخصصة من **الإعدادات ← تفضيلات الترجمة**، ويدير المسؤولون قوالب المجالات في الصفحة نفسها. نموذج القالب اختياري: اتركه غير مثبّت ليتبع نموذج الترجمة الحالي، أو اختر نموذجًا لتثبيته. راجع [واجهة API وإعداد النماذج](docs/API.md).

### الصور وPDF وOCR الموحّد

يقبل **المزيد من الأدوات ← صورة** صيغ JPG وPNG وWebP بحد أقصى 8 ميغابايت و12 ميغابكسل و6000 بكسل لكل ضلع. ويصنّف **المستندات ← PDF** الصفحات النصية والممسوحة والفارغة محليًا، ويدعم التدقيق والترجمة حسب الفقرة، وعرض النص الأصلي/ثنائي اللغة/المترجم، والتصدير بصيغة UTF-8 أو Markdown ثنائي اللغة أو الطباعة إلى PDF. راجع [دليل PDF](docs/PDF.md).

تشترك الصور وملفات PDF في المزوّد النشط الوحيد ضمن **الإعدادات ← خدمة OCR**:

| المزوّد | طريقة الاتصال |
| --- | --- |
| Google Cloud Vision | مفتاح API |
| Baidu OCR | مفتاح Bearer من Baidu AI Cloud Qianfan (منفصل عن PaddleOCR مفتوح المصدر) |
| PaddleOCR | نقطة نهاية متوافقة مع PaddleX لخدمة OCR مستضافة من Baidu/PaddlePaddle أو مستضافة ذاتيًا، ومفتاح Bearer اختياري |
| Tencent Cloud OCR | SecretId + SecretKey |
| Alibaba Cloud OCR | AccessKey ID + AccessKey Secret |
| TextIn | `x-ti-app-id` + `x-ti-secret-code` |
| Mathpix | `app_id` + `app_key` |
| Azure AI Vision | نقطة نهاية المورد ومفتاح الاشتراك (واجهة Read API) |
| OCR.Space | مفتاح API، الإصدار Engine 3 |
| Mistral OCR | مفتاح API، وإخراج بصيغة Markdown صفحة بصفحة |
| خدمة مستضافة ذاتيًا | عنوان URL متوافق مع OpenAI ومعرّف نموذج لـ LM Studio وOllama والخدمات المشابهة؛ مفتاح API اختياري |

الاستراتيجيات المتاحة هي: OCR API فقط، أو OCR API مع احتياطي بالذكاء الاصطناعي، أو OCR API مع تحقق متقاطع بالذكاء الاصطناعي. وعند عدم وجود OCR API يستخدم TransStack نموذج ذكاء اصطناعي يدعم الرؤية، ثم Tesseract المحلي إذا لم يتوفر أي مسار سحابي. تُشفَّر مفاتيح الخادم ويمكن اختبار اتصالاتها؛ أما إعدادات النسخة المحلية فتبقى في IndexedDB بالمتصفح.

### إضافة المتصفح

إصدار الإضافة هو `0.7.7`، مطابق للخادم. وتوفّر الترجمة اليدوية، وترجمة التحديد عبر قائمة السياق أو الاختصارات أو زر لكل علامة تبويب، والبحث عن المصطلحات، والحفظ في المفردات، وترجمة المقالات ثنائية اللغة، وتفضيلات كل موقع، ومدخلًا ثابتًا إلى مساحة عمل PDF في الموقع. وهي تدعم Chrome وEdge وFirefox على سطح المكتب:

```sh
npm run build:extension
```

تذهب المخرجات إلى `dist-extensions/`. راجع [ملاحظات إرسال المتجر](docs/STORE_SUBMISSION.md) و[دليل الإضافة](docs/EXTENSION.md).

### المعاينة المحلية

مع Node.js 24:

```sh
npm ci
npm run build
npm run preview:local
```

افتح `http://localhost:8687/login` باسم `admin` وكلمة المرور `password`. تستخدم المعاينة SQLite في الذاكرة ونماذج وهمية. لاختبار الشبكة المحلية عيّن `TRANSLATOR_PREVIEW_LAN_IP` إلى عنوان IPv4 المحلي للكمبيوتر قبل التشغيل؛ ولا تستخدم معاينة كلمة المرور التجريبية إلا في شبكة موثوقة.

<a id="docker"></a>
## Docker

تدعم الصور Linux ‏`amd64` و`arm64` على المنفذ `8687`. وتحدّث الإصدارات وسم الإصدار و`latest`:

- الخادم: `ghcr.io/atomic994/transstack:0.7.7`
- الشخصي: `ghcr.io/atomic994/transstack-local:0.7.7`

### النسخة الشخصية

```sh
curl -fLO https://raw.githubusercontent.com/Atomic994/TransStack/main/docker-compose.local.yml
docker compose -f docker-compose.local.yml pull
docker compose -f docker-compose.local.yml up -d --wait
```

افتح `http://localhost:8687` واضبط نقطة نهاية يمكن للمتصفح الوصول إليها ومعرّف النموذج ومفتاح الجلسة من **الإعدادات ← تفضيلات الترجمة**. تُلغي `LOCAL_WEB_PORT` و`LOCAL_WEB_LISTEN` و`TRANSSTACK_LOCAL_VERSION` القيم الافتراضية في Compose.

### نسخة الخادم

جهّز ملف `.env` والمفتاح الرئيسي في مجلد فارغ:

```sh
curl -fLO https://raw.githubusercontent.com/Atomic994/TransStack/main/.env.example
curl -fLO https://raw.githubusercontent.com/Atomic994/TransStack/main/docker-compose.yml
test -e .env || cp .env.example .env
mkdir -p secrets
if [ ! -e secrets/provider_master_key ]; then
  (set -eC
   master_key=$(docker run --rm --entrypoint node ghcr.io/atomic994/transstack:latest \
     -p 'require("node:crypto").randomBytes(32).toString("base64url")')
   umask 077
   printf '%s\n' "$master_key" > secrets/provider_master_key)
fi
sudo chown 1000 secrets/provider_master_key
```

أهم قيم `.env`: ‏`TRANSSTACK_VERSION=latest` (أو `0.7.7` لتثبيت الإصدار)، و`PUBLIC_ORIGIN`، و`WEB_LISTEN` / `WEB_PORT`، و`PROVIDER_MASTER_KEY_PATH`، و`ADMIN_USERNAME`، و`ALLOWED_PRIVATE_UPSTREAMS` الاختياري.

شغّل الخدمة واقرأ كلمة مرور المسؤول المؤقتة المُنشأة:

```sh
docker compose pull
docker compose up -d --wait
docker compose exec transstack npm --silent run admin:initial-password
```

افتح `http://localhost:8687` وسجّل الدخول باسم `ADMIN_USERNAME` ثم غيّر كلمة المرور. لتعيين كلمة مرور أولية استخدم `compose.admin-password.yml`؛ ويغطي [دليل النشر](docs/DEPLOYMENT.md#docker-compose-与-sqlite) أيضًا Docker CLI والوكلاء العكسيين.

استخدم HTTPS للوصول العام أو عبر الشبكة المحلية، واجعل `PUBLIC_ORIGIN` مطابقًا لعنوان URL في المتصفح. عند الترقية انسخ SQLite والمفتاح الرئيسي احتياطيًا، وأبقِ اسم المشروع والحجم والمفتاح الرئيسي كما هي، ثم حدّث الإصدار وشغّل `docker compose pull && docker compose up -d --wait`. تُطبَّق ترحيلات SQLite ‏`0010`–`0017` عند بدء التشغيل.

<a id="cloudflare-pages"></a>
## Cloudflare Pages (الشخصية، ثابتة)

يستضيف Cloudflare Pages الملفات الثابتة فقط. لا يحتوي على `/api` أو D1 أو تسجيل دخول أو حسابات أو دعوات أو سجل سحابي أو حصص أو اقتران للإضافة. تبقى إعدادات النماذج والسجل والمفضلة والمفردات والمسارد في المتصفح الحالي.

1. انسخ المستودع إلى حساب GitHub الخاص بك (أو استخدم مستودع Git خاصًا بك) وافتح لوحة تحكم Cloudflare.
2. انتقل إلى **Workers & Pages → Create → Pages → Connect to Git**، وامنح GitHub الصلاحية واختر TransStack.
3. أدخل اسم مشروع مثل `transstack` واضبط فرع الإنتاج على `main`.
4. اختر إعداد `Vite`، واضبط **Build command** على `npm run build:local` و**Build output directory** على `dist-local`، واترك **Root directory** فارغًا.
5. أضف متغيّر البيئة `NODE_VERSION=24.15.0`.
6. انقر **Save and Deploy**، وانتظر اكتمال البناء ثم افتح `https://<project>.pages.dev`.
7. تُعاد عمليات النشر تلقائيًا عند الدفع إلى `main`، بينما تحصل الفروع وطلبات السحب الأخرى على معاينات. بعد إضافة نطاق مخصص استخدم نطاق HTTPS ثابتًا ليبقى تخزين المتصفح على أصل واحد.

أو ابنِ المشروع محليًا وارفع الناتج عبر Wrangler:

```sh
npm ci
npm run build:local
npx wrangler pages deploy dist-local --project-name transstack
```

نفّذ `npx wrangler login` أولًا، واستبدل `--project-name` باسم مشروع Pages الذي أنشأته.

<a id="cloudflare-workers-and-d1"></a>
## Cloudflare Worker + D1 (النسخة الكاملة، مع خادم خلفي)

هذا هو مسار Cloudflare الوحيد الذي يتضمّن خادمًا خلفيًا. يقدّم Worker واحد `dist/` و`/api`؛ ويخزّن D1 الحسابات والدعوات والسجل والمفضلة والمفردات والمسارد والحصص والإعدادات، ويتيح اقتران إضافة المتصفح.

الإعدادات موجودة في `wrangler.jsonc`، واسم Worker هو `transstack`:

1. ثبّت وابنِ المشروع: `npm ci && npm run build`.
2. نفّذ `npx wrangler login`. لنشر جديد أنشئ D1 عبر `npx wrangler d1 create ai-web-translator`، وانسخ `database_id` الناتج إلى `wrangler.jsonc`، واضبط `vars.PUBLIC_ORIGIN` على أصل HTTPS الفعلي.
3. طبّق الترحيلات: `npx wrangler d1 migrations apply DB --remote`.
4. اضبط الأسرار: `npx wrangler secret put PROVIDER_MASTER_KEY` (32 بايت عشوائيًا بترميز Base64URL)، وللإعداد الأول `npx wrangler secret put ADMIN_PASSWORD` (12–128 حرفًا). احذف `ADMIN_PASSWORD` بعد تسجيل الدخول. `ADMIN_USERNAME` اختياري وقيمته الافتراضية `admin`.
5. نفّذ `npx wrangler deploy --dry-run` ثم `npm run deploy` (يطبّق ترحيلات D1 البعيدة ثم ينشر).
6. سجّل الدخول وغيّر كلمة المرور. خطّط باستخدام Workers Paid واختبر Argon2 وSSE والمعالج والذاكرة.

التحقق المحلي:

```sh
npm ci
npm run build
cp .dev.vars.example .dev.vars
npx wrangler d1 migrations apply DB --local
npm run dev:worker
```

ضع `PROVIDER_MASTER_KEY` للاختبار و`ADMIN_PASSWORD` و`ADMIN_USERNAME` الاختياري في `.dev.vars`، ثم افتح `http://localhost:8787`.

### المزامنة مع GitHub

- **Cloudflare Workers Builds (موصى به)**: افتح Worker ‏`transstack` ← **Settings → Builds & Deployments → Connect Git** (أو **Workers & Pages → Create → Import a repository**)، واختر مستودع GitHub وفرع الإنتاج `main` وجذر المستودع. اضبط Build command على `npm run build` وDeploy command على `npm run deploy`، وأضف `NODE_VERSION=24.15.0`. تُبنى التغييرات وتطبّق ترحيلات D1 وتُنشر تلقائيًا عند الدفع إلى `main`؛ امنح رمز API الخاص بالبناء صلاحية `Account → D1 → Edit`.
- **GitHub Actions**: أضف `CLOUDFLARE_API_TOKEN` و`CLOUDFLARE_ACCOUNT_ID` في **Settings → Secrets and variables → Actions**. شغّل سير عمل عند الدفع إلى `main` ينفّذ `npm ci` و`npm run build` و`npx wrangler d1 migrations apply DB --remote` و`npx wrangler deploy`. يمكنك استخدام `cloudflare/wrangler-action@v3` وقصر الرمز على صلاحيات Workers وD1 لهذا الحساب.
- **النسخة الشخصية الثابتة**: اربط مستودع GitHub نفسه بـ Cloudflare Pages؛ عند الدفع إلى `main` يُنفّذ `npm run build:local` ويُنشر `dist-local/`. لا ينشئ ذلك Worker أو خادم D1 خلفيًا.

<a id="vercel"></a>
## Vercel (الشخصية، ثابتة)

تبني Vercel النسخة الشخصية الثابتة فقط. يضبط ملف `vercel.json` في المستودع `npm ci` و`npm run build:local` و`dist-local`:

1. استورد `Atomic994/TransStack` في Vercel وأبقِ جذر المستودع واختر Vite.
2. تأكّد من Install Command ‏`npm ci` وBuild Command ‏`npm run build:local` وOutput Directory ‏`dist-local`.
3. انشر المشروع وافتح عنوان HTTPS.
4. اضبط نقطة نهاية النموذج ومفتاح الجلسة من **الإعدادات ← تفضيلات الترجمة**.

لكل أصل تخزين متصفح منفصل. لا يتضمّن النشر على Vercel واجهة `/api` ولا تسجيل الدخول ولا الدعوات ولا السجل السحابي ولا الحصص ولا اقتران الإضافة؛ استخدم Cloudflare Worker + D1 أو Docker Server لذلك. لربط خادم خلفي خارجي اتبع إعداد rewrites في Vercel ضمن [دليل النشر](docs/DEPLOYMENT.md#vercel).

<a id="github-pages"></a>
## GitHub Pages (الشخصية، ثابتة)

ينشر GitHub Pages أيضًا الواجهة الأمامية الثابتة للنسخة الشخصية فقط:

1. اضبط **Settings ← Pages ← Source** على **GitHub Actions**.
2. شغّل **Actions ← Deploy TransStack personal demo ← Run workflow** على الفرع `main`.
3. بعد اكتمال `build` و`deploy` افتح `https://<owner>.github.io/TransStack/`.

استخدم بيانات اصطناعية فقط في العرض التوضيحي العام. يبني سير عمل إصدار Docker صورة Server (مع خادم خلفي) وصورة Personal، لكن GitHub Pages نفسه لا يشغّل خادمًا خلفيًا. استخدم Cloudflare Worker + D1 أو Docker Server للحسابات والحصص أو الإضافة. راجع [النشر على GitHub Pages](docs/DEPLOYMENT.md#github-pages).

## المراجع والترخيص

تستند الوظائف إلى [poixeai/translate](https://github.com/poixeai/translate) و[NextAI Translator](https://github.com/nextai-translator/nextai-translator). يُنشر TransStack بموجب [ترخيص MIT](LICENSE).
