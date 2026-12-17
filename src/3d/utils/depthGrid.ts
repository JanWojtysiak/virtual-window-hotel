// Pure helpers that turn a full-resolution depth map into a small grid for the 3D relief.
// No Three.js import here, so everything is testable in Vitest.

/**
 * Downsamples a `srcW × srcH` map to `dstW × dstH` by averaging every source pixel into
 * the target cell it falls in (area averaging – no aliasing on big photos).
 */
export function downsampleDepth(
  src: ArrayLike<number>,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): Float32Array {
  const sum = new Float32Array(dstW * dstH);
  const count = new Uint32Array(dstW * dstH);
  for (let y = 0; y < srcH; y++) {
    const ty = Math.min(Math.floor((y * dstH) / srcH), dstH - 1);
    for (let x = 0; x < srcW; x++) {
      const tx = Math.min(Math.floor((x * dstW) / srcW), dstW - 1);
      const i = ty * dstW + tx;
      sum[i] += src[y * srcW + x];
      count[i]++;
    }
  }
  // Upsampling (target bigger than source) leaves empty cells: fill them by nearest sampling.
  for (let ty = 0; ty < dstH; ty++) {
    for (let tx = 0; tx < dstW; tx++) {
      const i = ty * dstW + tx;
      if (count[i] > 0) {
        sum[i] /= count[i];
      } else {
        const sx = Math.min(Math.floor(((tx + 0.5) * srcW) / dstW), srcW - 1);
        const sy = Math.min(Math.floor(((ty + 0.5) * srcH) / dstH), srcH - 1);
        sum[i] = src[sy * srcW + sx];
      }
    }
  }
  return sum;
}

/**
 * One 1D box-blur pass along a strided line of `len` cells with clamped edges, using a
 * running window sum: O(len) regardless of `r`.
 */
function blurLine(
  src: Float32Array,
  dst: Float32Array,
  start: number,
  stride: number,
  len: number,
  r: number,
): void {
  if (len <= 0) return;
  const invSize = 1 / (2 * r + 1);
  const last = len - 1;
  let acc = 0;
  for (let k = -r; k <= r; k++) {
    const idx = k < 0 ? 0 : k > last ? last : k;
    acc += src[start + idx * stride];
  }
  for (let i = 0; i < len; i++) {
    dst[start + i * stride] = acc * invSize;
    const addIdx = i + r + 1 > last ? last : i + r + 1;
    const subIdx = i - r < 0 ? 0 : i - r;
    acc += src[start + addIdx * stride] - src[start + subIdx * stride];
  }
}

/**
 * Smooths the depth grid (3 separable box-blur passes ≈ Gaussian) in O(w·h) independent
 * of `radius`. Removes the "staircase" and spikes that make the relief look noisy.
 * `radius = 0` returns an unchanged copy.
 */
export function smoothDepth(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const r = Math.max(0, Math.round(radius));
  const out = Float32Array.from(src);
  if (r === 0 || w <= 0 || h <= 0) return out;
  const tmp = new Float32Array(w * h);
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < h; y++) blurLine(out, tmp, y * w, 1, w, r);
    for (let x = 0; x < w; x++) blurLine(tmp, out, x, w, h, r);
  }
  return out;
}

/**
 * Builds the vertex grid used by the relief: `(segments + 1)²` samples, one per vertex of a
 * PlaneGeometry with `segments × segments` quads.
 */
export function buildDepthGrid(
  depth: ArrayLike<number>,
  width: number,
  height: number,
  segments: number,
  smoothRadius: number,
): Float32Array {
  const n = segments + 1;
  return smoothDepth(downsampleDepth(depth, width, height, n, n), n, n, smoothRadius);
}
