#!/usr/bin/env node
// tilecheck: does a phone run out of GPU memory and drop the page's tiles mid-scroll?
//
// Android Chrome keeps only so much of a page drawn. Past that budget it skips tiles, which show
// as rectangles and strips blinking out mid-scroll. No DOM or style check sees a dropped tile, so
// this one compares pixels.
//
//   node tools/tilecheck.mjs [--site=DIR | --url=URL] [--mb=24] [--out=DIR]
//
// How: the page is opened twice in real Chrome on the GPU at a phone's size (412x915 at 2.625),
// once with --force-gpu-mem-available-mb=MB and once without, with time, the film and the
// page's own animations frozen at the same instant. Both are stepped down the first 40% of the
// journey. Any 16 px block that differs between the two at the same scroll point is a tile the
// capped Chrome did not draw. Exit 1 on any. The 24 MB default is low enough to expose
// over-heavy layers that 64 MB hides.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePNG } from './lib/png.mjs';
import { loadPlaywright, serve } from './lib/serve.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const MB = +arg('mb', 24), OUT = arg('out', '');

const pw = await loadPlaywright();
if (!pw) { console.error('tilecheck: playwright is not installed (set PLAYWRIGHT_DIR)'); process.exit(2); }

const freeze = () => {
  const T = 5000; performance.now = () => T;
  const raf = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = (cb) => raf(() => cb(T));
};
async function shots(url, extra) {
  const b = await pw.chromium.launch({ channel: 'chrome', headless: true,
    args: ['--use-angle=metal', '--enable-gpu-rasterization', '--ignore-gpu-blocklist', ...extra] });
  try {
    const ctx = await b.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true });
    await ctx.addInitScript(freeze);
    const p = await ctx.newPage();
    await p.goto(url); await p.waitForTimeout(3000);
    await p.evaluate(() => {
      const v = document.querySelector('[data-demo]'); if (v) { v.pause(); v.currentTime = 3; }
      for (const a of document.getAnimations()) if (a.timeline === document.timeline) { a.pause(); a.currentTime = 5000; }
    });
    await p.waitForTimeout(800);
    const H = await p.evaluate(() => document.querySelector('.journey').offsetHeight);
    const out = [];
    for (let i = 0; i <= 20; i++) {
      await p.evaluate((y) => scrollTo(0, y), Math.round(H * i * 0.02)); await p.waitForTimeout(350);
      out.push(await p.screenshot({ type: 'png', scale: 'css' }));
    }
    return out;
  } finally { await b.close(); }
}

const site = arg('site', join(HERE, '../site'));
const served = arg('url') ? null : await serve(site);
const url = arg('url', served?.url);
try {
  const capped = await shots(url, [`--force-gpu-mem-available-mb=${MB}`]);
  const free = await shots(url, []);
  let total = 0; const rows = [];
  for (let i = 0; i < capped.length; i++) {
    const a = decodePNG(capped[i]), c = decodePNG(free[i]), n = a.channels;
    let bad = 0;
    for (let by = 0; by + 16 <= a.height; by += 16) for (let bx = 0; bx + 16 <= a.width; bx += 16) {
      let d = 0;
      for (let y = by; y < by + 16; y++) for (let x = bx; x < bx + 16; x++) {
        const k = (y * a.width + x) * n;
        d += Math.abs(a.data[k] - c.data[k]) + Math.abs(a.data[k + 1] - c.data[k + 1]) + Math.abs(a.data[k + 2] - c.data[k + 2]);
      }
      if (d / 256 > 24) bad++;
    }
    total += bad; rows.push(`${i * 2}%:${bad}`);
    if (bad && OUT) { mkdirSync(OUT, { recursive: true }); writeFileSync(join(OUT, `capped-${i * 2}.png`), capped[i]); writeFileSync(join(OUT, `free-${i * 2}.png`), free[i]); }
  }
  console.log(`tilecheck ${MB} MB: ${total} dropped blocks  ${rows.join(' ')}`);
  process.exitCode = total ? 1 : 0;
} finally { served?.server.close(); }
