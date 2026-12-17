import * as THREE from 'three';
import { buildFrontIndices } from '../utils/depthEdges';
import type { ReliefLayers } from '../utils/reliefLayers';
import { DepthGridBuilder } from '../workers/DepthGridBuilder';

/** Default plane resolution: SEGMENTS × SEGMENTS quads, (SEGMENTS + 1)² vertices. */
const DEFAULT_SEGMENTS = 256;

export interface DepthMeshSource {
  /** The original photo (used as the colour texture). */
  image: TexImageSource;
  /** Nearness map 0..1 (1 = close), `width × height`, row-major from the top. */
  depth: Float32Array;
  width: number;
  height: number;
  /** Exact photo aspect ratio (`naturalWidth / naturalHeight`), when depth dimensions are patch-rounded. */
  aspect?: number;
}

export interface PhotoReliefOptions {
  /** How far (in plane heights) the nearest point sticks out. */
  depthScale: number;
  /** Blur radius in grid cells applied to the depth before displacing. */
  smoothing: number;
  /** Max surface slope (dz / dxy) before a triangle counts as "stretched" and is discarded. */
  edgeThreshold: number;
  /** Debug: paint discarded triangles red instead of removing them. */
  showEdges: boolean;
  /** Mesh grid resolution (`segments × segments` quads per layer, default 256). */
  segments?: number;
  /** Renderer's max anisotropy (sharper photo at grazing angles). */
  maxAnisotropy?: number;
  /** True while new layers are computed in the worker. */
  onLayersPending?(pending: boolean): void;
  /** Called whenever new relief layers finish uploading to GPU textures. */
  onLayersReady?(): void;
}

export interface PhotoRelief {
  /** Plane `aspect` wide and 1 high, centred on the origin, facing +z. */
  readonly object: THREE.Group;
  readonly aspect: number;
  /** Shared colour texture of the current photo. */
  readonly imageTexture: THREE.Texture;
  /** Updates the photo and/or depth map in place without recreating WebGL resources. */
  setSource(source: DepthMeshSource): void;
  setDepthScale(value: number): void;
  setSmoothing(value: number): void;
  setEdgeThreshold(value: number): void;
  setShowEdges(value: boolean): void;
  /** Multiplies the photo colour (day/night grading). */
  setTint(r: number, g: number, b: number): void;
  /** Marks every texture for re-upload (after a WebGL context restore). */
  reupload(): void;
  dispose(): void;
}

// Shared by the front relief and the background layer: displaces the plane by a depth
// texture that has exactly one texel per vertex.
function buildVertexShader(segments: number, grid: number): string {
  return /* glsl */ `
    uniform sampler2D uDepth;
    uniform float uDepthScale;
    varying vec2 vUv;
    varying float vDepth;

    void main() {
      vUv = uv;
      // Map uv 0..1 onto texel centres.
      vec2 tc = uv * (${segments}.0 / ${grid}.0) + 0.5 / ${grid}.0;
      float d = texture2D(uDepth, tc).r;
      vDepth = d;
      vec3 displaced = position + vec3(0.0, 0.0, (d - 0.5) * uDepthScale);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
    }
  `;
}

// Normal front pass: stretched triangles are omitted directly from the index buffer, so the
// fragment shader has no screen-space derivatives and no `discard` (full GPU Early-Z / Hi-Z).
const frontFragmentShader = /* glsl */ `
  uniform sampler2D uImage;
  uniform vec3 uTint;
  uniform float uFlipImageY;
  varying vec2 vUv;
  varying float vDepth;

  void main() {
    vec2 imageUv = vec2(vUv.x, mix(vUv.y, 1.0 - vUv.y, uFlipImageY));
    vec4 color = texture2D(uImage, imageUv);
    // Tiny depth cue: far parts slightly darker, so the relief reads even on flat photos.
    color.rgb *= mix(0.85, 1.0, vDepth) * uTint;
    gl_FragColor = color;
    #include <colorspace_fragment>
  }
`;

