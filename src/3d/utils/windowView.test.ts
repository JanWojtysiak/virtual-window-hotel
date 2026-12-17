import { describe, expect, it } from 'vitest';
import {
  dayNight,
  eyeDistanceFactor,
  fitVerticalFov,
  idleSway,
  introProgress,
  leaningGlazing,
  mirrorHeight,
  mullionPositions,
  offAxisFrustum,
  offAxisScreenHalfExtents,
  outdoorHalfExtents,
  outdoorPlaneScale,
  smoothFactor,
} from './windowView';
import { generateSmudgeMap } from './smudgeMap';

describe('outdoorHalfExtents', () => {
  it('equals the opening when the plane touches the wall and the viewer is still', () => {
    const r = outdoorHalfExtents({
      openingWidth: 1.2,
      openingHeight: 1.5,
      viewerDistance: 2,
      viewerRangeX: 0,
      viewerRangeY: 0,
      planeDistance: 0,
    });
    expect(r.halfWidth).toBeCloseTo(0.6);
    expect(r.halfHeight).toBeCloseTo(0.75);
  });

  it('grows with plane distance and viewer movement', () => {
    const base = {
      openingWidth: 1.2,
      openingHeight: 1.5,
      viewerDistance: 2,
      viewerRangeX: 0,
      viewerRangeY: 0,
      planeDistance: 4,
    };
    const still = outdoorHalfExtents(base);
    // k = 3 → 0.6 * 3
    expect(still.halfWidth).toBeCloseTo(1.8);
    const moving = outdoorHalfExtents({ ...base, viewerRangeX: 0.4 });
    // -0.4 + (0.6 + 0.4) * 3 = 2.6
    expect(moving.halfWidth).toBeCloseTo(2.6);
  });
});

describe('outdoorPlaneScale', () => {
  it('covers both dimensions', () => {
    const s = outdoorPlaneScale(1.5, 3, 1, 1);
    expect(s * 1.5).toBeGreaterThanOrEqual(6 - 1e-9);
    expect(s).toBeGreaterThanOrEqual(2);
  });
});

describe('dayNight', () => {
  it('interpolates and clamps', () => {
    expect(dayNight(1, 0, 0.25)).toBeCloseTo(0.75);
    expect(dayNight(1, 0, 2)).toBe(0);
    expect(dayNight(1, 0, -1)).toBe(1);
  });
});

describe('mullionPositions', () => {
  it('splits the glazing into equal panes', () => {
    const xs = mullionPositions(4.8, 3);
    expect(xs).toHaveLength(2);
    expect(xs[0]).toBeCloseTo(-0.8);
    expect(xs[1]).toBeCloseTo(0.8);
  });

  it('has no mullions for a single pane', () => {
    expect(mullionPositions(2, 1)).toEqual([]);
  });
});

describe('fitVerticalFov', () => {
  const shownHeight = (fov: number, distance: number) => 2 * distance * Math.tan(fov / 2);

  it('fits the height on wide screens', () => {
    expect(shownHeight(fitVerticalFov(4, 3, 3, 2), 3)).toBeCloseTo(3);
  });

  it('fits the width on slightly narrow screens', () => {
    // 4 / 1.2 = 3.33 m tall frustum shows the full 4 m width.
    expect(shownHeight(fitVerticalFov(4, 3, 3, 1.2), 3)).toBeCloseTo(4 / 1.2);
  });

  it('crops the sides on portrait screens instead of zooming out forever', () => {
    expect(shownHeight(fitVerticalFov(4, 3, 3, 0.5, 1.45), 3)).toBeCloseTo(3 * 1.45);
  });
});

describe('leaningGlazing', () => {
  it('is a plain vertical pane without tilt', () => {
    const g = leaningGlazing(4, 0);
    expect(g.slantHeight).toBeCloseTo(4);
    expect(g.topSetback).toBeCloseTo(0);
    expect(g.centerSetback).toBeCloseTo(0);
  });

  it('gets longer and sets the top back when leaning out', () => {
    const tilt = Math.PI / 12; // 15°
    const g = leaningGlazing(4, tilt);
    expect(g.slantHeight).toBeGreaterThan(4);
    // The slanted pane, its vertical height and the setback form a right triangle.
    expect(g.slantHeight ** 2).toBeCloseTo(16 + g.topSetback ** 2);
    expect(g.centerSetback).toBeCloseTo(g.topSetback / 2);
  });
});

describe('introProgress', () => {
  it('starts at 0, ends at 1 and eases out', () => {
    expect(introProgress(0, 2)).toBe(0);
    expect(introProgress(2, 2)).toBe(1);
    expect(introProgress(5, 2)).toBe(1);
    expect(introProgress(1, 2)).toBeGreaterThan(0.5);
  });
});

describe('idleSway', () => {
  it('stays inside -1..1', () => {
    for (let t = 0; t < 600; t += 0.7) {
      const { x, y } = idleSway(t);
      expect(Math.abs(x)).toBeLessThanOrEqual(1);
      expect(Math.abs(y)).toBeLessThanOrEqual(1);
    }
  });
});

describe('generateSmudgeMap', () => {
  it('is deterministic per seed and has some smudges', () => {
    const a = generateSmudgeMap(64, 7);
    const b = generateSmudgeMap(64, 7);
    const c = generateSmudgeMap(64, 8);
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    expect(a.length).toBe(64 * 64);
    const dirty = a.filter((v) => v > 20).length;
    expect(dirty).toBeGreaterThan(64);
    expect(dirty).toBeLessThan(64 * 64);
  });
});

