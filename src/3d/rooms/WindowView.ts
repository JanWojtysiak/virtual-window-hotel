import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import { createPostFx } from '../core/PostFx';
import { createEnvironmentProbe } from '../lighting/EnvironmentProbe';
import { createRenderer } from '../objects/DepthMesh';
import { createPhotoRelief, type DepthMeshSource } from '../objects/PhotoRelief';
import { createWindowFrame, GLAZING, loadWindowModel, WINDOW } from '../objects/WindowFrame';
import { createWindowGlass } from '../objects/WindowGlass';
import {
  dayNight,
  fitVerticalFov,
  idleSway,
  introProgress,
  mirrorHeight,
  outdoorHalfExtents,
  outdoorPlaneScale,
} from '../utils/windowView';

import { createHeadTrackingSocket } from '../utils/headTrackingSocket';

/** Camera layer with everything that is behind the glass (rendered into a texture first). */
const OUTSIDE_LAYER = 1;

/** Viewer (camera) setup, metres. The eye is VIEWER_HEIGHT relative to the opening centre
 * (negative = below it: a standing visitor's eyes, 1.65 m above the floor). */
const VIEWER_DISTANCE = 4.6;
const VIEWER_HEIGHT = 1.65 - WINDOW.OPENING_HEIGHT / 2;
const VIEWER_RANGE_X = 0.8;
const VIEWER_RANGE_Y = 0.25;
/** Point the eye looks at (height relative to the opening centre). */
const LOOK_HEIGHT = 0.15;
/** How far behind the glazing the photo stands. */
const OUTDOOR_DISTANCE = 5;
/** Glazing width that has to fit on screen; the rest of the glass wall runs off the sides. */
const VISIBLE_WIDTH = WINDOW.OPENING_WIDTH - 1;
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
  onLayersPending?(pending: boolean): void;
  onContextChange?(ok: boolean): void;
}

