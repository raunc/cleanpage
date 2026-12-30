import Sortable from 'sortablejs';
import { cleanPhoto, makePdf as assemblePdf } from './cleaner';
import { openInsteadOfDownload, publish, type Download } from './downloads';
import { thumbnail } from './image';
import { DEFAULT_LEVELS, type Levels } from './pipeline';
import { openPreview } from './preview';
import * as store from './store';

interface Page {
  id: string;
  photo: Blob;
  /** Object URL of a small preview, or null while it is being made. */
  thumb: string | null;
  /** This page's own levels; otherwise `defaults` apply. */
  levels?: Levels;
}

const pages: Page[] = [];
let defaults: Levels = { ...DEFAULT_LEVELS };
let busy = false;
let pdfDownload: Download | null = null;
let pdfFile: File | null = null;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const list = $<HTMLOListElement>('pages');
const empty = $('empty');
const status = $('status');
const convert = $<HTMLButtonElement>('convert');
const download = $<HTMLAnchorElement>('download');
const share = $<HTMLButtonElement>('share');
const result = $('result');
const clear = $<HTMLButtonElement>('clear');
const hint = $('hint');

// Holding a thumbnail starts a drag, not the browser's image menu.
list.addEventListener('contextmenu', (event) => event.preventDefault());

// Hold and drag to reorder. On touch screens the drag starts after a short
// hold, so that the list can still be scrolled.
const sortable = Sortable.create(list, {
  animation: 150,
  delay: 250,
  delayOnTouchOnly: true,
  filter: '.remove',
  preventOnFilter: false,
  ghostClass: 'dragging',
  chosenClass: 'chosen',
  onEnd: ({ oldIndex, newIndex }) => {
    if (oldIndex === undefined || newIndex === undefined || oldIndex === newIndex) return;
    const [moved] = pages.splice(oldIndex, 1);
    pages.splice(newIndex, 0, moved);
    void setPdf(null);
    render();
    saveOrder().catch(storageFailed);
  },
});

for (const input of [$<HTMLInputElement>('camera'), $<HTMLInputElement>('gallery')]) {
  input.addEventListener('change', () => {
    void addPhotos(Array.from(input.files ?? []));
    input.value = ''; // allow picking the same file again
  });
}
convert.addEventListener('click', () => void makePdf());
share.addEventListener('click', () => void sharePdf());
clear.addEventListener('click', () => {
  if (busy || !confirm('Remove all pages?')) return;
  for (const page of pages) if (page.thumb) URL.revokeObjectURL(page.thumb);
  pages.length = 0;
  void setPdf(null);
  setStatus('');
  render();
  store.deleteAll().catch(storageFailed);
});

/** Show the pages saved by an earlier visit. */
async function restore(): Promise<void> {
  try {
    defaults = (await store.loadDefaultLevels()) ?? defaults;
    for (const saved of await store.loadPages()) {
      const page: Page = { id: saved.id, photo: saved.photo, thumb: null, levels: saved.levels };
      pages.push(page);
      if (saved.thumb) page.thumb = URL.createObjectURL(saved.thumb);
      else void makeThumbnail(page);
    }
  } catch (err) {
    storageFailed(err);
  }
  render();
}

async function addPhotos(photos: File[]): Promise<void> {
  if (!photos.length) return;
  await restored; // otherwise saving the order could drop the restored pages
  store.requestPersistence();
  const added = photos.map((photo): Page => ({ id: crypto.randomUUID(), photo, thumb: null }));
  pages.push(...added);
  void setPdf(null);
  render();
  try {
    // Photo first, then the order that refers to it.
    for (const page of added) await store.savePage({ id: page.id, photo: page.photo });
    await saveOrder();
  } catch (err) {
    storageFailed(err);
  }
  for (const page of added) void makeThumbnail(page);
}

async function makeThumbnail(page: Page): Promise<void> {
  let thumb: Blob;
  try {
    thumb = await thumbnail(page.photo);
  } catch {
    setStatus('Could not read one of the photos', true);
    return;
  }
  if (!pages.includes(page)) return; // removed meanwhile
  page.thumb = URL.createObjectURL(thumb);
  render();
  await store.savePage({ id: page.id, photo: page.photo, thumb }).catch(storageFailed);
}

function removePage(index: number): void {
  const [page] = pages.splice(index, 1);
  if (page.thumb) URL.revokeObjectURL(page.thumb);
  void setPdf(null);
  render();
  saveOrder()
    .then(() => store.deletePage(page.id))
    .catch(storageFailed);
}

function saveOrder(): Promise<void> {
  return store.saveOrder(pages.map((p) => p.id));
}

function storageFailed(err: unknown): void {
  console.error(err);
  setStatus('Could not save the pages on this device: they will be lost if the page reloads.', true);
}

