import { cleanPhoto, makePdf as assemblePdf } from './cleaner';
import { thumbnail } from './image';
import * as store from './store';

interface Page {
  id: string;
  photo: Blob;
  /** Object URL of a small preview, or null while it is being made. */
  thumb: string | null;
}

const pages: Page[] = [];
let busy = false;
let pdfUrl: string | null = null;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const list = $<HTMLOListElement>('pages');
const empty = $('empty');
const status = $('status');
const convert = $<HTMLButtonElement>('convert');
const download = $<HTMLAnchorElement>('download');
const clear = $<HTMLButtonElement>('clear');

for (const input of [$<HTMLInputElement>('camera'), $<HTMLInputElement>('gallery')]) {
  input.addEventListener('change', () => {
    void addPhotos(Array.from(input.files ?? []));
    input.value = ''; // allow picking the same file again
  });
}
convert.addEventListener('click', () => void makePdf());
clear.addEventListener('click', () => {
  if (busy || !confirm('Remove all pages?')) return;
  for (const page of pages) if (page.thumb) URL.revokeObjectURL(page.thumb);
  pages.length = 0;
  setPdf(null);
  setStatus('');
  render();
  store.deleteAll().catch(storageFailed);
});

/** Show the pages saved by an earlier visit. */
async function restore(): Promise<void> {
  try {
    for (const saved of await store.loadPages()) {
      const page: Page = { id: saved.id, photo: saved.photo, thumb: null };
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
  setPdf(null);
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
  setPdf(null);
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
      if (page.thumb) {
        const img = document.createElement('img');
        img.src = page.thumb;
        img.alt = `Page ${i + 1}`;
        item.append(img);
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
  clear.hidden = pages.length === 0;
  convert.disabled = busy || pages.length === 0;
}

async function makePdf(): Promise<void> {
  busy = true;
  setPdf(null);
  render();
  const todo = [...pages];
  try {
    const jpegs: ArrayBuffer[] = [];
    for (const [i, page] of todo.entries()) {
      setStatus(`Cleaning page ${i + 1} of ${todo.length}…`);
      jpegs.push(await cleanPhoto(page.photo));
    }
    setStatus('Making the PDF…');
    setPdf(await assemblePdf(jpegs));
    setStatus(`${todo.length} ${todo.length === 1 ? 'page' : 'pages'} ready.`);
    download.click();
  } catch (err) {
    console.error(err);
    setStatus(`Conversion failed: ${err instanceof Error ? err.message : err}`, true);
  } finally {
    busy = false;
    render();
  }
}

function setPdf(blob: Blob | null): void {
  if (pdfUrl) URL.revokeObjectURL(pdfUrl);
  pdfUrl = blob ? URL.createObjectURL(blob) : null;
  download.hidden = !pdfUrl;
  // Only one main action at a time: Download once the PDF exists.
  convert.classList.toggle('primary', !pdfUrl);
  if (pdfUrl) {
    download.href = pdfUrl;
    download.download = `sheet-music-${timestamp()}.pdf`;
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
