import * as THREE from 'three';

/**
 * Captures the scene around a point into a cube map and pre-filters it (PMREM), so it can
 * be used as image-based lighting or as a blurry reflection. Capturing from the viewer's
 * position mirrored across a plane gives the planar reflection of that plane.
 */
export interface EnvironmentProbe {
  /** Renders the scene from `position` and returns the filtered environment texture. */
  capture(scene: THREE.Scene, position: THREE.Vector3): THREE.Texture;
  dispose(): void;
}

export function createEnvironmentProbe(
  renderer: THREE.WebGLRenderer,
  size: number,
  layers: readonly number[] = [],
): EnvironmentProbe {
  // Half floats keep the brightness of lamps and the sky above 1.
  const target = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType });
  const cubeCamera = new THREE.CubeCamera(0.05, 60, target);
  for (const layer of layers) cubeCamera.layers.enable(layer);
  const pmrem = new THREE.PMREMGenerator(renderer);
  let filtered: THREE.WebGLCubeRenderTarget | null = null;

  return {
    capture(scene, position) {
      cubeCamera.position.copy(position);
      cubeCamera.update(renderer, scene);
      // Reusing the target keeps the texture identity, so materials need no update.
      filtered = pmrem.fromCubemap(target.texture, filtered);
      return filtered.texture;
    },
    dispose() {
      filtered?.dispose();
      pmrem.dispose();
      target.dispose();
    },
  };
}
