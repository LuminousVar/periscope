// Headless boot smoke test: serve dist/, open the page with ?selftest=1 in Chromium, and wait
// for guest-selftest's summary line on the terminal.
//   bun run web/smoke.ts [--dir dist] [--timeout-min 50] [--out smoke-report]
// Exit codes: 0 selftest finished with no FAIL, 1 selftest finished with FAILs,
//             2 no summary before the timeout, 3 page error (boot failed, or a crashed
//             QEMU thread followed by 3 minutes of terminal silence).
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";

const args = process.argv.slice(2);
const opt = (name: string, def: string) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const dir = resolve(opt("--dir", resolve(import.meta.dir, "../dist")));
const timeoutMin = Number(opt("--timeout-min", "50"));
const outDir = resolve(opt("--out", "smoke-report"));
const port = 18080 + Math.floor(Math.random() * 1000);
mkdirSync(outDir, { recursive: true });

const server = Bun.spawn(["bun", "run", join(import.meta.dir, "serve.ts"), "--dir", dir, "--port", String(port)], {
  stdout: "inherit",
  stderr: "inherit",
});
await Bun.sleep(1000);

const t0 = Date.now();
const elapsed = () => `${Math.round((Date.now() - t0) / 1000)}s`;
const marks: Record<string, string> = {};
const consoleLog: string[] = [];
let code = 2;

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  let pageErrors = 0;
  page.on("console", (m) => consoleLog.push(`[${elapsed()}] ${m.type()}: ${m.text()}`));
  page.on("pageerror", (e) => {
    pageErrors++;
    consoleLog.push(`[${elapsed()}] pageerror: ${e.stack ?? e.message}`);
    console.log(`[${elapsed()}] pageerror: ${e.message}`);
  });
  await page.goto(`http://127.0.0.1:${port}/?selftest=1`);

  const deadline = t0 + timeoutMin * 60_000;
  let printed = 0;
  let text = "";
  let lastChange = Date.now();
  while (Date.now() < deadline) {
    await Bun.sleep(5000);
    // A crashed QEMU thread leaves the page up but the guest silent; do not wait out the timeout.
    if (pageErrors > 0 && Date.now() - lastChange > 180_000) {
      console.log(`[${elapsed()}] page error and no terminal output for 3 minutes; giving up`);
      code = 3;
      break;
    }
    // VM state from the page (window.periscope.vm), or from the boot card if the page stopped early.
    const st: { phase: string; text: string } = await page.evaluate(() => {
      const v = (window as any).periscope?.vm?.status;
      if (v) return { phase: v.phase, text: v.text };
      return {
        phase: document.querySelector(".boot")?.getAttribute("data-phase") ?? "",
        text: document.querySelector(".boot-text")?.textContent ?? "",
      };
    });
    if (st.phase === "error") {
      console.log(`[${elapsed()}] page: ${st.text}`);
      code = 3;
      break;
    }
    if (!marks.resumed && (st.phase === "session" || st.phase === "running")) marks.resumed = elapsed();
    if (!marks.shellReady && st.phase === "running") marks.shellReady = elapsed();
    text = await page.evaluate(() => (window as any).periscope?.dump() ?? "");
    const lines = text.split("\n").filter((l) => l.trim() !== "");
    for (const l of lines.slice(printed)) console.log(`[${elapsed()}] | ${l}`);
    if (lines.length > printed) lastChange = Date.now();
    printed = Math.max(printed, lines.length);
    if (!marks.firstOutput && lines.length > 0) marks.firstOutput = elapsed();
    if (!marks.selftestStart && text.includes("== guest-selftest")) marks.selftestStart = elapsed();
    const done = /SELFTEST DONE pass=(\d+) fail=(\d+) seconds=(\d+)/.exec(text);
    if (done) {
      marks.selftestDone = elapsed();
      code = Number(done[2]) === 0 ? 0 : 1;
      // Typing round trip: input -> guest tty -> bash -> echo -> rendered. Median of 5.
      await Bun.sleep(3000);
      const lat: number[] = [];
      for (let i = 0; i < 5; i++) {
        const tok = `rtt${i}x${Math.random().toString(36).slice(2, 7)}`;
        const s0 = Date.now();
        await page.evaluate((t) => (window as any).periscope.term.input(`echo ${t}\r`, true), tok);
        for (let j = 0; j < 600; j++) {
          const txt: string = await page.evaluate(() => (window as any).periscope.dump());
          if (txt.split("\n").some((l) => l.trim() === tok)) break;
          await Bun.sleep(20);
        }
        lat.push(Date.now() - s0);
      }
      marks.echoMedianMs = String(lat.sort((x, y) => x - y)[2]);
      break;
    }
  }
  await page.screenshot({ path: join(outDir, "page.png"), fullPage: true }).catch(() => {});
  writeFileSync(join(outDir, "terminal.txt"), text);
} finally {
  writeFileSync(join(outDir, "browser-console.txt"), consoleLog.join("\n"));
  writeFileSync(join(outDir, "timings.json"), JSON.stringify({ ...marks, exitCode: code }, null, 2));
  await browser.close();
  server.kill();
}

console.log(`smoke test: exit ${code}, timings ${JSON.stringify(marks)}`);
process.exit(code);
