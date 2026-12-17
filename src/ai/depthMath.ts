export const PATCH_SIZE = 14;

/**
 * Model input size that keeps the image aspect ratio: the longer side becomes `longSide`
 * (rounded to a multiple of PATCH_SIZE), the shorter side is scaled proportionally.
 */
export function modelInputSize(
  width: number,
  height: number,
  longSide = 504,
): { width: number; height: number } {
  const roundToPatch = (v: number) => Math.max(PATCH_SIZE, Math.round(v / PATCH_SIZE) * PATCH_SIZE);
  const scale = longSide / Math.max(width, height);
  return { width: roundToPatch(width * scale), height: roundToPatch(height * scale) };
}

export function depthToNearness(depth: ArrayLike<number>): Float32Array {
  const inv = new Float32Array(depth.length);
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < depth.length; i++) {
    inv[i] = 1 / Math.max(depth[i], 1e-6);
    // Read back the stored float32 value so min/max match what is normalized below.
    const v = inv[i];
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const range = max - min || 1;
  for (let i = 0; i < inv.length; i++) inv[i] = (inv[i] - min) / range;
  return inv;
}
