import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { PostFxMode } from '../utils/quality';

// Camera-like finish applied after tone mapping: darker corners and a little sensor noise.
const lensShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uVignette: { value: 0.28 },
    uGrain: { value: 0.022 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uVignette;
    uniform float uGrain;
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec3 color = texture2D(tDiffuse, vUv).rgb;
      float corner = smoothstep(0.3, 0.95, length(vUv - 0.5) * 1.3);
      color *= 1.0 - uVignette * corner;
      float noise = hash12(gl_FragCoord.xy + fract(uTime) * 417.0) - 0.5;
      color += noise * uGrain;
      gl_FragColor = vec4(color, 1.0);
    }
  `,
};

export interface PostFx {
  /** Renders the scene through the effect chain (or directly on `direct` mode) to the screen. */
  render(time: number): void;
  /** `width`/`height` in CSS pixels; the pixel ratio is taken from the renderer. */
  setSize(width: number, height: number): void;
  /** Bloom strength – brighter lamps at night glow more. */
  setBloom(strength: number): void;
  /** Switches between `full`, `lite` (no film grain pass), and `direct` (zero post-fx overhead). */
  setMode(mode: PostFxMode): void;
  dispose(): void;
}

/**
 * Photographic finish for a scene: HDR rendering with configurable MSAA, half-resolution bloom
 * around bright areas, tone mapping, and optional vignette + film grain. In `direct` mode it
 * bypasses EffectComposer completely so weaker GPUs render smoothly in a single pass.
 */
export function createPostFx(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  options: { animateGrain: boolean; mode?: PostFxMode; samples?: number },
): PostFx {
  const maxSamples = renderer.capabilities.maxSamples ?? 4;
  const samples = Math.min(options.samples ?? 4, maxSamples);

  let mode: PostFxMode = options.mode ?? 'full';
  let bloomStrength = 0.2;
  let lastWidth = 1;
  let lastHeight = 1;

  // Lazily create composer resources only when non-direct mode is actually used.
  let target: THREE.WebGLRenderTarget | null = null;
  let composer: EffectComposer | null = null;
  let bloom: UnrealBloomPass | null = null;
  let lens: ShaderPass | null = null;

  const syncPasses = (): void => {
    if (!bloom || !lens) return;
    bloom.strength = bloomStrength;
    bloom.enabled = mode !== 'direct' && bloomStrength > 0.01;
    lens.enabled = mode === 'full';
  };

  const applyComposerSize = (): void => {
    if (!composer || !bloom) return;
    const pr = renderer.getPixelRatio();
    composer.setPixelRatio(pr);
    composer.setSize(lastWidth, lastHeight);
    // Bloom is heavily blurred anyway: running it at half resolution cuts fill-rate by ~4×.
    const bw = Math.max(1, Math.floor((lastWidth * pr) * 0.5));
    const bh = Math.max(1, Math.floor((lastHeight * pr) * 0.5));
    bloom.setSize(bw, bh);
  };

  const ensureComposer = (): void => {
    if (composer) return;
    target = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples,
      stencilBuffer: false,
    });
    composer = new EffectComposer(renderer, target);
    bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), bloomStrength, 0.55, 0.92);
    lens = new ShaderPass(lensShader);
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
    composer.addPass(lens);
    syncPasses();
    applyComposerSize();
  };

  if (mode !== 'direct') {
    ensureComposer();
  }

  return {
    render(time) {
      if (mode === 'direct') {
        renderer.render(scene, camera);
        return;
      }
      ensureComposer();
      if (options.animateGrain && lens && lens.enabled) {
        lens.uniforms.uTime.value = time;
      }
      composer!.render();
    },
    setSize(width, height) {
      lastWidth = width;
      lastHeight = height;
      applyComposerSize();
    },
    setBloom(strength) {
      bloomStrength = strength;
      syncPasses();
    },
    setMode(nextMode) {
      if (mode === nextMode) return;
      mode = nextMode;
      if (mode !== 'direct') {
        ensureComposer();
      }
      syncPasses();
    },
    dispose() {
      bloom?.dispose();
      lens?.dispose();
      composer?.dispose();
      target?.dispose();
      bloom = null;
      lens = null;
      composer = null;
      target = null;
    },
  };
}
