import { describe, expect, it } from 'vitest';
import { buildDepthGrid, downsampleDepth, smoothDepth } from './depthGrid';

describe('downsampleDepth', () => {
  it('averages 2×2 blocks', () => {
    const src = [0, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0];
    expect(Array.from(downsampleDepth(src, 4, 4, 2, 2))).toEqual([0.5, 0, 1, 0]);
  });

  it('upsamples by nearest sampling', () => {
    expect(Array.from(downsampleDepth([0, 1], 2, 1, 4, 1))).toEqual([0, 0, 1, 1]);
  });
});

describe('smoothDepth', () => {
  it('returns a copy for radius 0', () => {
    const src = Float32Array.from([0, 1, 0]);
    const out = smoothDepth(src, 3, 1, 0);
    expect(Array.from(out)).toEqual([0, 1, 0]);
    expect(out).not.toBe(src);
  });

  it('keeps a flat map flat', () => {
    const src = new Float32Array(25).fill(0.4);
    for (const v of smoothDepth(src, 5, 5, 2)) expect(v).toBeCloseTo(0.4);
  });

  it('lowers a single spike', () => {
    const src = new Float32Array(25);
    src[12] = 1;
    const out = smoothDepth(src, 5, 5, 1);
    expect(out[12]).toBeLessThan(0.5);
    expect(out[12]).toBeGreaterThan(out[0]);
  });

  it('matches naive 3-pass separable box blur for arbitrary radii', () => {
    const w = 13;
    const h = 9;
    const src = new Float32Array(w * h).map((_, i) => Math.sin(i * 1.7) * 0.5 + 0.5);
    const naivePass = (buf: Float32Array, r: number): Float32Array => {
      const tmp = new Float32Array(w * h);
      const out = new Float32Array(w * h);
      const size = 2 * r + 1;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          let acc = 0;
          for (let k = -r; k <= r; k++) acc += buf[y * w + Math.min(Math.max(x + k, 0), w - 1)];
          tmp[y * w + x] = acc / size;
        }
      }
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          let acc = 0;
          for (let k = -r; k <= r; k++) acc += tmp[Math.min(Math.max(y + k, 0), h - 1) * w + x];
          out[y * w + x] = acc / size;
        }
      }
      return out;
    };

    for (const r of [1, 3, 8, 15]) {
      let expected: Float32Array = Float32Array.from(src);
      for (let p = 0; p < 3; p++) expected = naivePass(expected, r);
      const actual = smoothDepth(src, w, h, r);
      for (let i = 0; i < expected.length; i++) {
        expect(actual[i]).toBeCloseTo(expected[i], 6);
      }
    }
  });
});

describe('buildDepthGrid', () => {
  it('has one sample per plane vertex', () => {
    const grid = buildDepthGrid(new Float32Array(100 * 50), 100, 50, 8, 1);
    expect(grid.length).toBe(9 * 9);
  });
});
