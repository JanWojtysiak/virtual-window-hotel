// Pure geometry helpers for the 3D window view (no Three.js import – testable in Vitest).

export interface OutdoorCoverInput {
  /** Width and height of the wall opening (metres), centred on the origin at z = 0. */
  openingWidth: number;
  openingHeight: number;
  /** Distance of the viewer (camera) in front of the wall, along +z. */
  viewerDistance: number;
  /** How far the viewer can move sideways / up-down from the centre (metres). */
  viewerRangeX: number;
  viewerRangeY: number;
  /** Distance of the outdoor photo plane behind the wall, along -z. */
  planeDistance: number;
}

/**
 * Half-extents the outdoor plane must have so that, from every allowed viewer position,
 * nothing but the plane is visible through the opening. A ray from the viewer at offset v
 * through the opening edge e reaches the plane at v + (e - v) · (D + P) / D.
 */
export function outdoorHalfExtents(input: OutdoorCoverInput): {
  halfWidth: number;
  halfHeight: number;
} {
  const { openingWidth, openingHeight, viewerDistance, viewerRangeX, viewerRangeY, planeDistance } =
    input;
  const k = (viewerDistance + planeDistance) / viewerDistance;
  // Worst case: viewer at one extreme looking past the opposite edge.
  const reach = (edge: number, range: number): number => -range + (edge + range) * k;
  return {
    halfWidth: reach(openingWidth / 2, viewerRangeX),
    halfHeight: reach(openingHeight / 2, viewerRangeY),
  };
}

/**
 * Scale for a plane that is `aspect` wide and 1 high, so that it covers a rectangle of
 * the given half-extents ("cover" fit), with an extra safety margin.
 */
export function outdoorPlaneScale(
  aspect: number,
  halfWidth: number,
  halfHeight: number,
  margin = 1.08,
): number {
  return Math.max((2 * halfWidth) / aspect, 2 * halfHeight) * margin;
}

/** Linear blend between day (night = 0) and night (night = 1) values. */
export function dayNight(day: number, night: number, t: number): number {
  const k = Math.min(Math.max(t, 0), 1);
  return day + (night - day) * k;
}

/** x of the mullions between `panes` equal panes of a glazing `width` wide, centred on 0. */
export function mullionPositions(width: number, panes: number): number[] {
  const out: number[] = [];
  for (let k = 1; k < panes; k++) out.push(-width / 2 + (k * width) / panes);
  return out;
}

/**
 * Vertical field of view (radians) that shows a `needWidth × needHeight` rectangle at
 * `distance`. Narrow (portrait) screens crop the sides instead of zooming out without
 * limit: the shown height grows to at most `maxStretch × needHeight`.
 */
export function fitVerticalFov(
  needWidth: number,
  needHeight: number,
  distance: number,
  aspect: number,
  maxStretch = 1.45,
): number {
  const span = Math.max(needHeight, Math.min(needWidth / aspect, needHeight * maxStretch));
  return 2 * Math.atan(span / 2 / distance);
}

/**
 * Geometry of a glazing that leans outwards (top further out than the bottom), like the
 * panoramic glass of an observation deck. `height` is the vertical floor-to-ceiling
 * height, `tilt` the lean from vertical in radians. Returns the length of the slanted pane,
 * how far the top edge sits behind the bottom one (along -z) and the z offset of the pane
 * centre relative to the bottom edge.
 */
export function leaningGlazing(
  height: number,
  tilt: number,
): { slantHeight: number; topSetback: number; centerSetback: number } {
  const topSetback = height * Math.tan(tilt);
  return {
    slantHeight: height / Math.cos(tilt),
    topSetback,
    centerSetback: topSetback / 2,
  };
}

/**
 * Height of a point mirrored across a horizontal plane at `planeY`. A cube map captured
 * from the mirrored eye shows exactly what the eye sees reflected in that plane.
 */
export function mirrorHeight(y: number, planeY: number): number {
  return 2 * planeY - y;
}

/** Ease-out cubic progress 0 → 1 of the intro "walk up to the window" after `time` s. */
export function introProgress(time: number, duration: number): number {
  const t = Math.min(Math.max(time / duration, 0), 1);
  return 1 - (1 - t) ** 3;
}

/**
 * Slow, non-repeating sway of the viewer's head (each axis within -1..1) used while
 * nobody moves the pointer, so the parallax keeps "breathing" on its own.
 */
