import { Application, Assets, Container, Graphics, Sprite, Texture } from 'pixi.js';
import { coverScale } from '../../utils/cover';
import type { SceneView } from '../views';
import { InputManager } from './InputManager';
import {
  BLEED_X,
  BLEED_Y,
  projectLayer,
  requiredSceneScale,
  SCENE_HEIGHT,
  SCENE_WIDTH,
} from './perspective';
import { attachSceneAnimations } from './SceneAnimations';

/** Background shown behind the picture (and while it loads). */
const SKY_COLOR = 0x87ceeb;

/**
 * SVG rasterization resolution:
 * - Standard 1920×1080 layers rasterize at 2× (3840×2160 <= 4096).
 * - Extended-bleed 2880×1620 layers rasterize at 1.4× (4032×2268 <= 4096) to stay safely
 *   within 4096 WebGL texture limits on all GPUs while staying crisp on HiDPI screens.
 */
const SVG_RESOLUTION = 2;
const BLEED_SVG_RESOLUTION = 1.4;

/** Maximum virtual head travel relative to viewport size. */
const MAX_EYE_X_FRACTION = 0.24;
const MAX_EYE_Y_FRACTION = 0.14;

export interface WindowStageHandle {
  (): void;
  zoomIn: () => void;
  zoomOut: () => void;
  resetZoom: () => void;
}

interface LoadedLayer {
  container: Container;
  depth: number;
}

/** Loads a single SVG path as a texture, or returns null when the file is missing/broken. */
async function loadTexture(relativePath: string, resolution: number): Promise<Texture | null> {
  try {
    return await Assets.load<Texture>({
      src: import.meta.env.BASE_URL + relativePath,
      data: { resolution },
    });
  } catch (error) {
    console.warn(`Missing scene image "${relativePath}", showing a placeholder.`, error);
    return null;
  }
}

/** Simple placeholder picture: sky and grass. */
function createPlaceholder(): Graphics {
  return new Graphics()
    .rect(0, 0, SCENE_WIDTH, SCENE_HEIGHT)
    .fill(SKY_COLOR)
    .rect(0, 700, SCENE_WIDTH, 380)
    .fill(0x6fae5a);
}

/**
 * Mounts a full-size PixiJS canvas into `host` showing the multi-layer 2D virtual window with
 * off-axis perspective projection and live animations. Returns a cleanup function with
 * depth/perspective helper methods.
 */
export function mountWindowStage(host: HTMLElement, scene: SceneView): WindowStageHandle {
  const app = new Application();
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const input = new InputManager(host, reducedMotion);
  let ready = false;
  let disposed = false;

  async function start(): Promise<void> {
    await app.init({ background: SKY_COLOR, resizeTo: host, antialias: true, autoDensity: true });
    // Cleanup may run before async init finishes (e.g. React StrictMode).
    if (disposed) {
      app.destroy(true);
      return;
    }
    ready = true;
    host.appendChild(app.canvas);

    const textures = await Promise.all(
      scene.layers.map((layer) =>
        loadTexture(layer.image, layer.bleed ? BLEED_SVG_RESOLUTION : SVG_RESOLUTION),
      ),
    );
    if (disposed) return;

    // Multi-layer 2D off-axis virtual window when all layer files loaded cleanly
    if (textures.length > 0 && textures.every((t): t is Texture => t !== null)) {
      const layers: LoadedLayer[] = textures.map((texture, index) => {
        const spec = scene.layers[index];
        const container = new Container();
        // Pivot around canonical scene center so perspective scaling and offsets are centered.
        container.pivot.set(SCENE_WIDTH / 2, SCENE_HEIGHT / 2);

        const sprite = new Sprite(texture);
        if (spec.bleed) {
          sprite.position.set(-BLEED_X, -BLEED_Y);
          sprite.width = SCENE_WIDTH + BLEED_X * 2;
          sprite.height = SCENE_HEIGHT + BLEED_Y * 2;
        } else {
          sprite.width = SCENE_WIDTH;
          sprite.height = SCENE_HEIGHT;
        }
        container.addChild(sprite);
        app.stage.addChild(container);
        return {
          container,
          depth: spec.depth,
        };
      });

      const updateAnimations = attachSceneAnimations(
        scene.id,
        layers.map((l) => l.container),
      );

      let sceneScale = 1;
      let maxEyeX = 0;
      let maxEyeY = 0;

      const fitToScreen = (): void => {
        const { width, height } = app.screen;
        maxEyeX = width * MAX_EYE_X_FRACTION;
        maxEyeY = height * MAX_EYE_Y_FRACTION;
        sceneScale = requiredSceneScale(width, height, maxEyeX, maxEyeY, scene.layers);
      };

      fitToScreen();
      app.renderer.on('resize', fitToScreen);

      app.ticker.add((ticker) => {
        const dt = ticker.deltaMS / 1000;
        const viewer = input.update(dt);
        const { width, height } = app.screen;

        for (const layer of layers) {
          const { scale, offsetX, offsetY } = projectLayer(
            viewer,
            layer.depth,
            sceneScale,
            maxEyeX,
            maxEyeY,
          );
          layer.container.scale.set(scale);
          layer.container.position.set(width / 2 + offsetX, height / 2 + offsetY);
        }

        updateAnimations(reducedMotion ? 0 : dt, viewer, maxEyeX, maxEyeY, sceneScale);
      });
      return;
    }

    // Fallback to flat single SVG picture or placeholder
    const fallbackTexture = await loadTexture(scene.image, SVG_RESOLUTION);
    if (disposed) return;
    const picture = fallbackTexture ? new Sprite(fallbackTexture) : createPlaceholder();
    app.stage.addChild(picture);

    const imageWidth = picture.width;
    const imageHeight = picture.height;
    let baseScale = 1;
    const fitToScreen = (): void => {
      const { width, height } = app.screen;
      baseScale = coverScale(imageWidth, imageHeight, width, height);
    };
    fitToScreen();
    app.renderer.on('resize', fitToScreen);

    app.ticker.add((ticker) => {
      input.update(ticker.deltaMS / 1000);
      const { width, height } = app.screen;
      picture.scale.set(baseScale);
      picture.position.set(
        (width - imageWidth * baseScale) / 2,
        (height - imageHeight * baseScale) / 2,
      );
    });
  }

  void start();

  const cleanup = () => {
    disposed = true;
    input.destroy();
    if (ready) {
      app.destroy(true, { children: true });
    }
  };

  return Object.assign(cleanup, {
    zoomIn: () => input.stepCloser(0.15),
    zoomOut: () => input.stepCloser(-0.15),
    resetZoom: () => input.resetDepth(),
  });
}
