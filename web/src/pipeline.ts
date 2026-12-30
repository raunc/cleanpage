// Sheet-music page cleaning: a port of cli/puhasta.sh.
//
// Works on plain typed arrays and never touches the DOM, so the same code runs
// in a Web Worker in the browser and in Node tests.
//
// Steps, as in the bash script:
//  1. grayscale
//  2. estimate the paper brightness per region (estimateBackground)
//  3. divide the image by it and apply black/white levels
//  4. turn white every non-white pixel connected to the image edge
//
// The background estimate depends only on the photo, not on the levels, and is
// kept at 1/8 scale, so it can be cached and reused at any output resolution.

export interface GrayImage {
  width: number;
  height: number;
  /** One byte per pixel, 0 = black, 255 = white. */
  data: Uint8Array;
}

export interface Background {
  width: number;
  height: number;
  /** Paper brightness 0..1, at reduced scale. */
  data: Float32Array;
}

/** Percentages, as in puhasta.sh -l BLACK,WHITE. */
export interface Levels {
  black: number;
  white: number;
}

export const DEFAULT_LEVELS: Readonly<Levels> = { black: 45, white: 92 };

/** Values at or above this count as white (ImageMagick -fuzz 4% around white). */
const WHITE_CUTOFF = 0.96;
const BACKGROUND_SCALE = 0.125;
const CLOSE_RADIUS = 6;
const BLUR_SIGMA = 3;

/**
 * Grayscale like ImageMagick's -colorspace Gray: Rec. 709 luma of the encoded
 * values, truncated (rounding instead makes strokes measurably thinner).
 */
export function toGray(rgba: ArrayLike<number>, width: number, height: number): GrayImage {
  const n = width * height;
  const data = new Uint8Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    data[i] = Math.floor(0.212656 * rgba[j] + 0.715158 * rgba[j + 1] + 0.072186 * rgba[j + 2]);
  }
  return { width, height, data };
}

/**
 * Estimate the paper brightness: shrink to 1/8, remove the notes with a
 * morphological close (max then min over a disk), and blur. Pure white areas
 * (already cleaned up by hand) are treated as black so they don't pull the
 * estimate up and cause gray bands; dividing by ~0 turns them white again.
 */
export function estimateBackground(img: GrayImage): Background {
  const { width, height } = img;
  const bw = Math.max(1, Math.round(width * BACKGROUND_SCALE));
  const bh = Math.max(1, Math.round(height * BACKGROUND_SCALE));
  const cutoff = WHITE_CUTOFF * 255;

  // Byte value -> 0..1, with pure white treated as black. Looked up while
  // resizing, so no full-size float copy of the photo is needed.
  const lookup = new Float32Array(256);
  for (let v = 0; v < 256; v++) lookup[v] = v >= cutoff ? 0 : v / 255;
  // Lanczos like ImageMagick's -resize. A plain average flattens local peaks,
  // and the max filter below then gives a darker paper estimate (thinner notes).
  let small = shrinkLanczos(img.data, lookup, width, height, bw, bh);

  small = morphDisk(small, bw, bh, CLOSE_RADIUS, Math.max);
  small = morphDisk(small, bw, bh, CLOSE_RADIUS, Math.min);
  small = gaussianBlur(small, bw, bh, BLUR_SIGMA);
  return { width: bw, height: bh, data: small };
}

/**
 * Divide by the background, apply levels, then whiten everything connected to
 * the image edge. img can be any resolution; the background is scaled to fit.
 */
