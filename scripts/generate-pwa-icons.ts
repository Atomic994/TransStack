import { mkdir, readFile, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";

const publicRoot = new URL("../public/", import.meta.url);
const source = await readFile(new URL("favicon-classic.svg", publicRoot), "utf8");
const glyph = source.match(/<g[\s\S]*<\/g>/)?.[0];
if (!glyph) throw new Error("favicon-classic.svg does not contain the expected brand glyph");
const brandGlyph = glyph;

const icons = [
  { file: "icon-192.png", size: 192, scale: 0.82 },
  { file: "icon-512.png", size: 512, scale: 0.82 },
  { file: "icon-maskable-192.png", size: 192, scale: 0.70 },
  { file: "icon-maskable-512.png", size: 512, scale: 0.70 },
];

function iconMarkup(size: number, scale: number) {
  const scaledGlyph = brandGlyph.replace("<g ", `<g transform="translate(64 64) scale(${scale}) translate(-64 -64)" `);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 128 128">
    <rect width="128" height="128" fill="#0842a0"/>
    ${scaledGlyph}
  </svg>`;
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  await mkdir(new URL("icons/", publicRoot), { recursive: true });
  for (const icon of icons) {
    await page.setViewportSize({ width: icon.size, height: icon.size });
    await page.setContent(`<style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#0842a0}svg{display:block;width:100%;height:100%}</style>${iconMarkup(icon.size, icon.scale)}`);
    await writeFile(new URL(`icons/${icon.file}`, publicRoot), await page.screenshot({ type: "png" }));
  }
} finally {
  await browser.close();
}
