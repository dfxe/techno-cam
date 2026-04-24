import { chromium, devices } from "playwright";

const url = "http://localhost:3000/";
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await ctx.newPage();

page.on("pageerror", (e) => console.log("pageerror:", String(e)));

await page.goto(url, { waitUntil: "networkidle" });
await page.waitForTimeout(1500);

const shutterScreenPos = await page.evaluate(() => {
  const mesh = window.__getControls().find((m) => m.userData.group?.userData.type === "shutter");
  return mesh ? window.__projectToScreen(mesh) : null;
});
console.log("shutter screen pos:", shutterScreenPos);

if (shutterScreenPos) {
  await page.mouse.click(shutterScreenPos.x, shutterScreenPos.y);
  await page.waitForTimeout(400);
  const after = await page.evaluate(() => ({
    playing: window.__isPlaying(),
    playClass: document.getElementById("play").classList.contains("playing"),
  }));
  console.log("after shutter click:", after);
}

// click a step button
const stepScreenPos = await page.evaluate(() => {
  const steps = window.__getControls().filter((m) => m.userData.type === "step" && m.userData.track === "kick" && m.userData.idx === 3);
  return steps[0] ? window.__projectToScreen(steps[0]) : null;
});
console.log("step[kick,3] pos:", stepScreenPos);

if (stepScreenPos) {
  const before = await page.evaluate(() => window.__getControls().find((m) => m.userData.type === "step" && m.userData.track === "kick" && m.userData.idx === 3).userData.on);
  await page.mouse.click(stepScreenPos.x, stepScreenPos.y);
  await page.waitForTimeout(200);
  const after = await page.evaluate(() => window.__getControls().find((m) => m.userData.type === "step" && m.userData.track === "kick" && m.userData.idx === 3).userData.on);
  console.log(`step click: before=${before} after=${after}`);
}

await page.screenshot({ path: "/tmp/check-clicks.png" });

await browser.close();
