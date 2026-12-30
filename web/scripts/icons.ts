// Renders the app icons from SVG with Chromium: npx tsx scripts/icons.ts
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

const dir = resolve(import.meta.dirname, '..');
const icons = [
  { svg: 'public/icon.svg', out: 'public/icon-192.png', size: 192 },
  { svg: 'public/icon.svg', out: 'public/icon-512.png', size: 512 },
  // Full-bleed with the sheet inside the safe zone: Android crops it to its own shape.
  { svg: 'scripts/icon-maskable.svg', out: 'public/icon-maskable-512.png', size: 512 },
  { svg: 'scripts/icon-maskable.svg', out: 'public/apple-touch-icon.png', size: 180 },
];

const browser = await chromium.launch();
for (const { svg, out, size } of icons) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  const markup = readFileSync(resolve(dir, svg), 'utf8');
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${markup}`);
  await page.screenshot({ path: resolve(dir, out), omitBackground: true });
  await page.close();
}
await browser.close();
