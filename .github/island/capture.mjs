// Records the contribution island on the portfolio as small looping GIFs (dark and light).
// Needs Chrome or Edge: set CHROME_PATH if it is not at /usr/bin/google-chrome.
import fs from "node:fs";
import puppeteer from "puppeteer-core";
import gifenc from "gifenc";
const { GIFEncoder, quantize, applyPalette } = gifenc;

const SITE = process.env.SITE_URL || "https://abdullahshafiq.vercel.app/";
const OUT = process.env.OUT_DIR || "dist";
const CHROME = process.env.CHROME_PATH || "/usr/bin/google-chrome";
const FRAMES = 44;
const GAP = 140; // ms between frames
const THEMES = ["dark", "light"];
const CANVAS = 'canvas[aria-label^="Contribution calendar"]';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function record(browser, theme) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 1 });
  await page.evaluateOnNewDocument((value) => localStorage.setItem("theme", value), theme);
  await page.goto(SITE, { waitUntil: "networkidle2", timeout: 90_000 });
  await page.waitForSelector(CANVAS, { timeout: 60_000 });
  await page.$eval(CANVAS, (el) => el.scrollIntoView({ block: "center" }));
  await sleep(7000); // let the buildings rise

  const frames = [];
  for (let i = 0; i < FRAMES; i++) {
    const started = Date.now();
    const shot = await page.$eval(CANVAS, (canvas) => {
      const { width, height } = canvas;
      const data = canvas.getContext("2d").getImageData(0, 0, width, height).data;
      let text = "";
      for (let at = 0; at < data.length; at += 0x8000) text += String.fromCharCode.apply(null, data.subarray(at, at + 0x8000));
      return { width, height, base64: btoa(text) };
    });
    frames.push({ width: shot.width, height: shot.height, data: new Uint8ClampedArray(Buffer.from(shot.base64, "base64")) });
    await sleep(Math.max(0, GAP - (Date.now() - started)));
  }
  await page.close();
  return frames;
}

function encode(frames) {
  const { width, height } = frames[0];
  // a recording of a blank or frozen page is worse than the last good one
  const first = frames[0].data;
  const last = frames[frames.length - 1].data;
  let changed = 0;
  const colours = new Set();
  for (let i = 0; i < first.length; i += 4) {
    if (first[i] !== last[i] || first[i + 1] !== last[i + 1] || first[i + 2] !== last[i + 2]) changed++;
    if (colours.size < 200 && i % 64 === 0) colours.add((first[i] << 16) | (first[i + 1] << 8) | first[i + 2]);
  }
  if (colours.size < 40) throw new Error(`the page looks blank (${colours.size} colours)`);
  if (changed < 200) throw new Error(`the page looks frozen (${changed} pixels changed)`);

  const sample = new Uint8ClampedArray(width * height * 4 * 4);
  [0, 14, 28, 42].forEach((f, k) => sample.set(frames[f].data, k * width * height * 4));
  const palette = quantize(sample, 255, { format: "rgb444" });

  const gif = GIFEncoder();
  let previous = null;
  for (const frame of frames) {
    const index = applyPalette(frame.data, palette, "rgb444");
    if (!previous) gif.writeFrame(index, width, height, { palette, delay: GAP });
    else {
      // pixels that did not change stay transparent, which keeps the file small
      const diff = new Uint8Array(index.length);
      for (let i = 0; i < index.length; i++) diff[i] = index[i] === previous[i] ? 255 : index[i];
      gif.writeFrame(diff, width, height, { palette, delay: GAP, transparent: true, transparentIndex: 255, dispose: 1 });
    }
    previous = index;
  }
  gif.finish();
  return Buffer.from(gif.bytes());
}

fs.mkdirSync(OUT, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: "new",
  args: ["--no-sandbox", "--disable-gpu", "--hide-scrollbars"],
});
let failed = false;
try {
  for (const theme of THEMES) {
    try {
      const gif = encode(await record(browser, theme));
      fs.writeFileSync(`${OUT}/island-${theme}.gif`, gif);
      console.log(`island-${theme}.gif ${(gif.length / 1024).toFixed(0)} KB`);
    } catch (error) {
      failed = true;
      console.error(`island-${theme}.gif failed: ${error.message}`);
    }
  }
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
