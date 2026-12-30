// End-to-end check of the built app in emulated phones: add the raw test
// photos, reorder, preview with the sliders, convert, and check the PDF and
// what is saved across reloads.
// Usage: npm run build && npm run e2e [-- chromium webkit firefox]
// E2E_URL=https://cleanpage.pages.dev npm run e2e checks the live site instead.
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { chromium, devices, firefox, webkit, type BrowserType, type Page } from 'playwright';
import { preview } from 'vite';

const root = resolve(import.meta.dirname, '..');
const out = join(root, 'test/.cache');
// Three pages (the first photo twice) so that reordering and deleting can be checked.
const photos = ['hanon_1', 'hanon_2', 'hanon_1'].map((n) => resolve(root, `../testdata/${n}.jpg`));
const browsers: Record<string, { type: BrowserType; device: string }> = {
  chromium: { type: chromium, device: 'Pixel 7' },
  webkit: { type: webkit, device: 'iPhone 13' },
  // Desktop Gecko: Playwright's Firefox cannot emulate mobile, so a phone-sized window.
  firefox: { type: firefox, device: 'Desktop Firefox' },
};

// Page scripts are passed as strings: tsx would otherwise add helpers the page does not have.
const START_STALL_METER = `{
  window.maxStall = 0;
  let last = performance.now();
  const tick = () => {
    const now = performance.now();
    window.maxStall = Math.max(window.maxStall, now - last);
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}`;
const CANVAS_MEAN = `(() => {
  const c = document.getElementById('preview-canvas');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += d[i];
  return sum / (d.length / 4);
})()`;
// The test browsers have no share sheet: record what would be shared.
const STUB_SHARE = `{
  window.shared = [];
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: (data) => !!data?.files?.length });
  Object.defineProperty(navigator, 'share', { configurable: true, value: async (data) => {
    const f = data.files[0];
    window.shared.push({ name: f.name, type: f.type, size: f.size });
  } });
}`;
const setSlider = (id: string, value: number) => `{
  const s = document.getElementById('${id}');
  s.value = '${value}';
  s.dispatchEvent(new Event('input', { bubbles: true }));
  s.dispatchEvent(new Event('change', { bubbles: true }));
}`;

/**
 * Hold a page and drag it onto another, the way a finger does. Chromium gets
 * real touch input; WebKit only allows touch-type pointer events from a script.
 */
async function touchDrag(page: Page, browser: string, from: number, to: number): Promise<void> {
  const box = async (i: number) => (await page.locator('.page').nth(i).boundingBox())!;
  const [a, b] = [await box(from), await box(to)];
  const start = { x: a.x + a.width / 2, y: a.y + a.height / 2 };
  const end = { x: b.x + b.width / 2, y: b.y + b.height / 3 };
  const steps = 15;
  const at = (i: number) => ({ x: start.x + ((end.x - start.x) * i) / steps, y: start.y + ((end.y - start.y) * i) / steps });
  if (browser === 'chromium') {
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', p?: { x: number; y: number }) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [p] : [] });
    await touch('touchStart', start);
    await page.waitForTimeout(400); // hold longer than the drag delay
    for (let i = 1; i <= steps; i++) {
      await touch('touchMove', at(i));
      await page.waitForTimeout(30);
    }
    await touch('touchEnd');
  } else {
    const fire = (type: string, p: { x: number; y: number }) =>
      page.evaluate(`{
        const x = ${p.x}, y = ${p.y};
        (document.elementFromPoint(x, y) || document.body).dispatchEvent(new PointerEvent('${type}', {
          bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true,
          clientX: x, clientY: y, button: 0, buttons: ${type === 'pointerup' ? 0 : 1} }));
      }`);
    await fire('pointerdown', start);
    await page.waitForTimeout(400);
    for (let i = 1; i <= steps; i++) {
      await fire('pointermove', at(i));
      await page.waitForTimeout(30);
    }
    await fire('pointerup', end);
  }
  await page.waitForTimeout(300); // drop animation
}

