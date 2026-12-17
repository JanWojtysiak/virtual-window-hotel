import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import { createPostFx } from '../core/PostFx';
import { createEnvironmentProbe } from '../lighting/EnvironmentProbe';
import { createRenderer } from '../objects/DepthMesh';
import { createPhotoRelief, type DepthMeshSource } from '../objects/PhotoRelief';
import { createWindowFrame, GLAZING, loadWindowModel, WINDOW } from '../objects/WindowFrame';
import { createWindowGlass } from '../objects/WindowGlass';
import { createWindowPopOut } from '../objects/WindowPopOut';
import {
  AdaptiveQualityController,
  detectHardwareTier,
  QUALITY_PRESETS,
  type PostFxMode,
  type QualityPreference,
  type QualityTier,
} from '../utils/quality';
import {
  dayNight,
  eyeDistanceFactor,
  idleSway,
  introProgress,
  mirrorHeight,
  offAxisFrustum,
  offAxisScreenHalfExtents,
  outdoorHalfExtents,
  outdoorPlaneScale,
  smoothFactor,
} from '../utils/windowView';

import { createHeadTrackingSocket } from '../../utils/headTrackingSocket';

/** Camera layer with everything that is behind the glass (rendered into a texture first). */
const OUTSIDE_LAYER = 1;

/** World-space Z plane of the physical monitor (`Z_screen`).
 * Everything at `z = SCREEN_Z` stays glued to monitor pixels; `z < SCREEN_Z` sits inside the window
 * behind the screen; `z > SCREEN_Z` protrudes out of the monitor into the viewer's room. */
const SCREEN_Z = 0.35;
const CAMERA_NEAR = 0.08;
const CAMERA_FAR = 60;

/** Viewer (camera) setup, metres. The eye is VIEWER_HEIGHT relative to the opening centre
 * (negative = slightly below centre, ~1.9 m above the observation deck floor).
 * Ranges are calibrated ~1:1 to a ~60° webcam field of view at `VIEWER_DISTANCE - SCREEN_Z`. */
const VIEWER_DISTANCE = 4.6;
const VIEWER_HEIGHT = -0.2;
const VIEWER_RANGE_X = 1.65;
const VIEWER_RANGE_Y = 0.85;
/** Head distance range relative to VIEWER_DISTANCE (< 1 = leaning closer, > 1 = stepping back). */
const MIN_Z_FACTOR = 0.68;
const MAX_Z_FACTOR = 1.45;
const HEAD_PAN_X_SENSITIVITY = 1.3;
const HEAD_PAN_Y_SENSITIVITY = 1.3;
/** How far behind the glazing the photo stands. */
const OUTDOOR_DISTANCE = 5;
/** Intro: the viewer starts this far back in the room and walks up to the window. */
const INTRO_PULLBACK = 2.4;
const INTRO_DURATION = 3.2;
/** Seconds without pointer movement before the head starts swaying on its own. */
const IDLE_AFTER = 2.5;
/** Frames between two captures of the room environment while the lighting changes. */
const ENV_REFRESH_FRAMES = 8;

export interface WindowViewOptions {
  depthScale: number;
  smoothing: number;
  /** 0 = dry glass, 1 = heavy rain. */
  rain: number;
  /** 0 = calm, 1 = strong wind (slanted drops running down the glass). */
  wind: number;
  /** 0 = day, 1 = night (darker outside, lamp on, stronger reflections). */
  night: number;
  /** Whether to show the 3D element protruding in front of the screen (`z > Z_screen`, default `true`). */
  popOut?: boolean;
  /** Starting rendering quality preference (default `'auto'`). */
  quality?: QualityPreference;
  /** Pauses rendering while heavy background GPU tasks (like WebGPU depth inference) run. */
  paused?: boolean;
  onLayersPending?(pending: boolean): void;
  onContextChange?(ok: boolean): void;
  onQualityChange?(effectiveTier: QualityTier): void;
}

export interface WindowViewHandle {
  /** Replaces the outdoor photo and/or depth map in place without recreating the WebGL scene. */
  setSource(source: DepthMeshSource): void;
  setDepthScale(value: number): void;
  setSmoothing(value: number): void;
  setRain(value: number): void;
  setWind(value: number): void;
  setNight(value: number): void;
  setPopOut(visible: boolean): void;
  setQuality(preference: QualityPreference): void;
  setPaused(paused: boolean): void;
  /** Moves virtual viewer closer (positive delta) or farther (negative delta). */
  stepCloser(delta: number): void;
  /** Resets viewer distance to 1:1 and re-calibrates the webcam neutral eye distance. */
  resetDepth(): void;
  dispose(): void;
}

