import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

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
  /** Renders the scene through the effect chain to the screen. */
  render(time: number): void;
  /** `width`/`height` in CSS pixels; the pixel ratio is taken from the renderer. */
  setSize(width: number, height: number): void;
  /** Bloom strength – brighter lamps at night glow more. */
  setBloom(strength: number): void;
  dispose(): void;
}

/**
 * Photographic finish for a scene: HDR rendering with MSAA, bloom around the bright
 * things (sky behind the glass, lamps), tone mapping, then vignette and film grain.
 */
export function createPostFx(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  options: { animateGrain: boolean },
): PostFx {
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.2, 0.55, 0.92);
  const lens = new ShaderPass(lensShader);
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  composer.addPass(lens);

  return {
    render(time) {
      if (options.animateGrain) lens.uniforms.uTime.value = time;
      composer.render();
    },
    setSize(width, height) {
      composer.setPixelRatio(renderer.getPixelRatio());
      composer.setSize(width, height);
    },
    setBloom(strength) {
      bloom.strength = strength;
    },
    dispose() {
      bloom.dispose();
      lens.dispose();
      composer.dispose();
      target.dispose();
    },
  };
}
