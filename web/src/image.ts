// Browser glue between photo files and the pipeline's plain arrays.
import { toGray, type GrayImage } from './pipeline';

/** 300 dpi on the long side of A4: larger photos add nothing to the PDF. */
const MAX_SIDE = 3500;

/** Decode a photo (EXIF rotation applied), shrink it if needed, and make it gray. */
export async function loadGray(file: Blob): Promise<GrayImage> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);
  const ctx = context(width, height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return toGray(ctx.getImageData(0, 0, width, height).data, width, height);
}

export async function grayToJpeg(img: GrayImage, quality = 0.92): Promise<Blob> {
  const { width, height, data } = img;
  const ctx = context(width, height);
  const pixels = ctx.createImageData(width, height);
  const rgba = pixels.data;
  for (let i = 0, j = 0; i < data.length; i++, j += 4) {
    rgba[j] = rgba[j + 1] = rgba[j + 2] = data[i];
    rgba[j + 3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
  return ctx.canvas.convertToBlob({ type: 'image/jpeg', quality });
}

/** A small JPEG preview of a photo, as an object URL. */
export async function thumbnail(file: Blob, maxSide = 320): Promise<string> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const ctx = context(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, ctx.canvas.width, ctx.canvas.height);
  bitmap.close();
  return URL.createObjectURL(await ctx.canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 }));
}

function context(width: number, height: number): OffscreenCanvasRenderingContext2D {
  const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas is not available');
  return ctx;
}
