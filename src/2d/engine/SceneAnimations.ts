import { Container, Graphics } from 'pixi.js';
import type { SceneId } from '../../scenes/rooms';
import {
  MAX_VIEWER_Z,
  MIN_VIEWER_Z,
  SCENE_HEIGHT,
  SCENE_WIDTH,
  type ViewerPose,
} from './perspective';

export type AnimationUpdater = (
  deltaSeconds: number,
  viewer: ViewerPose,
  maxEyeX: number,
  maxEyeY: number,
  sceneScale: number,
) => void;

/**
 * Attaches procedural PixiJS animations (including dynamic 3D perspective window reveals
 * and off-angle hidden landmarks) to the layer containers (in canonical 1920×1080 scene space)
 * for the given `roomId` and returns a per-frame update callback.
 */
export function attachSceneAnimations(
  roomId: SceneId,
  layerContainers: Container[],
): AnimationUpdater {
  switch (roomId) {
    case 'city':
      return createCityAnimations(layerContainers);
    case 'apartment':
      return createApartmentAnimations(layerContainers);
    case 'garden':
      return createGardenAnimations(layerContainers);
  }
}

// ============================================================================
// 1. CITY ANIMATIONS (cars, tram, neon pulses, beacon, hidden Ferris wheel)
// ============================================================================

interface VehicleSpec {
  container: Container;
  x: number;
  y: number;
  speed: number; // px/s (positive = right, negative = left)
  minX: number;
  maxX: number;
  bobPhase: number;
}

function buildCarGraphic(bodyColor: number, facingRight: boolean, isTaxi = false): Container {
  const root = new Container();
  const dir = facingRight ? 1 : -1;

  // Headlight & taillight glows
  const lights = new Graphics();
  lights
    .ellipse(dir * 105, -14, 58, 9)
    .fill({ color: 0xfff5c8, alpha: 0.55 })
    .ellipse(dir * 74, -14, 18, 5)
    .fill({ color: 0xffffe0, alpha: 0.9 })
    .ellipse(-dir * 82, -16, 26, 6)
    .fill({ color: 0xff3b3b, alpha: 0.75 });
  root.addChild(lights);

  // Car body
  const car = new Graphics();
  car
    .moveTo(-70, 0)
    .lineTo(-66, -24)
    .lineTo(-36, -28)
    .lineTo(-20, -48)
    .lineTo(30, -48)
    .lineTo(50, -28)
    .lineTo(70, -24)
    .lineTo(72, 0)
    .closePath()
    .fill(bodyColor);

  // Side windows
  car
    .moveTo(-14, -44)
    .lineTo(26, -44)
    .lineTo(40, -30)
    .lineTo(-28, -30)
    .closePath()
    .fill({ color: 0x9ab0cf, alpha: 0.7 });

  if (isTaxi) {
    car.roundRect(-8, -56, 22, 8, 2).fill(0xfff3a8);
  }

  // Wheels
  car
    .circle(-40, 0, 12)
    .fill(0x111115)
    .circle(-40, 0, 5)
    .fill(0x666a75)
    .circle(42, 0, 12)
    .fill(0x111115)
    .circle(42, 0, 5)
    .fill(0x666a75);

  car.scale.x = dir;
  root.addChild(car);
  return root;
}

function buildTramGraphic(): Container {
  const tram = new Container();

  const g = new Graphics();
  g.ellipse(-225, -24, 65, 12)
    .fill({ color: 0xfff4c2, alpha: 0.65 })
    .ellipse(198, -24, 24, 7)
    .fill({ color: 0xff3b3b, alpha: 0.7 })
    .roundRect(-180, -80, 360, 80, 14)
    .fill(0xe6b422)
    .roundRect(-170, -70, 340, 34, 4)
    .fill({ color: 0xffeaa0, alpha: 0.9 })
    .rect(-92, -70, 4, 34)
    .fill(0x7a5d10)
    .rect(-2, -70, 4, 34)
    .fill(0x7a5d10)
    .rect(88, -70, 4, 34)
    .fill(0x7a5d10)
    .rect(-180, -22, 360, 8)
    .fill(0xb88a12)
    .moveTo(0, -80)
    .lineTo(-28, -100)
    .lineTo(0, -120)
    .lineTo(28, -100)
    .lineTo(0, -80)
    .stroke({ color: 0x222228, width: 3 });

  tram.addChild(g);
  return tram;
}

