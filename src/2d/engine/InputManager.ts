import { createHeadTrackingSocket } from '../../utils/headTrackingSocket';
import {
  DEFAULT_VIEWER_Z,
  MAX_VIEWER_Z,
  MIN_VIEWER_Z,
  type ViewerPose,
} from './perspective';

export type ViewerState = ViewerPose;

const KEY_PAN_SPEED = 1.6;
const KEY_DEPTH_SPEED = 0.75;
const WHEEL_DEPTH_STEP = 0.08;
const HEAD_Z_DEADZONE = 0.04;
const HEAD_Z_SENSITIVITY = 0.85;
const HEAD_PAN_X_SENSITIVITY = 2.2;
const HEAD_PAN_Y_SENSITIVITY = 1.5;

interface TouchPoint {
  x: number;
  y: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Tracks virtual-window eye position `(x, y, z)` from webcam head tracking (position + physical
 * eye-distance depth), mouse/pointer, touch drag, pinch-to-step-closer, scroll wheel, keyboard
 * (Arrows / WASD / + / - / 0), and mobile gyroscope, smoothing movement each frame.
 */
export class InputManager {
  private readonly host: HTMLElement;
  private readonly reducedMotion: boolean;
  private readonly pressedKeys = new Set<string>();
  private readonly activeTouches = new Map<number, TouchPoint>();
  private readonly headTracking: { dispose(): void };

  private headDetected = false;
  private baselineEyeDist: number | null = null;
  private lastPinchDistance: number | null = null;
  private lastTouchPos: TouchPoint | null = null;

  private targetX = 0;
  private targetY = 0;
  private currentX = 0;
  private currentY = 0;
  private targetZ = DEFAULT_VIEWER_Z;
  private currentZ = DEFAULT_VIEWER_Z;

  public constructor(host: HTMLElement, reducedMotion = false) {
    this.host = host;
    this.reducedMotion = reducedMotion;

    window.addEventListener('pointerdown', this.onPointerDown, { passive: true });
    window.addEventListener('pointermove', this.onPointerMove, { passive: true });
    window.addEventListener('pointerup', this.onPointerUp, { passive: true });
    window.addEventListener('pointercancel', this.onPointerUp, { passive: true });
    window.addEventListener('pointerleave', this.onPointerLeave, { passive: true });
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('deviceorientation', this.onDeviceOrientation, { passive: true });
    this.host.addEventListener('wheel', this.onWheel, { passive: false });

    this.headTracking = createHeadTrackingSocket((msg) => {
      if (msg.detected && !this.reducedMotion) {
        this.headDetected = true;
        this.targetX = clamp(msg.x * HEAD_PAN_X_SENSITIVITY, -1, 1);
        this.targetY = clamp(msg.y * HEAD_PAN_Y_SENSITIVITY, -1, 1);
        if (typeof msg.eyeDist === 'number' && msg.eyeDist > 10) {
          if (this.baselineEyeDist === null) {
            this.baselineEyeDist = msg.eyeDist;
          }
          // True optical inverse distance: leaning closer increases eyeDist → smaller z (wider FOV).
          const rawZ = this.baselineEyeDist / msg.eyeDist;
          const deltaZ = rawZ - 1;
          if (Math.abs(deltaZ) <= HEAD_Z_DEADZONE) {
            this.targetZ = DEFAULT_VIEWER_Z;
          } else {
            const adjusted = deltaZ - Math.sign(deltaZ) * HEAD_Z_DEADZONE;
            this.targetZ = clamp(
              DEFAULT_VIEWER_Z + adjusted * HEAD_Z_SENSITIVITY,
              MIN_VIEWER_Z,
              MAX_VIEWER_Z,
            );
          }
        }
      } else {
        this.headDetected = false;
      }
    });
  }

  /** Positive delta steps closer to the window (widening perspective); negative steps back. */
  public stepCloser(delta: number): void {
    this.targetZ = clamp(this.targetZ - delta, MIN_VIEWER_Z, MAX_VIEWER_Z);
  }

  /** Resets viewer distance to 1:1 and re-calibrates the webcam's neutral sitting distance. */
  public resetDepth(): void {
    this.baselineEyeDist = null;
    this.targetZ = DEFAULT_VIEWER_Z;
  }