describe('mirrorHeight', () => {
  it('mirrors a point across a horizontal plane', () => {
    expect(mirrorHeight(1.65, 0)).toBeCloseTo(-1.65);
    expect(mirrorHeight(-0.45, -2.1)).toBeCloseTo(-3.75);
  });

  it('keeps points on the plane in place and is its own inverse', () => {
    expect(mirrorHeight(-2.1, -2.1)).toBeCloseTo(-2.1);
    expect(mirrorHeight(mirrorHeight(0.7, -2.1), -2.1)).toBeCloseTo(0.7);
  });
});

describe('eyeDistanceFactor', () => {
  it('returns 1 inside the deadzone or on invalid inputs', () => {
    expect(eyeDistanceFactor(60, 60)).toBe(1);
    expect(eyeDistanceFactor(61, 60)).toBe(1);
    expect(eyeDistanceFactor(0, 60)).toBe(1);
  });

  it('decreases (< 1) when leaning closer and increases (> 1) when stepping back', () => {
    expect(eyeDistanceFactor(90, 60)).toBeLessThan(1);
    expect(eyeDistanceFactor(40, 60)).toBeGreaterThan(1);
  });

  it('clamps extreme distances into [minZ, maxZ]', () => {
    expect(eyeDistanceFactor(300, 60, 0.04, 0.85, 0.68, 1.45)).toBeCloseTo(0.68);
    expect(eyeDistanceFactor(10, 60, 0.04, 0.85, 0.68, 1.45)).toBeCloseTo(1.45);
  });
});

describe('smoothFactor', () => {
  it('is 0 when dt is 0 and approaches 1 for larger dt', () => {
    expect(smoothFactor(0, 8)).toBe(0);
    expect(smoothFactor(1 / 60, 8)).toBeGreaterThan(0);
    expect(smoothFactor(1 / 30, 8)).toBeGreaterThan(smoothFactor(1 / 60, 8));
  });
});

describe('offAxisScreenHalfExtents', () => {
  it('preserves viewport aspect ratio and stays inside maxWidth × maxHeight', () => {
    for (const aspect of [0.5625, 1, 4 / 3, 16 / 10, 16 / 9, 21 / 9, 32 / 9]) {
      const { halfWidth, halfHeight } = offAxisScreenHalfExtents(8, 4.2, aspect);
      expect(halfWidth / halfHeight).toBeCloseTo(aspect, 6);
      expect(halfWidth * 2).toBeLessThanOrEqual(8 + 1e-9);
      expect(halfHeight * 2).toBeLessThanOrEqual(4.2 + 1e-9);
    }
  });
});

describe('offAxisFrustum', () => {
  /** Simulates Three.js Matrix4.makePerspective + unrotated camera translation at (eyeX, eyeY, eyeZ). */
  function projectToNdc(
    wx: number,
    wy: number,
    wz: number,
    eye: { x: number; y: number; z: number },
    f: ReturnType<typeof offAxisFrustum>,
  ): { x: number; y: number } {
    const vx = wx - eye.x;
    const vy = wy - eye.y;
    const vz = wz - eye.z;
    const m00 = (2 * f.near) / (f.right - f.left);
    const m11 = (2 * f.near) / (f.top - f.bottom);
    const a = (f.right + f.left) / (f.right - f.left);
    const b = (f.top + f.bottom) / (f.top - f.bottom);
    const wClip = -vz;
    return {
      x: (m00 * vx + a * vz) / wClip,
      y: (m11 * vy + b * vz) / wClip,
    };
  }

  it('glues every point on z = screenZ to fixed NDC pixels regardless of head movement', () => {
    const screenZ = 0.35;
    const halfW = 3.733;
    const halfH = 2.1;
    const eyes = [
      { x: 0, y: 0, z: 4.6 },
      { x: 0.9, y: -0.35, z: 4.6 },
      { x: -0.8, y: 0.25, z: 3.15 },
      { x: 0.4, y: 0.1, z: 6.5 },
    ];
    for (const eye of eyes) {
      const f = offAxisFrustum({
        eyeX: eye.x,
        eyeY: eye.y,
        eyeZ: eye.z,
        screenZ,
        screenHalfWidth: halfW,
        screenHalfHeight: halfH,
        near: 0.08,
        far: 60,
      });
      expect((f.right - f.left) / (f.top - f.bottom)).toBeCloseTo(halfW / halfH, 6);
      expect(projectToNdc(-halfW, -halfH, screenZ, eye, f)).toEqual({
        x: expect.closeTo(-1, 6),
        y: expect.closeTo(-1, 6),
      });
      expect(projectToNdc(halfW, halfH, screenZ, eye, f)).toEqual({
        x: expect.closeTo(1, 6),
        y: expect.closeTo(1, 6),
      });
      expect(projectToNdc(1.2, -0.7, screenZ, eye, f)).toEqual({
        x: expect.closeTo(1.2 / halfW, 6),
        y: expect.closeTo(-0.7 / halfH, 6),
      });
    }
  });

  it('produces positive parallax behind screenZ and negative (pop-out) parallax in front of screenZ', () => {
    const screenZ = 0.35;
    const eyeRight = { x: 0.8, y: 0, z: 4.6 };
    const f = offAxisFrustum({
      eyeX: eyeRight.x,
      eyeY: eyeRight.y,
      eyeZ: eyeRight.z,
      screenZ,
      screenHalfWidth: 3.733,
      screenHalfHeight: 2.1,
      near: 0.08,
      far: 60,
    });

    const behind = projectToNdc(0, 0, -2.5, eyeRight, f);
    const onScreen = projectToNdc(0, 0, screenZ, eyeRight, f);
    const inFront = projectToNdc(0, 0, 1.65, eyeRight, f);

    expect(onScreen.x).toBeCloseTo(0, 6);
    // Moving head right shifts background right (+x) and protruding foreground left (-x).
    expect(behind.x).toBeGreaterThan(0);
    expect(inFront.x).toBeLessThan(0);
  });
});