/** Reads the WebGL renderer string when available, to spot weak/software GPUs early. */
function readGpuRendererName(renderer: THREE.WebGLRenderer): string | undefined {
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) {
      return String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? '');
    }
    return String(gl.getParameter(gl.RENDERER) ?? '');
  } catch {
    return undefined;
  }
}

function effectiveTierFromDynamic(
  baseTier: QualityTier,
  postFx: PostFxMode,
  resScale: number,
): QualityTier {
  if (postFx === 'direct' || resScale < 0.8) return 'low';
  if (postFx === 'lite' || resScale < 0.95) return baseTier === 'high' ? 'medium' : baseTier;
  return baseTier;
}

/** Average colour of the top strip of the photo – used as "sky" behind the relief. */
function skyColor(image: TexImageSource): THREE.Color {
  const canvas = document.createElement('canvas');
  canvas.width = 8;
  canvas.height = 8;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || image instanceof ImageData || image instanceof VideoFrame) {
    return new THREE.Color(0x9ec3e6);
  }
  ctx.drawImage(image, 0, 0, 8, 8);
  const d = ctx.getImageData(0, 0, 8, 1).data;
  let r = 0;
  let g = 0;
  let b = 0;
  for (let i = 0; i < d.length; i += 4) {
    r += d[i];
    g += d[i + 1];
    b += d[i + 2];
  }
  const n = d.length / 4;
  return new THREE.Color().setRGB(r / n / 255, g / n / 255, b / n / 255, THREE.SRGBColorSpace);
}

