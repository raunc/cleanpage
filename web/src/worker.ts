// Heavy work off the main thread, so the page stays responsive: cleaning
// photos and assembling the PDF.
import { grayToJpeg, loadGray } from './image';
import { buildPdf } from './pdf';
import { cleanPage, type Levels } from './pipeline';

export type WorkerRequest =
  | { id: number; kind: 'clean'; photo: Blob; levels?: Levels }
  | { id: number; kind: 'pdf'; jpegs: ArrayBuffer[] };

export type WorkerResponse = { id: number; result: ArrayBuffer } | { id: number; error: string };

const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  try {
    const result = await handle(request);
    scope.postMessage({ id: request.id, result } satisfies WorkerResponse, [result]);
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    scope.postMessage({ id: request.id, error } satisfies WorkerResponse);
  }
};

async function handle(request: WorkerRequest): Promise<ArrayBuffer> {
  switch (request.kind) {
    case 'clean': {
      const cleaned = cleanPage(await loadGray(request.photo), request.levels);
      return (await grayToJpeg(cleaned)).arrayBuffer();
    }
    case 'pdf': {
      const pdf = await buildPdf(request.jpegs.map((jpeg) => new Uint8Array(jpeg)));
      return pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.byteLength) as ArrayBuffer;
    }
  }
}