export function idleSway(time: number): { x: number; y: number } {
  return {
    x: Math.sin(time * 0.21) * 0.55 + Math.sin(time * 0.077 + 1.3) * 0.25,
    y: Math.sin(time * 0.13 + 0.7) * 0.35,
  };
}

/**
 * Converts webcam inter-eye pixel distance into a normalized physical viewer distance factor
 * (`< 1` when leaning closer to the screen, `> 1` when leaning back), with deadzone and clamp.
 */
export function eyeDistanceFactor(
  eyeDist: number,
  baselineEyeDist: number,
  deadzone = 0.04,
  sensitivity = 0.85,
  minZ = 0.68,
  maxZ = 1.45,
): number {
  if (eyeDist <= 0 || baselineEyeDist <= 0) return 1;
  const delta = baselineEyeDist / eyeDist - 1;
  if (Math.abs(delta) <= deadzone) return 1;
  const adjusted = delta - Math.sign(delta) * deadzone;
  return Math.max(minZ, Math.min(maxZ, 1 + adjusted * sensitivity));
}

/** Frame-rate independent exponential smoothing factor in [0, 1]. */
export function smoothFactor(dtSeconds: number, rate: number): number {
  const dt = Math.max(0, Math.min(0.1, dtSeconds));
  return 1 - Math.exp(-rate * dt);
}

export interface OffAxisFrustumInput {
  /** Viewer (camera) eye position in world space (metres). `eyeZ` must sit in front of `screenZ`. */
  eyeX: number;
  eyeY: number;
  eyeZ: number;
  /** World-space Z coordinate of the stationary physical monitor plane (`Z_screen`). */
  screenZ: number;
  /** World-space half-extents of the monitor rectangle on `z = screenZ` (metres). */
  screenHalfWidth: number;
  screenHalfHeight: number;
  /** Optional world-space X/Y centre of the monitor rectangle (defaults to `0, 0`). */
  screenCenterX?: number;
  screenCenterY?: number;
  /** Near and far clipping plane distances along `-Z` from the viewer's eye. */
  near: number;
  far: number;
}

export interface OffAxisFrustum {
  left: number;
  right: number;
  top: number;
  bottom: number;
  near: number;
  far: number;
}

/**
 * World-space half-extents of the stationary monitor plane at `z = screenZ` that preserve the
 * viewport `aspect` (1:1 square pixels) while fitting inside `maxWidth × maxHeight` so outer room
 * walls, floor, and ceiling never spill in front of `z = screenZ`.
 */
export function offAxisScreenHalfExtents(
  maxWidth: number,
  maxHeight: number,
  aspect: number,
): { halfWidth: number; halfHeight: number } {
  const safeAspect = Math.max(1e-3, aspect);
  const halfHeight = Math.min(maxHeight / 2, maxWidth / 2 / safeAspect);
  return {
    halfWidth: halfHeight * safeAspect,
    halfHeight,
  };
}

/**
 * Generalized off-axis perspective frustum (Kooima) for an axis-aligned monitor plane at
 * `z = screenZ` viewed from `(eyeX, eyeY, eyeZ)` with an unrotated camera looking down `-Z`.
 *
 * Passing `{ left, right, top, bottom, near, far }` to
 * `camera.projectionMatrix.makePerspective(left, right, top, bottom, near, far)` pins every point
 * on `z = screenZ` to fixed monitor pixels, gives positive parallax for `z < screenZ` (inside the
 * window), and gives negative parallax for `z > screenZ` (protruding out of the monitor).
 */
export function offAxisFrustum(input: OffAxisFrustumInput): OffAxisFrustum {
  const {
    eyeX,
    eyeY,
    eyeZ,
    screenZ,
    screenHalfWidth,
    screenHalfHeight,
    screenCenterX = 0,
    screenCenterY = 0,
    near,
    far,
  } = input;
  const distToScreen = Math.max(near + 1e-4, eyeZ - screenZ);
  const scale = near / distToScreen;
  return {
    left: (screenCenterX - screenHalfWidth - eyeX) * scale,
    right: (screenCenterX + screenHalfWidth - eyeX) * scale,
    top: (screenCenterY + screenHalfHeight - eyeY) * scale,
    bottom: (screenCenterY - screenHalfHeight - eyeY) * scale,
    near,
    far,
  };
}