function render(): void {
  list.replaceChildren(
    ...pages.map((page, i) => {
      const item = document.createElement('li');
      item.className = 'page';
      item.dataset.id = page.id;
      if (page.thumb) {
        const img = document.createElement('img');
        img.src = page.thumb;
        img.alt = `Page ${i + 1}`;
        img.draggable = false;
        img.addEventListener('click', () => !busy && showPreview(page));
        item.append(img);
      }
      if (page.levels) {
        const adjusted = document.createElement('span');
        adjusted.className = 'adjusted';
        adjusted.textContent = 'adjusted';
        item.append(adjusted);
      }
      const number = document.createElement('span');
      number.className = 'number';
      number.textContent = String(i + 1);
      const remove = document.createElement('button');
      remove.className = 'remove';
      remove.type = 'button';
      remove.textContent = '✕';
      remove.setAttribute('aria-label', `Remove page ${i + 1}`);
      remove.disabled = busy;
      remove.addEventListener('click', () => removePage(i));
      item.append(number, remove);
      return item;
    }),
  );
  empty.hidden = pages.length > 0;
  hint.hidden = pages.length === 0;
  clear.hidden = pages.length === 0;
  convert.disabled = busy || pages.length === 0;
  sortable.option('disabled', busy);
}

function showPreview(page: Page): void {
  openPreview({
    pageId: page.id,
    photo: page.photo,
    levels: page.levels,
    defaults,
    number: pages.indexOf(page) + 1,
    total: pages.length,
    onChange: (levels) => {
      page.levels = levels;
      void setPdf(null);
      render();
      store.savePageLevels(page.id, levels).catch(storageFailed);
    },
    onApplyAll: (levels) => {
      defaults = levels;
      void setPdf(null);
      store.saveDefaultLevels(levels).catch(storageFailed);
      for (const p of pages) {
        if (!p.levels) continue;
        p.levels = undefined;
        store.savePageLevels(p.id, undefined).catch(storageFailed);
      }
      render();
    },
  });
}

async function makePdf(): Promise<void> {
  busy = true;
  void setPdf(null);
  render();
  const todo = [...pages];
  try {
    const jpegs: ArrayBuffer[] = [];
    for (const [i, page] of todo.entries()) {
      setStatus(`Cleaning page ${i + 1} of ${todo.length}…`);
      jpegs.push(await cleanPhoto(page.id, page.photo, page.levels ?? defaults));
    }
    setStatus('Making the PDF…');
    const canShare = await setPdf(await assemblePdf(jpegs));
    setStatus(`${todo.length} ${todo.length === 1 ? 'page' : 'pages'} ready.`);
    // Sharing needs a fresh tap, so it gets a button; without it, just download.
    // Opening in place would leave the app, so that waits for a tap too.
    if (!canShare && !openInsteadOfDownload) download.click();
  } catch (err) {
    console.error(err);
    setStatus(`Conversion failed: ${err instanceof Error ? err.message : err}`, true);
  } finally {
    busy = false;
    render();
  }
}

/**
 * Show (or with null, hide) the finished PDF. Resolves to whether it can be
 * shared; hiding takes effect at once.
 */
async function setPdf(blob: Blob | null): Promise<boolean> {
  pdfDownload?.release();
  pdfDownload = null;
  pdfFile = blob ? new File([blob], `sheet-music-${timestamp()}.pdf`, { type: 'application/pdf' }) : null;
  if (pdfFile) {
    const file = pdfFile;
    const download = await publish(file);
    if (pdfFile !== file) {
      download.release(); // replaced meanwhile
      return false;
    }
    pdfDownload = download;
  }
  const pdfUrl = pdfDownload?.url;
  const canShare = !!pdfFile && !!navigator.canShare?.({ files: [pdfFile] });
  result.hidden = !pdfUrl;
  share.hidden = !canShare;
  result.classList.toggle('single', !canShare);
  // Only one main action at a time: Share (or Download) once the PDF exists.
  download.classList.toggle('primary', !canShare);
  convert.classList.toggle('primary', !pdfUrl);
  if (pdfUrl && pdfFile) {
    download.href = pdfUrl;
    const opens = openInsteadOfDownload && !pdfUrl.startsWith('blob:');
    // A plain link opens the PDF in this window; with `download` it is saved.
    if (opens) download.removeAttribute('download');
    else download.download = pdfFile.name;
    download.textContent = opens ? 'Open PDF' : 'Download';
  }
  return canShare;
}

async function sharePdf(): Promise<void> {
  if (!pdfFile) return;
  try {
    await navigator.share({ files: [pdfFile], title: pdfFile.name });
  } catch (err) {
    // Closing the share sheet is not an error.
    if (err instanceof DOMException && err.name === 'AbortError') return;
    console.error(err);
    setStatus(`Could not share: ${err instanceof Error ? err.message : err}`, true);
  }
}

function setStatus(text: string, error = false): void {
  status.textContent = text;
  status.classList.toggle('error', error);
}

function timestamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

const restored = restore();