function buildFerrisWheel(): { wheel: Container; cabins: Container[] } {
  const wheel = new Container();
  const radius = 150;
  const spokeCount = 12;

  const rim = new Graphics()
    .circle(0, 0, radius)
    .stroke({ color: 0xffd27a, width: 5, alpha: 0.85 })
    .circle(0, 0, radius - 16)
    .stroke({ color: 0x8ea4d2, width: 2.5, alpha: 0.65 })
    .circle(0, 0, 14)
    .fill(0xffe6a3);

  for (let i = 0; i < spokeCount; i++) {
    const a = (i / spokeCount) * Math.PI * 2;
    rim
      .moveTo(0, 0)
      .lineTo(Math.cos(a) * radius, Math.sin(a) * radius)
      .stroke({ color: 0xc2cde0, width: 2, alpha: 0.6 });
  }
  wheel.addChild(rim);

  const cabins: Container[] = [];
  for (let i = 0; i < spokeCount; i++) {
    const a = (i / spokeCount) * Math.PI * 2;
    const cabin = new Container();
    cabin.position.set(Math.cos(a) * radius, Math.sin(a) * radius);
    const pod = new Graphics()
      .moveTo(0, 0)
      .lineTo(0, 9)
      .stroke({ color: 0x222230, width: 2 })
      .roundRect(-10, 8, 20, 16, 4)
      .fill(i % 2 === 0 ? 0xff70a6 : 0x56cfe1)
      .roundRect(-7, 11, 14, 7, 2)
      .fill({ color: 0xfff2b2, alpha: 0.9 });
    cabin.addChild(pod);
    wheel.addChild(cabin);
    cabins.push(cabin);
  }

  return { wheel, cabins };
}

function createCityAnimations(layerContainers: Container[]): AnimationUpdater {
  const midLayer = layerContainers[2];
  const nearLayer = layerContainers[3];
  if (!nearLayer) return () => {};

  // Blinking aviation beacon on top of skyscraper in midLayer (1220, 158)
  const beaconGlow = new Graphics();
  let ferrisWheel: Container | null = null;
  let ferrisCabins: Container[] = [];

  if (midLayer) {
    beaconGlow
      .circle(1220, 158, 14)
      .fill({ color: 0xff3b3b, alpha: 0.45 })
      .circle(1220, 158, 6)
      .fill(0xff7777);
    midLayer.addChild(beaconGlow);

    // Hidden glowing Ferris wheel on the right side (revealed when leaning left or closer)
    const built = buildFerrisWheel();
    ferrisWheel = built.wheel;
    ferrisCabins = built.cabins;
    ferrisWheel.position.set(2100, 565);
    midLayer.addChild(ferrisWheel);
  }

  // Pulsing neon glows (center HOTEL + hidden left CAFE + hidden right CINEMA)
  const neonPulse = new Graphics()
    .roundRect(884, 556, 168, 54, 10)
    .stroke({ color: 0xff4fa3, width: 6, alpha: 0.55 });
  const cafePulse = new Graphics()
    .roundRect(-314, 581, 168, 54, 10)
    .stroke({ color: 0x45e8ff, width: 6, alpha: 0.55 });
  const cinemaPulse = new Graphics()
    .roundRect(2026, 566, 188, 56, 10)
    .stroke({ color: 0xffc857, width: 6, alpha: 0.55 });
  nearLayer.addChild(neonPulse, cafePulse, cinemaPulse);

  // Vehicles spanning the full extended street (-680..2620)
  const vehicles: VehicleSpec[] = [];

  const tram = buildTramGraphic();
  tram.position.set(1500, 946);
  nearLayer.addChild(tram);
  vehicles.push({
    container: tram,
    x: 1500,
    y: 946,
    speed: -115,
    minX: -760,
    maxX: 2700,
    bobPhase: 0,
  });

  const carSpecs = [
    { color: 0xc0392b, right: true, taxi: false, x: 420, y: 958, speed: 195, scale: 1, phase: 1.2 },
    { color: 0x2c82c9, right: true, taxi: false, x: -320, y: 958, speed: 165, scale: 1, phase: 3.1 },
    { color: 0x27ae60, right: true, taxi: false, x: 1680, y: 958, speed: 180, scale: 1, phase: 5.0 },
    { color: 0xd8d8de, right: false, taxi: false, x: 1250, y: 1042, speed: -230, scale: 1.15, phase: 2.0 },
    { color: 0xe8b923, right: false, taxi: true, x: 2220, y: 1042, speed: -205, scale: 1.15, phase: 4.5 },
    { color: 0x8e44ad, right: false, taxi: false, x: -120, y: 1042, speed: -215, scale: 1.15, phase: 0.7 },
  ];

  for (const spec of carSpecs) {
    const car = buildCarGraphic(spec.color, spec.right, spec.taxi);
    car.scale.set(spec.scale);
    car.position.set(spec.x, spec.y);
    nearLayer.addChild(car);
    vehicles.push({
      container: car,
      x: spec.x,
      y: spec.y,
      speed: spec.speed,
      minX: -680,
      maxX: 2620,
      bobPhase: spec.phase,
    });
  }

  let elapsed = 0;
  return (dt: number) => {
    elapsed += dt;

    beaconGlow.alpha = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(elapsed * 4.2));
    neonPulse.alpha = 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(elapsed * 2.6));
    cafePulse.alpha = 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(elapsed * 3.1 + 1.4));
    cinemaPulse.alpha = 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(elapsed * 2.2 + 2.8));

    if (ferrisWheel) {
      ferrisWheel.rotation = elapsed * 0.18;
      // Keep hanging cabins upright as the wheel rotates
      for (const cabin of ferrisCabins) {
        cabin.rotation = -ferrisWheel.rotation;
      }
    }

    for (const v of vehicles) {
      v.x += v.speed * dt;
      if (v.speed > 0 && v.x > v.maxX) {
        v.x = v.minX;
      } else if (v.speed < 0 && v.x < v.minX) {
        v.x = v.maxX;
      }
      const suspensionBob = Math.sin(elapsed * 12 + v.bobPhase) * 0.8;
      v.container.position.set(v.x, v.y + suspensionBob);
    }
  };
}

