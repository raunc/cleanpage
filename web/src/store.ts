// Pages kept in IndexedDB, so they survive reloads: phones often reload the
// tab while the camera app is open.
//
// Images are stored as raw bytes, not Blobs: WebKit refuses Blobs in
// IndexedDB in private browsing, and bytes work everywhere.
import { clear, createStore, del, get, getMany, set } from 'idb-keyval';
import type { Levels } from './pipeline';

export interface StoredPage {
  id: string;
  photo: Blob;
  /** Small JPEG preview, made after the photo is saved. */
  thumb?: Blob;
  /** This page's own levels; otherwise the default levels apply. */
  levels?: Levels;
}

interface Bytes {
  data: ArrayBuffer;
  type: string;
}

interface Row {
  id: string;
  photo: Bytes;
  thumb?: Bytes;
}

const db = createStore('cleanpage', 'pages');
const ORDER = 'order';
const DEFAULT_LEVELS = 'levels';
const key = (id: string) => `page:${id}`;
// Separate from the page, so that moving a slider does not rewrite the photo.
const levelsKey = (id: string) => `levels:${id}`;

/** All saved pages, in order. */
export async function loadPages(): Promise<StoredPage[]> {
  const order = (await get<string[]>(ORDER, db)) ?? [];
  const rows = await getMany<Row | undefined>(order.map(key), db);
  const levels = await getMany<Levels | undefined>(order.map(levelsKey), db);
  return rows.flatMap((row, i) =>
    row ? [{ id: row.id, photo: toBlob(row.photo), thumb: row.thumb && toBlob(row.thumb), levels: levels[i] }] : [],
  );
}

export async function savePage(page: StoredPage): Promise<void> {
  const row: Row = { id: page.id, photo: await toBytes(page.photo) };
  if (page.thumb) row.thumb = await toBytes(page.thumb);
  await set(key(page.id), row, db);
}

export function saveOrder(ids: string[]): Promise<void> {
  return set(ORDER, ids, db);
}

export function savePageLevels(id: string, levels: Levels | undefined): Promise<void> {
  return levels ? set(levelsKey(id), levels, db) : del(levelsKey(id), db);
}

export async function deletePage(id: string): Promise<void> {
  await del(key(id), db);
  await del(levelsKey(id), db);
}

export function loadDefaultLevels(): Promise<Levels | undefined> {
  return get<Levels>(DEFAULT_LEVELS, db);
}

export function saveDefaultLevels(levels: Levels): Promise<void> {
  return set(DEFAULT_LEVELS, levels, db);
}

/** Remove all pages; the default levels are kept. */
export async function deleteAll(): Promise<void> {
  const levels = await loadDefaultLevels();
  await clear(db);
  if (levels) await saveDefaultLevels(levels);
}

/** Ask the browser not to evict our data when storage runs low. */
export function requestPersistence(): void {
  void navigator.storage?.persist?.().catch(() => {});
}

async function toBytes(blob: Blob): Promise<Bytes> {
  return { data: await blob.arrayBuffer(), type: blob.type };
}

function toBlob(bytes: Bytes): Blob {
  return new Blob([bytes.data], { type: bytes.type });
}
