// Main-thread side of worker.ts: one worker, requests matched by id.
import type { Levels } from './pipeline';
import type { WorkerRequest, WorkerResponse } from './worker';

type Pending = { resolve: (result: ArrayBuffer) => void; reject: (err: Error) => void };
type Request = WorkerRequest extends infer R ? (R extends WorkerRequest ? Omit<R, 'id'> : never) : never;

let worker: Worker | null = null;
let nextId = 0;
const pending = new Map<number, Pending>();

/** Clean one photo; resolves to the cleaned page as JPEG bytes. */
export function cleanPhoto(photo: Blob, levels?: Levels): Promise<ArrayBuffer> {
  return send({ kind: 'clean', photo, levels });
}

/** One A4 page per cleaned JPEG. The JPEG buffers are handed over to the worker. */
export async function makePdf(jpegs: ArrayBuffer[]): Promise<Blob> {
  const pdf = await send({ kind: 'pdf', jpegs }, jpegs);
  return new Blob([pdf], { type: 'application/pdf' });
}

function send(request: Request, transfer: Transferable[] = []): Promise<ArrayBuffer> {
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
    else request.resolve(reply.result);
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
