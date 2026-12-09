// Screen <-> world transform. screen = world * zoom + pan (CSS pixels).

import type { Rect } from "../geometry/geom.js";

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 8;

export class Viewport {
  panX = 0;
  panY = 0;
  zoom = 1;
  /** CSS pixel size of the board. */
  width = 0;
  height = 0;

  toWorld(sx: number, sy: number): { x: number; y: number } {
    return { x: (sx - this.panX) / this.zoom, y: (sy - this.panY) / this.zoom };
  }

  toScreen(wx: number, wy: number): { x: number; y: number } {
    return { x: wx * this.zoom + this.panX, y: wy * this.zoom + this.panY };
  }

  /** Visible world rectangle. */
  visibleRect(margin = 0): Rect {
    const m = margin / this.zoom;
    return {
      minX: -this.panX / this.zoom - m,
      minY: -this.panY / this.zoom - m,
      maxX: (this.width - this.panX) / this.zoom + m,
      maxY: (this.height - this.panY) / this.zoom + m,
    };
  }

  /** Zooms keeping the world point under (sx, sy) fixed. */
  zoomAt(sx: number, sy: number, zoom: number): void {
    const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
    const w = this.toWorld(sx, sy);
    this.zoom = z;
    this.panX = sx - w.x * z;
    this.panY = sy - w.y * z;
  }

  /** Centers `r` in the view with `padding` CSS px around it. */
  fit(r: Rect, padding: number, maxZoom = 1): void {
    const w = Math.max(1, r.maxX - r.minX);
    const h = Math.max(1, r.maxY - r.minY);
    const availW = Math.max(1, this.width - padding * 2);
    const availH = Math.max(1, this.height - padding * 2);
    const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.min(availW / w, availH / h, maxZoom)));
    this.zoom = z;
    this.panX = this.width / 2 - ((r.minX + r.maxX) / 2) * z;
    this.panY = this.height / 2 - ((r.minY + r.maxY) / 2) * z;
  }
}
