import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { buildSync } from "esbuild";
import { chromium } from "playwright";

const base = process.argv[2] ?? "071edf9f4e386907605210a74c5229f264a1a692";
const files = ["shared/textLayout.ts", "src/features/translate/services/translationMemory.ts"];
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  console.log("Chromium", browser.version(), "baseline", base);
  for (const [i, path] of files.entries()) {
    for (const version of ["old", "current"]) {
      const contents = version === "old"
        ? execFileSync("git", ["show", base + ":" + path], { encoding: "utf8" })
        : readFileSync(path, "utf8");
      const bundle = buildSync({
        stdin: { contents, loader: "ts", resolveDir: path.slice(0, path.lastIndexOf("/")) },
        bundle: true, format: "iife", globalName: version, write: false, minify: true,
      });
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
    }
    const rows = await page.evaluate(index => {
      const fn = index ? "contentKey" : "parseTextLayout";
      const cases = index
        ? [["short", "First line.\nSecond line.", 5000], ["many lines", "中英\n".repeat(3333), 3]]
        : [["normal", "  A short line of text.  \r\n".repeat(350), 100],
          ["padded column", "A" + " ".repeat(9998) + "B", 2]];
      return cases.map(([name, input, count]) => {
        const run = (api, n) => {
          const start = performance.now();
          for (let i = 0; i < n; i++) window.sampleResult = api[fn](input);
          return (performance.now() - start) / n;
        };
        if (JSON.stringify(window.old[fn](input)) !== JSON.stringify(window.current[fn](input))) throw Error("Output differs");
        const times = { old: [], current: [] };
        for (const key of Object.keys(times)) run(window[key], count);
        for (let i = 0; i < 9; i++) {
          for (const key of i % 2 ? ["current", "old"] : ["old", "current"]) {
            const n = key === "current" && name === "padded column" ? 1000 : name === "many lines" && key === "current" ? 50 : count;
            times[key].push(run(window[key], n));
          }
        }
        const [before, after] = Object.values(times).map(a => a.sort((a,b) => a-b)[4]);
        return { fn, name, length: input.length, beforeMs: before, afterMs: after, speedup: before / after };
      });
    }, i);
    console.table(rows);
  }
} finally { await browser.close(); }
