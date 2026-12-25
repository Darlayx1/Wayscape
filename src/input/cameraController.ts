import { clamp, lerp } from '../core/math';
import type { Vec2, WorldBounds } from '../core/types';

export class CameraController {
  x = 0;
  y = 0;
  zoom = 2.6;

  private targetX = 0;
  private targetY = 0;
  private targetZoom = 2.6;

  private minZoom = 0.45;
  private maxZoom = 9.5;
  private followTarget: Vec2 | null = null;

  /**
   * Convert screen CSS pixel coordinates to world meter coordinates.
   */
  screenToWorld(sx: number, sy: number, viewW: number, viewH: number): Vec2 {
    return {
      x: (sx - viewW * 0.5) / this.zoom + this.x,
      y: (sy - viewH * 0.5) / this.zoom + this.y,
    };
  }

  /**
   * Convert world meter coordinates to screen CSS pixels.
   */
  worldToScreen(wx: number, wy: number, viewW: number, viewH: number): Vec2 {
    return {
      x: (wx - this.x) * this.zoom + viewW * 0.5,
      y: (wy - this.y) * this.zoom + viewH * 0.5,
    };
  }

  /**
   * Frame the entire world comfortably inside the viewport.
   */
  fitToBounds(bounds: WorldBounds, viewW: number, viewH: number, instant = false): void {
    const cx = (bounds.minX + bounds.maxX) * 0.5;
    const cy = (bounds.minY + bounds.maxY) * 0.5;
    const worldW = Math.max(80, bounds.maxX - bounds.minX);
    const worldH = Math.max(80, bounds.maxY - bounds.minY);
    const padFactor = viewW < 768 ? 0.88 : 0.82;
    const z = clamp(
      Math.min((viewW * padFactor) / worldW, (viewH * padFactor) / worldH),
      this.minZoom,
      5.5,
    );

    this.followTarget = null;
    this.targetX = cx;
    this.targetY = cy;
    this.targetZoom = z;
    if (instant) {
      this.x = cx;
      this.y = cy;
      this.zoom = z;
    }
  }

  panByScreenDelta(dx: number, dy: number): void {
    this.followTarget = null;
    this.targetX -= dx / this.zoom;
    this.targetY -= dy / this.zoom;
    this.x = this.targetX;
    this.y = this.targetY;
  }

  zoomAtScreenPoint(
    factor: number,
    screenX: number,
    screenY: number,
    viewW: number,
    viewH: number,
    instant = false,
  ): void {
    const before = this.screenToWorld(screenX, screenY, viewW, viewH);
    const nextZoom = clamp(this.targetZoom * factor, this.minZoom, this.maxZoom);
    this.targetZoom = nextZoom;

    if (instant) {
      this.zoom = nextZoom;
      this.x = before.x - (screenX - viewW * 0.5) / nextZoom;
      this.y = before.y - (screenY - viewH * 0.5) / nextZoom;
      this.targetX = this.x;
      this.targetY = this.y;
    } else {
      this.targetX = before.x - (screenX - viewW * 0.5) / nextZoom;
      this.targetY = before.y - (screenY - viewH * 0.5) / nextZoom;
    }
  }

  zoomStep(direction: 1 | -1, viewW: number, viewH: number): void {
    const factor = direction > 0 ? 1.28 : 1 / 1.28;
    this.zoomAtScreenPoint(factor, viewW * 0.5, viewH * 0.5, viewW, viewH, false);
  }

  setFollowPoint(pt: Vec2 | null): void {
    this.followTarget = pt;
  }

  focusOn(pt: Vec2, zoom?: number): void {
    this.followTarget = null;
    this.targetX = pt.x;
    this.targetY = pt.y;
    if (zoom !== undefined) {
      this.targetZoom = clamp(zoom, this.minZoom, this.maxZoom);
    }
  }

  update(dt: number, bounds: WorldBounds): void {
    if (this.followTarget) {
      this.targetX = this.followTarget.x;
      this.targetY = this.followTarget.y;
    }

    // Softly constrain camera within generous margin around world bounds
    const margin = 120;
    this.targetX = clamp(this.targetX, bounds.minX - margin, bounds.maxX + margin);
    this.targetY = clamp(this.targetY, bounds.minY - margin, bounds.maxY + margin);

    const k = 1 - Math.exp(-dt * 14);
    this.x = lerp(this.x, this.targetX, k);
    this.y = lerp(this.y, this.targetY, k);
    this.zoom = lerp(this.zoom, this.targetZoom, k);
  }
}
