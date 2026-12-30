// End-to-end check of the built app in emulated phones: pick the raw test
// photos, convert, and check the downloaded PDF.
// Usage: npm run build && npm run e2e [-- chromium webkit]
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { chromium, devices, webkit, type BrowserType } from 'playwright';
import { preview } from 'vite';

const root = resolve(import.meta.dirname, '..');
const out = join(root, 'test/.cache');
const photos = [1, 2, 3].map((n) => resolve(root, `../testdata/hanon/hanon_raw_${n}.jpg`));
const browsers: Record<string, { type: BrowserType; device: string }> = {
  chromium: { type: chromium, device: 'Pixel 7' },
  webkit: { type: webkit, device: 'iPhone 13' },
};

const server = await preview({ root, logLevel: 'silent', preview: { port: 0 } });
const url = server.resolvedUrls!.local[0];
mkdirSync(out, { recursive: true });
let failed = false;

for (const name of process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(browsers)) {
  const { type, device } = browsers[name];
  const browser = await type.launch().catch((err: Error) => {
    console.log(`${name}: cannot launch (${err.message.split('\n')[0]})`);
    failed = true;
  });
  if (!browser) continue;
  try {
    const context = await browser.newContext({ ...devices[device], acceptDownloads: true });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => msg.type() === 'error' && errors.push(msg.text()));

    await page.goto(url);
    await page.setInputFiles('#gallery', photos);
    await page.locator('.page img').nth(photos.length - 1).waitFor();
    await page.screenshot({ path: join(out, `e2e-${name}-pages.png`) });

    // Pages are saved on the device and survive a reload.
    await page.reload();
    await page.locator('.page img').nth(photos.length - 1).waitFor();
    const afterReload = await page.locator('.page').count();

    // Measure the longest stall of the main thread while converting.
    // As a string: tsx would otherwise add helpers the page does not have.
    await page.evaluate(`{
      window.maxStall = 0;
      let last = performance.now();
      const tick = () => {
        const now = performance.now();
        window.maxStall = Math.max(window.maxStall, now - last);
        last = now;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }`);

    const start = Date.now();
    const downloading = page.waitForEvent('download', { timeout: 180_000 });
    await page.click('#convert');
    const download = await downloading;
    const seconds = (Date.now() - start) / 1000;
    const pdfPath = join(out, `e2e-${name}.pdf`);
    await download.saveAs(pdfPath);
    // Before the screenshot: taking one pauses drawing in WebKit.
    const maxStall = await page.evaluate(() => (window as unknown as { maxStall: number }).maxStall);
    await page.screenshot({ path: join(out, `e2e-${name}-done.png`) });

    // Deleting a page is saved too.
    await page.click('.page .remove >> nth=1');
    await page.reload();
    await page.locator('.page img').nth(photos.length - 2).waitFor();
    const afterDelete = await page.locator('.page').count();

    const pdf = await PDFDocument.load(await import('node:fs').then((fs) => fs.readFileSync(pdfPath)));
    const sizes = pdf.getPages().map((p) => `${p.getWidth().toFixed(0)}x${p.getHeight().toFixed(0)}`);
    const ok =
      pdf.getPageCount() === photos.length &&
      sizes.every((s) => s === '595x842') &&
      afterReload === photos.length &&
      afterDelete === photos.length - 1 &&
      !errors.length;
    failed ||= !ok;
    console.log(
      `${name}: ${ok ? 'OK' : 'FAILED'} – ${pdf.getPageCount()} pages ${sizes.join(' ')}, ` +
        `converted in ${seconds.toFixed(1)} s, longest UI stall ${maxStall.toFixed(0)} ms, ` +
        `pages after reload ${afterReload}, after delete+reload ${afterDelete}` +
        (errors.length ? `\n  errors: ${errors.join('\n  ')}` : ''),
    );
  } finally {
    await browser.close();
  }
}

await server.close();
process.exit(failed ? 1 : 0);
