// Main-thread side of worker.ts: one worker, requests matched by id.
import type { GrayImage, Levels } from './pipeline';
import type { WorkerRequest, WorkerResponse } from './worker';

type Reply = Extract<WorkerResponse, { result: ArrayBuffer }>;
type Pending = { resolve: (reply: Reply) => void; reject: (err: Error) => void };
type Request = WorkerRequest extends infer R ? (R extends WorkerRequest ? Omit<R, 'id'> : never) : never;

let worker: Worker | null = null;
let nextId = 0;
const pending = new Map<number, Pending>();

/** Clean one photo at full size; resolves to the cleaned page as JPEG bytes. */
export async function cleanPhoto(pageId: string, photo: Blob, levels: Levels): Promise<ArrayBuffer> {
  return (await send({ kind: 'clean', pageId, photo, levels })).result;
}

/** A cleaned, screen-sized version of the page. The first call per page takes longest. */
export async function previewPhoto(pageId: string, photo: Blob, levels: Levels): Promise<GrayImage> {
  const reply = await send({ kind: 'preview', pageId, photo, levels });
  return { width: reply.width!, height: reply.height!, data: new Uint8Array(reply.result) };
}

/** One A4 page per cleaned JPEG. The JPEG buffers are handed over to the worker. */
export async function makePdf(jpegs: ArrayBuffer[]): Promise<Blob> {
  const pdf = (await send({ kind: 'pdf', jpegs }, jpegs)).result;
  return new Blob([pdf], { type: 'application/pdf' });
}

function send(request: Request, transfer: Transferable[] = []): Promise<Reply> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getWorker().postMessage({ ...request, id } as WorkerRequest, transfer);
  });
}

function getWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = (event: MessageEvent<WorkerResponse>) => {
    const reply = event.data;
    const request = pending.get(reply.id);
    pending.delete(reply.id);
    if (!request) return;
    if ('error' in reply) request.reject(new Error(reply.error));
    else request.resolve(reply);
  };
  // The worker died, for example out of memory: fail what is waiting and
  // start a fresh worker for the next request.
  w.onerror = (event) => {
    event.preventDefault();
    const err = new Error(event.message || 'The image worker stopped unexpectedly');
    for (const request of pending.values()) request.reject(err);
    pending.clear();
    w.terminate();
    worker = null;
  };
  worker = w;
  return w;
}