// ============================================================================
// 2. APARTMENT ANIMATIONS
//    (dynamic 3D window recess, aquarium fish & bubbles, robot vacuum, coffee steam,
//     outdoor birds, hidden windmill sails, hidden hot-air balloon, hidden sailboat)
// ============================================================================

interface FishState {
  root: Container;
  tail: Graphics;
  x: number;
  baseY: number;
  vx: number;
  minX: number;
  maxX: number;
  phase: number;
  scale: number;
}

interface BubbleState {
  graphic: Graphics;
  baseX: number;
  y: number;
  speed: number;
  phase: number;
}

/** Window opening coordinates in apartment `mid.svg`. */
const APT_WIN_L = 620;
const APT_WIN_R = 1300;
const APT_WIN_T = 110;
const APT_WIN_B = 670;
const APT_MUL_L = 950;
const APT_MUL_R = 970;
const WALL_RECESS_DEPTH = 0.14;
const MULLION_DEPTH = 0.055;

function createFish(bodyColor: number, rx: number, ry: number): { root: Container; tail: Graphics } {
  const root = new Container();

  const tail = new Graphics()
    .moveTo(-rx + 3, 0)
    .lineTo(-rx - rx * 0.75, -ry * 0.85)
    .lineTo(-rx - rx * 0.75, ry * 0.85)
    .closePath()
    .fill(bodyColor);

  const body = new Graphics()
    .ellipse(0, 0, rx, ry)
    .fill(bodyColor)
    .circle(rx * 0.48, -ry * 0.2, 2.1)
    .fill(0x141820);

  root.addChild(tail, body);
  return { root, tail };
}

