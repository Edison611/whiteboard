// Object eraser: everything the eraser circle touches during a drag fades,
// and is deleted on release as a single undo step.

import type { Board } from "../board.js";
import { hitTest } from "../geometry/geom.js";
import { deleteElements } from "../model/ops.js";
import type { Tool, ToolPointer } from "./tool.js";

export class EraserTool implements Tool {
  readonly cursor = "none";
  private active = false;
  private lastX = 0;
  private lastY = 0;
  private pos: { x: number; y: number } | null = null;

  constructor(private readonly board: Board) {}

  /** Eraser radius in world units (the size presets are screen pixels). */
  private radius(): number {
    return this.board.prefs.size("eraser") / this.board.vp.zoom;
  }

  down(p: ToolPointer): void {
    this.active = true;
    this.board.faded.clear();
    this.lastX = p.x;
    this.lastY = p.y;
    this.pos = { x: p.x, y: p.y };
    this.sweep(p.x, p.y, p.x, p.y);
  }

  move(p: ToolPointer): void {
    this.pos = { x: p.x, y: p.y };
    if (this.active) {
      for (const s of p.samples) {
        this.sweep(this.lastX, this.lastY, s.x, s.y);
        this.lastX = s.x;
        this.lastY = s.y;
      }
    }
    this.board.invalidateOverlay();
  }

  /** Samples the path from (x1,y1) to (x2,y2) so fast drags don't skip elements. */
  private sweep(x1: number, y1: number, x2: number, y2: number): void {
    const r = this.radius();
    const dist = Math.hypot(x2 - x1, y2 - y1);
    const steps = Math.max(1, Math.ceil(dist / (r * 0.5)));
    const minX = Math.min(x1, x2) - r;
    const maxX = Math.max(x1, x2) + r;
    const minY = Math.min(y1, y2) - r;
    const maxY = Math.max(y1, y2) + r;
    const faded = this.board.faded;
    let changed = false;
    for (const item of this.board.store.items.values()) {
      if (faded.has(item.id) || this.board.hidden.has(item.id)) continue;
      const b = item.bounds;
      if (b.maxX < minX || b.minX > maxX || b.maxY < minY || b.minY > maxY) continue;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        if (hitTest(item.data, x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, r)) {
          faded.add(item.id);
          changed = true;
          break;
        }
      }
    }
    if (changed) this.board.invalidateScene();
  }

  up(): void {
    if (!this.active) return;
    this.active = false;
    const ids = Array.from(this.board.faded).filter((id) => this.board.store.get(id));
    this.board.faded.clear();
    if (ids.length) {
      const elements = this.board.writableElements();
      this.board.beginGesture();
      deleteElements(this.board.doc, elements, ids, this.board.origin);
      this.board.endGesture();
    }
    this.board.invalidateScene();
  }

  cancel(): void {
    this.active = false;
    if (this.board.faded.size) {
      this.board.faded.clear();
      this.board.invalidateScene();
    }
  }

  hover(p: ToolPointer | null): void {
    this.pos = p ? { x: p.x, y: p.y } : null;
    this.board.invalidateOverlay();
  }

  deactivate(): void {
    this.pos = null;
  }

  drawOverlay(ctx: CanvasRenderingContext2D): void {
    if (!this.pos) return;
    const z = this.board.vp.zoom;
    ctx.beginPath();
    ctx.arc(this.pos.x, this.pos.y, this.radius(), 0, Math.PI * 2);
    ctx.fillStyle = this.active ? "rgba(244,63,94,0.12)" : "rgba(255,255,255,0.06)";
    ctx.fill();
    ctx.lineWidth = 1.5 / z;
    ctx.strokeStyle = this.active ? "#f43f5e" : this.board.theme.textDim;
    ctx.stroke();
  }
}
