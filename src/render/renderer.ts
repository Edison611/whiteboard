// Two stacked canvases: the scene (committed elements + grid, redrawn only
// when the doc or viewport changes) and the overlay (live local stroke,
// selection, eraser cursor, remote cursors).

import type { Board } from "../board.js";
import { drawElement, drawGrid, outlineBudget } from "./draw.js";

/** Max time per frame spent building stroke outlines (ms). */
const OUTLINE_BUDGET_MS = 8;

export class Renderer {
  readonly scene: HTMLCanvasElement;
  readonly overlay: HTMLCanvasElement;
  private readonly sctx: CanvasRenderingContext2D;
  private readonly octx: CanvasRenderingContext2D;
  private dpr = 1;
  private cssW = 0;
  private cssH = 0;

  constructor(parent: HTMLElement) {
    this.scene = document.createElement("canvas");
    this.scene.className = "wb-canvas wb-scene";
    this.overlay = document.createElement("canvas");
    this.overlay.className = "wb-canvas wb-overlay";
    parent.append(this.scene, this.overlay);
    this.sctx = this.scene.getContext("2d")!;
    this.octx = this.overlay.getContext("2d")!;
  }

  /** Resizes the backing stores. Returns true if anything changed. */
  resize(w: number, h: number): boolean {
    const dpr = Math.min(3, globalThis.devicePixelRatio || 1);
    if (w === this.cssW && h === this.cssH && dpr === this.dpr) return false;
    this.cssW = w;
    this.cssH = h;
    this.dpr = dpr;
    for (const c of [this.scene, this.overlay]) {
      c.width = Math.max(1, Math.round(w * dpr));
      c.height = Math.max(1, Math.round(h * dpr));
    }
    return true;
  }

  drawScene(board: Board): void {
    const ctx = this.sctx;
    const vp = board.vp;
    const dpr = this.dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, vp.width, vp.height);
    drawGrid(ctx, vp, board.theme);
    ctx.setTransform(dpr * vp.zoom, 0, 0, dpr * vp.zoom, dpr * vp.panX, dpr * vp.panY);
    const view = vp.visibleRect(16);
    const theme = board.theme;
    outlineBudget.deadline = performance.now() + OUTLINE_BUDGET_MS;
    outlineBudget.deferred = false;
    for (const item of board.store.sorted()) {
      const b = item.bounds;
      if (b.maxX < view.minX || b.minX > view.maxX || b.maxY < view.minY || b.minY > view.maxY) continue;
      if (board.hidden.has(item.id)) continue;
      drawElement(ctx, item, theme, {
        alpha: board.faded.has(item.id) ? 0.25 : 1,
        hideText: board.editingId === item.id,
        zoom: vp.zoom,
      });
    }
    outlineBudget.deadline = Infinity;
    // Some outlines were drawn as placeholders: keep refining next frame.
    if (outlineBudget.deferred) board.invalidateScene();
  }

  drawOverlay(board: Board): void {
    const ctx = this.octx;
    const vp = board.vp;
    const dpr = this.dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, vp.width, vp.height);
    ctx.setTransform(dpr * vp.zoom, 0, 0, dpr * vp.zoom, dpr * vp.panX, dpr * vp.panY);
    board.drawWorldOverlay(ctx);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    board.drawScreenOverlay(ctx);
  }
}
