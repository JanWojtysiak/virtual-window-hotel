import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createRandom, randomRange } from '../../utils/random';
import { leaningGlazing, mullionPositions } from '../utils/windowView';

/**
 * Panoramic glazing of a sky-tower observation deck, in metres. The opening is centred on
 * the origin, its bottom edge is the floor and its top edge the ceiling; the room-side face
 * of the wall is z = 0 and the outside is towards -z. The glass leans outwards by TILT, so
 * its top edge is further away than the bottom one.
 *
 * A custom model can replace the procedural steel profiles: put `public/models/window.glb`
 * with the same coordinates (1 unit = 1 m, opening OPENING_WIDTH × OPENING_HEIGHT centred on
 * the origin, glass bottom edge at z = GLASS_Z, leaning out by TILT). The room (floor,
 * ceiling, walls) stays procedural. Meshes whose name contains "glass" are hidden – the app
 * draws its own glass there.
 */
export const WINDOW = {
  OPENING_WIDTH: 8,
  OPENING_HEIGHT: 4.2,
  /** Number of glass panes (separated by vertical mullions). */
  PANES: 5,
  /** Lean of the glazing from vertical (radians) – the top tips outwards. */
  TILT: THREE.MathUtils.degToRad(12),
  /** z of the bottom edge of the glass. */
  GLASS_Z: -0.1,
  WALL_WIDTH: 14,
  /** How far the floor and ceiling reach into the room (behind the viewer). */
  ROOM_DEPTH: 10,
} as const;

/** Slanted length and setbacks of the leaning glass. */
export const GLAZING = leaningGlazing(WINDOW.OPENING_HEIGHT, WINDOW.TILT);

export const WINDOW_MODEL_URL = `${import.meta.env.BASE_URL}models/window.glb`;

