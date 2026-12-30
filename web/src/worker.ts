// Heavy work off the main thread, so the page stays responsive: cleaning
// photos, previews, and assembling the PDF.
import { grayToJpeg, loadGray } from './image';
import { buildPdf } from './pdf';
import {
  clean,
  estimateBackground,
  shrinkGray,
  type Background,
  type GrayImage,
  type Levels,
} from './pipeline';

export type WorkerRequest =
  | { id: number; kind: 'clean'; pageId: string; photo: Blob; levels: Levels }
  | { id: number; kind: 'preview'; pageId: string; photo: Blob; levels: Levels }
  | { id: number; kind: 'pdf'; jpegs: ArrayBuffer[] };

export type WorkerResponse =
  | { id: number; result: ArrayBuffer; width?: number; height?: number }
  | { id: number; error: string };

/** Long side of the preview image; enough for a phone screen. */
const PREVIEW_SIDE = 1200;
/** Pages whose background (and preview image) are kept; about 2 MB each. */
const CACHE_PAGES = 12;

interface Cached {
  /** The paper estimate from the full-size photo: what the slider never changes. */
  background: Background;
  preview?: GrayImage;
}

/** Least recently used first. */
const cache = new Map<string, Cached>();
const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  try {
    const reply = await handle(request);
    scope.postMessage({ id: request.id, ...reply } satisfies WorkerResponse, [reply.result]);
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    scope.postMessage({ id: request.id, error } satisfies WorkerResponse);
  }
};

async function handle(request: WorkerRequest): Promise<{ result: ArrayBuffer; width?: number; height?: number }> {
  switch (request.kind) {
    case 'clean': {
      const full = await loadGray(request.photo);
      const background = cache.get(request.pageId)?.background ?? estimateBackground(full);
      remember(request.pageId, { ...cache.get(request.pageId), background });
      const cleaned = clean(full, background, request.levels);
      return { result: await (await grayToJpeg(cleaned)).arrayBuffer() };
    }
    case 'preview': {
      let entry = cache.get(request.pageId);
      if (!entry?.preview) {
        const full = await loadGray(request.photo);
        entry = {
          background: entry?.background ?? estimateBackground(full),
          preview: shrinkGray(full, PREVIEW_SIDE),
        };
      }
      remember(request.pageId, entry);
      const cleaned = clean(entry.preview!, entry.background, request.levels);
      return { result: cleaned.data.buffer as ArrayBuffer, width: cleaned.width, height: cleaned.height };
    }
    case 'pdf': {
      const pdf = await buildPdf(request.jpegs.map((jpeg) => new Uint8Array(jpeg)));
      return { result: pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.byteLength) as ArrayBuffer };
    }
  }
}

function remember(pageId: string, entry: Cached): void {
  cache.delete(pageId);
  cache.set(pageId, entry);
  while (cache.size > CACHE_PAGES) cache.delete(cache.keys().next().value!);
}
