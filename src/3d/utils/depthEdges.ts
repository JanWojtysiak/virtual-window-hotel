// Pure helpers for depth edges: the background ("hole filler") layer of the 3D relief.
// No Three.js import here, so everything is testable in Vitest.
//
// Idea: the front mesh discards triangles that are stretched across a depth jump
// (e.g. tree → sky). What shows through the hole is a second mesh behind it whose
// depth has the near objects "eroded away" and whose colours come only from the far side.
import { smoothDepth } from './depthGrid';

/**
 * 1D min-filter along a strided line of `len` cells using a monotonic deque:
 * O(len) comparisons independent of `r`, bit-identical to scanning `[-r, r]` with clamped edges.
 */
function minLine(
  src: Float32Array,
  dst: Float32Array,
  start: number,
  stride: number,
  len: number,
  r: number,
  deque: Int32Array,
): void {
  if (len <= 0) return;
  let head = 0;
  let tail = 0;
  let nextPush = 0;
  const last = len - 1;
  for (let i = 0; i < len; i++) {
    const maxIdx = i + r > last ? last : i + r;
    while (nextPush <= maxIdx) {
      const v = src[start + nextPush * stride];
      while (tail > head && src[start + deque[tail - 1] * stride] >= v) {
        tail--;
      }
      deque[tail++] = nextPush++;
    }
    const minIdx = i - r;
    while (head < tail && deque[head] < minIdx) {
      head++;
    }
    dst[start + i * stride] = src[start + deque[head] * stride];
  }
}

/**
 * Morphological erosion of a nearness map (1 = close): every cell takes the smallest
 * (= farthest) value in a `(2r + 1)²` window in O(w·h) time. Near objects thinner than `2r` disappear.
 */
export function erodeNearness(
  src: ArrayLike<number>,
  w: number,
  h: number,
  radius: number,
): Float32Array {
  const r = Math.max(0, Math.round(radius));
  const out = Float32Array.from(src);
  if (r === 0 || w <= 0 || h <= 0) return out;
  const tmp = new Float32Array(w * h);
  const deque = new Int32Array(Math.max(w, h));
  for (let y = 0; y < h; y++) minLine(out, tmp, y * w, 1, w, r, deque);
  for (let x = 0; x < w; x++) minLine(tmp, out, x, w, h, r, deque);
  return out;
}

/**
 * Depth of the background layer: eroded + smoothed nearness, never in front of the
 * original surface and pushed back by `offset`, so the front mesh always wins the
 * depth test where it is not discarded.
 */
export function buildBackgroundDepth(
  grid: Float32Array,
  w: number,
  h: number,
  radius: number,
  offset: number,
): Float32Array {
  const eroded = erodeNearness(grid, w, h, radius);
  const smooth = smoothDepth(eroded, w, h, Math.max(1, Math.round(radius / 2)));
  for (let i = 0; i < smooth.length; i++) {
    smooth[i] = Math.min(smooth[i], grid[i]) - offset;
  }
  return smooth;
}

/**
 * Box blur (window sum, not normalised) of a line of `len` cells with `channels`
 * interleaved values, using a running sum: O(len) independent of the radius.
 */
function sumLine(
  src: Float32Array,
  dst: Float32Array,
  start: number,
  stride: number,
  len: number,
  r: number,
  channels: number,
): void {
  const at = (i: number) => start + Math.min(Math.max(i, 0), len - 1) * stride;
  for (let c = 0; c < channels; c++) {
    let acc = 0;
    for (let k = -r; k <= r; k++) acc += src[at(k) + c];
    for (let i = 0; i < len; i++) {
      dst[start + i * stride + c] = acc;
      acc += src[at(i + r + 1) + c] - src[at(i - r) + c];
    }
  }
}

/** Separable box blur (window sums) of `channels` interleaved values per cell. */
function blurInterleaved(
  src: Float32Array,
  w: number,
  h: number,
  r: number,
  channels: number,
): Float32Array {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) sumLine(src, tmp, y * w * channels, channels, w, r, channels);
  for (let x = 0; x < w; x++) sumLine(tmp, out, x * channels, w * channels, h, r, channels);
  return out;
}

/**
 * Colours of the background layer (simple inpainting without AI). Each cell gets a blurred
 * average of its neighbourhood, weighted by how close each pixel is to the background
 * depth: far pixels count fully, pixels of near objects (well in front of `bgDepth`) count
 * almost nothing. So the area behind a tree is filled with the sky/wall around it.
 *
 * @param rgba        `w × h × 4` colours (0..255), same grid as `depth`
 * @param depth       nearness of the front surface
 * @param bgDepth     nearness of the background layer (see `buildBackgroundDepth`)
 * @param radius      blur radius in cells
 * @param tolerance   nearness difference at which a pixel stops counting as background
 */
