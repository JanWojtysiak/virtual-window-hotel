import { coverScale } from '../../utils/cover';

/** Canonical authored 2D viewport dimensions (16:9). */
export const SCENE_WIDTH = 1920;
export const SCENE_HEIGHT = 1080;

/** Extra off-screen SVG margin on each side for extended-bleed layers (2880×1620 total). */
export const BLEED_X = 480;
export const BLEED_Y = 270;

/** Viewer distance from the window glass plane (`z = 0`), normalized so 1.0 = neutral distance. */
export const DEFAULT_VIEWER_Z = 1.0;
/** Closest viewing distance (widest field of view through the window). */
export const MIN_VIEWER_Z = 0.65;
/** Farthest viewing distance (narrowest / most compressed field of view). */
export const MAX_VIEWER_Z = 1.5;

export interface ViewerPose {
  /** Horizontal head/eye position in [-1, 1] (-1 = left, +1 = right). */
  x: number;
  /** Vertical head/eye position in [-1, 1] (-1 = up, +1 = down). */
  y: number;
  /** Distance from the window plane in [MIN_VIEWER_Z, MAX_VIEWER_Z]. */
  z: number;
}

export interface LayerProjection {
  /** Final PixiJS container scale for this plane. */
  scale: number;
  /** Screen-pixel horizontal offset relative to screen center. */
  offsetX: number;
  /** Screen-pixel vertical offset relative to screen center. */
  offsetY: number;
}

export interface ProjectableLayerSpec {
  depth: number;
  bleed?: boolean;
  windowOnly?: boolean;
}

/**
 * Off-axis virtual-window projection of a plane located at physical distance `depth` behind
 * the screen glass (`z = 0`).
 *
 * - `depth = 0`: plane sits ON the monitor glass (fixed frame — never shifts or scales).
 * - `depth > 0`: plane sits BEHIND the window glass. Moving head right (`x > 0`) shifts the
 *   layer right (`offsetX > 0`), revealing the left side of the world behind the window frame.
 *   Leaning closer (`z < 1`) shrinks deeper layers relative to closer ones, widening the FOV
 *   through the window and increasing the viewing angle.
 * - `depth < 0`: foreground plane slightly in front of the window wall (shifts opposite).
 */
export function projectLayer(
  viewer: ViewerPose,
  depth: number,
  sceneScale: number,
  maxEyeX: number,
  maxEyeY: number,
): LayerProjection {
  if (depth === 0) {
    return { scale: sceneScale, offsetX: 0, offsetY: 0 };
  }

  const z = Math.max(MIN_VIEWER_Z, Math.min(MAX_VIEWER_Z, viewer.z));
  const denom = Math.max(0.15, z + depth);

  const relativeScale = (z / DEFAULT_VIEWER_Z) * ((DEFAULT_VIEWER_Z + depth) / denom);
  const shiftFactor = depth / denom;

  return {
    scale: sceneScale * relativeScale,
    offsetX: shiftFactor * (viewer.x * maxEyeX),
    offsetY: shiftFactor * (viewer.y * maxEyeY),
  };
}

/**
 * Computes the minimum uniform `sceneScale` so that every full-screen background layer
 * (`depth > 0` and not `windowOnly`) covers 100% of the viewport even at the extreme viewing
 * angle `(x = ±1, y = ±1, z = MIN_VIEWER_Z)`.
 */
export function requiredSceneScale(
  screenWidth: number,
  screenHeight: number,
  maxEyeX: number,
  maxEyeY: number,
  layers: readonly ProjectableLayerSpec[],
): number {
  let scale = coverScale(SCENE_WIDTH, SCENE_HEIGHT, screenWidth, screenHeight);

  for (const layer of layers) {
    if (layer.depth <= 0 || layer.windowOnly) continue;

    const authoredW = SCENE_WIDTH + (layer.bleed ? BLEED_X * 2 : 0);
    const authoredH = SCENE_HEIGHT + (layer.bleed ? BLEED_Y * 2 : 0);

    const worst = projectLayer(
      { x: 1, y: 1, z: MIN_VIEWER_Z },
      layer.depth,
      1,
      maxEyeX,
      maxEyeY,
    );

    const needX = (screenWidth + 2 * Math.abs(worst.offsetX)) / (authoredW * worst.scale);
    const needY = (screenHeight + 2 * Math.abs(worst.offsetY)) / (authoredH * worst.scale);
    scale = Math.max(scale, needX, needY);
  }

  return scale;
}