// Debug-only shader (`showEdges = true`): draws every triangle and paints stretched ones red.
const frontDebugFragmentShader = /* glsl */ `
  uniform sampler2D uImage;
  uniform float uDepthScale;
  uniform float uAspect;
  uniform float uEdgeThreshold;
  uniform vec3 uTint;
  uniform float uFlipImageY;
  varying vec2 vUv;
  varying float vDepth;

  vec2 depthGradientUv() {
    vec2 dUvDx = dFdx(vUv);
    vec2 dUvDy = dFdy(vUv);
    float dDx = dFdx(vDepth);
    float dDy = dFdy(vDepth);
    float det = dUvDx.x * dUvDy.y - dUvDx.y * dUvDy.x;
    if (abs(det) < 1e-12) return vec2(0.0);
    return vec2(dDx * dUvDy.y - dDy * dUvDx.y, dDy * dUvDx.x - dDx * dUvDy.x) / det;
  }

  void main() {
    vec2 g = depthGradientUv();
    float slope = uDepthScale * length(vec2(g.x / uAspect, g.y));
    vec2 imageUv = vec2(vUv.x, mix(vUv.y, 1.0 - vUv.y, uFlipImageY));
    vec4 color = texture2D(uImage, imageUv);
    color.rgb *= mix(0.85, 1.0, vDepth) * uTint;
    if (slope > uEdgeThreshold) {
      color.rgb = mix(color.rgb, vec3(1.0, 0.1, 0.1), 0.75);
    }
    gl_FragColor = color;
    #include <colorspace_fragment>
  }
`;

const backgroundFragmentShader = /* glsl */ `
  uniform sampler2D uColor;
  uniform vec3 uTint;
  varying vec2 vUv;
  varying float vDepth;

  void main() {
    vec4 color = texture2D(uColor, vUv);
    color.rgb *= mix(0.85, 1.0, vDepth) * uTint;
    gl_FragColor = color;
    #include <colorspace_fragment>
  }
`;

/** Draws the photo into a `grid × grid` RGBA array (row 0 = top), the same grid as the depth. */
function sampleImageColors(image: TexImageSource, grid: number): Uint8ClampedArray {
  const canvas = document.createElement('canvas');
  canvas.width = grid;
  canvas.height = grid;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return new Uint8ClampedArray(grid * grid * 4).fill(128);
  if (image instanceof ImageData) {
    const tmp = document.createElement('canvas');
    tmp.width = image.width;
    tmp.height = image.height;
    tmp.getContext('2d')?.putImageData(image, 0, 0);
    ctx.drawImage(tmp, 0, 0, grid, grid);
  } else {
    ctx.drawImage(image, 0, 0, grid, grid);
  }
  return ctx.getImageData(0, 0, grid, grid).data;
}

/** Copies a row-major grid (row 0 = top) into a texture buffer with row 0 = bottom (uv.y = 0). */
function copyFlipped(
  src: ArrayLike<number>,
  dst: Float32Array | Uint8Array,
  channels: number,
  grid: number,
) {
  const row = grid * channels;
  for (let y = 0; y < grid; y++) {
    const from = y * row;
    const to = (grid - 1 - y) * row;
    for (let i = 0; i < row; i++) dst[to + i] = src[from + i];
  }
}

function createDepthTexture(grid: number): THREE.DataTexture {
  const tex = new THREE.DataTexture(
    new Float32Array(grid * grid),
    grid,
    grid,
    THREE.RedFormat,
    THREE.FloatType,
  );
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  return tex;
}

function updatePlaneWidth(geometry: THREE.PlaneGeometry, width: number): void {
  const pos = geometry.getAttribute('position') as THREE.BufferAttribute;
  const uv = geometry.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    pos.setX(i, (uv.getX(i) - 0.5) * width);
  }
  pos.needsUpdate = true;
  geometry.computeBoundingSphere();
}

function isImageBitmap(image: TexImageSource): boolean {
  return typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap;
}

/**
 * Builds the photo bas-relief: a `segments × segments` plane whose vertices are pushed towards
 * +z by the depth map (in the vertex shader). Triangles stretched across depth jumps are
 * discarded; the holes show a second, farther mesh with near objects eroded away and inpainted.
 */