  public update(deltaSeconds: number): ViewerState {
    const dt = Math.min(0.1, deltaSeconds);

    // Keyboard depth (+ / = steps closer, - steps back)
    let depthDir = 0;
    if (this.pressedKeys.has('Equal') || this.pressedKeys.has('NumpadAdd')) depthDir += 1;
    if (this.pressedKeys.has('Minus') || this.pressedKeys.has('NumpadSubtract')) depthDir -= 1;
    if (depthDir !== 0) {
      this.stepCloser(depthDir * KEY_DEPTH_SPEED * dt);
    }

    const smoothing = this.reducedMotion ? 1 : 1 - Math.exp(-8 * dt);
    this.currentZ += (this.targetZ - this.currentZ) * smoothing;

    if (this.reducedMotion) {
      this.currentX = 0;
      this.currentY = 0;
      return { x: 0, y: 0, z: this.currentZ };
    }

    // Keyboard head movement (Arrows / WASD)
    let keyDx = 0;
    let keyDy = 0;
    if (this.pressedKeys.has('ArrowLeft') || this.pressedKeys.has('KeyA')) keyDx -= 1;
    if (this.pressedKeys.has('ArrowRight') || this.pressedKeys.has('KeyD')) keyDx += 1;
    if (this.pressedKeys.has('ArrowUp') || this.pressedKeys.has('KeyW')) keyDy -= 1;
    if (this.pressedKeys.has('ArrowDown') || this.pressedKeys.has('KeyS')) keyDy += 1;

    if (keyDx !== 0 || keyDy !== 0) {
      this.targetX = clamp(this.targetX + keyDx * KEY_PAN_SPEED * dt, -1, 1);
      this.targetY = clamp(this.targetY + keyDy * KEY_PAN_SPEED * dt, -1, 1);
    }

    this.currentX += (this.targetX - this.currentX) * smoothing;
    this.currentY += (this.targetY - this.currentY) * smoothing;

    return { x: this.currentX, y: this.currentY, z: this.currentZ };
  }

  public destroy(): void {
    this.headTracking.dispose();
    window.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    window.removeEventListener('pointerleave', this.onPointerLeave);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('deviceorientation', this.onDeviceOrientation);
    this.host.removeEventListener('wheel', this.onWheel);
  }

  private readonly onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    if (event.deltaY === 0) return;
    // Scroll up = step closer to window; scroll down = step back.
    const step = -Math.sign(event.deltaY) * WHEEL_DEPTH_STEP;
    this.stepCloser(step);
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (event.pointerType === 'touch') {
      this.activeTouches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (this.activeTouches.size === 1) {
        this.lastTouchPos = { x: event.clientX, y: event.clientY };
        this.lastPinchDistance = null;
      } else if (this.activeTouches.size === 2) {
        this.lastPinchDistance = this.getPinchDistance();
      }
    }
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (event.pointerType === 'touch') {
      if (!this.activeTouches.has(event.pointerId)) return;
      this.activeTouches.set(event.pointerId, { x: event.clientX, y: event.clientY });

      // Two-finger pinch changes perspective distance on mobile
      if (this.activeTouches.size === 2) {
        const dist = this.getPinchDistance();
        if (dist !== null && this.lastPinchDistance !== null && this.lastPinchDistance > 0) {
          const scaleRatio = dist / this.lastPinchDistance;
          this.targetZ = clamp(this.targetZ / scaleRatio, MIN_VIEWER_Z, MAX_VIEWER_Z);
        }
        this.lastPinchDistance = dist;
        return;
      }

      // Single-finger drag shifts viewing angle on mobile
      if (this.activeTouches.size === 1 && !this.reducedMotion) {
        const rect = this.host.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0 && this.lastTouchPos) {
          const dx = ((event.clientX - this.lastTouchPos.x) / rect.width) * 2.2;
          const dy = ((event.clientY - this.lastTouchPos.y) / rect.height) * 2.2;
          this.targetX = clamp(this.targetX + dx, -1, 1);
          this.targetY = clamp(this.targetY + dy, -1, 1);
        }
        this.lastTouchPos = { x: event.clientX, y: event.clientY };
      }
      return;
    }

    // Desktop mouse hover (head tracking has priority when active)
    if (this.reducedMotion || this.headDetected) return;
    const rect = this.host.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((event.clientY - rect.top) / rect.height) * 2 - 1;
    this.targetX = clamp(nx, -1, 1);
    this.targetY = clamp(ny, -1, 1);
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (event.pointerType === 'touch') {
      this.activeTouches.delete(event.pointerId);
      if (this.activeTouches.size < 2) {
        this.lastPinchDistance = null;
      }
      if (this.activeTouches.size === 1) {
        const remaining = this.activeTouches.values().next().value;
        this.lastTouchPos = remaining ? { x: remaining.x, y: remaining.y } : null;
      } else if (this.activeTouches.size === 0) {
        this.lastTouchPos = null;
      }
    }
  };

  private readonly onPointerLeave = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse' && !this.headDetected) {
      this.targetX = 0;
      this.targetY = 0;
    }
  };

  private getPinchDistance(): number | null {
    if (this.activeTouches.size < 2) return null;
    const pts = Array.from(this.activeTouches.values());
    const dx = pts[0].x - pts[1].x;
    const dy = pts[0].y - pts[1].y;
    return Math.hypot(dx, dy);
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.code === 'Digit0' || event.code === 'Numpad0') {
      this.resetDepth();
      return;
    }
    this.pressedKeys.add(event.code);
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.pressedKeys.delete(event.code);
  };

  private readonly onDeviceOrientation = (event: DeviceOrientationEvent): void => {
    if (
      this.reducedMotion ||
      this.headDetected ||
      this.activeTouches.size > 0 ||
      event.gamma === null ||
      event.beta === null
    ) {
      return;
    }
    this.targetX = clamp(event.gamma / 30, -1, 1);
    this.targetY = clamp((event.beta - 45) / 30, -1, 1);
  };
}
