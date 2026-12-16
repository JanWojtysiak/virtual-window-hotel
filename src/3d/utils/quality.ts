// Pure hardware-tier detection and adaptive FPS governor for the 3D window view.

export type QualityTier = 'low' | 'medium' | 'high';
export type QualityPreference = 'auto' | QualityTier;
export type PostFxMode = 'direct' | 'lite' | 'full';

export interface QualityPreset {
  tier: QualityTier;
  /** Cap on window.devicePixelRatio. */
  maxPixelRatio: number;
  /** Resolution multiplier for the refracted outdoor render target (0..1). */
  outsideScale: number;
  /** Post-processing pipeline level (`direct` skips EffectComposer & bloom completely). */
  postFx: PostFxMode;
  /** MSAA samples on the HDR EffectComposer render target. */
  msaaSamples: number;
  /** Mesh grid subdivisions for PhotoRelief (segments × segments quads per layer). */
  reliefSegments: number;
  /** Directional sun shadow map resolution (baked statically once). */
  shadowMapSize: number;
  /** Cube-map resolution for the room IBL probe. */
  roomProbeSize: number;
  /** Cube-map resolution for the planar floor reflection probe. */
  floorProbeSize: number;
}

export const QUALITY_PRESETS: Record<QualityTier, QualityPreset> = {
  high: {
    tier: 'high',
    maxPixelRatio: 1.75,
    outsideScale: 0.85,
    postFx: 'full',
    msaaSamples: 4,
    reliefSegments: 224,
    shadowMapSize: 1024,
    roomProbeSize: 128,
    floorProbeSize: 256,
  },
  medium: {
    tier: 'medium',
    maxPixelRatio: 1.25,
    outsideScale: 0.7,
    postFx: 'lite',
    msaaSamples: 2,
    reliefSegments: 160,
    shadowMapSize: 1024,
    roomProbeSize: 64,
    floorProbeSize: 128,
  },
  low: {
    tier: 'low',
    maxPixelRatio: 1.0,
    outsideScale: 0.58,
    postFx: 'direct',
    msaaSamples: 0,
    reliefSegments: 128,
    shadowMapSize: 512,
    roomProbeSize: 64,
    floorProbeSize: 128,
  },
};

export interface HardwareHints {
  rendererName?: string;
  hardwareConcurrency?: number;
  deviceMemory?: number;
  isCoarsePointer?: boolean;
}

const SOFTWARE_OR_WEAK_GPU_RE =
  /swiftshader|llvmpipe|softpipe|microsoft basic render|intel.*(hd graphics|uhd graphics|gma)|mali-4|adreno\s*\(tm\)\s*[345]/i;

const INTEGRATED_GPU_RE = /intel|apple gpu|radeon\(tm\) graphics|vega|mali|adreno|powervr/i;

/** Picks a sensible starting quality tier from browser/GPU hints so weak hardware starts smooth. */
export function detectHardwareTier(hints: HardwareHints): QualityTier {
  const gpu = hints.rendererName ?? '';
  if (gpu && SOFTWARE_OR_WEAK_GPU_RE.test(gpu)) {
    return 'low';
  }
  if (
    (hints.deviceMemory !== undefined && hints.deviceMemory <= 4) ||
    (hints.hardwareConcurrency !== undefined && hints.hardwareConcurrency <= 4)
  ) {
    return 'low';
  }
  if (hints.isCoarsePointer || (gpu && INTEGRATED_GPU_RE.test(gpu))) {
    return 'medium';
  }
  return 'high';
}

export interface DynamicSettings {
  /** Additional resolution scale in [0.7, 1.0] applied on top of the tier's maxPixelRatio. */
  resolutionScale: number;
  postFx: PostFxMode;
}

const RES_STEPS = [1.0, 0.85, 0.72] as const;

/**
 * Monitors frame times and gently steps down resolution (and then disables post-processing)
 * when FPS stays below 38 FPS, or steps back up after sustained 55+ FPS.
 */
export class AdaptiveQualityController {
  private readonly maxPostFx: PostFxMode;
  private resIndex = 0;
  private postFx: PostFxMode;
  private lowTime = 0;
  private highTime = 0;
  private avgDt = 1 / 60;

  public constructor(initialPostFx: PostFxMode) {
    this.maxPostFx = initialPostFx;
    this.postFx = initialPostFx;
  }

  public get settings(): DynamicSettings {
    return {
      resolutionScale: RES_STEPS[this.resIndex],
      postFx: this.postFx,
    };
  }

  /**
   * Feeds the latest frame delta (seconds). Returns updated settings if a tier step occurred,
   * or `null` when nothing changed.
   */
  public recordFrame(dtSeconds: number): DynamicSettings | null {
    // Ignore tab-switch spikes or zero/negative deltas.
    if (dtSeconds <= 0 || dtSeconds > 0.25) return null;

    this.avgDt = this.avgDt * 0.9 + dtSeconds * 0.1;
    const fps = 1 / Math.max(this.avgDt, 1e-4);

    if (fps < 38) {
      this.lowTime += dtSeconds;
      this.highTime = 0;
      if (this.lowTime >= 1.5) {
        this.lowTime = 0;
        if (this.stepDown()) return this.settings;
      }
    } else if (fps > 54) {
      this.highTime += dtSeconds;
      this.lowTime = 0;
      if (this.highTime >= 4.0) {
        this.highTime = 0;
        if (this.stepUp()) return this.settings;
      }
    } else {
      this.lowTime = Math.max(0, this.lowTime - dtSeconds * 0.5);
      this.highTime = Math.max(0, this.highTime - dtSeconds * 0.5);
    }

    return null;
  }

  public reset(postFx: PostFxMode): void {
    this.resIndex = 0;
    this.postFx = postFx;
    this.lowTime = 0;
    this.highTime = 0;
    this.avgDt = 1 / 60;
  }

  private stepDown(): boolean {
    if (this.resIndex < RES_STEPS.length - 1) {
      this.resIndex++;
      return true;
    }
    if (this.postFx === 'full') {
      this.postFx = 'lite';
      return true;
    }
    if (this.postFx === 'lite') {
      this.postFx = 'direct';
      return true;
    }
    return false;
  }

  private stepUp(): boolean {
    if (this.postFx !== this.maxPostFx) {
      if (this.postFx === 'direct') {
        this.postFx = this.maxPostFx === 'full' ? 'lite' : this.maxPostFx;
        return true;
      }
      if (this.postFx === 'lite' && this.maxPostFx === 'full') {
        this.postFx = 'full';
        return true;
      }
    }
    if (this.resIndex > 0) {
      this.resIndex--;
      return true;
    }
    return false;
  }
}