/** Box with slightly rounded edges, so the edges catch the light like real profiles. */
function box(
  w: number,
  h: number,
  d: number,
  material: THREE.Material,
  x: number,
  y: number,
  z: number,
  bevel = 0,
): THREE.Mesh {
  const radius = Math.min(bevel, Math.min(w, h, d) * 0.45);
  const geometry =
    radius > 0 ? new RoundedBoxGeometry(w, h, d, 2, radius) : new THREE.BoxGeometry(w, h, d);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function createCanvas(size: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D | null;
} {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return { canvas, ctx: canvas.getContext('2d') };
}

function repeating(texture: THREE.Texture, maxAnisotropy: number, srgb: boolean): void {
  if (srgb) texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = maxAnisotropy;
}

let cachedTileCanvases: { color: HTMLCanvasElement; rough: HTMLCanvasElement } | null = null;
const cachedPlasterCanvases = new Map<number, HTMLCanvasElement>();
let cachedCeilingCanvas: HTMLCanvasElement | null = null;
let cachedShadeCanvas: HTMLCanvasElement | null = null;

/**
 * Large polished stone tiles: 1 texture repeat = 2.4 × 2.4 m, 2 × 2 tiles. Returns the
 * colour map and a roughness map (green channel): tiles are glossy with duller worn
 * patches, grout lines are matt. The procedural source canvases are cached across mounts.
 */
function createTileTextures(maxAnisotropy: number): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  if (!cachedTileCanvases) {
    const size = 1024;
    const color = createCanvas(size);
    const rough = createCanvas(size);
    const ctx = color.ctx;
    const rtx = rough.ctx;
    if (ctx && rtx) {
      const random = createRandom(11);
      const tiles = 2;
      const ts = size / tiles;
      const roughStyle = (value: number, alpha = 1): string =>
        `rgb(0 ${Math.round(value * 255)} 0 / ${alpha})`;
      for (let ty = 0; ty < tiles; ty++) {
        for (let tx = 0; tx < tiles; tx++) {
          const x0 = tx * ts;
          const y0 = ty * ts;
          const l = randomRange(random, 24, 29);
          ctx.fillStyle = `hsl(215 7% ${l}%)`;
          ctx.fillRect(x0, y0, ts, ts);
          rtx.fillStyle = roughStyle(randomRange(random, 0.13, 0.2));
          rtx.fillRect(x0, y0, ts, ts);
          // Speckles of the stone.
          for (let k = 0; k < 1400; k++) {
            ctx.fillStyle = `hsl(215 5% ${l + randomRange(random, -6, 8)}% / 0.3)`;
            ctx.fillRect(
              x0 + random() * ts,
              y0 + random() * ts,
              randomRange(random, 1, 4),
              randomRange(random, 1, 4),
            );
          }
          // A few soft veins.
          for (let v = 0; v < 4; v++) {
            ctx.strokeStyle = `hsl(215 6% ${l + randomRange(random, 4, 12)}% / 0.16)`;
            ctx.lineWidth = randomRange(random, 1, 3);
            ctx.beginPath();
            ctx.moveTo(x0 + random() * ts, y0);
            ctx.bezierCurveTo(
              x0 + random() * ts,
              y0 + ts * 0.33,
              x0 + random() * ts,
              y0 + ts * 0.66,
              x0 + random() * ts,
              y0 + ts,
            );
            ctx.stroke();
          }
          // Worn, duller patches where people walk.
          for (let k = 0; k < 7; k++) {
            const cx = x0 + random() * ts;
            const cy = y0 + random() * ts;
            const r = randomRange(random, ts * 0.12, ts * 0.35);
            const g = rtx.createRadialGradient(cx, cy, 0, cx, cy, r);
            g.addColorStop(0, roughStyle(0.34, 0.5));
            g.addColorStop(1, roughStyle(0.34, 0));
            rtx.fillStyle = g;
            rtx.fillRect(cx - r, cy - r, r * 2, r * 2);
          }
        }
      }
      // Grout lines (drawn last, so the patches do not polish them).
      for (let k = 0; k < tiles; k++) {
        ctx.fillStyle = 'rgb(8 9 11 / 0.85)';
        ctx.fillRect(k * ts, 0, 3, size);
        ctx.fillRect(0, k * ts, size, 3);
        rtx.fillStyle = roughStyle(0.85);
        ctx.fillRect(k * ts, 0, 3, size);
        rtx.fillRect(k * ts, 0, 3, size);
        rtx.fillRect(0, k * ts, size, 3);
      }
    }
    cachedTileCanvases = { color: color.canvas, rough: rough.canvas };
  }
  const map = new THREE.CanvasTexture(cachedTileCanvases.color);
  const roughnessMap = new THREE.CanvasTexture(cachedTileCanvases.rough);
  repeating(map, maxAnisotropy, true);
  repeating(roughnessMap, maxAnisotropy, false);
  return { map, roughnessMap };
}

/** Painted plaster: fine grain with large, barely visible uneven patches. */
function createPlasterTexture(maxAnisotropy: number, seed: number): THREE.CanvasTexture {
  let canvas = cachedPlasterCanvases.get(seed);
  if (!canvas) {
    const size = 512;
    const created = createCanvas(size);
    canvas = created.canvas;
    const ctx = created.ctx;
    if (ctx) {
      const random = createRandom(seed);
      ctx.fillStyle = 'rgb(236 236 236)';
      ctx.fillRect(0, 0, size, size);
      for (let k = 0; k < 40; k++) {
        const cx = random() * size;
        const cy = random() * size;
        const r = randomRange(random, 60, 180);
        const shade = random() < 0.5 ? 255 : 190;
        // Draw wrapped copies, so the texture tiles without seams.
        for (const ox of [-size, 0, size]) {
          for (const oy of [-size, 0, size]) {
            const g = ctx.createRadialGradient(cx + ox, cy + oy, 0, cx + ox, cy + oy, r);
            g.addColorStop(0, `rgb(${shade} ${shade} ${shade} / 0.1)`);
            g.addColorStop(1, `rgb(${shade} ${shade} ${shade} / 0)`);
            ctx.fillStyle = g;
            ctx.fillRect(cx + ox - r, cy + oy - r, r * 2, r * 2);
          }
        }
      }
      for (let k = 0; k < 26000; k++) {
        const shade = random() < 0.5 ? 255 : 150;
        ctx.fillStyle = `rgb(${shade} ${shade} ${shade} / 0.07)`;
        ctx.fillRect(random() * size, random() * size, 1.5, 1.5);
      }
    }
    cachedPlasterCanvases.set(seed, canvas);
  }
  const texture = new THREE.CanvasTexture(canvas);
  repeating(texture, maxAnisotropy, true);
  return texture;
}

