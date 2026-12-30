import { PDFDocument } from 'pdf-lib';

/** A4 in PDF points (1/72 inch). */
export const A4 = { width: 595.28, height: 841.89 };

/** One A4 page per JPEG, each image fitted inside the page and centred. */
export async function buildPdf(jpegs: Uint8Array[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (const bytes of jpegs) {
    const image = await doc.embedJpg(bytes);
    const scale = Math.min(A4.width / image.width, A4.height / image.height);
    const width = image.width * scale;
    const height = image.height * scale;
    doc.addPage([A4.width, A4.height]).drawImage(image, {
      x: (A4.width - width) / 2,
      y: (A4.height - height) / 2,
      width,
      height,
    });
  }
  return doc.save();
}