export function createPhotoRelief(
  source: DepthMeshSource,
  options: PhotoReliefOptions,
): PhotoRelief {
  // Keep `segments` even so the half-resolution background grid lands on exact texel centres.
  const segments = Math.max(32, Math.round((options.segments ?? DEFAULT_SEGMENTS) / 2) * 2);
  const bgSegments = Math.max(16, segments / 2);
  const grid = segments + 1;
  let currentAspect = source.aspect ?? source.width / source.height;
  let currentImage = source.image;
  let currentSmoothing = options.smoothing;
  const frontGeometry = new THREE.PlaneGeometry(currentAspect, 1, segments, segments);
  const bgGeometry = new THREE.PlaneGeometry(currentAspect, 1, bgSegments, bgSegments);
  const vertexShader = buildVertexShader(segments, grid);

  const imageTexture = new THREE.Texture(source.image);
  imageTexture.colorSpace = THREE.SRGBColorSpace;
  imageTexture.minFilter = THREE.LinearMipmapLinearFilter;
  imageTexture.anisotropy = options.maxAnisotropy ?? 1;
  imageTexture.needsUpdate = true;

  const depthTexture = createDepthTexture(grid);
  const bgDepthTexture = createDepthTexture(grid);
  const bgColorTexture = new THREE.DataTexture(
    new Uint8Array(grid * grid * 4),
    grid,
    grid,
    THREE.RGBAFormat,
    THREE.UnsignedByteType,
  );
  bgColorTexture.colorSpace = THREE.SRGBColorSpace;
  bgColorTexture.minFilter = THREE.LinearFilter;
  bgColorTexture.magFilter = THREE.LinearFilter;

  const depthScaleUniform = { value: options.depthScale };
  const edgeThresholdUniform = { value: options.edgeThreshold };
  const aspectUniform = { value: currentAspect };
  const tintUniform = { value: new THREE.Color(1, 1, 1) };
  const flipImageYUniform = { value: 0 };

  // WebGL ignores UNPACK_FLIP_Y_WEBGL for ImageBitmap uploads, so upload bitmaps unflipped and
  // invert V in both custom shaders (uFlipImageY) and built-in materials (repeat/offset).
  const syncImageOrientation = (image: TexImageSource): void => {
    const bitmap = isImageBitmap(image);
    imageTexture.flipY = !bitmap;
    imageTexture.repeat.set(1, bitmap ? -1 : 1);
    imageTexture.offset.set(0, bitmap ? 1 : 0);
    flipImageYUniform.value = bitmap ? 1 : 0;
  };
  syncImageOrientation(source.image);

  const frontMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uImage: { value: imageTexture },
      uDepth: { value: depthTexture },
      uDepthScale: depthScaleUniform,
      uTint: tintUniform,
      uFlipImageY: flipImageYUniform,
    },
    vertexShader,
    fragmentShader: frontFragmentShader,
  });
  let frontDebugMaterial: THREE.ShaderMaterial | null = null;
  const getDebugMaterial = (): THREE.ShaderMaterial => {
    frontDebugMaterial ??= new THREE.ShaderMaterial({
      uniforms: {
        uImage: { value: imageTexture },
        uDepth: { value: depthTexture },
        uDepthScale: depthScaleUniform,
        uAspect: aspectUniform,
        uEdgeThreshold: edgeThresholdUniform,
        uTint: tintUniform,
        uFlipImageY: flipImageYUniform,
      },
      vertexShader,
      fragmentShader: frontDebugFragmentShader,
    });
    return frontDebugMaterial;
  };

  let ready = false;
  let showEdges = options.showEdges;
  let latestDepthGrid: Float32Array | null = null;
  const front = new THREE.Mesh(frontGeometry, showEdges ? getDebugMaterial() : frontMaterial);
  front.renderOrder = 0;
  front.visible = false;

  const backgroundMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: bgColorTexture },
      uDepth: { value: bgDepthTexture },
      uDepthScale: depthScaleUniform,
      uTint: tintUniform,
    },
    vertexShader,
    fragmentShader: backgroundFragmentShader,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  const background = new THREE.Mesh(bgGeometry, backgroundMaterial);
  background.renderOrder = 1;
  background.visible = false;

  const object = new THREE.Group();
  object.name = 'PhotoRelief';
  object.add(front, background);

  const rebuildFrontIndex = (): void => {
    if (!latestDepthGrid) return;
    const indexAttr = frontGeometry.getIndex();
    if (!indexAttr) return;
    const arr = indexAttr.array as Uint16Array | Uint32Array;
    const count = buildFrontIndices(
      latestDepthGrid,
      segments,
      aspectUniform.value,
      depthScaleUniform.value,
      showEdges ? Infinity : edgeThresholdUniform.value,
      arr,
    );
    indexAttr.needsUpdate = true;
    frontGeometry.setDrawRange(0, count);
    // Hide the background mesh entirely when every front triangle is intact (e.g. flat depth).
    background.visible = ready && !showEdges && count < segments * segments * 6;
  };

  // Layers come from a Web Worker (depthGrid.worker.ts); only the newest result is applied.
  const applyLayers = ({ grid: depthGrid, bgDepth, bgColors }: ReliefLayers): void => {
    latestDepthGrid = depthGrid;
    copyFlipped(depthGrid, depthTexture.image.data as Float32Array, 1, grid);
    depthTexture.needsUpdate = true;
    copyFlipped(bgDepth, bgDepthTexture.image.data as Float32Array, 1, grid);
    bgDepthTexture.needsUpdate = true;
    copyFlipped(bgColors, bgColorTexture.image.data as Uint8Array, 4, grid);
    bgColorTexture.needsUpdate = true;
    ready = true;
    front.visible = true;
    rebuildFrontIndex();
    options.onLayersReady?.();
  };

  let currentColors = sampleImageColors(source.image, grid);
  const gridBuilder = new DepthGridBuilder(
    {
      depth: source.depth,
      width: source.width,
      height: source.height,
      colors: currentColors,
    },
    { segments, onLayers: applyLayers, onPendingChange: options.onLayersPending },
  );
  gridBuilder.request(currentSmoothing);

  const textures = [imageTexture, depthTexture, bgDepthTexture, bgColorTexture];

  return {
    object,
    get aspect() {
      return currentAspect;
    },
    imageTexture,
    setSource(nextSource) {
      const nextAspect = nextSource.aspect ?? nextSource.width / nextSource.height;
      if (Math.abs(nextAspect - currentAspect) > 1e-6) {
        currentAspect = nextAspect;
        aspectUniform.value = nextAspect;
        updatePlaneWidth(frontGeometry, nextAspect);
        updatePlaneWidth(bgGeometry, nextAspect);
      }
      if (nextSource.image !== currentImage) {
        currentImage = nextSource.image;
        imageTexture.image = nextSource.image;
        syncImageOrientation(nextSource.image);
        imageTexture.needsUpdate = true;
        currentColors = sampleImageColors(nextSource.image, grid);
      }
      gridBuilder.setSource({
        depth: nextSource.depth,
        width: nextSource.width,
        height: nextSource.height,
        colors: currentColors,
      });
      gridBuilder.request(currentSmoothing);
    },
    setDepthScale(value) {
      if (depthScaleUniform.value === value) return;
      depthScaleUniform.value = value;
      rebuildFrontIndex();
    },
    setSmoothing(value) {
      currentSmoothing = value;
      gridBuilder.request(value);
    },
    setEdgeThreshold(value) {
      if (edgeThresholdUniform.value === value) return;
      edgeThresholdUniform.value = value;
      rebuildFrontIndex();
    },
    setShowEdges(value) {
      if (showEdges === value) return;
      showEdges = value;
      front.material = value ? getDebugMaterial() : frontMaterial;
      rebuildFrontIndex();
    },
    setTint(r, g, b) {
      tintUniform.value.setRGB(r, g, b);
    },
    reupload() {
      for (const tex of textures) tex.needsUpdate = true;
    },
    dispose() {
      gridBuilder.dispose();
      frontGeometry.dispose();
      bgGeometry.dispose();
      frontMaterial.dispose();
      frontDebugMaterial?.dispose();
      backgroundMaterial.dispose();
      for (const tex of textures) tex.dispose();
    },
  };
}