/** Matt ceiling panels 1.2 × 0.6 m with thin shadow gaps; 1 repeat = 2.4 × 2.4 m. */
function createCeilingTexture(maxAnisotropy: number): THREE.CanvasTexture {
  if (!cachedCeilingCanvas) {
    const size = 1024;
    const { canvas, ctx } = createCanvas(size);
    if (ctx) {
      const random = createRandom(23);
      const pw = size / 2;
      const ph = size / 4;
      for (let py = 0; py < 4; py++) {
        for (let px = 0; px < 2; px++) {
          const l = randomRange(random, 222, 238);
          ctx.fillStyle = `rgb(${l} ${l} ${l})`;
          ctx.fillRect(px * pw, py * ph, pw, ph);
        }
      }
      for (let k = 0; k < 30000; k++) {
        const shade = random() < 0.5 ? 255 : 140;
        ctx.fillStyle = `rgb(${shade} ${shade} ${shade} / 0.06)`;
        ctx.fillRect(random() * size, random() * size, 2, 2);
      }
      ctx.fillStyle = 'rgb(20 20 22 / 0.75)';
      for (let px = 0; px < 2; px++) ctx.fillRect(px * pw, 0, 3, size);
      for (let py = 0; py < 4; py++) ctx.fillRect(0, py * ph, size, 3);
    }
    cachedCeilingCanvas = canvas;
  }
  const texture = new THREE.CanvasTexture(cachedCeilingCanvas);
  repeating(texture, maxAnisotropy, true);
  return texture;
}

/** Alpha ramp for the contact shadows in the corners: dark at v = 0, clear at v = 1. */
function createShadeTexture(): THREE.CanvasTexture {
  if (!cachedShadeCanvas) {
    const canvas = document.createElement('canvas');
    canvas.width = 4;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      // alphaMap reads the green channel. Canvas row 0 is the top of the texture (v = 1).
      for (let y = 0; y < 64; y++) {
        const v = 1 - y / 63;
        const g = Math.round((1 - v) ** 2.2 * 255);
        ctx.fillStyle = `rgb(${g} ${g} ${g})`;
        ctx.fillRect(0, y, 4, 1);
      }
    }
    cachedShadeCanvas = canvas;
  }
  return new THREE.CanvasTexture(cachedShadeCanvas);
}

/**
 * Soft contact shadow: a quad that is dark along the edge `from → to` and fades out over
 * `fade` (direction and width). Fakes the ambient occlusion of a corner.
 */
function contactShadow(
  material: THREE.Material,
  from: THREE.Vector3,
  to: THREE.Vector3,
  fade: THREE.Vector3,
): THREE.Mesh {
  const a = from.clone().add(fade);
  const b = to.clone().add(fade);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [from.x, from.y, from.z, to.x, to.y, to.z, b.x, b.y, b.z, a.x, a.y, a.z],
      3,
    ),
  );
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 1;
  return mesh;
}