function drawApartmentWindowRecess(
  g: Graphics,
  viewer: ViewerPose,
  maxEyeX: number,
  maxEyeY: number,
  sceneScale: number,
): void {
  const z = Math.max(MIN_VIEWER_Z, Math.min(MAX_VIEWER_Z, viewer.z));
  const safeScale = Math.max(0.1, sceneScale);
  const cx = SCENE_WIDTH / 2;
  const cy = SCENE_HEIGHT / 2;

  const projectBack = (px: number, py: number, d: number): [number, number] => {
    const k = z / (z + d);
    const shift = d / (z + d);
    const dx = (shift * viewer.x * maxEyeX) / safeScale;
    const dy = (shift * viewer.y * maxEyeY) / safeScale;
    return [cx + (px - cx) * k + dx, cy + (py - cy) * k + dy];
  };

  const [bL, bT] = projectBack(APT_WIN_L, APT_WIN_T, WALL_RECESS_DEPTH);
  const [bR, bB] = projectBack(APT_WIN_R, APT_WIN_B, WALL_RECESS_DEPTH);

  const [mBL, mBT] = projectBack(APT_MUL_L, APT_WIN_T, MULLION_DEPTH);
  const [mBR, mBB] = projectBack(APT_MUL_R, APT_WIN_B, MULLION_DEPTH);

  g.clear();

  // Top soffit reveal (darker shaded ceiling of the window niche)
  g.moveTo(APT_WIN_L, APT_WIN_T)
    .lineTo(APT_WIN_R, APT_WIN_T)
    .lineTo(bR, bT)
    .lineTo(bL, bT)
    .closePath()
    .fill(0xc8bfb0);

  // Bottom inner sill reveal (bright sunlit wood/plaster ledge)
  g.moveTo(APT_WIN_L, APT_WIN_B)
    .lineTo(APT_WIN_R, APT_WIN_B)
    .lineTo(bR, bB)
    .lineTo(bL, bB)
    .closePath()
    .fill(0xf3eee3);

  // Left jamb reveal
  g.moveTo(APT_WIN_L, APT_WIN_T)
    .lineTo(bL, bT)
    .lineTo(bL, bB)
    .lineTo(APT_WIN_L, APT_WIN_B)
    .closePath()
    .fill(0xdfd8ca);

  // Right jamb reveal
  g.moveTo(APT_WIN_R, APT_WIN_T)
    .lineTo(bR, bT)
    .lineTo(bR, bB)
    .lineTo(APT_WIN_R, APT_WIN_B)
    .closePath()
    .fill(0xd6cfc0);

  // Crisp subtle edge crease along the back outer frame
  g.rect(bL, bT, bR - bL, bB - bT).stroke({ color: 0xb0a798, width: 2.5, alpha: 0.7 });

  // 3D depth side faces on the center vertical mullion
  if (mBL > APT_MUL_L) {
    g.moveTo(APT_MUL_L, APT_WIN_T)
      .lineTo(mBL, mBT)
      .lineTo(mBL, mBB)
      .lineTo(APT_MUL_L, APT_WIN_B)
      .closePath()
      .fill(0xdad3c6);
  }
  if (mBR < APT_MUL_R) {
    g.moveTo(APT_MUL_R, APT_WIN_T)
      .lineTo(mBR, mBT)
      .lineTo(mBR, mBB)
      .lineTo(APT_MUL_R, APT_WIN_B)
      .closePath()
      .fill(0xd0c8ba);
  }
}

