import { describe, expect, it } from 'vitest';
import {
  BLEED_X,
  BLEED_Y,
  DEFAULT_VIEWER_Z,
  MAX_VIEWER_Z,
  MIN_VIEWER_Z,
  projectLayer,
  requiredSceneScale,
  SCENE_HEIGHT,
  SCENE_WIDTH,
} from './perspective';

describe('projectLayer (off-axis virtual window projection)', () => {
  it('returns neutral scale and zero offset at centered default pose for any depth', () => {
    for (const depth of [-0.09, 0, 0.08, 0.38, 1.35]) {
      const p = projectLayer({ x: 0, y: 0, z: DEFAULT_VIEWER_Z }, depth, 1.2, 400, 150);
      expect(p.scale).toBeCloseTo(1.2);
      expect(p.offsetX).toBeCloseTo(0);
      expect(p.offsetY).toBeCloseTo(0);
    }
  });

  it('keeps the window glass plane (depth = 0) completely fixed for all viewer poses', () => {
    const p = projectLayer({ x: 1, y: -1, z: MIN_VIEWER_Z }, 0, 1.0, 460, 150);
    expect(p.scale).toBe(1.0);
    expect(p.offsetX).toBe(0);
    expect(p.offsetY).toBe(0);
  });

  it('shifts behind-glass layers right when head moves right (revealing the left side) and deepens shift with depth', () => {
    const near = projectLayer({ x: 1, y: 0, z: 1 }, 0.08, 1, 400, 150);
    const mid = projectLayer({ x: 1, y: 0, z: 1 }, 0.38, 1, 400, 150);
    const sky = projectLayer({ x: 1, y: 0, z: 1 }, 1.35, 1, 400, 150);
    const front = projectLayer({ x: 1, y: 0, z: 1 }, -0.09, 1, 400, 150);

    expect(near.offsetX).toBeGreaterThan(0);
    expect(mid.offsetX).toBeGreaterThan(near.offsetX);
    expect(sky.offsetX).toBeGreaterThan(mid.offsetX);
    // Objects slightly in front of the glass shift opposite to objects behind the glass.
    expect(front.offsetX).toBeLessThan(0);
  });

  it('widens FOV and separates near vs far scale when leaning closer (z < 1)', () => {
    const near = projectLayer({ x: 1, y: 0, z: MIN_VIEWER_Z }, 0.08, 1, 400, 150);
    const far = projectLayer({ x: 1, y: 0, z: MIN_VIEWER_Z }, 1.35, 1, 400, 150);
    const farNeutral = projectLayer({ x: 1, y: 0, z: DEFAULT_VIEWER_Z }, 1.35, 1, 400, 150);

    // Leaning closer shrinks behind-glass layers (wider view) while keeping near larger than far.
    expect(far.scale).toBeLessThan(1);
    expect(near.scale).toBeGreaterThan(far.scale);
    // Leaning closer also steepens the lateral parallax angle.
    expect(far.offsetX).toBeGreaterThan(farNeutral.offsetX);
  });

  it('narrows FOV (enlarges distant layers) when stepping back (z > 1)', () => {
    const near = projectLayer({ x: 0, y: 0, z: MAX_VIEWER_Z }, 0.08, 1, 400, 150);
    const far = projectLayer({ x: 0, y: 0, z: MAX_VIEWER_Z }, 1.35, 1, 400, 150);

    expect(near.scale).toBeGreaterThan(1);
    expect(far.scale).toBeGreaterThan(near.scale);
  });
});

describe('requiredSceneScale', () => {
  it('guarantees full viewport coverage at the worst-case corner (x = ±1, y = ±1, z = MIN_VIEWER_Z)', () => {
    const screenW = 1920;
    const screenH = 1080;
    const maxEyeX = screenW * 0.24;
    const maxEyeY = screenH * 0.14;
    const layers = [
      { depth: 1.35, bleed: true },
      { depth: 0.82, bleed: true },
      { depth: 0.38, bleed: true },
      { depth: 0.08, bleed: true },
    ];

    const sceneScale = requiredSceneScale(screenW, screenH, maxEyeX, maxEyeY, layers);

    for (const layer of layers) {
      const p = projectLayer(
        { x: 1, y: 1, z: MIN_VIEWER_Z },
        layer.depth,
        sceneScale,
        maxEyeX,
        maxEyeY,
      );
      const halfW = ((SCENE_WIDTH + BLEED_X * 2) * p.scale) / 2;
      const halfH = ((SCENE_HEIGHT + BLEED_Y * 2) * p.scale) / 2;

      expect(halfW - Math.abs(p.offsetX)).toBeGreaterThanOrEqual(screenW / 2 - 1e-6);
      expect(halfH - Math.abs(p.offsetY)).toBeGreaterThanOrEqual(screenH / 2 - 1e-6);
    }
  });

  it('does not over-scale apartment scenes where depth > 0 layers are windowOnly', () => {
    const apartmentLayers = [
      { depth: 1.65, bleed: true, windowOnly: true },
      { depth: 0.85, bleed: true, windowOnly: true },
      { depth: 0 },
      { depth: -0.04 },
      { depth: -0.09 },
    ];
    expect(requiredSceneScale(1920, 1080, 460, 150, apartmentLayers)).toBeCloseTo(1);
  });
});
