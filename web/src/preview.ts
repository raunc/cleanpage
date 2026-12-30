// Full-screen preview of one cleaned page, with sliders for its levels.
import { previewPhoto } from './cleaner';
import type { GrayImage, Levels } from './pipeline';

export interface PreviewOptions {
  pageId: string;
  photo: Blob;
  /** The page's own levels, if it has any. */
  levels: Levels | undefined;
  defaults: Levels;
  number: number;
  total: number;
  /** The page's own levels changed (undefined: back to the defaults). */
  onChange: (levels: Levels | undefined) => void;
  /** Make these the default levels for every page. */
  onApplyAll: (levels: Levels) => void;
}

interface Session extends PreviewOptions {
  /** Levels wanted on screen but not requested from the worker yet. */
  wanted: Levels | null;
  rendering: boolean;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const dialog = $<HTMLDialogElement>('preview');
const title = $('preview-title');
const canvas = $<HTMLCanvasElement>('preview-canvas');
const status = $('preview-status');
const black = $<HTMLInputElement>('level-black');
const cleanup = $<HTMLInputElement>('level-cleanup');
const reset = $<HTMLButtonElement>('preview-reset');
const applyAll = $<HTMLButtonElement>('preview-all');

let active: Session | null = null;

// The "Background cleanup" slider grows to the right: white level = 100 - value.
const fromSliders = (): Levels => ({ black: Number(black.value), white: 100 - Number(cleanup.value) });
const toSliders = (levels: Levels) => {
  black.value = String(levels.black);
  cleanup.value = String(100 - levels.white);
};
const current = (s: Session) => s.levels ?? s.defaults;

export function openPreview(options: PreviewOptions): void {
  active = { ...options, wanted: null, rendering: false };
  title.textContent = `Page ${options.number} of ${options.total}`;
  toSliders(current(active));
  updateButtons();
  canvas.hidden = true;
  setStatus('Preparing preview…');
  dialog.showModal();
  // The phone's back gesture closes the preview instead of leaving the app.
  history.pushState({ preview: true }, '');
  show(current(active));
}

for (const slider of [black, cleanup]) {
  slider.addEventListener('input', () => active && show(fromSliders()));
  // Save when the finger is lifted, not on every step.
  slider.addEventListener('change', () => {
    if (!active) return;
    active.levels = fromSliders();
    active.onChange(active.levels);
    updateButtons();
  });
}

reset.addEventListener('click', () => {
  if (!active) return;
  active.levels = undefined;
  active.onChange(undefined);
  toSliders(active.defaults);
  updateButtons();
  show(active.defaults);
});

applyAll.addEventListener('click', () => {
  if (!active) return;
  active.defaults = fromSliders();
  active.levels = undefined;
  active.onApplyAll(active.defaults);
  updateButtons();
});

$('preview-close').addEventListener('click', () => history.back());
dialog.addEventListener('cancel', (event) => {
  event.preventDefault(); // Escape: close through history like the back gesture
  history.back();
});
window.addEventListener('popstate', () => {
  if (dialog.open) dialog.close();
  active = null;
});

function updateButtons(): void {
  const own = !!active?.levels;
  reset.disabled = !own;
  applyAll.disabled = !own;
}

/** Ask for a preview; while one is being made, only the latest wish is kept. */
function show(levels: Levels): void {
  const session = active;
  if (!session) return;
  session.wanted = levels;
  if (!session.rendering) void render(session);
}

async function render(session: Session): Promise<void> {
  session.rendering = true;
  try {
    while (session.wanted && active === session) {
      const levels = session.wanted;
      session.wanted = null;
      const image = await previewPhoto(session.pageId, session.photo, levels);
      if (active === session) draw(image);
    }
  } catch (err) {
    console.error(err);
    if (active === session) setStatus(`Preview failed: ${err instanceof Error ? err.message : err}`);
  } finally {
    session.rendering = false;
  }
}

function draw(image: GrayImage): void {
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext('2d')!;
  const pixels = ctx.createImageData(image.width, image.height);
  for (let i = 0, j = 0; i < image.data.length; i++, j += 4) {
    pixels.data[j] = pixels.data[j + 1] = pixels.data[j + 2] = image.data[i];
    pixels.data[j + 3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
  canvas.hidden = false;
  setStatus('');
}

function setStatus(text: string): void {
  status.textContent = text;
  status.hidden = !text;
}
