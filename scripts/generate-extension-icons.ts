import { mkdir, readFile, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";

const root = new URL("../", import.meta.url);
const output = new URL("extension/icons/", root);
const svg = (await readFile(new URL("extension/icon-source.svg", root), "utf8")).trim();
const icons = [
  { file: "icon-16.png", size: 16, artwork: 16 },
  { file: "icon-32.png", size: 32, artwork: 32 },
  { file: "icon-48.png", size: 48, artwork: 48 },
  { file: "icon-64.png", size: 64, artwork: 64 },
  { file: "icon-128.png", size: 128, artwork: 96 },
  { file: "icon-300.png", size: 300, artwork: 264 },
];

await mkdir(output, { recursive: true });
await writeFile(new URL("icon.svg", output), `${svg}\n`);

const browser = await chromium.launch();
try {
  for (const icon of icons) {
    const page = await browser.newPage({
      viewport: { width: icon.size, height: icon.size },
      deviceScaleFactor: 1,
    });
    const inset = (icon.size - icon.artwork) / 2;
    await page.setContent(`<!doctype html><style>
      html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: transparent; }
      svg { display: block; width: ${icon.artwork}px; height: ${icon.artwork}px; margin: ${inset}px; }
    </style>${svg}`);
    await writeFile(new URL(icon.file, output), await page.screenshot({ omitBackground: true, type: "png" }));
    await page.close();
  }
} finally {
  await browser.close();
}

console.log(`Generated ${icons.length} extension icons in extension/icons/`);