export interface WindowViewHandle {
  setDepthScale(value: number): void;
  setSmoothing(value: number): void;
  setRain(value: number): void;
  setWind(value: number): void;
  setNight(value: number): void;
  dispose(): void;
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
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  host.appendChild(renderer.domElement);

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 60);
  camera.layers.enable(OUTSIDE_LAYER);

  let state = { rain: options.rain, wind: options.wind, night: options.night };
  /** True when the lighting changed and the environment maps have to be captured again. */
  let envDirty = true;

  // --- Outside: the photo relief, far enough behind the wall to read as "out there". ---
  const relief = createPhotoRelief(source, {
    depthScale: options.depthScale,
    smoothing: options.smoothing,
    edgeThreshold: 3,
    showEdges: false,
    maxAnisotropy: renderer.capabilities.getMaxAnisotropy(),
    onLayersPending(pending) {
      if (!pending) envDirty = true;
      options.onLayersPending?.(pending);
    },
  });
  const extents = outdoorHalfExtents({
    openingWidth: WINDOW.OPENING_WIDTH,
    openingHeight: WINDOW.OPENING_HEIGHT,
    viewerDistance: VIEWER_DISTANCE,
    viewerRangeX: VIEWER_RANGE_X,
    // The eye sits off the opening centre, so cover the larger of the two vertical reaches.
    viewerRangeY: Math.abs(VIEWER_HEIGHT) + VIEWER_RANGE_Y,
    planeDistance: OUTDOOR_DISTANCE,
  });
  const outdoorScale = outdoorPlaneScale(
    relief.aspect,
    extents.halfWidth,
    extents.halfHeight,
    1.08,
  );
  relief.object.scale.setScalar(outdoorScale);
  relief.object.position.z = -OUTDOOR_DISTANCE;
  relief.object.traverse((o) => o.layers.set(OUTSIDE_LAYER));
  scene.add(relief.object);
  const daySky = skyColor(source.image);
  const nightSky = new THREE.Color(0x0b1224);
  const sky = new THREE.Color();

  // --- Inside: floor, ceiling, side walls and the glazing profiles. ---
  const frame = createWindowFrame(renderer.capabilities.getMaxAnisotropy());
  scene.add(frame.object);
  let disposed = false;
  let model: THREE.Group | null = null;
  void loadWindowModel().then((m) => {
    if (!m || disposed) return;
    model = m;
    frame.profiles.visible = false;
    scene.add(m);
  });

  // --- Glass: refraction pass input + physical reflections. ---
  // The glass leans outwards like an observation-deck facade: bottom edge at GLASS_Z on the
  // floor, top edge under the ceiling further out.
  const glass = createWindowGlass(WINDOW.OPENING_WIDTH, GLAZING.slantHeight);
  glass.object.position.z = WINDOW.GLASS_Z - GLAZING.centerSetback;
  glass.object.rotation.x = -WINDOW.TILT;
  scene.add(glass.object);
  const outsideTarget = new THREE.WebGLRenderTarget(1, 1, {
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    colorSpace: THREE.SRGBColorSpace,
  });
  glass.setSceneTexture(outsideTarget.texture);

  // --- Lights: low sun through the glazing (long mullion shadows across the floor), the
  // glazing itself as a big area light with the colour of the sky (fades into the room),
  // a faint fill, and the LED lines of the frame. ---
  RectAreaLightUniformsLib.init();
  const floorY = -WINDOW.OPENING_HEIGHT / 2;
  const hemi = new THREE.HemisphereLight(0xfff6ea, 0x8f8a84, 0.3);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1dc, 3);
  sun.position.set(-3.2, 3.6, -6);
  sun.target.position.set(0.6, floorY, 1.8);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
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
  // Emits along local -z: turn it to face the room, leaning like the glass.
  skyLight.rotation.set(WINDOW.TILT, Math.PI, 0);
  scene.add(skyLight);
  const moonColor = new THREE.Color(0x8fa6d8);
  const sunColor = new THREE.Color(0xfff1dc);
  const white = new THREE.Color(0xffffff);

  // --- Captured environment: the room seen from its middle lights every material and is
  // reflected by the glass; the room seen from the viewer's eye mirrored under the floor
  // is the reflection in the polished stone. ---
  const roomProbe = createEnvironmentProbe(renderer, 128, [OUTSIDE_LAYER]);
  const floorProbe = createEnvironmentProbe(renderer, 256, [OUTSIDE_LAYER]);
  const roomProbePosition = new THREE.Vector3(0, 0, 2.4);
  const floorProbePosition = new THREE.Vector3(
    0,
    mirrorHeight(VIEWER_HEIGHT, floorY),
    VIEWER_DISTANCE,
  );
  scene.environmentIntensity = 0;
  const captureEnvironment = (): void => {
    // The glass shader works in screen space, so the probes look at the outdoors directly.
    // The previous capture must not light the new one (no feedback).
    const intensity = scene.environmentIntensity;
    scene.environmentIntensity = 0;
    glass.object.visible = false;
    const room = roomProbe.capture(scene, roomProbePosition);
    frame.floor.visible = false;
    const floorReflection = floorProbe.capture(scene, floorProbePosition);
    frame.floor.visible = true;
    glass.object.visible = true;
    scene.environment = room;
    scene.environmentIntensity = intensity;
    glass.setEnvironment(room);
    frame.setFloorReflection(floorReflection);
  };

  const postFx = createPostFx(renderer, scene, camera, { animateGrain: !reducedMotion });

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const postFx = createPostFx(renderer, scene, camera, { animateGrain: !reducedMotion });

  const applyLighting = (): void => {
    const n = state.night;
    const wet = state.rain;
    const outside = dayNight(1, 0.32, n) * (1 - wet * 0.18);
    relief.setTint(outside * dayNight(1, 0.75, n), outside * dayNight(1, 0.85, n), outside);
    sky
      .copy(daySky)
      .lerp(nightSky, n)
      .multiplyScalar(1 - wet * 0.2);
    renderer.setClearColor(sky);
    hemi.intensity = dayNight(0.5, 0.06, n);
    sun.intensity = dayNight(3, 0.3, n) * (1 - wet * 0.6);
    sun.color.copy(sunColor).lerp(moonColor, n);
    // Daylight from the whole sky: its colour, washed out, weaker under rain clouds.
    // Kept low: an area light also mirrors in the polished floor as a flat bright sheet,
    // which would hide the captured reflection of the skyline and the mullions.
    skyLight.color.copy(daySky).lerp(white, 0.55).lerp(moonColor, n);
    skyLight.intensity = dayNight(0.7, 0.12, n) * (1 - wet * 0.3);
    scene.environmentIntensity = dayNight(1, 0.8, n);
    postFx.setBloom(dayNight(0.16, 0.38, n));
    frame.setDownlights(n);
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
    envDirty = true;
    options.onContextChange?.(true);
  };
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);

  // --- Size: the glazing fills the view, with a thin strip of floor and ceiling; the glass
  // wall continues past the screen edges. Portrait screens crop the sides even more.
  const bufferSize = new THREE.Vector2();
  const resize = (): void => {
    const w = Math.max(host.clientWidth, 1);
    const h = Math.max(host.clientHeight, 1);
    renderer.setSize(w, h, false);
    postFx.setSize(w, h);
    camera.aspect = w / h;
    const needH = WINDOW.OPENING_HEIGHT + 0.35;
    const needW = VISIBLE_WIDTH;
    camera.fov = THREE.MathUtils.radToDeg(
      fitVerticalFov(needW, needH, VIEWER_DISTANCE, camera.aspect),
    );
    camera.updateProjectionMatrix();
    renderer.getDrawingBufferSize(bufferSize);
    outsideTarget.setSize(bufferSize.x, bufferSize.y);
    glass.setResolution(bufferSize.x, bufferSize.y);
    postFx.setSize(w, h);
  };
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(host);
  resize();

  // --- Viewer: pointer position moves the head; idle → slow sway. ---
  const timer = new THREE.Timer();
  const target = new THREE.Vector2(0, 0);
  const current = new THREE.Vector2(0, 0);
  let lastPointerTime = -Infinity;
  let pointerInside = false;
  let headDetected = false;
  let lastHeadTime = -Infinity;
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
  host.addEventListener('pointermove', onPointerMove);
  host.addEventListener('pointerleave', onPointerLeave);

  const headTracking = createHeadTrackingSocket((msg) => {
    if (msg.detected) {
      target.set(msg.x, msg.y);
      headDetected = true;
      lastHeadTime = timer.getElapsed();
    } else {
      headDetected = false;
    }
  });

  // Fade in from black together with the intro walk.
  canvas.style.opacity = '0';
  canvas.style.transition = reducedMotion ? 'none' : 'opacity 1.4s ease-out';
  const fadeIn = requestAnimationFrame(() => {
    canvas.style.opacity = '1';
  });

  let envCountdown = 0;
  renderer.setAnimationLoop((now) => {
    timer.update(now);
    const time = timer.getElapsed();

    // Capturing six views and filtering them is not free: do it only after the lighting
    // changed, and not on every frame of a slider drag.
    if (envCountdown > 0) envCountdown--;
    if (envDirty && envCountdown === 0) {
      envDirty = false;
      envCountdown = ENV_REFRESH_FRAMES;
      captureEnvironment();
    }

    const headActive = headDetected && time - lastHeadTime <= IDLE_AFTER;
    const pointerActive = pointerInside && time - lastPointerTime <= IDLE_AFTER;
    const idle = !headActive && !pointerActive;
    if (idle && !reducedMotion) {
      const sway = idleSway(time);
      target.set(sway.x, sway.y);
    }
    current.lerp(target, idle ? 0.02 : 0.06);
    const intro = reducedMotion ? 1 : introProgress(time, INTRO_DURATION);
    // Moving the head right shows more of the left side of the outdoors, like a real window.
    const eyeX = current.x * VIEWER_RANGE_X;
    const eyeY = VIEWER_HEIGHT - current.y * VIEWER_RANGE_Y;
    camera.position.set(eyeX, eyeY, VIEWER_DISTANCE + (1 - intro) * INTRO_PULLBACK);
    camera.lookAt(eyeX * 0.3, LOOK_HEIGHT + (eyeY - VIEWER_HEIGHT) * 0.3, 0);

    glass.update(time, state.rain, state.wind, state.night);

    if (envDirty) {
      envDirty = false;
      glass.object.visible = false;
      probePos.set(0, VIEWER_HEIGHT, 1.2);
      glass.setEnvironment(roomProbe.capture(scene, probePos));
      frame.floor.visible = false;
      probePos.set(0, mirrorHeight(VIEWER_HEIGHT, floorY), VIEWER_DISTANCE);
      frame.setFloorReflection(floorProbe.capture(scene, probePos));
      frame.floor.visible = true;
      glass.object.visible = true;
    }

    // Pass 1: only the outdoors, into a texture the glass shader refracts.
    camera.layers.set(OUTSIDE_LAYER);
    renderer.setRenderTarget(outsideTarget);
    renderer.render(scene, camera);
    // Pass 2: the room, through the camera finish. The glass covers the opening, so the
    // outdoors is not drawn again.
    camera.layers.set(0);
    renderer.setRenderTarget(null);
    postFx.render(time);
  });

  return {
    setDepthScale: relief.setDepthScale,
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
    dispose() {
      disposed = true;
      headTracking.dispose();
      cancelAnimationFrame(fadeIn);
      renderer.setAnimationLoop(null);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      resizeObserver.disconnect();
      host.removeEventListener('pointermove', onPointerMove);
      host.removeEventListener('pointerleave', onPointerLeave);
      relief.dispose();
      frame.dispose();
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
