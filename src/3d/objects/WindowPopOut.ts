import * as THREE from 'three';
import { createRandom, randomRange } from '../../utils/random';

let cachedWalnutCanvas: HTMLCanvasElement | null = null;
let cachedCoffeeCanvas: HTMLCanvasElement | null = null;
let cachedSteamCanvas: HTMLCanvasElement | null = null;
let cachedAoCanvas: HTMLCanvasElement | null = null;

/** Procedural warm walnut wood grain texture for the cantilevered window shelf. */
function createWalnutTexture(maxAnisotropy: number): THREE.CanvasTexture {
  if (!cachedWalnutCanvas) {
    const size = 512;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const rand = createRandom(37);
      ctx.fillStyle = '#4a2e1d';
      ctx.fillRect(0, 0, size, size);

      for (let i = 0; i < 240; i++) {
        const y0 = rand() * size;
        const lum = randomRange(rand, 16, 30);
        const sat = randomRange(rand, 32, 46);
        const alpha = randomRange(rand, 0.08, 0.24);
        ctx.strokeStyle = `hsl(24 ${sat}% ${lum}% / ${alpha})`;
        ctx.lineWidth = randomRange(rand, 1, 4.5);
        ctx.beginPath();
        ctx.moveTo(0, y0);
        const wave = randomRange(rand, -18, 18);
        ctx.bezierCurveTo(
          size * 0.33,
          y0 + wave,
          size * 0.66,
          y0 - wave * 0.8,
          size,
          y0 + wave * 0.25,
        );
        ctx.stroke();
      }
      for (let i = 0; i < 3500; i++) {
        ctx.fillStyle = `rgb(24 13 8 / ${randomRange(rand, 0.08, 0.22)})`;
        ctx.fillRect(rand() * size, rand() * size, randomRange(rand, 4, 16), 1);
      }
    }
    cachedWalnutCanvas = canvas;
  }
  const tex = new THREE.CanvasTexture(cachedWalnutCanvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/** Rich espresso crema with a warm latte-art heart motif in the cup. */
function createCoffeeTexture(maxAnisotropy: number): THREE.CanvasTexture {
  if (!cachedCoffeeCanvas) {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const c = size / 2;
      const g = ctx.createRadialGradient(c, c, size * 0.04, c, c, c);
      g.addColorStop(0, '#c88d55');
      g.addColorStop(0.55, '#9d6230');
      g.addColorStop(0.84, '#5a3217');
      g.addColorStop(1, '#2a1509');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);

      const rand = createRandom(91);
      for (let i = 0; i < 900; i++) {
        const a = rand() * Math.PI * 2;
        const r = Math.sqrt(rand()) * c * 0.92;
        const light = rand() > 0.45;
        ctx.fillStyle = light ? 'rgb(238 197 148 / 0.08)' : 'rgb(45 22 9 / 0.1)';
        ctx.beginPath();
        ctx.arc(
          c + Math.cos(a) * r,
          c + Math.sin(a) * r,
          randomRange(rand, 0.8, 2.8),
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }

      ctx.save();
      ctx.translate(c, c + 6);
      ctx.fillStyle = 'rgb(244 224 196 / 0.72)';
      ctx.shadowColor = 'rgb(244 224 196 / 0.6)';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.moveTo(0, 34);
      ctx.bezierCurveTo(-48, 4, -44, -42, 0, -16);
      ctx.bezierCurveTo(44, -42, 48, 4, 0, 34);
      ctx.fill();
      ctx.restore();
    }
    cachedCoffeeCanvas = canvas;
  }
  const tex = new THREE.CanvasTexture(cachedCoffeeCanvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/** Soft billowy alpha puff for animated hot coffee steam wisps. */
function createSteamTexture(): THREE.CanvasTexture {
  if (!cachedSteamCanvas) {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const c = size / 2;
      const g = ctx.createRadialGradient(c, c, 2, c, c, c);
      g.addColorStop(0, 'rgb(255 255 255 / 0.55)');
      g.addColorStop(0.45, 'rgb(255 255 255 / 0.22)');
      g.addColorStop(1, 'rgb(255 255 255 / 0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
    }
    cachedSteamCanvas = canvas;
  }
  const tex = new THREE.CanvasTexture(cachedSteamCanvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Soft circular contact-shadow decal texture for grounding the saucer and mug. */
function createAoDiscTexture(): THREE.CanvasTexture {
  if (!cachedAoCanvas) {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const c = size / 2;
      const g = ctx.createRadialGradient(c, c, c * 0.25, c, c, c);
      g.addColorStop(0, 'rgb(0 0 0 / 0.62)');
      g.addColorStop(0.65, 'rgb(0 0 0 / 0.28)');
      g.addColorStop(1, 'rgb(0 0 0 / 0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
    }
    cachedAoCanvas = canvas;
  }
  return new THREE.CanvasTexture(cachedAoCanvas);
}

/**
 * Extruded D-shaped horizontal shelf geometry whose flat back face sits at local `z = 0`
 * (flush with `z = screenZ`, 100% motionless!) and whose semicircular front juts straight out
 * along `+Z` to `z = straightRun + radius`.
 */
function createDShelfGeometry(
  radius: number,
  straightRun: number,
  thickness: number,
): THREE.ExtrudeGeometry {
  // Shape lies in XY; after rotateX(Math.PI / 2), X stays X, shape +Y maps to +Z, and extrude depth maps to -Y.
  const shape = new THREE.Shape();
  shape.moveTo(-radius, 0);
  shape.lineTo(-radius, straightRun);
  shape.absarc(0, straightRun, radius, Math.PI, 0, true);
  shape.lineTo(radius, 0);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: 0.006,
    bevelSize: 0.006,
    bevelSegments: 3,
    curveSegments: 36,
  });
  geo.rotateX(Math.PI / 2);
  // Shift so top surface sits at local y = 0 and flat back edge sits right at local z = 0.
  geo.translate(0, 0.006, 0);

  // Planar wood-grain UVs across X/Z so the walnut grain runs smoothly along the shelf.
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    uv.setXY(i, (x + y * 0.35) * 1.2 + 0.5, z * 1.1);
  }
  uv.needsUpdate = true;
  return geo;
}

export interface WindowPopOut {
  readonly object: THREE.Group;
  /** Updates the stationary screen-plane portal bezel and horizontal window rail for the viewport size. */
  setViewport(halfWidth: number, halfHeight: number): void;
  /** Shows or hides the stationary rail + protruding coffee ledge while keeping the outer bezel intact. */
  setPopOutVisible(visible: boolean): void;
  /** Animates rising steam wisps and adjusts foreground room-bounce fill light for day/night. */
  update(time: number, night: number, animate: boolean): void;
  dispose(): void;
}

/**
 * Builds the off-axis "out-of-screen" illusion without any swinging diagonal arms:
 *   1. Outer dark-anodised portal bezel at `z = screenZ` (glued 100% motionless to monitor edges).
 *   2. Horizontal observation-deck transom bar & mounting clamp strictly at `z = screenZ`
 *      (`0 px` motion when moving your head — completely rigid on the monitor!).
 *   3. Solid D-shaped walnut & brass café shelf whose flat back edge is flush with the stationary
 *      mount at `z = screenZ` and whose rounded front juts straight out along `+Z` (`z > screenZ`)
 *      towards the viewer, holding a glazed porcelain saucer, steaming espresso mug, and spoon.
 */
export function createWindowPopOut(screenZ: number, maxAnisotropy = 2): WindowPopOut {
  const object = new THREE.Group();
  object.name = 'WindowPopOut';

  const walnutTex = createWalnutTexture(maxAnisotropy);
  const coffeeTex = createCoffeeTexture(maxAnisotropy);
  const steamTex = createSteamTexture();
  const aoTex = createAoDiscTexture();
  const textures: THREE.Texture[] = [walnutTex, coffeeTex, steamTex, aoTex];

  const bezelMat = new THREE.MeshStandardMaterial({
    color: 0x25272c,
    metalness: 0.82,
    roughness: 0.44,
  });
  const darkHubMat = new THREE.MeshStandardMaterial({
    color: 0x1c1e22,
    metalness: 0.86,
    roughness: 0.35,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xd7b377,
    metalness: 0.88,
    roughness: 0.22,
  });
  const walnutMat = new THREE.MeshPhysicalMaterial({
    map: walnutTex,
    color: 0xd8b89c,
    roughness: 0.32,
    metalness: 0.02,
    clearcoat: 0.5,
    clearcoatRoughness: 0.24,
  });
  const porcelainMat = new THREE.MeshPhysicalMaterial({
    color: 0xf6f3ec,
    roughness: 0.13,
    metalness: 0.0,
    clearcoat: 0.88,
    clearcoatRoughness: 0.08,
  });
  const coffeeMat = new THREE.MeshPhysicalMaterial({
    map: coffeeTex,
    roughness: 0.08,
    metalness: 0.0,
    clearcoat: 0.9,
    clearcoatRoughness: 0.06,
  });
  const aoMat = new THREE.MeshBasicMaterial({
    map: aoTex,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });

  const materials: THREE.Material[] = [
    bezelMat,
    darkHubMat,
    brassMat,
    walnutMat,
    porcelainMat,
    coffeeMat,
    aoMat,
  ];
  const geometries: THREE.BufferGeometry[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };

  // --- 1. Stationary Screen-Plane Portal Reveal (front face flush at z = screenZ). ---
  const portalGroup = new THREE.Group();
  portalGroup.name = 'ScreenPortalBezel';
  const unitBox = trackGeo(new THREE.BoxGeometry(1, 1, 1));
  const leftBar = new THREE.Mesh(unitBox, bezelMat);
  const rightBar = new THREE.Mesh(unitBox, bezelMat);
  const topBar = new THREE.Mesh(unitBox, bezelMat);
  const bottomBar = new THREE.Mesh(unitBox, bezelMat);
  for (const bar of [leftBar, rightBar, topBar, bottomBar]) {
    bar.castShadow = true;
    bar.receiveShadow = true;
    portalGroup.add(bar);
  }
  object.add(portalGroup);

  // --- 2. Stationary Horizontal Window Transom Rail (z = screenZ) + Straight-Out +Z Ledge & Mug. ---
  const propGroup = new THREE.Group();
  propGroup.name = 'ProtrudingMugAssembly';
  object.add(propGroup);

  // Horizontal transom bar across the window — front face strictly at z = screenZ (never moves!).
  const transomBar = new THREE.Mesh(unitBox, bezelMat);
  transomBar.castShadow = true;
  transomBar.receiveShadow = true;
  propGroup.add(transomBar);

  const transomAccent = new THREE.Mesh(unitBox, brassMat);
  propGroup.add(transomAccent);

  // Stationary wall/rail mounting collar clamped flush at z = screenZ (0 px movement on screen!).
  const stationaryMount = new THREE.Group();
  stationaryMount.name = 'StationaryScreenMount';
  const mountPlate = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.84, 0.11, 0.15)),
    darkHubMat,
  );
  // Back at z = -0.15, front flush at local z = 0 (= screenZ).
  mountPlate.position.z = -0.075;
  mountPlate.castShadow = true;
  mountPlate.receiveShadow = true;
  stationaryMount.add(mountPlate);

  const boltGeo = trackGeo(new THREE.CylinderGeometry(0.009, 0.009, 0.008, 6).rotateX(Math.PI / 2));
  for (const bx of [-0.37, 0.37]) {
    for (const by of [-0.03, 0.03]) {
      const bolt = new THREE.Mesh(boltGeo, brassMat);
      bolt.position.set(bx, by, 0);
      stationaryMount.add(bolt);
    }
  }
  propGroup.add(stationaryMount);

  // Solid D-shaped walnut shelf jutting straight out along +Z from local z = 0 (= screenZ).
  const shelfGroup = new THREE.Group();
  shelfGroup.name = 'ProtrudingWalnutShelf';
  propGroup.add(shelfGroup);

  const shelfRadius = 0.36;
  const shelfStraight = 0.52; // Total protrusion = 0.52 + 0.36 = 0.88 m in front of screenZ
  const shelfThickness = 0.036;
  const shelfMesh = new THREE.Mesh(
    trackGeo(createDShelfGeometry(shelfRadius, shelfStraight, shelfThickness)),
    walnutMat,
  );
  shelfMesh.castShadow = true;
  shelfMesh.receiveShadow = true;
  shelfGroup.add(shelfMesh);

  // Curved brushed-brass front gallery lip around the protruding D-shelf perimeter.
  const rimCurvePts: THREE.Vector3[] = [];
  rimCurvePts.push(new THREE.Vector3(-shelfRadius - 0.005, -0.006, 0.01));
  rimCurvePts.push(new THREE.Vector3(-shelfRadius - 0.005, -0.006, shelfStraight));
  const arcSteps = 28;
  for (let i = 0; i <= arcSteps; i++) {
    const a = Math.PI - (i / arcSteps) * Math.PI;
    rimCurvePts.push(
      new THREE.Vector3(
        Math.cos(a) * (shelfRadius + 0.005),
        -0.006,
        shelfStraight + Math.sin(a) * (shelfRadius + 0.005),
      ),
    );
  }
  rimCurvePts.push(new THREE.Vector3(shelfRadius + 0.005, -0.006, 0.01));
  const rimPath = new THREE.CatmullRomCurve3(rimCurvePts, false, 'catmullrom', 0.12);
  const brassRim = new THREE.Mesh(
    trackGeo(new THREE.TubeGeometry(rimPath, 64, 0.0075, 12, false)),
    brassMat,
  );
  brassRim.castShadow = true;
  shelfGroup.add(brassRim);

  // Tapered dark-steel architectural corbel rib directly underneath the shelf (flush at z = 0, tapering forward).
  const corbelShape = new THREE.Shape();
  corbelShape.moveTo(0, 0);
  corbelShape.lineTo(shelfStraight * 0.85, 0);
  corbelShape.lineTo(0, -0.065);
  corbelShape.closePath();
  const corbelGeo = trackGeo(
    new THREE.ExtrudeGeometry(corbelShape, { depth: 0.14, bevelEnabled: false }),
  );
  corbelGeo.rotateY(-Math.PI / 2);
  corbelGeo.translate(0.07, -shelfThickness, 0);
  const corbel = new THREE.Mesh(corbelGeo, darkHubMat);
  corbel.castShadow = true;
  shelfGroup.add(corbel);

  // --- Porcelain Saucer, Thick-Walled Mug, Hot Espresso Crema, Brass Spoon & Rising Steam ---
  const cupZ = 0.52; // Centered well in front of screenZ on the protruding D-shelf
  const cupX = -0.02;

  const saucerAo = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(0.46, 0.46).rotateX(-Math.PI / 2)),
    aoMat,
  );
  saucerAo.position.set(cupX, 0.0015, cupZ);
  saucerAo.renderOrder = 2;
  shelfGroup.add(saucerAo);

  const saucerPts = [
    new THREE.Vector2(0, 0.004),
    new THREE.Vector2(0.088, 0.004),
    new THREE.Vector2(0.098, 0.0),
    new THREE.Vector2(0.112, 0.006),
    new THREE.Vector2(0.19, 0.029),
    new THREE.Vector2(0.198, 0.033),
    new THREE.Vector2(0.193, 0.036),
    new THREE.Vector2(0.108, 0.013),
    new THREE.Vector2(0.084, 0.01),
    new THREE.Vector2(0, 0.01),
  ];
  const saucer = new THREE.Mesh(trackGeo(new THREE.LatheGeometry(saucerPts, 48)), porcelainMat);
  saucer.position.set(cupX, 0, cupZ);
  saucer.castShadow = true;
  saucer.receiveShadow = true;
  shelfGroup.add(saucer);

  const mugBaseY = 0.01;
  const mugAo = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(0.23, 0.23).rotateX(-Math.PI / 2)),
    aoMat,
  );
  mugAo.position.set(cupX, mugBaseY + 0.0015, cupZ);
  mugAo.renderOrder = 2;
  shelfGroup.add(mugAo);

  const mugGroup = new THREE.Group();
  mugGroup.position.set(cupX, mugBaseY, cupZ);
  shelfGroup.add(mugGroup);

  const mugPts = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(0.08, 0),
    new THREE.Vector2(0.085, 0.014),
    new THREE.Vector2(0.099, 0.095),
    new THREE.Vector2(0.112, 0.21),
    new THREE.Vector2(0.114, 0.252),
    new THREE.Vector2(0.109, 0.26),
    new THREE.Vector2(0.103, 0.26),
    new THREE.Vector2(0.099, 0.248),
    new THREE.Vector2(0.09, 0.19),
    new THREE.Vector2(0, 0.19),
  ];
  const mugBody = new THREE.Mesh(trackGeo(new THREE.LatheGeometry(mugPts, 48)), porcelainMat);
  mugBody.castShadow = true;
  mugBody.receiveShadow = true;
  mugGroup.add(mugBody);

  const handleCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0.103, 0.212, 0),
    new THREE.Vector3(0.152, 0.218, 0),
    new THREE.Vector3(0.182, 0.178, 0),
    new THREE.Vector3(0.178, 0.122, 0),
    new THREE.Vector3(0.145, 0.078, 0),
    new THREE.Vector3(0.092, 0.074, 0),
  ]);
  const mugHandle = new THREE.Mesh(
    trackGeo(new THREE.TubeGeometry(handleCurve, 28, 0.0145, 14, false)),
    porcelainMat,
  );
  mugHandle.castShadow = true;
  mugHandle.receiveShadow = true;
  mugGroup.add(mugHandle);
  mugGroup.rotation.y = -0.34;

  const coffeeSurface = new THREE.Mesh(
    trackGeo(new THREE.CircleGeometry(0.098, 40).rotateX(-Math.PI / 2)),
    coffeeMat,
  );
  coffeeSurface.position.y = 0.216;
  mugGroup.add(coffeeSurface);

  // Brushed-brass espresso spoon resting on the front of the saucer.
  const spoonGroup = new THREE.Group();
  spoonGroup.position.set(cupX + 0.092, 0.027, cupZ + 0.118);
  spoonGroup.rotation.set(0.08, 0.4, -0.09);
  const spoonHandle = new THREE.Mesh(
    trackGeo(new THREE.BoxGeometry(0.16, 0.0038, 0.012)),
    brassMat,
  );
  spoonHandle.position.x = 0.042;
  spoonHandle.castShadow = true;
  const spoonBowl = new THREE.Mesh(
    trackGeo(new THREE.SphereGeometry(0.024, 18, 12).scale(1.35, 0.28, 0.85)),
    brassMat,
  );
  spoonBowl.position.set(-0.05, -0.002, 0);
  spoonBowl.castShadow = true;
  spoonGroup.add(spoonHandle, spoonBowl);
  shelfGroup.add(spoonGroup);

  // Soft rising steam wisps above the hot espresso.
  const steamGeo = trackGeo(new THREE.PlaneGeometry(0.18, 0.24));
  interface SteamWisp {
    mesh: THREE.Mesh;
    material: THREE.MeshBasicMaterial;
    phase: number;
    speed: number;
    driftX: number;
    driftZ: number;
  }
  const steamWisps: SteamWisp[] = [];
  for (let i = 0; i < 4; i++) {
    const mat = new THREE.MeshBasicMaterial({
      map: steamTex,
      color: 0xfff8f0,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    materials.push(mat);
    const mesh = new THREE.Mesh(steamGeo, mat);
    mesh.renderOrder = 20;
    mugGroup.add(mesh);
    steamWisps.push({
      mesh,
      material: mat,
      phase: i * 0.25,
      speed: 0.22 + i * 0.03,
      driftX: (i % 2 === 0 ? 1 : -1) * (0.024 + i * 0.005),
      driftZ: (i % 2 === 0 ? -1 : 1) * 0.015,
    });
  }

  // Soft room-side bounce fill light so viewer-facing (+Z) surfaces are crisp against the window.
  const roomFill = new THREE.PointLight(0xfff0dd, 1.8, 5.5, 1.6);
  propGroup.add(roomFill);

  const setViewport = (halfWidth: number, halfHeight: number): void => {
    const ft = 0.042;
    const sillH = 0.055;
    const extra = 0.14;
    const pd = 0.16;
    const zCenter = screenZ - pd / 2;

    leftBar.scale.set(ft + extra, 2 * (halfHeight + extra), pd);
    leftBar.position.set(-halfWidth + (ft - extra) / 2, 0, zCenter);

    rightBar.scale.set(ft + extra, 2 * (halfHeight + extra), pd);
    rightBar.position.set(halfWidth - (ft - extra) / 2, 0, zCenter);

    const innerSpanW = Math.max(0.1, 2 * (halfWidth - ft));
    topBar.scale.set(innerSpanW, ft + extra, pd);
    topBar.position.set(0, halfHeight - (ft - extra) / 2, zCenter);

    bottomBar.scale.set(innerSpanW, sillH + extra, pd);
    bottomBar.position.set(0, -halfHeight + (sillH - extra) / 2, zCenter);

    // Stationary horizontal transom bar across the lower window — front face strictly at z = screenZ.
    const railY = -halfHeight * 0.4;
    const railH = 0.058;
    const railD = 0.15;
    transomBar.scale.set(innerSpanW, railH, railD);
    transomBar.position.set(0, railY, screenZ - railD / 2);

    transomAccent.scale.set(innerSpanW, 0.006, 0.012);
    transomAccent.position.set(0, railY + railH / 2 + 0.003, screenZ - 0.008);

    const propScale = Math.max(0.58, Math.min(1, halfWidth / 1.75, halfHeight / 1.55));
    const shelfX = Math.max(0, Math.min(0.28, (halfWidth - 1.65) * 0.18));

    // Stationary mounting clamp flush at z = screenZ (zero parallax!).
    stationaryMount.position.set(shelfX, railY, screenZ);
    stationaryMount.scale.set(propScale, 1, 1);

    // Protruding D-shelf anchored flush against z = screenZ and extending straight along +Z.
    shelfGroup.position.set(shelfX, railY + railH * 0.32, screenZ);
    shelfGroup.scale.setScalar(propScale);

    roomFill.position.set(shelfX + 0.65, railY + 1.05, screenZ + 1.85);
  };

  setViewport(3.73, 2.1);

  return {
    object,
    setViewport,
    setPopOutVisible(visible) {
      propGroup.visible = visible;
    },
    update(time, night, animate) {
      roomFill.intensity = 1.85 - night * 0.55;
      if (!propGroup.visible) return;
      for (const w of steamWisps) {
        const life = animate ? (time * w.speed + w.phase) % 1 : w.phase;
        const fadeIn = Math.min(1, life / 0.22);
        const fadeOut = Math.max(0, 1 - (life - 0.35) / 0.65);
        w.material.opacity = fadeIn * fadeOut * (0.24 + night * 0.08);
        const sway = animate ? Math.sin(time * 1.35 + w.phase * 9) * 0.018 : 0;
        w.mesh.position.set(w.driftX * life + sway, 0.265 + life * 0.34, w.driftZ * life);
        const s = 0.62 + life * 0.85;
        w.mesh.scale.set(s, s * 1.12, 1);
      }
    },
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
    },
  };
}
