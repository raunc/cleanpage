// Minimal reader/writer for binary PGM (P5) and PPM (P6), 8 or 16 bit.
import { readFileSync, writeFileSync } from 'node:fs';

export interface Pnm {
  width: number;
  height: number;
  channels: 1 | 3;
  /** 8-bit samples, interleaved. */
  data: Uint8Array;
}

export function readPnm(path: string): Pnm {
  const buf = readFileSync(path);
  let pos = 0;
  const token = (): string => {
    for (;;) {
      while (/\s/.test(String.fromCharCode(buf[pos]))) pos++;
      if (buf[pos] !== 0x23) break; // '#' comment
      while (buf[pos] !== 0x0a) pos++;
    }
    const start = pos;
    while (!/\s/.test(String.fromCharCode(buf[pos]))) pos++;
    return buf.toString('latin1', start, pos);
  };
  const magic = token();
  if (magic !== 'P5' && magic !== 'P6') throw new Error(`${path}: unsupported format ${magic}`);
  const width = Number(token());
  const height = Number(token());
  const maxval = Number(token());
  pos++; // single whitespace before the samples
  const channels = magic === 'P5' ? 1 : 3;
  const n = width * height * channels;
  const data = new Uint8Array(n);
  if (maxval < 256) {
    data.set(buf.subarray(pos, pos + n));
  } else {
    for (let i = 0; i < n; i++) data[i] = Math.round((buf.readUInt16BE(pos + 2 * i) / maxval) * 255);
  }
  return { width, height, channels, data };
}

export function writePgm(path: string, width: number, height: number, data: Uint8Array): void {
  writeFileSync(path, Buffer.concat([Buffer.from(`P5\n${width} ${height}\n255\n`), data]));
}

/** Expand interleaved RGB to RGBA, the layout canvas ImageData uses. */
export function rgbToRgba(rgb: Uint8Array): Uint8Array {
  const n = rgb.length / 3;
  const rgba = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    rgba[4 * i] = rgb[3 * i];
    rgba[4 * i + 1] = rgb[3 * i + 1];
    rgba[4 * i + 2] = rgb[3 * i + 2];
    rgba[4 * i + 3] = 255;
  }
  return rgba;
}