export function clean(img: GrayImage, bg: Background, levels: Levels = DEFAULT_LEVELS): GrayImage {
  const { width, height } = img;
  const out = new Uint8Array(width * height);
  const lo = levels.black / 100;
  const range = Math.max(1e-6, levels.white / 100 - lo);

  // Bilinear upscale of the background, computed row by row, pixel centres
  // aligned as in ImageMagick's -resize.
  const sx = bg.width / width;
  const sy = bg.height / height;
  const x0 = new Int32Array(width);
  const x1 = new Int32Array(width);
  const fx = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const p = clamp((x + 0.5) * sx - 0.5, 0, bg.width - 1);
    x0[x] = Math.floor(p);
    x1[x] = Math.min(bg.width - 1, x0[x] + 1);
    fx[x] = p - x0[x];
  }
  const b = bg.data;
  for (let y = 0; y < height; y++) {
    const p = clamp((y + 0.5) * sy - 0.5, 0, bg.height - 1);
    const r0 = Math.floor(p) * bg.width;
    const r1 = Math.min(bg.height - 1, Math.floor(p) + 1) * bg.width;
    const fy = p - Math.floor(p);
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const top = b[r0 + x0[x]] + (b[r0 + x1[x]] - b[r0 + x0[x]]) * fx[x];
      const bottom = b[r1 + x0[x]] + (b[r1 + x1[x]] - b[r1 + x0[x]]) * fx[x];
      const paper = top + (bottom - top) * fy;
      const v = img.data[row + x] / 255;
      const divided = paper > 1e-6 ? Math.min(1, v / paper) : v > 0 ? 1 : 0;
      out[row + x] = Math.round(clamp((divided - lo) / range, 0, 1) * 255);
    }
  }

  whitenEdgeConnected(out, width, height);
  return { width, height, data: out };
}

/** Area-average downscale so the long side is at most maxSide (for previews). */
export function shrinkGray(img: GrayImage, maxSide: number): GrayImage {
  const { width, height } = img;
  const scale = Math.min(1, maxSide / Math.max(width, height));
  if (scale === 1) return img;
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const sum = new Uint32Array(w * h);
  const count = new Uint32Array(w * h);
  const colOf = new Uint32Array(width);
  for (let x = 0; x < width; x++) colOf[x] = Math.min(w - 1, Math.floor((x * w) / width));
  for (let y = 0; y < height; y++) {
    const row = Math.min(h - 1, Math.floor((y * h) / height)) * w;
    for (let x = 0; x < width; x++) {
      const k = row + colOf[x];
      sum[k] += img.data[y * width + x];
      count[k]++;
    }
  }
  const data = new Uint8Array(w * h);
  for (let k = 0; k < data.length; k++) data[k] = Math.round(sum[k] / count[k]);
  return { width: w, height: h, data };
}

/** The whole pipeline for one page. */
export function cleanPage(img: GrayImage, levels: Levels = DEFAULT_LEVELS): GrayImage {
  return clean(img, estimateBackground(img), levels);
}

/**
 * Turn white every non-white pixel connected to the image edge through other
 * non-white pixels (4-connected, like ImageMagick's floodfill). This removes
 * the table, book edges and facing page around the photographed sheet.
 */