export function mountWindowView(
  host: HTMLElement,
  source: DepthMeshSource,
  options: WindowViewOptions,
): WindowViewHandle {
  const renderer = createRenderer({ alpha: false });
  const detectedTier = detectHardwareTier({
    rendererName: readGpuRendererName(renderer),
    hardwareConcurrency: navigator.hardwareConcurrency,
    deviceMemory: (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
    isCoarsePointer: window.matchMedia('(pointer: coarse)').matches,
  });

  let qualityPref: QualityPreference = options.quality ?? 'auto';
  let currentPreset = QUALITY_PRESETS[qualityPref === 'auto' ? detectedTier : qualityPref];
  const adaptive = new AdaptiveQualityController(currentPreset.postFx);

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // Static room & sun: bake the shadow map once instead of re-rendering it every single frame.
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  host.appendChild(renderer.domElement);

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, CAMERA_NEAR, CAMERA_FAR);
  camera.quaternion.identity();
  camera.layers.enable(OUTSIDE_LAYER);

  let state = { rain: options.rain, wind: options.wind, night: options.night };
  /** True when the lighting changed and the environment maps have to be captured again. */
  let envDirty = true;
  /** True when `outsideTarget` (Pass 1) needs re-rendering due to relief, lighting, or resize changes. */
  let outsideDirty = true;

  // --- Outside: the photo relief, sized for the closest allowed head distance so leaning in
  // + sideways never reveals empty edges behind the glazing. ---
  const maxAniso = Math.min(
    renderer.capabilities.getMaxAnisotropy(),
    currentPreset.tier === 'low' ? 2 : 4,
  );
  const relief = createPhotoRelief(source, {
    depthScale: options.depthScale,
    smoothing: options.smoothing,
    edgeThreshold: 3,
    showEdges: false,
    segments: currentPreset.reliefSegments,
    maxAnisotropy: maxAniso,
    onLayersPending: options.onLayersPending,
    onLayersReady() {
      outsideDirty = true;
    },
  });
  const extents = outdoorHalfExtents({
    openingWidth: WINDOW.OPENING_WIDTH,
    openingHeight: WINDOW.OPENING_HEIGHT,
    viewerDistance: VIEWER_DISTANCE * MIN_Z_FACTOR,
    viewerRangeX: VIEWER_RANGE_X,
    // The eye sits off the opening centre, so cover the larger of the two vertical reaches.
    viewerRangeY: Math.abs(VIEWER_HEIGHT) + VIEWER_RANGE_Y,
    planeDistance: OUTDOOR_DISTANCE,
  });

  // 2-triangle proxy quad sharing the photo texture, used only while rendering blurry cubemap
  // environment probes so 12 cube faces never transform 150k+ relief triangles per capture.
  const probeGeometry = new THREE.PlaneGeometry(1, 1, 1, 1);
  const probeMaterial = new THREE.MeshBasicMaterial({ map: relief.imageTexture });
  const probeBackdrop = new THREE.Mesh(probeGeometry, probeMaterial);
  probeBackdrop.position.z = -OUTDOOR_DISTANCE;
  probeBackdrop.layers.set(OUTSIDE_LAYER);
  probeBackdrop.visible = false;
  scene.add(probeBackdrop);

  const updateOutdoorScale = (): void => {
    const scale = outdoorPlaneScale(relief.aspect, extents.halfWidth, extents.halfHeight, 1.04);
    relief.object.scale.setScalar(scale);
    probeBackdrop.scale.set(relief.aspect * scale, scale, 1);
  };
  updateOutdoorScale();
  relief.object.position.z = -OUTDOOR_DISTANCE;
  relief.object.traverse((o) => o.layers.set(OUTSIDE_LAYER));
  scene.add(relief.object);
  let currentImage = source.image;
  let daySky = skyColor(source.image);
  const nightSky = new THREE.Color(0x0b1224);
  const sky = new THREE.Color();

  // --- Inside: floor, ceiling, side walls, glazing profiles, and off-axis screen portal + protruding mug. ---
  const frame = createWindowFrame(maxAniso);
  scene.add(frame.object);
  const popOut = createWindowPopOut(SCREEN_Z, maxAniso);
  let popOutEnabled = options.popOut ?? true;
  popOut.setPopOutVisible(popOutEnabled);
  scene.add(popOut.object);
  let disposed = false;
  let model: THREE.Group | null = null;
  void loadWindowModel().then((m) => {
    if (!m || disposed) return;
    model = m;
    frame.profiles.visible = false;
    scene.add(m);
    renderer.shadowMap.needsUpdate = true;
    envDirty = true;
  });

  // --- Glass: refraction pass input + physical reflections. ---
  const glass = createWindowGlass(WINDOW.OPENING_WIDTH, GLAZING.slantHeight);
  glass.object.position.z = WINDOW.GLASS_Z - GLAZING.centerSetback;
  glass.object.rotation.x = -WINDOW.TILT;
  scene.add(glass.object);
  const outsideTarget = new THREE.WebGLRenderTarget(1, 1, {
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    colorSpace: THREE.SRGBColorSpace,
    stencilBuffer: false,
  });
  glass.setSceneTexture(outsideTarget.texture);

  // --- Lights: low sun through the glazing, big sky area light, fill, and frame LEDs. ---
  RectAreaLightUniformsLib.init();
  const floorY = -WINDOW.OPENING_HEIGHT / 2;
  const hemi = new THREE.HemisphereLight(0xfff6ea, 0x8f8a84, 0.3);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1dc, 3);
  sun.position.set(-3.2, 3.6, -6);
  sun.target.position.set(0.6, floorY, 1.8);
  sun.castShadow = true;
  sun.shadow.mapSize.set(currentPreset.shadowMapSize, currentPreset.shadowMapSize);
  sun.shadow.camera.left = -7;
  sun.shadow.camera.right = 7;
  sun.shadow.camera.top = 7;
  sun.shadow.camera.bottom = -7;
  sun.shadow.camera.near = 0.5;
  sun.shadow.camera.far = 18;
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.03;
  sun.shadow.radius = 3;
  scene.add(sun, sun.target);
  const skyLight = new THREE.RectAreaLight(0xffffff, 1, WINDOW.OPENING_WIDTH, GLAZING.slantHeight);
  skyLight.position.set(0, 0, WINDOW.GLASS_Z - GLAZING.centerSetback + 0.12);
  skyLight.rotation.set(WINDOW.TILT, Math.PI, 0);
  scene.add(skyLight);
  const moonColor = new THREE.Color(0x8fa6d8);
  const sunColor = new THREE.Color(0xfff1dc);
  const white = new THREE.Color(0xffffff);

  // --- Captured environment probes (sized to hardware tier). ---
  const roomProbe = createEnvironmentProbe(renderer, currentPreset.roomProbeSize, [OUTSIDE_LAYER]);
  const floorProbe = createEnvironmentProbe(renderer, currentPreset.floorProbeSize, [
    OUTSIDE_LAYER,
  ]);
  const roomProbePosition = new THREE.Vector3(0, 0, 2.4);
  const floorProbePosition = new THREE.Vector3(
    0,
    mirrorHeight(VIEWER_HEIGHT, floorY),
    VIEWER_DISTANCE,
  );
  scene.environmentIntensity = 0;
  const captureRoomProbe = (): void => {
    const intensity = scene.environmentIntensity;
    const reliefVisible = relief.object.visible;
    const popOutVisible = popOut.object.visible;
    scene.environmentIntensity = 0;
    glass.object.visible = false;
    relief.object.visible = false;
    popOut.object.visible = false;
    probeBackdrop.visible = true;
    const room = roomProbe.capture(scene, roomProbePosition);
    probeBackdrop.visible = false;
    popOut.object.visible = popOutVisible;
    relief.object.visible = reliefVisible;
    glass.object.visible = true;
    scene.environment = room;
    scene.environmentIntensity = intensity;
    glass.setEnvironment(room);
  };

  const captureFloorProbe = (): void => {
    const intensity = scene.environmentIntensity;
    const reliefVisible = relief.object.visible;
    scene.environmentIntensity = 0;
    glass.object.visible = false;
    frame.floor.visible = false;
    relief.object.visible = false;
    probeBackdrop.visible = true;
    const floorReflection = floorProbe.capture(scene, floorProbePosition);
    probeBackdrop.visible = false;
    relief.object.visible = reliefVisible;
    frame.floor.visible = true;
    glass.object.visible = true;
    scene.environmentIntensity = intensity;
    frame.setFloorReflection(floorReflection);
  };

  const postFx = createPostFx(renderer, scene, camera, {
    animateGrain: !reducedMotion,
    mode: currentPreset.postFx,
    samples: currentPreset.msaaSamples,
  });

  const applyLighting = (): void => {
    const n = state.night;
    const wet = state.rain;
    const outside = dayNight(1, 0.32, n) * (1 - wet * 0.18);
    const tintR = outside * dayNight(1, 0.75, n);
    const tintG = outside * dayNight(1, 0.85, n);
    const tintB = outside;
    relief.setTint(tintR, tintG, tintB);
    probeMaterial.color.setRGB(tintR * 0.925, tintG * 0.925, tintB * 0.925);
    sky
      .copy(daySky)
      .lerp(nightSky, n)
      .multiplyScalar(1 - wet * 0.2);
    renderer.setClearColor(sky);
    hemi.intensity = dayNight(0.5, 0.06, n);
    sun.intensity = dayNight(3, 0.3, n) * (1 - wet * 0.6);
    sun.color.copy(sunColor).lerp(moonColor, n);
    skyLight.color.copy(daySky).lerp(white, 0.55).lerp(moonColor, n);
    skyLight.intensity = dayNight(0.7, 0.12, n) * (1 - wet * 0.3);
    scene.environmentIntensity = dayNight(1, 0.8, n);
    postFx.setBloom(dayNight(0.16, 0.38, n));
    frame.setDownlights(n);
    outsideDirty = true;
    envDirty = true;
  };
  applyLighting();

  // --- WebGL context loss. ---
  const canvas = renderer.domElement;
  const onContextLost = (e: Event): void => {
    e.preventDefault();
    options.onContextChange?.(false);
  };
  const onContextRestored = (): void => {
    relief.reupload();
    glass.reupload();
    renderer.shadowMap.needsUpdate = true;
    outsideDirty = true;
    envDirty = true;
    options.onContextChange?.(true);
  };
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);

  // --- Asymmetric off-axis camera frustum glued to `z = SCREEN_Z`. ---
  let screenHalfW = WINDOW.OPENING_WIDTH / 2;
  let screenHalfH = WINDOW.OPENING_HEIGHT / 2;
  let currentZ = 1.0;
  let targetZ = 1.0;

  const applyOffAxisCamera = (eyeX: number, eyeY: number, eyeZ: number): void => {
    camera.position.set(eyeX, eyeY, eyeZ);
    const frustum = offAxisFrustum({
      eyeX,
      eyeY,
      eyeZ,
      screenZ: SCREEN_Z,
      screenHalfWidth: screenHalfW,
      screenHalfHeight: screenHalfH,
      near: CAMERA_NEAR,
      far: CAMERA_FAR,
    });
    camera.projectionMatrix.makePerspective(
      frustum.left,
      frustum.right,
      frustum.top,
      frustum.bottom,
      frustum.near,
      frustum.far,
    );
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  };

  let lastReportedTier: QualityTier | null = null;
  const notifyQuality = (): void => {
    const dyn = qualityPref === 'auto' ? adaptive.settings : null;
    const tier = dyn
      ? effectiveTierFromDynamic(currentPreset.tier, dyn.postFx, dyn.resolutionScale)
      : currentPreset.tier;
    if (tier !== lastReportedTier) {
      lastReportedTier = tier;
      options.onQualityChange?.(tier);
    }
  };

  // --- Size & dynamic resolution scaling. ---
  const bufferSize = new THREE.Vector2();
  const applyResolution = (): void => {
    const w = Math.max(host.clientWidth, 1);
    const h = Math.max(host.clientHeight, 1);
    const basePr = Math.min(window.devicePixelRatio, currentPreset.maxPixelRatio);
    const resScale = qualityPref === 'auto' ? adaptive.settings.resolutionScale : 1;
    const targetPr = Math.max(0.65, basePr * resScale);

    renderer.setPixelRatio(targetPr);
    renderer.setSize(w, h, false);
    const aspect = w / h;
    camera.aspect = aspect;
    const screenExtents = offAxisScreenHalfExtents(
      WINDOW.OPENING_WIDTH,
      WINDOW.OPENING_HEIGHT,
      aspect,
    );
    screenHalfW = screenExtents.halfWidth;
    screenHalfH = screenExtents.halfHeight;
    popOut.setViewport(screenHalfW, screenHalfH);
    applyOffAxisCamera(camera.position.x, camera.position.y || VIEWER_HEIGHT, VIEWER_DISTANCE * currentZ);
    renderer.shadowMap.needsUpdate = true;

    renderer.getDrawingBufferSize(bufferSize);
    const outW = Math.max(1, Math.round(bufferSize.x * currentPreset.outsideScale));
    const outH = Math.max(1, Math.round(bufferSize.y * currentPreset.outsideScale));
    outsideTarget.setSize(outW, outH);
    outsideDirty = true;
    // gl_FragCoord in WindowGlass is in main drawing-buffer pixels.
    glass.setResolution(bufferSize.x, bufferSize.y);
    postFx.setSize(w, h);
  };
  const resizeObserver = new ResizeObserver(applyResolution);
  resizeObserver.observe(host);
  applyResolution();
  notifyQuality();

  // --- Viewer: pointer / webcam head tracking (x, y, z) with FPS-independent smoothing. ---
  const timer = new THREE.Timer();
  const target = new THREE.Vector2(0, 0);
  const current = new THREE.Vector2(0, 0);
  let lastPointerTime = -Infinity;
  let pointerInside = false;
  let headDetected = false;
  let lastHeadTime = -Infinity;
  let baselineEyeDist: number | null = null;

  const clampZ = (z: number): number => Math.max(MIN_Z_FACTOR, Math.min(MAX_Z_FACTOR, z));
  const stepCloser = (delta: number): void => {
    targetZ = clampZ(targetZ - delta);
    lastPointerTime = timer.getElapsed();
  };
  const resetDepth = (): void => {
    baselineEyeDist = null;
    targetZ = 1.0;
    lastPointerTime = timer.getElapsed();
  };

  const onPointerMove = (e: PointerEvent): void => {
    if (headDetected) return;
    const rect = host.getBoundingClientRect();
    target.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      ((e.clientY - rect.top) / rect.height) * 2 - 1,
    );
    pointerInside = true;
    lastPointerTime = timer.getElapsed();
  };
  const onPointerLeave = (): void => {
    pointerInside = false;
    if (!headDetected) target.set(0, 0);
  };
  const onWheel = (e: WheelEvent): void => {
    // Only intercept wheel in fullscreen/immersive mode so normal page scroll is never trapped.
    if (!document.fullscreenElement && !host.closest('.fixed.inset-0')) return;
    if (e.deltaY === 0) return;
    e.preventDefault();
    stepCloser(-Math.sign(e.deltaY) * 0.08);
  };
  const onKeyDown = (e: KeyboardEvent): void => {
    if (
      (e.code === 'Digit0' || e.code === 'Numpad0') &&
      (pointerInside || document.fullscreenElement)
    ) {
      resetDepth();
    }
  };
  host.addEventListener('pointermove', onPointerMove);
  host.addEventListener('pointerleave', onPointerLeave);
  host.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('keydown', onKeyDown);

  const headTracking = createHeadTrackingSocket((msg) => {
    if (msg.detected) {
      target.set(
        Math.max(-1, Math.min(1, msg.x * HEAD_PAN_X_SENSITIVITY)),
        Math.max(-1, Math.min(1, msg.y * HEAD_PAN_Y_SENSITIVITY)),
      );
      if (typeof msg.eyeDist === 'number' && msg.eyeDist > 10) {
        if (baselineEyeDist === null) baselineEyeDist = msg.eyeDist;
        targetZ = eyeDistanceFactor(
          msg.eyeDist,
          baselineEyeDist,
          0.04,
          0.85,
          MIN_Z_FACTOR,
          MAX_Z_FACTOR,
        );
      }
      headDetected = true;
      lastHeadTime = timer.getElapsed();
    } else {
      headDetected = false;
    }
  });

  // --- Pause GPU rendering when scrolled off-screen, hidden, or yielding to AI inference. ---
  let inViewport = true;
  let pageVisible = !document.hidden;
  let paused = Boolean(options.paused);
  let wasPaused = false;
  const intersectionObserver =
    typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(
          (entries) => {
            inViewport = entries.some((entry) => entry.isIntersecting);
          },
          { threshold: 0.01 },
        )
      : null;
  intersectionObserver?.observe(host);

  const onVisibilityChange = (): void => {
    pageVisible = !document.hidden;
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  // Fade in from black together with the intro walk.
  canvas.style.opacity = '0';
  canvas.style.transition = reducedMotion ? 'none' : 'opacity 1.4s ease-out';
  const fadeIn = requestAnimationFrame(() => {
    canvas.style.opacity = '1';
  });

  let initialEnvCaptured = false;
  let envStage: 0 | 1 | 2 = 0;
  let envCountdown = 0;
  let lastOutX = NaN;
  let lastOutY = NaN;
  let lastOutZ = NaN;

  renderer.setAnimationLoop((now: number) => {
    if (!inViewport || !pageVisible || paused) {
      wasPaused = true;
      return;
    }

    timer.update(now);
    const dt = wasPaused ? 1 / 60 : timer.getDelta();
    wasPaused = false;
    const time = timer.getElapsed();

    // Adaptive FPS governor in `auto` mode.
    if (qualityPref === 'auto') {
      const nextDyn = adaptive.recordFrame(dt);
      if (nextDyn) {
        postFx.setMode(nextDyn.postFx);
        applyResolution();
        notifyQuality();
      }
    }

    // First visible frame captures both probes immediately; later lighting updates stagger
    // roomProbe and floorProbe across separate frames so slider drags never drop frames.
    if (!initialEnvCaptured) {
      initialEnvCaptured = true;
      envDirty = false;
      envStage = 0;
      captureRoomProbe();
      captureFloorProbe();
      envCountdown = ENV_REFRESH_FRAMES;
    } else if (envStage === 1) {
      captureRoomProbe();
      envStage = 2;
    } else if (envStage === 2) {
      captureFloorProbe();
      envStage = 0;
      envCountdown = ENV_REFRESH_FRAMES;
    } else {
      if (envCountdown > 0) envCountdown--;
      if (envDirty && envCountdown === 0) {
        envDirty = false;
        envStage = 1;
      }
    }

    const headActive = headDetected && time - lastHeadTime <= IDLE_AFTER;
    const pointerActive = pointerInside && time - lastPointerTime <= IDLE_AFTER;
    const idle = !headActive && !pointerActive;
    if (idle && !reducedMotion) {
      if (popOutEnabled) {
        // Keep the protruding foreground object stationary in room space when nobody moves.
        target.set(0, 0);
      } else {
        const sway = idleSway(time);
        target.set(sway.x, sway.y);
      }
      targetZ = 1.0;
    }

    // Low-latency tracking on webcam (`22`) so `z > SCREEN_Z` objects stay locked in 3D air
    // instead of lagging/swimming behind real head movement.
    const smoothRate = headActive ? 22.0 : pointerActive ? 12.0 : 2.0;
    const alpha = smoothFactor(dt, smoothRate);
    current.lerp(target, alpha);
    currentZ += (targetZ - currentZ) * alpha;
    if (current.distanceToSquared(target) < 1e-10) current.copy(target);
    if (Math.abs(currentZ - targetZ) < 1e-6) currentZ = targetZ;

    const intro = reducedMotion ? 1 : introProgress(time, INTRO_DURATION);
    // True off-axis frustum: camera never rotates; `z = SCREEN_Z` stays glued to the monitor edges,
    // `z < SCREEN_Z` (glass & panorama) sits inside the monitor, and `z > SCREEN_Z` (mug & tray)
    // pops out into the viewer's physical room with negative parallax.
    const headDist = VIEWER_DISTANCE * currentZ;
    const eyeX = current.x * VIEWER_RANGE_X;
    const eyeY = VIEWER_HEIGHT - current.y * VIEWER_RANGE_Y;
    const camZ = headDist + (1 - intro) * INTRO_PULLBACK;
    applyOffAxisCamera(eyeX, eyeY, camZ);

    glass.update(time, state.rain, state.wind, state.night);
    popOut.update(time, state.night, !reducedMotion);

    const cameraMoved =
      Math.abs(eyeX - lastOutX) > 1e-5 ||
      Math.abs(eyeY - lastOutY) > 1e-5 ||
      Math.abs(camZ - lastOutZ) > 1e-5;

    // Pass 1: only re-render the outdoors (and regenerate its mipmap pyramid) when the camera
    // pose or outdoor relief/lighting actually changed.
    if (outsideDirty || cameraMoved) {
      outsideDirty = false;
      lastOutX = eyeX;
      lastOutY = eyeY;
      lastOutZ = camZ;
      camera.layers.set(OUTSIDE_LAYER);
      renderer.setRenderTarget(outsideTarget);
      renderer.render(scene, camera);
    }

    // Pass 2: the room, through postFx (or direct render on low tier).
    camera.layers.set(0);
    renderer.setRenderTarget(null);
    postFx.render(time);
  });

  return {
    setSource(nextSource) {
      const imageChanged = nextSource.image !== currentImage;
      currentImage = nextSource.image;
      relief.setSource(nextSource);
      updateOutdoorScale();
      outsideDirty = true;
      if (imageChanged) {
        daySky = skyColor(nextSource.image);
        applyLighting();
      }
    },
    setDepthScale(value) {
      relief.setDepthScale(value);
      outsideDirty = true;
    },
    setSmoothing: relief.setSmoothing,
    setRain(value) {
      state = { ...state, rain: value };
      applyLighting();
    },
    setWind(value) {
      state = { ...state, wind: value };
    },
    setNight(value) {
      state = { ...state, night: value };
      applyLighting();
    },
    setPopOut(visible) {
      popOutEnabled = visible;
      popOut.setPopOutVisible(visible);
      renderer.shadowMap.needsUpdate = true;
      envDirty = true;
    },
    setQuality(preference) {
      qualityPref = preference;
      currentPreset = QUALITY_PRESETS[preference === 'auto' ? detectedTier : preference];
      adaptive.reset(currentPreset.postFx);
      postFx.setMode(currentPreset.postFx);
      applyResolution();
      notifyQuality();
    },
    setPaused(nextPaused) {
      paused = nextPaused;
    },
    stepCloser,
    resetDepth,
    dispose() {
      disposed = true;
      headTracking.dispose();
      cancelAnimationFrame(fadeIn);
      renderer.setAnimationLoop(null);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      intersectionObserver?.disconnect();
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      resizeObserver.disconnect();
      host.removeEventListener('pointermove', onPointerMove);
      host.removeEventListener('pointerleave', onPointerLeave);
      host.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKeyDown);
      relief.dispose();
      probeGeometry.dispose();
      probeMaterial.dispose();
      frame.dispose();
      popOut.dispose();
      glass.dispose();
      model?.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          const mats: THREE.Material[] = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) m.dispose();
        }
      });
      outsideTarget.dispose();
      roomProbe.dispose();
      floorProbe.dispose();
      postFx.dispose();
      timer.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
