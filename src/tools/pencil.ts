// Pencil and highlighter: perfect-freehand strokes, written live into the doc.

import type { Board } from "../board.js";
import { newId } from "../model/ids.js";
import { simplifyTolerance, StrokeWriter } from "../model/ops.js";
import { HIGHLIGHT_OPACITY, LIMITS } from "../model/schema.js";
import { round1 } from "../model/validate.js";
import { resolveColor } from "../render/draw.js";
import { outlinePath } from "../render/outline.js";
import type { PointerSample, Tool, ToolPointer } from "./tool.js";

export class PencilTool implements Tool {
  readonly cursor = "crosshair";
  private writer: StrokeWriter | null = null;
  private ox = 0;
  private oy = 0;
  private lastX = 0;
  private lastY = 0;
  private realPressure = false;
  private simPressure = 0.5;
  private size = 4;
  private color = "#fff";

  constructor(
    private readonly board: Board,
    private readonly kind: "pencil" | "highlighter",
  ) {}

  private get type(): "stroke" | "highlight" {
    return this.kind === "pencil" ? "stroke" : "highlight";
  }

  down(p: ToolPointer): void {
    const board = this.board;
    const elements = board.writableElements();
    const style = board.prefs.get(this.kind);
    this.size = board.prefs.size(this.kind);
    this.color = style.color;
    this.ox = round1(p.x);
    this.oy = round1(p.y);
    this.lastX = p.x;
    this.lastY = p.y;
    // Mouse and touch report a constant (or zero) pressure: simulate it from speed.
    this.realPressure = p.pointerType === "pen" && p.pressure > 0 && p.pressure !== 0.5;
    this.simPressure = 0.5;
    const first = this.realPressure ? p.pressure : 0.5;
    board.beginGesture();
    this.writer = new StrokeWriter(board.doc, elements, board.origin, {
      id: newId(),
      type: this.type,
      x: this.ox,
      y: this.oy,
      points: [0, 0, round1(first)],
      color: this.color,
      size: this.size,
      opacity: this.kind === "highlighter" ? HIGHLIGHT_OPACITY : 1,
      z: board.nextZ(),
      author: board.authorId,
    });
    // Drawn on the overlay from local points until finished.
    board.hidden.add(this.writer.id);
    board.invalidateOverlay();
  }

  private pressure(s: PointerSample, dist: number): number {
    if (this.realPressure) return s.pressure > 0 ? s.pressure : this.simPressure;
    const speed = dist * this.board.vp.zoom; // screen px per sample
    const target = Math.min(0.75, Math.max(0.2, 0.75 - speed * 0.012));
    this.simPressure += (target - this.simPressure) * 0.25;
    return this.simPressure;
  }

  move(p: ToolPointer): void {
    const w = this.writer;
    if (!w) return;
    const minDist = 0.75 / this.board.vp.zoom;
    for (const s of p.samples) {
      if (w.pointCount >= LIMITS.maxPointsPerStroke) break;
      const dist = Math.hypot(s.x - this.lastX, s.y - this.lastY);
      if (dist < minDist) continue;
      if (this.realPressure && s.pressure > 0) this.simPressure = s.pressure;
      w.add(s.x - this.ox, s.y - this.oy, this.pressure(s, dist));
      this.lastX = s.x;
      this.lastY = s.y;
    }
    this.board.requestFrame();
    this.board.invalidateOverlay();
  }

  frame(): void {
    this.writer?.flush();
  }

  up(): void {
    const w = this.writer;
    if (!w) return;
    this.writer = null;
    w.flush();
    w.finish(simplifyTolerance(this.size));
    this.board.hidden.delete(w.id);
    this.board.endGesture();
    this.board.invalidateScene();
  }

  cancel(): void {
    const w = this.writer;
    if (!w) return;
    this.writer = null;
    w.cancel();
    this.board.hidden.delete(w.id);
    this.board.endGesture(true);
    this.board.invalidateScene();
  }

  drawOverlay(ctx: CanvasRenderingContext2D): void {
    const w = this.writer;
    if (!w) return;
    if (!w.alive) {
      // A peer erased or cleared it mid-stroke: stop drawing.
      this.cancel();
      return;
    }
    const d = outlinePath(w.points, this.type, this.size, false);
    if (!d) return;
    ctx.save();
    ctx.translate(this.ox, this.oy);
    ctx.globalAlpha = this.kind === "highlighter" ? HIGHLIGHT_OPACITY : 1;
    ctx.fillStyle = resolveColor(this.color, this.board.theme);
    ctx.fill(new Path2D(d));
    ctx.restore();
  }
}
