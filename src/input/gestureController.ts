import type { Vec2 } from '../core/types';
import { CameraController } from './cameraController';

export interface GestureCallbacks {
  onPrimaryDown: (screenPt: Vec2, worldPt: Vec2, button: number) => void;
  onPrimaryMove: (screenPt: Vec2, worldPt: Vec2, isDragging: boolean) => void;
  onPrimaryUp: (screenPt: Vec2, worldPt: Vec2, wasTap: boolean) => void;
  onCancel: () => void;
}

interface TrackedPointer {
  id: number;
  x: number;
  y: number;
}

/**
 * Unified Pointer & Multi-Touch Gesture Controller.
 * - 2 fingers: seamless pinch-to-zoom + 2-finger pan in ANY mode (mobile/tablet).
 * - Mouse wheel: smooth focal zoom.
 * - Middle/right drag: camera pan in any mode.
 * - Primary 1-finger / left mouse: forwarded to active game tool / selection.
 */
export class GestureController {
  private canvas: HTMLCanvasElement;
  private camera: CameraController;
  private callbacks: GestureCallbacks;
  private pointers = new Map<number, TrackedPointer>();

  private primaryId: number | null = null;
  private primaryStartScreen: Vec2 = { x: 0, y: 0 };
  private primaryMoved = false;
  private primaryButton = 0;

  private isPanningMouse = false;
  private lastPanX = 0;
  private lastPanY = 0;

  private lastPinchDist = 0;
  private lastPinchMid: Vec2 = { x: 0, y: 0 };

  constructor(
    canvas: HTMLCanvasElement,
    camera: CameraController,
    callbacks: GestureCallbacks,
  ) {
    this.canvas = canvas;
    this.camera = camera;
    this.callbacks = callbacks;
    this.bind();
  }

  private getCanvasLocal(e: PointerEvent | WheelEvent): Vec2 {
    const rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private getViewSize(): { w: number; h: number } {
    const rect = this.canvas.getBoundingClientRect();
    return { w: Math.max(1, rect.width), h: Math.max(1, rect.height) };
  }

  private bind(): void {
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerUp);
    this.canvas.addEventListener('wheel', this.handleWheel, { passive: false });
    this.canvas.addEventListener('contextmenu', this.handleContextMenu);
  }

  destroy(): void {
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerUp);
    this.canvas.removeEventListener('wheel', this.handleWheel);
    this.canvas.removeEventListener('contextmenu', this.handleContextMenu);
  }

  private handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private handleWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const local = this.getCanvasLocal(e);
    const { w, h } = this.getViewSize();
    const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
    this.camera.zoomAtScreenPoint(factor, local.x, local.y, w, h, false);
  };

  private handlePointerDown = (e: PointerEvent): void => {
    const local = this.getCanvasLocal(e);
    this.pointers.set(e.pointerId, { id: e.pointerId, x: local.x, y: local.y });
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture unavailable
    }

    // Two-finger pinch & pan overrides any active tool cleanly
    if (this.pointers.size >= 2) {
      if (this.primaryId !== null) {
        this.primaryId = null;
        this.callbacks.onCancel();
      }
      this.initPinch();
      return;
    }

    // Middle or right mouse button = always pan camera
    if (e.pointerType === 'mouse' && (e.button === 1 || e.button === 2)) {
      this.isPanningMouse = true;
      this.lastPanX = local.x;
      this.lastPanY = local.y;
      return;
    }

    // Single primary pointer
    this.primaryId = e.pointerId;
    this.primaryStartScreen = { ...local };
    this.primaryMoved = false;
    this.primaryButton = e.button;

    const { w, h } = this.getViewSize();
    const worldPt = this.camera.screenToWorld(local.x, local.y, w, h);
    this.callbacks.onPrimaryDown(local, worldPt, e.button);
  };

  private handlePointerMove = (e: PointerEvent): void => {
    const local = this.getCanvasLocal(e);
    const { w, h } = this.getViewSize();

    if (this.pointers.has(e.pointerId)) {
      this.pointers.set(e.pointerId, { id: e.pointerId, x: local.x, y: local.y });
    }

    // Multi-touch pinch + pan
    if (this.pointers.size >= 2) {
      const pts = Array.from(this.pointers.values());
      const a = pts[0];
      const b = pts[1];
      const distNow = Math.hypot(b.x - a.x, b.y - a.y);
      const midNow = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };

      if (this.lastPinchDist > 4) {
        const dx = midNow.x - this.lastPinchMid.x;
        const dy = midNow.y - this.lastPinchMid.y;
        this.camera.panByScreenDelta(dx, dy);

        const ratio = distNow / this.lastPinchDist;
        if (Math.abs(ratio - 1) > 0.002) {
          this.camera.zoomAtScreenPoint(ratio, midNow.x, midNow.y, w, h, true);
        }
      }
      this.lastPinchDist = distNow;
      this.lastPinchMid = midNow;
      return;
    }

    if (this.isPanningMouse) {
      this.camera.panByScreenDelta(local.x - this.lastPanX, local.y - this.lastPanY);
      this.lastPanX = local.x;
      this.lastPanY = local.y;
      return;
    }

    if (this.primaryId === e.pointerId) {
      const movedDist = Math.hypot(
        local.x - this.primaryStartScreen.x,
        local.y - this.primaryStartScreen.y,
      );
      if (movedDist > 7) this.primaryMoved = true;
      const worldPt = this.camera.screenToWorld(local.x, local.y, w, h);
      this.callbacks.onPrimaryMove(local, worldPt, true);
      return;
    }

    // Hover move (desktop mouse without button pressed)
    if (e.pointerType === 'mouse' && this.pointers.size === 0) {
      const worldPt = this.camera.screenToWorld(local.x, local.y, w, h);
      this.callbacks.onPrimaryMove(local, worldPt, false);
    }
  };

  private handlePointerUp = (e: PointerEvent): void => {
    const local = this.getCanvasLocal(e);
    this.pointers.delete(e.pointerId);

    if (this.pointers.size < 2) {
      this.lastPinchDist = 0;
    }

    if (this.isPanningMouse && (e.button === 1 || e.button === 2)) {
      this.isPanningMouse = false;
      return;
    }

    if (this.primaryId === e.pointerId) {
      const { w, h } = this.getViewSize();
      const worldPt = this.camera.screenToWorld(local.x, local.y, w, h);
      const wasTap = !this.primaryMoved && this.primaryButton === 0;
      this.primaryId = null;
      this.callbacks.onPrimaryUp(local, worldPt, wasTap);
    }
  };

  private initPinch(): void {
    const pts = Array.from(this.pointers.values());
    if (pts.length < 2) return;
    this.lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    this.lastPinchMid = {
      x: (pts[0].x + pts[1].x) * 0.5,
      y: (pts[0].y + pts[1].y) * 0.5,
    };
  }
}
