import { describe, expect, it } from 'vitest';
import { AdaptiveQualityController, detectHardwareTier, QUALITY_PRESETS } from './quality';

describe('detectHardwareTier', () => {
  it('picks low for software renderers or weak integrated GPUs', () => {
    expect(detectHardwareTier({ rendererName: 'Google SwiftShader' })).toBe('low');
    expect(detectHardwareTier({ rendererName: 'Intel(R) UHD Graphics 620' })).toBe('low');
    expect(detectHardwareTier({ hardwareConcurrency: 4, deviceMemory: 8 })).toBe('low');
    expect(detectHardwareTier({ hardwareConcurrency: 8, deviceMemory: 4 })).toBe('low');
  });

  it('picks medium for mobile or modern integrated GPUs with sufficient CPU/RAM', () => {
    expect(
      detectHardwareTier({
        rendererName: 'Apple GPU',
        hardwareConcurrency: 8,
        deviceMemory: 8,
      }),
    ).toBe('medium');
    expect(
      detectHardwareTier({
        rendererName: 'NVIDIA GeForce RTX 4060',
        hardwareConcurrency: 8,
        deviceMemory: 16,
        isCoarsePointer: true,
      }),
    ).toBe('medium');
  });

  it('picks high for dedicated desktop GPUs', () => {
    expect(
      detectHardwareTier({
        rendererName: 'NVIDIA GeForce RTX 3070',
        hardwareConcurrency: 12,
        deviceMemory: 16,
        isCoarsePointer: false,
      }),
    ).toBe('high');
  });
});

describe('AdaptiveQualityController', () => {
  it('steps down resolution and then postFx under sustained low FPS', () => {
    const ctrl = new AdaptiveQualityController('full');
    expect(ctrl.settings).toEqual({ resolutionScale: 1.0, postFx: 'full' });

    // Simulate sustained ~20 FPS (dt = 0.05s) for several seconds.
    const updates = [];
    for (let i = 0; i < 200; i++) {
      const next = ctrl.recordFrame(0.05);
      if (next) updates.push(next);
    }

    expect(updates.length).toBeGreaterThanOrEqual(3);
    expect(ctrl.settings.resolutionScale).toBeLessThan(1.0);
    expect(ctrl.settings.postFx).toBe('direct');
  });

  it('recovers smoothly after sustained 60 FPS', () => {
    const ctrl = new AdaptiveQualityController('lite');
    for (let i = 0; i < 150; i++) ctrl.recordFrame(0.05);
    expect(ctrl.settings.postFx).toBe('direct');

    for (let i = 0; i < 900; i++) ctrl.recordFrame(1 / 60);
    expect(ctrl.settings.postFx).toBe('lite');
    expect(ctrl.settings.resolutionScale).toBe(1.0);
  });

  it('ignores background tab spikes (dt > 0.25s)', () => {
    const ctrl = new AdaptiveQualityController('full');
    for (let i = 0; i < 20; i++) {
      expect(ctrl.recordFrame(2.0)).toBeNull();
    }
    expect(ctrl.settings).toEqual({ resolutionScale: 1.0, postFx: 'full' });
  });

  it('orders presets monotonically from low to high', () => {
    expect(QUALITY_PRESETS.low.reliefSegments).toBeLessThan(QUALITY_PRESETS.medium.reliefSegments);
    expect(QUALITY_PRESETS.medium.reliefSegments).toBeLessThan(QUALITY_PRESETS.high.reliefSegments);
    expect(QUALITY_PRESETS.low.maxPixelRatio).toBeLessThan(QUALITY_PRESETS.high.maxPixelRatio);
  });
});
