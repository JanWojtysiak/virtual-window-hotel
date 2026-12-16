import type { SceneId } from '../scenes/rooms';

export interface SceneLayer {
  /** SVG file relative to `public/`. */
  image: string;
  /**
   * Physical distance of the plane behind the monitor glass (`z = 0`), in units of the default
   * viewing distance (`z0 = 1.0`).
   * - `0` = anchored on the window glass (stationary frame/wall),
   * - `> 0` = behind the window (outdoor depth planes; larger = farther away),
   * - `< 0` = slightly in front of the window wall (indoor foreground furniture).
   */
  depth: number;
  /** True when the SVG uses the extended 2880×1620 bleed canvas (`viewBox="-480 -270 2880 1620"`). */
  bleed?: boolean;
  /** True when the layer is only visible through an interior window cutout (does not constrain room cover scale). */
  windowOnly?: boolean;
}

export interface SceneView {
  id: SceneId;
  /** Flat fallback SVG file relative to `public/`. */
  image: string;
  /** Ordered back-to-front layers for 2D off-axis virtual-window perspective. */
  layers: readonly SceneLayer[];
}

/** Multi-layer 2D SVG views per scene. */
export const SCENE_VIEWS: Record<SceneId, SceneView> = {
  garden: {
    id: 'garden',
    image: 'assets/rooms/garden/view.svg',
    layers: [
      { image: 'assets/rooms/garden/sky.svg', depth: 1.35, bleed: true },
      { image: 'assets/rooms/garden/far.svg', depth: 0.82, bleed: true },
      { image: 'assets/rooms/garden/mid.svg', depth: 0.38, bleed: true },
      { image: 'assets/rooms/garden/near.svg', depth: 0.08, bleed: true },
    ],
  },
  city: {
    id: 'city',
    image: 'assets/rooms/city/view.svg',
    layers: [
      { image: 'assets/rooms/city/sky.svg', depth: 1.35, bleed: true },
      { image: 'assets/rooms/city/far.svg', depth: 0.82, bleed: true },
      { image: 'assets/rooms/city/mid.svg', depth: 0.38, bleed: true },
      { image: 'assets/rooms/city/near.svg', depth: 0.08, bleed: true },
    ],
  },
  apartment: {
    id: 'apartment',
    image: 'assets/rooms/apartment/view.svg',
    layers: [
      { image: 'assets/rooms/apartment/sky.svg', depth: 1.65, bleed: true, windowOnly: true },
      { image: 'assets/rooms/apartment/far.svg', depth: 0.85, bleed: true, windowOnly: true },
      { image: 'assets/rooms/apartment/mid.svg', depth: 0 },
      { image: 'assets/rooms/apartment/near.svg', depth: 0 },
      { image: 'assets/rooms/apartment/front.svg', depth: 0 },
    ],
  },
};

/** Resolves the `?room=` value to a scene, falling back to the garden. */
export function sceneFromParam(param: string | null): SceneView {
  if (param && param in SCENE_VIEWS) {
    return SCENE_VIEWS[param as SceneId];
  }
  return SCENE_VIEWS.garden;
}
