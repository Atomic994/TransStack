<p align="center">
  <img src="public/favicon-classic.svg" width="96" height="96" alt="TransStack logo" />
</p>

<h1 align="center">TransStack</h1>

<p align="center">Ruang kerja terjemahan AI multi-model untuk individu dan tim</p>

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
  <a href="#editions">Edisi</a> ·
  <a href="#features">Fitur</a> ·
  <a href="#docker">Docker</a> ·
  <a href="#cloudflare-pages">Cloudflare Pages</a> ·
  <a href="#cloudflare-workers-and-d1">Worker + D1</a> ·
  <a href="#vercel">Vercel</a> ·
  <a href="#github-pages">GitHub Pages</a> ·
  <a href="https://github.com/Atomic994/TransStack/releases">Rilis</a>
</p>

---

TransStack adalah ruang kerja terjemahan AI multi-model yang didasarkan pada proyek Poixe Translate berlisensi MIT dan dikelola oleh Atomic994. Pada edisi Server, administrator mengatur penyedia, kunci, dan kuota; edisi Personal tidak memerlukan akun dan menyimpan data di browser.

<a id="editions"></a>
## Edisi

| Fitur | Personal Lokal | Server |
| --- | --- | --- |
| Masuk, undangan, admin, dan kuota | Tidak tersedia; langsung terbuka | Pengguna, peran, undangan, model, kuota, penguncian masuk berbasis IP, dan pencatatan IP sumber |
| Konfigurasi model | Endpoint yang dapat diakses browser dan kunci sesi per pengguna | Kunci penyedia terenkripsi yang dikelola administrator |
| Riwayat, favorit, kosakata, glosarium | IndexedDB di browser saat ini | SQLite atau D1, disinkronkan antarperangkat |
| Statistik penggunaan dan riwayat cloud | Tanpa laporan sisi server | Statistik penggunaan; riwayat cloud dapat dimatikan |
| Teks, OCR, PDF, perbandingan, kamus AI | Didukung | Didukung |
| Ekstensi browser | Tidak tersedia | Pemasangan, alat seleksi, terjemahan artikel, dan akses PDF |
| Penerapan | Docker Local, Cloudflare Pages, Vercel, atau GitHub Pages (tanpa backend) | Docker Server atau Cloudflare Worker + D1 (dengan backend) |

Kedua edisi dapat mengekspor, meninjau, dan menggabungkan JSON data pribadi dari **Pengaturan → Data pribadi**. Lihat [panduan penerapan](docs/DEPLOYMENT.md) dan [panduan migrasi](docs/MIGRATION.md).

## Opsi penerapan

| Edisi | Platform | Backend | Catatan |
| --- | --- | --- | --- |
| Personal (statis) | Cloudflare Pages | Tidak ada | `npm run build:local` menerbitkan `dist-local/`; tanpa login, data tetap di browser |
| Personal (statis) | Vercel, GitHub Pages, Docker Local | Tidak ada | Hanya frontend statis |
| Lengkap (frontend + backend) | Cloudflare Worker + D1 | Ada | Worker melayani frontend dan `/api`; D1 menyimpan akun, riwayat, kuota, dan pengaturan |
| Lengkap (frontend + backend) | Docker Server | Ada | Frontend, API, dan volume SQLite persisten |

Cloudflare Pages hanya untuk edisi Personal statis dan tidak memiliki backend. Gunakan Cloudflare Worker + D1 atau Docker Server untuk login, undangan, riwayat cloud, kuota, atau pemasangan ekstensi browser.

