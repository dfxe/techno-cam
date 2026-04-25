import { chromium, devices } from "playwright";

const url = process.env.URL || "http://localhost:3000/";
const browser = await chromium.launch();

async function shot(deviceName, opts, file) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push("console: " + msg.text());
  });
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  const diag = await page.evaluate(() => (window.__diag ? window.__diag() : "no __diag"));
  console.log(`${deviceName} diag:`, JSON.stringify(diag));
  await page.screenshot({ path: file, fullPage: false });
  console.log(`${deviceName}: saved ${file} | errors: ${errors.length}`);
  errors.forEach((e) => console.log("  -", e));
  await ctx.close();
}

await shot("iphone-13", { ...devices["iPhone 13"] }, "/tmp/check-mobile.png");
await shot("desktop", { viewport: { width: 1280, height: 800 } }, "/tmp/check-desktop.png");

await browser.close();