function createApartmentAnimations(layerContainers: Container[]): AnimationUpdater {
  const farLayer = layerContainers[1];
  const midLayer = layerContainers[2];
  const frontLayer = layerContainers[4];

  // --- A. Outdoor birds + hidden windmill sails + hidden hot-air balloon + hidden sailboat (farLayer) ---
  const outdoorBirds: { g: Graphics; x: number; baseY: number; speed: number; phase: number }[] = [];
  let windmillSails: Container | null = null;
  let balloon: Container | null = null;
  let sailboat: Container | null = null;

  if (farLayer) {
    for (let i = 0; i < 4; i++) {
      const bird = new Graphics();
      const x = 180 + i * 380;
      const baseY = 190 + i * 36;
      bird.position.set(x, baseY);
      farLayer.addChild(bird);
      outdoorBirds.push({ g: bird, x, baseY, speed: 34 + i * 6, phase: i * 1.7 });
    }

    // Rotating wooden sails for the hidden left windmill (tower hub at 380, 445)
    windmillSails = new Container();
    windmillSails.position.set(380, 445);
    const sailGraphic = new Graphics();
    for (let i = 0; i < 4; i++) {
      const angle = (i * Math.PI) / 2;
      const dx = Math.cos(angle);
      const dy = Math.sin(angle);
      const px = -dy;
      const py = dx;
      // Main wooden arm
      sailGraphic
        .moveTo(0, 0)
        .lineTo(dx * 78, dy * 78)
        .stroke({ color: 0x5c3a21, width: 4 });
      // Canvas sail blade
      sailGraphic
        .moveTo(dx * 16, dy * 16)
        .lineTo(dx * 76, dy * 76)
        .lineTo(dx * 76 + px * 17, dy * 76 + py * 17)
        .lineTo(dx * 16 + px * 13, dy * 16 + py * 13)
        .closePath()
        .fill({ color: 0xf7efe0, alpha: 0.92 })
        .stroke({ color: 0x8b6240, width: 1.5 });
    }
    sailGraphic.circle(0, 0, 7).fill(0x4a2f1b);
    windmillSails.addChild(sailGraphic);
    farLayer.addChild(windmillSails);

    // Drifting colorful hot-air balloon hidden on the left sky (revealed by leaning right/closer)
    balloon = new Container();
    const balloonG = new Graphics()
      .moveTo(-8, 18)
      .lineTo(-5, 32)
      .moveTo(8, 18)
      .lineTo(5, 32)
      .stroke({ color: 0x6b4f3a, width: 1.5 })
      .roundRect(-7, 32, 14, 11, 2)
      .fill(0x8a5a36)
      .ellipse(0, -6, 28, 32)
      .fill(0xe65c4f)
      .ellipse(0, -6, 15, 31)
      .fill(0xf7c948)
      .ellipse(0, -6, 6, 30)
      .fill(0x4ea8de);
    balloon.addChild(balloonG);
    balloon.position.set(500, 270);
    farLayer.addChild(balloon);

    // Gliding white sailboat on the hidden right lake (y = 562, x in 1430..1710)
    sailboat = new Container();
    const boatG = new Graphics()
      .moveTo(-22, 0)
      .lineTo(24, 0)
      .lineTo(16, 10)
      .lineTo(-16, 10)
      .closePath()
      .fill(0x7c4a2d)
      .moveTo(0, 0)
      .lineTo(0, -34)
      .stroke({ color: 0x4a2e1b, width: 2.5 })
      .moveTo(2, -32)
      .lineTo(2, -4)
      .lineTo(22, -4)
      .closePath()
      .fill(0xffffff)
      .moveTo(-2, -26)
      .lineTo(-2, -4)
      .lineTo(-16, -4)
      .closePath()
      .fill(0xf4efe4);
    sailboat.addChild(boatG);
    sailboat.position.set(1540, 562);
    farLayer.addChild(sailboat);
  }

  // --- B. Dynamic 3D window frame recess (midLayer, behind mid.svg, masked to window cutout) ---
  const recessGraphics = new Graphics();
  if (midLayer) {
    const recessMask = new Graphics()
      .rect(APT_WIN_L, APT_WIN_T, APT_WIN_R - APT_WIN_L, APT_WIN_B - APT_WIN_T)
      .fill(0xffffff);
    const recessContainer = new Container();
    recessContainer.addChild(recessGraphics, recessMask);
    recessGraphics.mask = recessMask;
    midLayer.addChildAt(recessContainer, 0);
  }

  // --- C. Aquarium fish & bubbles (midLayer, tank top-left at 1520, 560) ---
  const tankContainer = new Container();
  tankContainer.position.set(1520, 560);
  if (midLayer) {
    midLayer.addChild(tankContainer);
  }

  const bubbles: BubbleState[] = [];
  const bubbleXs = [45, 62, 148, 245, 258];
  for (let i = 0; i < bubbleXs.length; i++) {
    const b = new Graphics()
      .circle(0, 0, 2.5 + (i % 2))
      .stroke({ color: 0xffffff, width: 1.5, alpha: 0.65 })
      .circle(-0.8, -0.8, 0.9)
      .fill({ color: 0xffffff, alpha: 0.7 });
    const startY = 20 + ((i * 19) % 72);
    b.position.set(bubbleXs[i], startY);
    tankContainer.addChild(b);
    bubbles.push({
      graphic: b,
      baseX: bubbleXs[i],
      y: startY,
      speed: 22 + (i % 3) * 8,
      phase: i * 1.3,
    });
  }

  const fishes: FishState[] = [];
  const fishSpecs = [
    { color: 0xff8a2a, rx: 16, ry: 9, x: 95, y: 46, vx: 34, phase: 0 },
    { color: 0xffd23a, rx: 13, ry: 7.5, x: 210, y: 70, vx: -28, phase: 2.1 },
    { color: 0x3ab0ff, rx: 11, ry: 6.5, x: 155, y: 30, vx: 42, phase: 4.2 },
  ];

  for (const spec of fishSpecs) {
    const { root, tail } = createFish(spec.color, spec.rx, spec.ry);
    root.position.set(spec.x, spec.y);
    root.scale.x = Math.sign(spec.vx);
    tankContainer.addChild(root);
    fishes.push({
      root,
      tail,
      x: spec.x,
      baseY: spec.y,
      vx: spec.vx,
      minX: 34,
      maxX: 266,
      phase: spec.phase,
      scale: 1,
    });
  }

  // --- D. Robot vacuum & coffee steam (frontLayer) ---
  const robotContainer = new Container();
  const robotLed = new Graphics();
  const steamWisps: { g: Graphics; phase: number; offsetX: number }[] = [];

  if (frontLayer) {
    const body = new Graphics()
      .ellipse(0, 14, 92, 13)
      .fill({ color: 0x000000, alpha: 0.26 })
      .ellipse(0, 0, 90, 26)
      .fill(0x2b2d33)
      .ellipse(0, -8, 86, 22)
      .fill(0x3a3d45)
      .ellipse(0, -12, 26, 8)
      .fill(0x1e2026);

    robotLed
      .circle(40, -8, 6)
      .fill({ color: 0x33e07a, alpha: 0.35 })
      .circle(40, -8, 3.8)
      .fill(0x33e07a);

    robotContainer.addChild(body, robotLed);
    robotContainer.position.set(300, 1010);
    frontLayer.addChild(robotContainer);

    for (let i = 0; i < 3; i++) {
      const wisp = new Graphics()
        .moveTo(0, 0)
        .bezierCurveTo(-5, -8, 5, -16, 0, -24)
        .stroke({ color: 0xffffff, width: 2.5, alpha: 0.55 });
      frontLayer.addChild(wisp);
      steamWisps.push({ g: wisp, phase: i * 2.1, offsetX: (i - 1) * 8 });
    }
  }

  let robotX = 300;
  let robotVx = 58;
  let boatX = 1540;
  let boatVx = 16;
  let elapsed = 0;

  return (
    dt: number,
    viewer: ViewerPose,
    maxEyeX: number,
    maxEyeY: number,
    sceneScale: number,
  ) => {
    elapsed += dt;

    // Update 3D window recess perspective every frame (even if reducedMotion pauses idle loops)
    if (midLayer) {
      drawApartmentWindowRecess(recessGraphics, viewer, maxEyeX, maxEyeY, sceneScale);
    }

    if (dt <= 0) return;

    // 1. Outdoor birds across extended outdoor sky
    for (const b of outdoorBirds) {
      b.x += b.speed * dt;
      if (b.x > 2100) b.x = -180;
      const flap = Math.sin(elapsed * 8 + b.phase) * 5;
      const y = b.baseY + Math.sin(elapsed * 2 + b.phase) * 6;
      b.g
        .clear()
        .moveTo(-10, flap)
        .quadraticCurveTo(-5, -3, 0, 0)
        .quadraticCurveTo(5, -3, 10, flap)
        .stroke({ color: 0x2c4a63, width: 2.2 });
      b.g.position.set(b.x, y);
    }

    // 2. Hidden windmill sails, drifting hot-air balloon & gliding sailboat
    if (windmillSails) {
      windmillSails.rotation = elapsed * 0.65;
    }
    if (balloon) {
      balloon.position.set(
        495 + Math.sin(elapsed * 0.35) * 28,
        265 + Math.sin(elapsed * 0.8) * 14,
      );
    }
    if (sailboat) {
      boatX += boatVx * dt;
      if (boatX > 1700) {
        boatX = 1700;
        boatVx = -Math.abs(boatVx);
        sailboat.scale.x = -1;
      } else if (boatX < 1435) {
        boatX = 1435;
        boatVx = Math.abs(boatVx);
        sailboat.scale.x = 1;
      }
      sailboat.position.set(boatX, 562 + Math.sin(elapsed * 2.4) * 2);
    }

    // 3. Aquarium bubbles
    for (const b of bubbles) {
      b.y -= b.speed * dt;
      if (b.y < 10) {
        b.y = 94;
      }
      const wobbleX = b.baseX + Math.sin(elapsed * 4 + b.phase) * 3.5;
      b.graphic.position.set(wobbleX, b.y);
    }

    // 4. Swimming fish
    for (const f of fishes) {
      f.x += f.vx * dt;
      if (f.x > f.maxX) {
        f.x = f.maxX;
        f.vx = -Math.abs(f.vx);
      } else if (f.x < f.minX) {
        f.x = f.minX;
        f.vx = Math.abs(f.vx);
      }
      const targetScaleX = Math.sign(f.vx);
      f.scale += (targetScaleX - f.scale) * Math.min(1, dt * 10);
      const bobY = f.baseY + Math.sin(elapsed * 3.2 + f.phase) * 4.5;
      f.root.position.set(f.x, bobY);
      f.root.scale.x = Math.abs(f.scale) < 0.15 ? 0.15 * targetScaleX : f.scale;
      f.tail.rotation = Math.sin(elapsed * 11 + f.phase) * 0.28;
    }

    // 5. Robot vacuum
    robotX += robotVx * dt;
    if (robotX > 590) {
      robotX = 590;
      robotVx = -Math.abs(robotVx);
    } else if (robotX < 180) {
      robotX = 180;
      robotVx = Math.abs(robotVx);
    }
    const robotY = 1010 + Math.sin(robotX * 0.04) * 4;
    robotContainer.position.set(robotX, robotY);
    robotLed.alpha = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(elapsed * 5));

    // 6. Coffee mug steam
    for (const w of steamWisps) {
      const cycle = (((elapsed * 0.6 + w.phase) % 1) + 1) % 1;
      w.g.position.set(840 + w.offsetX + Math.sin(elapsed * 2 + w.phase) * 3, 908 - cycle * 26);
      w.g.alpha = Math.sin(cycle * Math.PI) * 0.65;
    }
  };
}