Anda juga dapat meminta agen AI mengikuti langkah-langkah ini: [`deploy-to-vercel`](https://github.com/vercel-labs/agent-skills) dari Vercel, [Cloudflare Skills](https://github.com/cloudflare/skills), dan [Copilot coding agent](https://docs.github.com/en/copilot/concepts/agents/coding-agent/about-coding-agent) dari GitHub. Tinjau perintah dan izin yang diusulkan agen sebelum menjalankannya.

<a id="features"></a>
## Fitur

### Ruang kerja terjemahan

Mendukung OpenAI Chat Completions, OpenAI Responses, Anthropic Messages, Google Gemini, dan gateway yang kompatibel. Ruang kerja mencakup riwayat, favorit, kosakata, glosarium pribadi, perbandingan 2–3 model, kamus AI, ulasan kosakata, cerita latihan, dan render Markdown/LaTeX.

Templat prompt kustom dikelola di **Pengaturan → Preferensi terjemahan**; administrator mengelola templat domain di halaman yang sama. Model templat bersifat opsional: biarkan tidak tetap untuk mengikuti model terjemahan saat ini, atau pilih model untuk menetapkannya. Lihat [API dan konfigurasi model](docs/API.md).

### Gambar, PDF, dan OCR bersama

**Alat lainnya → Gambar** menerima JPG, PNG, dan WebP hingga 8 MiB, 12 megapiksel, dan 6000 px per sisi. **Dokumen → PDF** mengklasifikasikan halaman teks, pindaian, dan kosong secara lokal, mendukung koreksi dan terjemahan per paragraf, tampilan asli/dwibahasa/terjemahan, serta ekspor UTF-8, Markdown dwibahasa, atau cetak ke PDF. Lihat [panduan PDF](docs/PDF.md).

Gambar dan PDF berbagi satu penyedia aktif di **Pengaturan → Layanan OCR**:

| Penyedia | Koneksi |
| --- | --- |
| Google Cloud Vision | Kunci API |
| Baidu OCR | Kunci Bearer Baidu AI Cloud Qianfan (berbeda dari PaddleOCR sumber terbuka) |
| PaddleOCR | Endpoint kompatibel PaddleX untuk OCR yang dihosting Baidu/PaddlePaddle atau mandiri, kunci Bearer opsional |
| Tencent Cloud OCR | SecretId + SecretKey |
| Alibaba Cloud OCR | AccessKey ID + AccessKey Secret |
| TextIn | `x-ti-app-id` + `x-ti-secret-code` |
| Mathpix | `app_id` + `app_key` |
| Azure AI Vision | Endpoint sumber daya dan kunci langganan (Read API) |
| OCR.Space | Kunci API, Engine 3 |
| Mistral OCR | Kunci API, keluaran bergaya Markdown per halaman |
| Layanan mandiri | URL kompatibel OpenAI + ID model untuk LM Studio, Ollama, dan layanan serupa; kunci API opsional |

Strategi yang tersedia adalah hanya API OCR, API OCR dengan cadangan AI, dan API OCR dengan pemeriksaan silang AI. Tanpa API OCR, TransStack memakai model AI yang mendukung penglihatan gambar, lalu Tesseract lokal jika kedua jalur cloud tidak tersedia. Kunci server dienkripsi dan dapat diuji koneksinya; pengaturan Lokal tetap di IndexedDB browser.

### Ekstensi browser

Versi ekstensi adalah `0.7.7`, sama dengan server. Fiturnya meliputi terjemahan manual, terjemahan seleksi melalui menu konteks, pintasan, atau tombol per tab, pencarian istilah, simpan ke kosakata, terjemahan artikel dwibahasa, preferensi situs, dan akses tetap ke ruang kerja PDF situs. Mendukung Chrome, Edge, dan Firefox desktop:

```sh
npm run build:extension
```

Hasil berada di `dist-extensions/`. Lihat [catatan pengiriman toko](docs/STORE_SUBMISSION.md) dan [panduan ekstensi](docs/EXTENSION.md).

### Pratinjau lokal

Dengan Node.js 24:

```sh
npm ci
npm run build
npm run preview:local
```

Buka `http://localhost:8687/login` dengan `admin` / `password`. Pratinjau menggunakan SQLite di memori dan model tiruan. Untuk pengujian LAN, atur `TRANSLATOR_PREVIEW_LAN_IP` ke IPv4 LAN komputer sebelum memulai; gunakan pratinjau dengan kata sandi uji ini hanya di jaringan tepercaya.

<a id="docker"></a>
## Docker

Image mendukung Linux `amd64` dan `arm64` pada port `8687`. Rilis memperbarui tag versi dan `latest`:

- Server: `ghcr.io/atomic994/transstack:0.7.7`
- Personal: `ghcr.io/atomic994/transstack-local:0.7.7`

### Edisi personal

```sh
curl -fLO https://raw.githubusercontent.com/Atomic994/TransStack/main/docker-compose.local.yml
docker compose -f docker-compose.local.yml pull
docker compose -f docker-compose.local.yml up -d --wait
```

Buka `http://localhost:8687` dan atur endpoint yang dapat diakses browser, ID model, serta kunci sesi di **Pengaturan → Preferensi terjemahan**. `LOCAL_WEB_PORT`, `LOCAL_WEB_LISTEN`, dan `TRANSSTACK_LOCAL_VERSION` menimpa default Compose.

### Edisi server

Siapkan `.env` dan kunci utama di direktori kosong:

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

Nilai `.env` penting: `TRANSSTACK_VERSION=latest` (`0.7.7` untuk mematok versi), `PUBLIC_ORIGIN`, `WEB_LISTEN` / `WEB_PORT`, `PROVIDER_MASTER_KEY_PATH`, `ADMIN_USERNAME`, dan `ALLOWED_PRIVATE_UPSTREAMS` opsional.

Jalankan layanan dan baca kata sandi administrator sementara yang dibuat:

```sh
docker compose pull
docker compose up -d --wait
docker compose exec transstack npm --silent run admin:initial-password
```

Buka `http://localhost:8687`, masuk dengan `ADMIN_USERNAME`, lalu ubah kata sandi. Untuk menetapkan kata sandi awal, gunakan `compose.admin-password.yml`; [panduan penerapan](docs/DEPLOYMENT.md#docker-compose-与-sqlite) juga membahas Docker CLI dan proksi terbalik.

Gunakan HTTPS untuk akses publik atau LAN dan samakan `PUBLIC_ORIGIN` dengan URL browser. Saat meningkatkan versi, cadangkan SQLite dan kunci utama, pertahankan nama proyek, volume, dan kunci utama, perbarui versi, lalu jalankan `docker compose pull && docker compose up -d --wait`. Migrasi SQLite `0010`–`0017` berjalan saat mulai.

<a id="cloudflare-pages"></a>
## Cloudflare Pages (Personal, statis)

Cloudflare Pages hanya menghosting file statis. Layanan ini tidak memiliki `/api`, D1, login, akun, undangan, riwayat cloud, kuota, atau pemasangan ekstensi. Pengaturan model, riwayat, favorit, kosakata, dan glosarium tetap berada di browser saat ini.

1. Fork repositori ke akun GitHub Anda (atau gunakan repositori Git sendiri) dan buka dasbor Cloudflare.
2. Buka **Workers & Pages → Create → Pages → Connect to Git**, beri otorisasi GitHub, lalu pilih TransStack.
3. Masukkan nama proyek seperti `transstack` dan atur branch produksi ke `main`.
4. Gunakan preset framework `Vite`, atur **Build command** ke `npm run build:local`, **Build output directory** ke `dist-local`, dan biarkan **Root directory** kosong.
5. Tambahkan variabel lingkungan `NODE_VERSION=24.15.0`.
6. Klik **Save and Deploy**, tunggu build selesai, lalu buka `https://<project>.pages.dev`.
7. Push ke `main` akan diterapkan ulang secara otomatis; branch lain dan PR mendapat penerapan pratinjau. Setelah menambahkan domain kustom, gunakan domain HTTPS tetap agar penyimpanan browser tetap berada di satu origin.

Atau build secara lokal dan unggah dengan Wrangler:

```sh
npm ci
npm run build:local
npx wrangler pages deploy dist-local --project-name transstack
```

Jalankan `npx wrangler login` terlebih dahulu dan ganti `--project-name` dengan proyek Pages yang Anda buat.

<a id="cloudflare-workers-and-d1"></a>
## Cloudflare Worker + D1 (Edisi lengkap, dengan backend)

Ini satu-satunya jalur Cloudflare yang memiliki backend. Satu Worker melayani `dist/` dan `/api`; D1 menyimpan akun, undangan, riwayat, favorit, kosakata, glosarium, kuota, dan pengaturan, serta memungkinkan pemasangan ekstensi browser.

Konfigurasi ada di `wrangler.jsonc`, dengan nama Worker `transstack`:

1. Instal dan build: `npm ci && npm run build`.
2. Jalankan `npx wrangler login`. Untuk penerapan baru, buat D1 dengan `npx wrangler d1 create ai-web-translator`, salin `database_id` yang dikembalikan ke `wrangler.jsonc`, dan atur `vars.PUBLIC_ORIGIN` ke origin HTTPS sebenarnya.
3. Terapkan migrasi: `npx wrangler d1 migrations apply DB --remote`.
4. Atur rahasia: `npx wrangler secret put PROVIDER_MASTER_KEY` (32 byte acak dalam Base64URL) dan, untuk penyiapan awal, `npx wrangler secret put ADMIN_PASSWORD` (12–128 karakter). Hapus `ADMIN_PASSWORD` setelah masuk. `ADMIN_USERNAME` opsional dan defaultnya `admin`.
5. Jalankan `npx wrangler deploy --dry-run`, lalu `npm run deploy` (menerapkan migrasi D1 jarak jauh lalu menerapkan).
6. Masuk dan ubah kata sandi. Rencanakan dengan Workers Paid dan uji Argon2, SSE, CPU, serta memori.

Verifikasi lokal:

```sh
npm ci
npm run build
cp .dev.vars.example .dev.vars
npx wrangler d1 migrations apply DB --local
npm run dev:worker
```

Masukkan `PROVIDER_MASTER_KEY` uji, `ADMIN_PASSWORD`, dan `ADMIN_USERNAME` opsional ke `.dev.vars`, lalu buka `http://localhost:8787`.

### Sinkronisasi dengan GitHub

- **Cloudflare Workers Builds (direkomendasikan)**: buka Worker `transstack` → **Settings → Builds & Deployments → Connect Git** (atau **Workers & Pages → Create → Import a repository**), pilih repositori GitHub, branch produksi `main`, dan akar repositori. Atur Build command ke `npm run build`, Deploy command ke `npm run deploy`, dan tambahkan `NODE_VERSION=24.15.0`. Push ke `main` akan dibangun, menerapkan migrasi D1, dan diterapkan otomatis; beri token API build izin `Account → D1 → Edit`.
- **GitHub Actions**: tambahkan `CLOUDFLARE_API_TOKEN` dan `CLOUDFLARE_ACCOUNT_ID` di **Settings → Secrets and variables → Actions**. Jalankan alur kerja saat push ke `main` yang mengeksekusi `npm ci`, `npm run build`, `npx wrangler d1 migrations apply DB --remote`, dan `npx wrangler deploy`. Anda dapat memakai `cloudflare/wrangler-action@v3` dan membatasi token ke Workers serta D1 untuk akun ini.
- **Edisi Personal statis**: hubungkan repositori GitHub yang sama ke Cloudflare Pages; push ke `main` menjalankan `npm run build:local` dan menerbitkan `dist-local/`. Ini tidak membuat Worker atau backend D1.

<a id="vercel"></a>
## Vercel (Personal, statis)

Vercel hanya membangun edisi Personal statis. `vercel.json` di repositori menetapkan `npm ci`, `npm run build:local`, dan `dist-local`:

1. Impor `Atomic994/TransStack` di Vercel, pertahankan akar repositori, dan pilih Vite.
2. Konfirmasi Install Command `npm ci`, Build Command `npm run build:local`, dan Output Directory `dist-local`.
3. Terapkan dan buka URL HTTPS.
4. Atur endpoint model dan kunci sesi di **Pengaturan → Preferensi terjemahan**.

Setiap origin memiliki penyimpanan browser terpisah. Penerapan Vercel tidak memiliki `/api`, login, undangan, riwayat cloud, kuota, atau pemasangan ekstensi; gunakan Cloudflare Worker + D1 atau Docker Server untuk itu. Untuk menyambungkan backend eksternal, ikuti pengaturan rewrites Vercel di [panduan penerapan](docs/DEPLOYMENT.md#vercel).

<a id="github-pages"></a>
## GitHub Pages (Personal, statis)

GitHub Pages juga hanya menerbitkan frontend statis edisi Personal:

1. Atur **Settings → Pages → Source** ke **GitHub Actions**.
2. Jalankan **Actions → Deploy TransStack personal demo → Run workflow** di `main`.
3. Setelah `build` dan `deploy`, buka `https://<owner>.github.io/TransStack/`.

Gunakan hanya data sintetis pada demo publik. Alur kerja rilis Docker membangun citra Server (dengan backend) dan citra Personal, tetapi GitHub Pages sendiri tidak menjalankan backend. Gunakan Cloudflare Worker + D1 atau Docker Server untuk akun, kuota, atau ekstensi. Lihat [penerapan GitHub Pages](docs/DEPLOYMENT.md#github-pages).

## Referensi dan lisensi

Fungsionalitas merujuk pada [poixeai/translate](https://github.com/poixeai/translate) dan [NextAI Translator](https://github.com/nextai-translator/nextai-translator). TransStack dirilis di bawah [Lisensi MIT](LICENSE).
