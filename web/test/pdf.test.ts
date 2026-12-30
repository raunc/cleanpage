import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { A4, buildPdf } from '../src/pdf';

const testdata = resolve(__dirname, '../../testdata/hanon');

describe('buildPdf', () => {
  it('makes one A4 page per image, in order', async () => {
    const jpegs = ['hanon_1_bw.jpg', 'hanon_2_bw.jpg'].map((f) => readFileSync(join(testdata, f)));
    const doc = await PDFDocument.load(await buildPdf(jpegs));
    expect(doc.getPageCount()).toBe(2);
    for (const page of doc.getPages()) {
      expect(page.getWidth()).toBeCloseTo(A4.width);
      expect(page.getHeight()).toBeCloseTo(A4.height);
    }
  });
});
