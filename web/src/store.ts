// Pages kept in IndexedDB, so they survive reloads: phones often reload the
// tab while the camera app is open.
//
// Images are stored as raw bytes, not Blobs: WebKit refuses Blobs in
// IndexedDB in private browsing, and bytes work everywhere.
import { clear, createStore, del, get, getMany, set } from 'idb-keyval';

export interface StoredPage {
  id: string;
  photo: Blob;
  /** Small JPEG preview, made after the photo is saved. */
  thumb?: Blob;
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
const key = (id: string) => `page:${id}`;

/** All saved pages, in order. */
export async function loadPages(): Promise<StoredPage[]> {
  const order = (await get<string[]>(ORDER, db)) ?? [];
  const rows = await getMany<Row | undefined>(order.map(key), db);
  return rows
    .filter((row): row is Row => row !== undefined)
    .map((row) => ({ id: row.id, photo: toBlob(row.photo), thumb: row.thumb && toBlob(row.thumb) }));
}

export async function savePage(page: StoredPage): Promise<void> {
  const row: Row = { id: page.id, photo: await toBytes(page.photo) };
  if (page.thumb) row.thumb = await toBytes(page.thumb);
  await set(key(page.id), row, db);
}

export function saveOrder(ids: string[]): Promise<void> {
  return set(ORDER, ids, db);
}

export function deletePage(id: string): Promise<void> {
  return del(key(id), db);
}

export function deleteAll(): Promise<void> {
  return clear(db);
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
