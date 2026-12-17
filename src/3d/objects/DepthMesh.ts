import * as THREE from 'three';
import { createPhotoRelief, type DepthMeshSource } from './PhotoRelief';

export type { DepthMeshSource } from './PhotoRelief';

export interface DepthMeshOptions {
  /** How far (in plane heights) the nearest point sticks out. */
  depthScale: number;
  /** Blur radius in grid cells applied to the depth before displacing. */
  smoothing: number;
  /**
   * Max surface slope (dz / dxy) before a triangle counts as "stretched" across a depth
   * jump and is discarded. 1 = 45°, 3 ≈ 72°. Use a huge value (e.g. 1e9) to keep every triangle.
   */
  edgeThreshold: number;
  /** Debug: paint discarded triangles red instead of removing them. */
  showEdges: boolean;
  /** Pauses rendering (e.g. while WebGPU AI depth inference uses the GPU). */
  paused?: boolean;
  /** True while new layers are computed in the worker (e.g. after moving a slider). */
  onLayersPending?(pending: boolean): void;
  /** Called when the WebGL context is lost (false) or restored (true). */
  onContextChange?(ok: boolean): void;
}

/** Thrown when the browser cannot create a WebGL context. */
export class WebGLUnavailableError extends Error {
  constructor(cause?: unknown) {
    super('WebGL jest niedostępny w tej przeglądarce lub na tym urządzeniu');
    this.name = 'WebGLUnavailableError';
    this.cause = cause;
  }
}

export interface DepthMeshHandle {
  setSource(source: DepthMeshSource): void;
  setDepthScale(value: number): void;
  setSmoothing(value: number): void;
  setEdgeThreshold(value: number): void;
  setShowEdges(value: boolean): void;
  setPaused(paused: boolean): void;
  dispose(): void;
}

export function createRenderer(params: THREE.WebGLRendererParameters = {}): THREE.WebGLRenderer {
  try {
    return new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
      ...params,
    });
  } catch (err) {
    throw new WebGLUnavailableError(err);
  }
}

/**
 * Shows a photo as a bas-relief (see createPhotoRelief). Moving the mouse over `host`
 * moves the camera on a small arc. Pauses automatically when scrolled off-screen or hidden.
 */
export function mountDepthMesh(
  host: HTMLElement,
  source: DepthMeshSource,
  options: DepthMeshOptions,
): DepthMeshHandle {
  const renderer = createRenderer();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 100);

  let disposed = false;
  let paused = Boolean(options.paused);
  let inViewport = true;
  let pageVisible = !document.hidden;
  let dirty = true;
  let loopActive = false;
  let lastTime: number | null = null;

  let distance = 2;
  const MAX_ANGLE = 0.35; // radians at the edge of the canvas
  const target = new THREE.Vector2(0, 0);
  const current = new THREE.Vector2(0, 0);

  const canRun = (): boolean => !disposed && inViewport && pageVisible && !paused;

  const tick = (now: number): void => {
    if (!canRun()) {
      loopActive = false;
      lastTime = null;
      renderer.setAnimationLoop(null);
      return;
    }
    const dt = lastTime === null ? 1 / 60 : Math.min(0.1, Math.max(0, (now - lastTime) / 1000));
    lastTime = now;
    const alpha = 1 - Math.exp(-5.0 * dt);
    current.lerp(target, alpha);
    const moving = current.distanceToSquared(target) > 1e-7;
    if (!moving) current.copy(target);

    const yaw = current.x * MAX_ANGLE;
    const pitch = current.y * MAX_ANGLE * 0.7;
    camera.position.set(
      distance * Math.sin(yaw) * Math.cos(pitch),
      distance * Math.sin(pitch),
      distance * Math.cos(yaw) * Math.cos(pitch),
    );
    camera.lookAt(0, 0, 0);
    renderer.render(scene, camera);
    dirty = false;

    if (!moving) {
      loopActive = false;
      lastTime = null;
      renderer.setAnimationLoop(null);
    }
  };

  const wake = (): void => {
    dirty = true;
    if (!loopActive && canRun()) {
      loopActive = true;
      lastTime = null;
      renderer.setAnimationLoop(tick);
    }
  };

  const relief = createPhotoRelief(source, {
    ...options,
    segments: 160,
    maxAnisotropy: Math.min(renderer.capabilities.getMaxAnisotropy(), 4),
    onLayersReady: wake,
  });
  scene.add(relief.object);

  const updateDistance = (): void => {
    const vFov = THREE.MathUtils.degToRad(camera.fov);
    const fitHeight = 0.5 / Math.tan(vFov / 2);
    const fitWidth = relief.aspect / 2 / (Math.tan(vFov / 2) * camera.aspect);
    distance = Math.max(fitHeight, fitWidth) * 1.12;
  };

  // --- WebGL context loss (GPU reset, too many contexts, mobile tab in background). ---
  const canvas = renderer.domElement;
  const onContextLost = (e: Event): void => {
    e.preventDefault();
    options.onContextChange?.(false);
  };
  const onContextRestored = (): void => {
    relief.reupload();
    options.onContextChange?.(true);
    wake();
  };
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);

  const resize = (): void => {
    const w = Math.max(host.clientWidth, 1);
    const h = Math.max(host.clientHeight, 1);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    updateDistance();
    wake();
  };
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(host);
  resize();

  const onPointerMove = (e: PointerEvent): void => {
    const rect = host.getBoundingClientRect();
    target.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      ((e.clientY - rect.top) / rect.height) * 2 - 1,
    );
    wake();
  };
  const onPointerLeave = (): void => {
    target.set(0, 0);
    wake();
  };
  host.addEventListener('pointermove', onPointerMove);
  host.addEventListener('pointerleave', onPointerLeave);

  // Pause rendering when scrolled off-screen or when the browser tab is hidden.
  const intersectionObserver =
    typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(
          (entries) => {
            inViewport = entries.some((entry) => entry.isIntersecting);
            if (inViewport && (dirty || current.distanceToSquared(target) > 1e-7)) wake();
          },
          { threshold: 0.01 },
        )
      : null;
  intersectionObserver?.observe(host);

  const onVisibilityChange = (): void => {
    pageVisible = !document.hidden;
    if (pageVisible && (dirty || current.distanceToSquared(target) > 1e-7)) wake();
  };
  document.addEventListener('visibilitychange', onVisibilityChange);
  wake();

  return {
    setSource(nextSource) {
      relief.setSource(nextSource);
      updateDistance();
      wake();
    },
    setDepthScale(value) {
      relief.setDepthScale(value);
      wake();
    },
    setSmoothing: relief.setSmoothing,
    setEdgeThreshold(value) {
      relief.setEdgeThreshold(value);
      wake();
    },
    setShowEdges(value) {
      relief.setShowEdges(value);
      wake();
    },
    setPaused(nextPaused) {
      if (paused === nextPaused) return;
      paused = nextPaused;
      if (!paused) wake();
    },
    dispose() {
      disposed = true;
      loopActive = false;
      renderer.setAnimationLoop(null);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      intersectionObserver?.disconnect();
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      resizeObserver.disconnect();
      host.removeEventListener('pointermove', onPointerMove);
      host.removeEventListener('pointerleave', onPointerLeave);
      relief.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