// ============================================================================
// 3. GARDEN ANIMATIONS (fountain jets & ripples, butterflies, birds, pond ripples)
// ============================================================================

interface Droplet {
  g: Graphics;
  t: number;
  speed: number;
  dirX: number;
  peakY: number;
}

interface Butterfly {
  root: Container;
  leftWing: Graphics;
  rightWing: Graphics;
  centerX: number;
  centerY: number;
  radiusX: number;
  radiusY: number;
  phase: number;
  speed: number;
}

function createGardenAnimations(layerContainers: Container[]): AnimationUpdater {
  const farLayer = layerContainers[1];
  const midLayer = layerContainers[2];

  // --- A. Distant birds gliding across extended hills (farLayer) ---
  const birds: { g: Graphics; x: number; baseY: number; speed: number; phase: number }[] = [];
  if (farLayer) {
    for (let i = 0; i < 6; i++) {
      const g = new Graphics();
      const x = -120 + i * 95;
      const baseY = 210 + Math.abs(i - 2.5) * 20;
      farLayer.addChild(g);
      birds.push({ g, x, baseY, speed: 48, phase: i * 0.9 });
    }
  }

  // --- B. Fountain water arcs, droplets & ripples + hidden right pond ripples (midLayer) ---
  const ripples: { g: Graphics; phase: number }[] = [];
  const pondRipples: { g: Graphics; phase: number }[] = [];
  const droplets: Droplet[] = [];
  const waterStreams = new Graphics();
  const butterflies: Butterfly[] = [];

  if (midLayer) {
    for (let i = 0; i < 3; i++) {
      const r = new Graphics();
      midLayer.addChild(r);
      ripples.push({ g: r, phase: i / 3 });
    }

    for (let i = 0; i < 2; i++) {
      const pr = new Graphics();
      midLayer.addChild(pr);
      pondRipples.push({ g: pr, phase: i * 0.5 });
    }

    midLayer.addChild(waterStreams);

    const dirs = [-58, -36, -18, 0, 18, 36, 58, -46, 46, -24, 24, 0];
    for (let i = 0; i < dirs.length; i++) {
      const d = new Graphics().circle(0, 0, 3.2).fill({ color: 0xeaf8ff, alpha: 0.9 });
      midLayer.addChild(d);
      droplets.push({
        g: d,
        t: (i / dirs.length) % 1,
        speed: 0.85 + (i % 3) * 0.15,
        dirX: dirs[i],
        peakY: 54 + (i % 2) * 12,
      });
    }

    // Butterflies (center flower beds + hidden left gazebo & right koi pond)
    const butterflySpecs = [
      { cx: 700, cy: 790, rx: 55, ry: 22, color: 0xffb347, phase: 0, speed: 1.4 },
      { cx: 1230, cy: 800, rx: 50, ry: 20, color: 0xff6b9d, phase: 2.0, speed: 1.6 },
      { cx: 220, cy: 880, rx: 65, ry: 26, color: 0x70d6ff, phase: 4.1, speed: 1.3 },
      { cx: -210, cy: 810, rx: 60, ry: 24, color: 0xffe066, phase: 1.1, speed: 1.5 },
      { cx: 2110, cy: 770, rx: 55, ry: 22, color: 0xc77dff, phase: 3.3, speed: 1.35 },
    ];

    for (const spec of butterflySpecs) {
      const root = new Container();
      const leftWing = new Graphics()
        .ellipse(-6, -2, 7, 5)
        .fill(spec.color)
        .ellipse(-5, 4, 5, 4)
        .fill(spec.color);
      const rightWing = new Graphics()
        .ellipse(6, -2, 7, 5)
        .fill(spec.color)
        .ellipse(5, 4, 5, 4)
        .fill(spec.color);
      const body = new Graphics().roundRect(-1.2, -5, 2.4, 10, 1).fill(0x2b2623);
      root.addChild(leftWing, rightWing, body);
      midLayer.addChild(root);
      butterflies.push({
        root,
        leftWing,
        rightWing,
        centerX: spec.cx,
        centerY: spec.cy,
        radiusX: spec.rx,
        radiusY: spec.ry,
        phase: spec.phase,
        speed: spec.speed,
      });
    }
  }

  let elapsed = 0;
  return (dt: number) => {
    if (dt <= 0) return;
    elapsed += dt;

    for (const b of birds) {
      b.x += b.speed * dt;
      if (b.x > 2460) b.x = -540;
      const flap = Math.sin(elapsed * 7 + b.phase) * 5.5;
      const y = b.baseY + Math.sin(elapsed * 1.8 + b.phase) * 8;
      b.g
        .clear()
        .moveTo(-11, flap)
        .quadraticCurveTo(-5, -3, 0, 0)
        .quadraticCurveTo(5, -3, 11, flap)
        .stroke({ color: 0x2d4c63, width: 2.2 });
      b.g.position.set(b.x, y);
    }

    const jetHeight = 594 + Math.sin(elapsed * 6) * 4;
    waterStreams
      .clear()
      .moveTo(960, 652)
      .lineTo(960, jetHeight)
      .moveTo(960, 598)
      .bezierCurveTo(940, 616, 924, 638, 916, 662)
      .moveTo(960, 598)
      .bezierCurveTo(980, 616, 996, 638, 1004, 662)
      .moveTo(920, 662)
      .bezierCurveTo(902, 688, 892, 712, 888, 734)
      .moveTo(1000, 662)
      .bezierCurveTo(1018, 688, 1028, 712, 1032, 734)
      .stroke({ color: 0xe8f6ff, width: 4.5, alpha: 0.78 });

    for (const d of droplets) {
      d.t = (d.t + d.speed * dt) % 1;
      const x = 960 + d.dirX * d.t;
      const y = 650 - 4 * d.peakY * d.t * (1 - d.t) + 82 * d.t * d.t;
      d.g.position.set(x, y);
      d.g.alpha = Math.sin(d.t * Math.PI) * 0.95;
    }

    for (const r of ripples) {
      const p = (elapsed * 0.55 + r.phase) % 1;
      const rx = 25 + p * 115;
      const ry = 5 + p * 20;
      r.g
        .clear()
        .ellipse(960, 736, rx, ry)
        .stroke({ color: 0xffffff, width: 2, alpha: (1 - p) * 0.55 });
    }

    for (const pr of pondRipples) {
      const p = (elapsed * 0.4 + pr.phase) % 1;
      pr.g
        .clear()
        .ellipse(2130, 835, 16 + p * 75, 4 + p * 16)
        .stroke({ color: 0xffffff, width: 1.8, alpha: (1 - p) * 0.45 });
    }

    for (const bf of butterflies) {
      const t = elapsed * bf.speed + bf.phase;
      const x = bf.centerX + Math.sin(t) * bf.radiusX;
      const y = bf.centerY + Math.sin(t * 2) * bf.radiusY;
      bf.root.position.set(x, y);
      const wingFlap = 0.25 + 0.75 * Math.abs(Math.sin(elapsed * 16 + bf.phase));
      bf.leftWing.scale.x = wingFlap;
      bf.rightWing.scale.x = wingFlap;
    }
  };
}