const order = (page: Page) => page.$$eval('.page', (items) => items.map((li) => (li as HTMLElement).dataset.id!));
const thumbsReady = (page: Page, n: number) => page.locator('.page img').nth(n - 1).waitFor();

const server = process.env.E2E_URL ? null : await preview({ root, logLevel: 'silent', preview: { port: 0 } });
const url = process.env.E2E_URL ?? server!.resolvedUrls!.local[0];
mkdirSync(out, { recursive: true });
let failed = false;

for (const name of process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(browsers)) {
  const { type, device } = browsers[name];
  const browser = await type.launch().catch((err: Error) => {
    console.log(`${name}: cannot launch (${err.message.split('\n')[0]})`);
    failed = true;
  });
  if (!browser) continue;
  const results: string[] = [];
  const check = (label: string, ok: boolean, detail = '') => {
    results.push(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? ` (${detail})` : ''}`);
    failed ||= !ok;
  };
  try {
    const phoneSized = name === 'firefox' ? { viewport: { width: 412, height: 839 } } : {};
    const context = await browser.newContext({ ...devices[device], ...phoneSized, acceptDownloads: true });
    await context.addInitScript(STUB_SHARE);
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => msg.type() === 'error' && errors.push(msg.text()));

    await page.goto(url);

    // Installable: manifest with icons, and a service worker in control.
    const manifest = await (await page.request.get(new URL('/manifest.webmanifest', url).href)).json();
    const icons = await Promise.all(
      manifest.icons.map(async (icon: { src: string }) => (await page.request.get(new URL(icon.src, url).href)).ok()),
    );
    check('manifest and icons', manifest.display === 'standalone' && icons.length === 3 && icons.every(Boolean));
    // The service worker installs on the first visit and controls the page
    // from the next load on (the reloads below), which the offline check needs.
    const swReady = await page.evaluate('navigator.serviceWorker.ready.then(() => true)');
    check('service worker installed', swReady === true);

    await page.setInputFiles('#gallery', photos);
    await thumbsReady(page, photos.length);
    const added = await order(page);

    // Holding a thumbnail must not open the browser's image menu.
    const menuBlocked = await page.evaluate(`!document.querySelector('.page img').dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
    check('no image menu on hold', menuBlocked === true);

    // Reorder: drag the last page onto the first.
    await touchDrag(page, name, 2, 0);
    const moved = await order(page);
    check('drag to reorder', moved.join() === [added[2], added[0], added[1]].join(), moved.map((id) => added.indexOf(id) + 1).join(','));

    // Preview of the (new) first page, then darker notes with the slider.
    let start = Date.now();
    await page.click('.page >> nth=0 >> img');
    await page.locator('#preview-canvas').waitFor();
    const firstPreview = Date.now() - start;
    const before = (await page.evaluate(CANVAS_MEAN)) as number;
    start = Date.now();
    await page.evaluate(setSlider('level-black', 65));
    await page.waitForFunction(`${CANVAS_MEAN} < ${before - 0.5}`, undefined, { timeout: 10_000 });
    const sliderUpdate = Date.now() - start;
    const after = (await page.evaluate(CANVAS_MEAN)) as number;
    check(
      'preview and slider',
      after < before,
      `first preview ${firstPreview} ms, slider update ${sliderUpdate} ms, mean ${before.toFixed(1)} -> ${after.toFixed(1)}`,
    );
    await page.screenshot({ path: join(out, `e2e-${name}-preview.png`) });
    await page.click('#preview-close');
    await page.locator('#preview').waitFor({ state: 'hidden' });
    const adjusted = await page.locator('.page >> nth=0 >> .adjusted').count();
    check('back closes preview, page marked adjusted', adjusted === 1);

    // Order and levels survive a reload.
    await page.reload();
    await thumbsReady(page, photos.length);
    const reloaded = await order(page);
    const adjustedAfterReload = await page.locator('.page .adjusted').count();
    check('order and adjustment kept after reload', reloaded.join() === moved.join() && adjustedAfterReload === 1);
    await page.screenshot({ path: join(out, `e2e-${name}-pages.png`) });

    // Convert, watching for main-thread stalls.
    await page.evaluate(START_STALL_METER);
    start = Date.now();
    await page.click('#convert');
    await page.locator('#share').waitFor({ timeout: 180_000 });
    const seconds = (Date.now() - start) / 1000;
    // Before any screenshot: taking one pauses drawing in WebKit.
    const maxStall = (await page.evaluate('window.maxStall')) as number;

    // Share hands the PDF to the share sheet; Download still works.
    await page.click('#share');
    const shared = (await page.evaluate('window.shared')) as { name: string; type: string; size: number }[];
    check(
      'share PDF',
      shared.length === 1 && shared[0].type === 'application/pdf' && shared[0].size > 100_000,
      shared[0] && `${shared[0].name}, ${(shared[0].size / 1e6).toFixed(1)} MB`,
    );
    // Download points at a real address served from the app's cache, so other
    // windows (Firefox for Android home-screen apps) can open it too.
    const served = (await page.evaluate(`(async () => {
      const href = document.getElementById('download').getAttribute('href');
      const r = await fetch(href);
      return { href, type: r.headers.get('content-type'), disposition: r.headers.get('content-disposition'),
               size: (await r.arrayBuffer()).byteLength };
    })()`)) as { href: string; type: string; disposition: string; size: number };
    // Firefox: a real address from the cache. Others fetch downloads past the
    // service worker, so they keep a blob: address.
    check(
      name === 'firefox' ? 'download served from cache' : 'download from blob: address',
      name === 'firefox'
        ? served.href.startsWith('/downloads/') && served.type === 'application/pdf' &&
            served.disposition.startsWith('attachment') && served.size === shared[0]?.size
        : served.href.startsWith('blob:') && served.size === shared[0]?.size,
      served.href.slice(0, 60),
    );
    const downloading = page.waitForEvent('download');
    await page.click('#download');
    const download = await downloading;
    const pdfPath = join(out, `e2e-${name}.pdf`);
    await download.saveAs(pdfPath);
    const pdf = await PDFDocument.load(readFileSync(pdfPath));
    const sizes = pdf.getPages().map((p) => `${p.getWidth().toFixed(0)}x${p.getHeight().toFixed(0)}`);
    check(
      'convert to A4 PDF',
      pdf.getPageCount() === photos.length && sizes.every((s) => s === '595x842'),
      `${pdf.getPageCount()} pages in ${seconds.toFixed(1)} s, longest UI stall ${maxStall.toFixed(0)} ms`,
    );
    await page.screenshot({ path: join(out, `e2e-${name}-done.png`) });

    // Deleting a page is saved too.
    await page.click('.page .remove >> nth=1');
    await page.reload();
    await thumbsReady(page, photos.length - 1);
    const remaining = await order(page);
    check('delete kept after reload', remaining.join() === [moved[0], moved[2]].join());

    // Offline: the app and the saved pages load without network, and convert.
    const controlled = await page.evaluate('navigator.serviceWorker.controller !== null');
    await context.setOffline(true);
    await page.reload();
    await thumbsReady(page, photos.length - 1);
    await page.click('#convert');
    await page.locator('#share').waitFor({ timeout: 180_000 });
    await context.setOffline(false);
    check('works offline', controlled === true);

    check('no errors in the page', !errors.length, errors.join('; '));
  } catch (err) {
    check('run', false, err instanceof Error ? err.message.split('\n')[0] : String(err));
  } finally {
    await browser.close();
  }
  console.log(`${name}:\n${results.join('\n')}`);
}

await server?.close();
process.exit(failed ? 1 : 0);