export function whitenEdgeConnected(data: Uint8Array, width: number, height: number): void {
  const cutoff = WHITE_CUTOFF * 255;
  // Grows on demand: usually only the background around the page is filled.
  let stack = new Int32Array(1 << 16);
  let top = 0;
  const push = (i: number) => {
    if (data[i] < cutoff) {
      data[i] = 255;
      if (top === stack.length) {
        const bigger = new Int32Array(stack.length * 2);
        bigger.set(stack);
        stack = bigger;
      }
      stack[top++] = i;
    }
  };
  for (let x = 0; x < width; x++) {
    push(x);
    push((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    push(y * width);
    push(y * width + width - 1);
  }
  while (top > 0) {
    const i = stack[--top];
    const x = i % width;
    if (x > 0) push(i - 1);
    if (x < width - 1) push(i + 1);
    if (i >= width) push(i - width);
    if (i < (height - 1) * width) push(i + width);
  }
}

/**
 * Shrink with a 3-lobe Lanczos filter, separable: rows first, then columns.
 * Source bytes are mapped through lookup first.
 */
function shrinkLanczos(
  src: Uint8Array,
  lookup: Float32Array,
  width: number,
  height: number,
  outWidth: number,
  outHeight: number,
): Float32Array {
  const rows = new Float32Array(outWidth * height);
  const cols = lanczosWeights(width, outWidth);
  for (let y = 0; y < height; y++) {
    const s = y * width;
    const d = y * outWidth;
    for (let x = 0; x < outWidth; x++) {
      const { start, weights } = cols[x];
      let acc = 0;
      for (let k = 0; k < weights.length; k++) acc += weights[k] * lookup[src[s + start + k]];
      rows[d + x] = acc;
    }
  }
  const out = new Float32Array(outWidth * outHeight);
  const lines = lanczosWeights(height, outHeight);
  for (let y = 0; y < outHeight; y++) {
    const { start, weights } = lines[y];
    for (let x = 0; x < outWidth; x++) {
      let acc = 0;
      for (let k = 0; k < weights.length; k++) acc += weights[k] * rows[(start + k) * outWidth + x];
      out[y * outWidth + x] = clamp(acc, 0, 1);
    }
  }
  return out;
}

/** For each output pixel: the first source pixel and the normalised filter weights. */
function lanczosWeights(size: number, outSize: number): { start: number; weights: Float32Array }[] {
  const scale = outSize / size;
  const blur = Math.max(1 / scale, 1); // widen the filter when shrinking
  const support = 3 * blur;
  const result = [];
  for (let i = 0; i < outSize; i++) {
    const centre = (i + 0.5) / scale;
    const start = Math.max(0, Math.floor(centre - support + 0.5));
    const stop = Math.min(size, Math.floor(centre + support + 0.5));
    const weights = new Float32Array(stop - start);
    let total = 0;
    for (let j = start; j < stop; j++) {
      const w = lanczos3((j + 0.5 - centre) / blur);
      weights[j - start] = w;
      total += w;
    }
    for (let k = 0; k < weights.length; k++) weights[k] /= total;
    result.push({ start, weights });
  }
  return result;
}

function lanczos3(x: number): number {
  if (x === 0) return 1;
  if (x <= -3 || x >= 3) return 0;
  const px = Math.PI * x;
  return (3 * Math.sin(px) * Math.sin(px / 3)) / (px * px);
}

/** Max or min over a disk of the given radius; edges repeat the border pixels. */
function morphDisk(
  src: Float32Array,
  width: number,
  height: number,
  radius: number,
  pick: (a: number, b: number) => number,
): Float32Array {
  const out = new Float32Array(src.length);
  const halfWidths: number[] = [];
  for (let dy = -radius; dy <= radius; dy++) {
    halfWidths.push(Math.floor(Math.sqrt(radius * radius - dy * dy)));
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let acc = src[y * width + x];
      for (let dy = -radius; dy <= radius; dy++) {
        const row = clamp(y + dy, 0, height - 1) * width;
        const hw = halfWidths[dy + radius];
        for (let dx = -hw; dx <= hw; dx++) {
          acc = pick(acc, src[row + clamp(x + dx, 0, width - 1)]);
        }
      }
      out[y * width + x] = acc;
    }
  }
  return out;
}

/** Separable Gaussian blur; edges repeat the border pixels. */
function gaussianBlur(src: Float32Array, width: number, height: number, sigma: number): Float32Array {
  const radius = Math.ceil(3 * sigma);
  const kernel = new Float32Array(2 * radius + 1);
  let total = 0;
  for (let i = -radius; i <= radius; i++) {
    kernel[i + radius] = Math.exp(-(i * i) / (2 * sigma * sigma));
    total += kernel[i + radius];
  }
  for (let i = 0; i < kernel.length; i++) kernel[i] /= total;

  const tmp = new Float32Array(src.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        acc += kernel[k + radius] * src[y * width + clamp(x + k, 0, width - 1)];
      }
      tmp[y * width + x] = acc;
    }
  }
  const out = new Float32Array(src.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        acc += kernel[k + radius] * tmp[clamp(y + k, 0, height - 1) * width + x];
      }
      out[y * width + x] = acc;
    }
  }
  return out;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