export interface WindowFrame {
  /** Whole room side: floor, ceiling, walls and the steel profiles. */
  readonly object: THREE.Group;
  /** Only the profiles (frame, mullions) – hidden when a custom model is loaded. */
  readonly profiles: THREE.Group;
  /** The floor with its contact shadows – hidden while its reflection is captured. */
  readonly floor: THREE.Object3D;
  /** Glow of the ceiling LED lines and the floor uplight, 0 = off, 1 = full. */
  setDownlights(value: number): void;
  /** Environment map the polished floor reflects (see EnvironmentProbe). */
  setFloorReflection(texture: THREE.Texture | null): void;
  dispose(): void;
}

/**
 * Observation deck of a sky tower: dark polished stone floor and a panelled ceiling with
 * linear LED lights running up to a huge, outward-leaning panoramic glazing split by slim
 * anodised mullions with rubber gaskets. A low LED strip lights the glass from the floor at
 * night. Everything casts shadows, so the sun draws the mullions across the floor; soft
 * contact shadows darken the corners.
 */
export function createWindowFrame(maxAnisotropy = 1): WindowFrame {
  RectAreaLightUniformsLib.init();
  const { OPENING_WIDTH: W, OPENING_HEIGHT: H, GLASS_Z, PANES, TILT } = WINDOW;
  const WW = WINDOW.WALL_WIDTH;
  const RD = WINDOW.ROOM_DEPTH;
  const { slantHeight, topSetback, centerSetback } = GLAZING;
  const object = new THREE.Group();
  object.name = 'WindowFrame';

  const tiles = createTileTextures(maxAnisotropy);
  tiles.map.repeat.set(WW / 2.4, RD / 2.4);
  tiles.roughnessMap.repeat.copy(tiles.map.repeat);
  const plasterTexture = createPlasterTexture(maxAnisotropy, 5);
  const ceilingTexture = createCeilingTexture(maxAnisotropy);
  const shadeTexture = createShadeTexture();
  const textures = [tiles.map, tiles.roughnessMap, plasterTexture, ceilingTexture, shadeTexture];

  const floorMaterial = new THREE.MeshStandardMaterial({
    map: tiles.map,
    roughness: 1, // multiplied by roughnessMap
    roughnessMap: tiles.roughnessMap,
    metalness: 0,
  });
  const ceilingMaterial = new THREE.MeshStandardMaterial({
    color: 0x4b4c50,
    map: ceilingTexture,
    bumpMap: ceilingTexture,
    bumpScale: 0.6,
    roughness: 0.9,
  });
  const wallMaterial = new THREE.MeshStandardMaterial({
    color: 0x5d5b57,
    map: plasterTexture,
    bumpMap: plasterTexture,
    bumpScale: 0.4,
    roughness: 0.92,
  });
  // Dark anodised aluminium: not black, so the bevels pick up the room and the sky.
  const profileMaterial = new THREE.MeshStandardMaterial({
    color: 0x3b3d42,
    metalness: 0.85,
    roughness: 0.42,
  });
  const gasketMaterial = new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 0.95 });
  const ledMaterial = new THREE.MeshStandardMaterial({
    color: 0xdedede,
    emissive: 0xffe2bd,
    emissiveIntensity: 0.6,
    roughness: 0.4,
  });
  const uplightMaterial = new THREE.MeshStandardMaterial({
    color: 0x111111,
    emissive: 0xbcd6ff,
    emissiveIntensity: 0,
    roughness: 0.5,
  });
  const shadeMaterial = new THREE.MeshBasicMaterial({
    color: 0x000000,
    alphaMap: shadeTexture,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const materials = [
    floorMaterial,
    ceilingMaterial,
    wallMaterial,
    profileMaterial,
    gasketMaterial,
    ledMaterial,
    uplightMaterial,
    shadeMaterial,
  ];

  // --- Room shell: thick slabs, so they block the sun everywhere except the glazing.
  // The ceiling reaches out over the leaning top of the glass. ---
  const slab = 0.3;
  const floorY = -H / 2;
  const ceilY = H / 2;
  const floorBack = GLASS_Z - 0.05;
  const floor = new THREE.Group();
  floor.name = 'Floor';
  floor.add(
    box(WW, slab, RD - floorBack, floorMaterial, 0, floorY - slab / 2, (RD + floorBack) / 2),
  );
  const ceilingBack = GLASS_Z - topSetback - 0.1;
  const ceilingDepth = RD - ceilingBack;
  const ceiling = box(
    WW,
    slab,
    ceilingDepth,
    ceilingMaterial,
    0,
    ceilY + slab / 2,
    (RD + ceilingBack) / 2,
  );
  ceiling.name = 'Ceiling';
  ceilingTexture.repeat.set(WW / 2.4, ceilingDepth / 2.4);
  // Side walls: the glazing runs wall to wall, and the walls continue into the room. The
  // back wall closes the room, so nothing but the glazing lets the sky in.
  const sideWidth = (WW - W) / 2;
  const sideZ = RD - ceilingDepth / 2;
  plasterTexture.repeat.set(4, 2);
  object.add(
    floor,
    ceiling,
    box(sideWidth, H, ceilingDepth, wallMaterial, -W / 2 - sideWidth / 2, 0, sideZ),
    box(sideWidth, H, ceilingDepth, wallMaterial, W / 2 + sideWidth / 2, 0, sideZ),
    box(WW, H, slab, wallMaterial, 0, 0, RD + slab / 2),
  );
  // Skirting along the side walls.
  for (const side of [-1, 1]) {
    object.add(
      box(
        0.014,
        0.09,
        RD - GLASS_Z,
        profileMaterial,
        side * (W / 2 - 0.007),
        floorY + 0.045,
        (RD + GLASS_Z) / 2,
        0.003,
      ),
    );
  }

  // Linear LED lights under the ceiling, parallel to the glazing: a slim dark housing with
  // a glowing diffuser, and an area light that actually lights the room.
  const ledLength = W * 0.8;
  const ledLights: THREE.RectAreaLight[] = [];
  for (const z of [0.9, 2.6, 4.3]) {
    object.add(box(ledLength + 0.03, 0.035, 0.11, profileMaterial, 0, ceilY - 0.0175, z, 0.004));
    const led = new THREE.Mesh(new THREE.BoxGeometry(ledLength, 0.004, 0.08), ledMaterial);
    led.position.set(0, ceilY - 0.037, z);
    object.add(led);
    const light = new THREE.RectAreaLight(0xffdcb0, 0, ledLength, 0.08);
    light.position.set(0, ceilY - 0.045, z);
    light.rotation.x = -Math.PI / 2; // emits along local -z → straight down
    object.add(light);
    ledLights.push(light);
  }

  // Low plinth along the bottom of the glass with an LED uplight on its top.
  const plinthH = 0.1;
  object.add(
    box(W, plinthH, 0.16, profileMaterial, 0, floorY + plinthH / 2, GLASS_Z + 0.09, 0.006),
  );
  const uplight = new THREE.Mesh(new THREE.BoxGeometry(W - 0.1, 0.008, 0.03), uplightMaterial);
  uplight.position.set(0, floorY + plinthH + 0.004, GLASS_Z + 0.12);
  object.add(uplight);

  // --- Contact shadows in the corners (fake ambient occlusion). ---
  const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
  const eps = 0.003;
  const zFront = GLASS_Z + 0.17;
  const fy = floorY + eps;
  const cy = ceilY - eps;
  for (const side of [-1, 1]) {
    const wx = side * (W / 2 - eps);
    const into = -side;
    floor.add(contactShadow(shadeMaterial, v(wx, fy, zFront), v(wx, fy, RD), v(into * 0.7, 0, 0)));
    object.add(
      contactShadow(shadeMaterial, v(wx, cy, ceilingBack), v(wx, cy, RD), v(into * 0.8, 0, 0)),
      contactShadow(shadeMaterial, v(wx, floorY, zFront), v(wx, floorY, RD), v(0, 0.6, 0)),
      contactShadow(shadeMaterial, v(wx, ceilY, ceilingBack), v(wx, ceilY, RD), v(0, -0.7, 0)),
    );
  }
  floor.add(
    contactShadow(shadeMaterial, v(-W / 2, fy, zFront), v(W / 2, fy, zFront), v(0, 0, 0.45)),
  );
  object.add(
    contactShadow(
      shadeMaterial,
      v(-W / 2, cy, GLASS_Z - topSetback + 0.1),
      v(W / 2, cy, GLASS_Z - topSetback + 0.1),
      v(0, 0, 0.7),
    ),
  );

  // --- Profiles: slim anodised frame and mullions, leaning out together with the glass.
  // Local z = 0 is the glass plane, +z points into the room. ---
  const profiles = new THREE.Group();
  profiles.name = 'Profiles';
  const leaning = new THREE.Group();
  leaning.position.set(0, 0, GLASS_Z - centerSetback);
  leaning.rotation.x = -TILT;
  const fw = 0.06; // face width
  const fd = 0.16; // depth
  const bevel = 0.006;
  const L = slantHeight;
  leaning.add(
    box(fw, L, fd, profileMaterial, -W / 2 + fw / 2, 0, 0, bevel),
    box(fw, L, fd, profileMaterial, W / 2 - fw / 2, 0, 0, bevel),
    box(W, fw, fd, profileMaterial, 0, L / 2 - fw / 2, 0, bevel),
    box(W, 0.04, fd, profileMaterial, 0, -L / 2 + 0.02, 0, bevel),
  );
  const mw = 0.045; // mullion face width
  const gasket = 0.011;
  for (const x of mullionPositions(W, PANES)) {
    // Slim mullion with a deeper stiffening fin towards the room and a rubber gasket on
    // each side, where the glass is pressed in.
    leaning.add(box(mw, L, fd, profileMaterial, x, 0, 0, bevel));
    leaning.add(box(0.012, L, 0.22, profileMaterial, x, 0, 0.12, 0.003));
    for (const side of [-1, 1]) {
      const strip = box(gasket, L, 0.008, gasketMaterial, x + side * (mw + gasket) * 0.5, 0, 0.005);
      strip.castShadow = false;
      leaning.add(strip);
    }
  }
  profiles.add(leaning);
  object.add(profiles);

  return {
    object,
    profiles,
    floor,
    setDownlights(value) {
      ledMaterial.emissiveIntensity = 0.5 + value * 3.5;
      for (const light of ledLights) light.intensity = 3 + value * 30;
      uplightMaterial.emissiveIntensity = value * 2.5;
    },
    setFloorReflection(texture) {
      if (floorMaterial.envMap === texture) return;
      floorMaterial.envMap = texture;
      floorMaterial.needsUpdate = true;
    },
    dispose() {
      object.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
    },
  };
}

/**
 * Tries to load `public/models/window.glb`. Resolves to null when the file is missing or
 * invalid (the procedural frame is used then), so a missing model never breaks the view.
 */
export async function loadWindowModel(url = WINDOW_MODEL_URL): Promise<THREE.Group | null> {
  try {
    const res = await fetch(url);
    // Dev servers answer unknown paths with index.html – treat that as "missing".
    if (!res.ok || (res.headers.get('content-type') ?? '').includes('text/html')) {
      console.info(`[WindowFrame] ${url} not found – using the procedural window frame`);
      return null;
    }
    const data = await res.arrayBuffer();
    const gltf = await new GLTFLoader().parseAsync(data, url.slice(0, url.lastIndexOf('/') + 1));
    const model = gltf.scene;
    model.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      if (/glass/i.test(o.name)) {
        o.visible = false;
        return;
      }
      o.castShadow = true;
      o.receiveShadow = true;
    });
    return model;
  } catch (err) {
    console.warn('[WindowFrame] could not load window model, using the procedural one', err);
    return null;
  }
}