export function fillBackgroundColors(
  rgba: ArrayLike<number>,
  depth: ArrayLike<number>,
  bgDepth: ArrayLike<number>,
  w: number,
  h: number,
  radius: number,
  tolerance: number,
): Uint8Array {
  const n = w * h;
  // Premultiplied by weight: r, g, b, weight.
  const acc = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const t = Math.min(Math.max((depth[i] - bgDepth[i]) / tolerance, 0), 1);
    const wgt = (1 - t) * (1 - t) + 1e-4;
    acc[i * 4] = rgba[i * 4] * wgt;
    acc[i * 4 + 1] = rgba[i * 4 + 1] * wgt;
    acc[i * 4 + 2] = rgba[i * 4 + 2] * wgt;
    acc[i * 4 + 3] = wgt;
  }
  const r = Math.max(1, Math.round(radius));
  let blurred: Float32Array = acc;
  for (let pass = 0; pass < 2; pass++) blurred = blurInterleaved(blurred, w, h, r, 4);

  const out = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const wgt = blurred[i * 4 + 3];
    for (let c = 0; c < 3; c++) {
      out[i * 4 + c] = Math.round(Math.min(Math.max(blurred[i * 4 + c] / wgt, 0), 255));
    }
    out[i * 4 + 3] = 255;
  }
  return out;
}

/**
 * How much a triangle is stretched by the displacement: depth change per grid cell
 * (`depthPerCell`) times `depthScale`, divided by the cell size. 1 ≈ a 45° slope.
 * Mirrors the check in the fragment shader – handy for picking the threshold.
 */
export function stretchRatio(depthPerCell: number, depthScale: number, segments: number): number {
  return Math.abs(depthPerCell) * depthScale * segments;
}

/**
 * Writes the active triangle indices of a `segments × segments` PlaneGeometry into `dst`,
 * omitting triangles whose world-space slope exceeds `edgeThreshold`. Returns the number of
 * indices written (`0 .. 6 * segments²`). Matches the exact affine UV gradient of each triangle
 * so the GPU does not have to run per-fragment `dFdx`/`dFdy` + `discard`.
 */
export function buildFrontIndices(
  depthGrid: ArrayLike<number>,
  segments: number,
  aspect: number,
  depthScale: number,
  edgeThreshold: number,
  dst: Uint16Array | Uint32Array,
): number {
  const grid = segments + 1;
  const keepAll =
    depthScale <= 0 || !Number.isFinite(edgeThreshold) || edgeThreshold >= 1e8 || aspect <= 0;
  let out = 0;

  if (keepAll) {
    for (let iy = 0; iy < segments; iy++) {
      const row = iy * grid;
      const nextRow = row + grid;
      for (let ix = 0; ix < segments; ix++) {
        const a = row + ix;
        const b = nextRow + ix;
        const c = b + 1;
        const d = a + 1;
        dst[out++] = a;
        dst[out++] = b;
        dst[out++] = d;
        dst[out++] = b;
        dst[out++] = c;
        dst[out++] = d;
      }
    }
    return out;
  }

  const invAspect2 = 1 / (aspect * aspect);
  const maxPerCell = edgeThreshold / (depthScale * segments);
  const maxGrad2 = maxPerCell * maxPerCell;

  for (let iy = 0; iy < segments; iy++) {
    const row = iy * grid;
    const nextRow = row + grid;
    for (let ix = 0; ix < segments; ix++) {
      const a = row + ix;
      const b = nextRow + ix;
      const c = b + 1;
      const d = a + 1;

      const da = depthGrid[a];
      const db = depthGrid[b];
      const dc = depthGrid[c];
      const dd = depthGrid[d];

      // Triangle (a, b, d): ∂z/∂u = (dd - da) * segments, ∂z/∂v = (da - db) * segments.
      const dx1 = dd - da;
      const dy1 = da - db;
      if (dx1 * dx1 * invAspect2 + dy1 * dy1 <= maxGrad2) {
        dst[out++] = a;
        dst[out++] = b;
        dst[out++] = d;
      }

      // Triangle (b, c, d): ∂z/∂u = (dc - db) * segments, ∂z/∂v = (dd - dc) * segments.
      const dx2 = dc - db;
      const dy2 = dd - dc;
      if (dx2 * dx2 * invAspect2 + dy2 * dy2 <= maxGrad2) {
        dst[out++] = b;
        dst[out++] = c;
        dst[out++] = d;
      }
    }
  }
  return out;
}
