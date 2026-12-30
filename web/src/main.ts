import { grayToJpeg, loadGray, thumbnail } from './image';
import { buildPdf } from './pdf';
import { cleanPage } from './pipeline';

interface Page {
  file: File;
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
    addFiles(Array.from(input.files ?? []));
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
});

function addFiles(files: File[]): void {
  for (const file of files) {
    const page: Page = { file, thumb: null };
    pages.push(page);
    thumbnail(file)
      .then((url) => {
        page.thumb = url;
        render();
      })
      .catch(() => setStatus(`Could not read ${file.name}`, true));
  }
  setPdf(null);
  render();
}

function removePage(index: number): void {
  const [page] = pages.splice(index, 1);
  if (page.thumb) URL.revokeObjectURL(page.thumb);
  setPdf(null);
  render();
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
  try {
    const jpegs: Uint8Array[] = [];
    for (const [i, page] of pages.entries()) {
      setStatus(`Cleaning page ${i + 1} of ${pages.length}…`);
      await repaint();
      const cleaned = cleanPage(await loadGray(page.file));
      jpegs.push(new Uint8Array(await (await grayToJpeg(cleaned)).arrayBuffer()));
    }
    setStatus('Making the PDF…');
    await repaint();
    const pdf = await buildPdf(jpegs);
    setPdf(new Blob([pdf as BlobPart], { type: 'application/pdf' }));
    setStatus(`${pages.length} ${pages.length === 1 ? 'page' : 'pages'} ready.`);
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

/** Let the browser draw the status text before the next long step. */
function repaint(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
}

function timestamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

render();
