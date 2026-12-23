// Compares the TypeScript pipeline with cli/puhasta.sh (ImageMagick) on the
// test photos. Reference images are made with ImageMagick on the first run and
// cached in test/.cache, together with our output and a difference image
// (<name>_ts.pgm, <name>_diff.pgm) for looking at by eye.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { cleanPage, toGray, whitenEdgeConnected } from '../src/pipeline';
import { readPnm, rgbToRgba, writePgm } from './pnm';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const testdata = join(root, 'testdata/hanon');
const cache = join(here, '.cache');
const photos = ['hanon_1', 'hanon_2', 'hanon_3', 'hanon_raw_1', 'hanon_raw_2', 'hanon_raw_3'];

const hasImageMagick = (() => {
  try {
    execFileSync('convert', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

/** Input as 8-bit RGB with EXIF rotation applied, and the ImageMagick result. */
function references(name: string): { input: string; expected: string } {
  mkdirSync(cache, { recursive: true });
  const jpg = join(cache, `${name}.jpg`);
  const input = join(cache, `${name}.ppm`);
  const expected = join(cache, `${name}_bw.pgm`);
  if (!existsSync(input) || !existsSync(expected)) {
    copyFileSync(join(testdata, `${name}.jpg`), jpg);
    execFileSync('convert', [jpg, '-auto-orient', '-depth', '8', input]);
    execFileSync(join(root, 'cli/puhasta.sh'), [jpg], { env: { ...process.env, PUHASTA_EXT: 'pgm' } });
  }
  return { input, expected };
}

describe.skipIf(!hasImageMagick)('matches puhasta.sh', () => {
  for (const name of photos) {
    it(name, () => {
      const { input, expected } = references(name);
      const photo = readPnm(input);
      const ref = readPnm(expected);

      const start = performance.now();
      const gray = toGray(rgbToRgba(photo.data), photo.width, photo.height);
      const out = cleanPage(gray);
      const ms = performance.now() - start;

      expect([out.width, out.height]).toEqual([ref.width, ref.height]);

      // "Flipped" pixels are ink in one image and paper in the other: these are
      // the differences that can be seen. Small gray-level differences are not.
      let flipped = 0;
      let absDiff = 0;
      const diff = new Uint8Array(out.data.length);
      for (let i = 0; i < out.data.length; i++) {
        const a = out.data[i];
        const b = ref.data[i];
        absDiff += Math.abs(a - b);
        if (a < 128 !== b < 128) flipped++;
        diff[i] = 255 - Math.abs(a - b);
      }
      writePgm(join(cache, `${name}_ts.pgm`), out.width, out.height, out.data);
      writePgm(join(cache, `${name}_diff.pgm`), out.width, out.height, diff);

      const n = out.data.length;
      const flippedPct = (100 * flipped) / n;
      const meanDiff = absDiff / n;
      console.log(
        `${name}: ${ms.toFixed(0)} ms, flipped ${flippedPct.toFixed(3)}%, mean |diff| ${meanDiff.toFixed(2)}`,
      );
      expect(flippedPct).toBeLessThan(0.2);
      expect(meanDiff).toBeLessThan(2);
    });
  }
});

describe('whitenEdgeConnected', () => {
  it('whitens only dark pixels connected to the edge, not diagonally', () => {
    // prettier-ignore
    const data = new Uint8Array([
      0,   255, 255, 255, 255,
      255, 0,   255, 255, 255,
      255, 255, 255, 0,   0,
      255, 255, 255, 255, 255,
      255, 255, 100, 255, 255,
    ]);
    whitenEdgeConnected(data, 5, 5);
    // prettier-ignore
    expect(Array.from(data)).toEqual([
      255, 255, 255, 255, 255,
      255, 0,   255, 255, 255,
      255, 255, 255, 255, 255,
      255, 255, 255, 255, 255,
      255, 255, 255, 255, 255,
    ]);
  });
});
