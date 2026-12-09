// Rectangle, ellipse, line and arrow. The element is created once the drag
// passes a small threshold and updated once per frame, so peers see it grow.

import type * as Y from "yjs";
import type { Board } from "../board.js";
import { elementToYMap, setFields } from "../model/doc.js";
import { newId } from "../model/ids.js";
import { round1 } from "../model/validate.js";
import type { Tool, ToolPointer } from "./tool.js";

type ShapeKind = "rect" | "ellipse" | "line" | "arrow";

/** Snaps (dx, dy) to the nearest 45° direction, keeping its length. */
export function snap45(dx: number, dy: number): [number, number] {
  const len = Math.hypot(dx, dy);
  const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return [Math.cos(a) * len, Math.sin(a) * len];
}

export class ShapeTool implements Tool {
  readonly cursor = "crosshair";
  private start: { x: number; y: number; sx: number; sy: number } | null = null;
  private ymap: Y.Map<unknown> | null = null;
  private id = "";
  private last: ToolPointer | null = null;
  private dirty = false;

  constructor(
    private readonly board: Board,
    private readonly kind: ShapeKind,
  ) {}

  down(p: ToolPointer): void {
    this.start = { x: p.x, y: p.y, sx: p.sx, sy: p.sy };
    this.ymap = null;
    this.last = p;
  }

  move(p: ToolPointer): void {
    const s = this.start;
    if (!s) return;
    this.last = p;
    if (!this.ymap && Math.hypot(p.sx - s.sx, p.sy - s.sy) < 3) return;
    if (!this.ymap) this.create();
    this.dirty = true;
    this.board.requestFrame();
  }

  private geometry(p: ToolPointer): { x: number; y: number; w: number; h: number } {
    const s = this.start!;
    let dx = p.x - s.x;
    let dy = p.y - s.y;
    if (this.kind === "line" || this.kind === "arrow") {
      if (p.shift) [dx, dy] = snap45(dx, dy);
      return { x: round1(s.x), y: round1(s.y), w: round1(dx), h: round1(dy) };
    }
    if (p.shift) {
      const side = Math.max(Math.abs(dx), Math.abs(dy));
      dx = Math.sign(dx || 1) * side;
      dy = Math.sign(dy || 1) * side;
    }
    return {
      x: round1(Math.min(s.x, s.x + dx)),
      y: round1(Math.min(s.y, s.y + dy)),
      w: round1(Math.abs(dx)),
      h: round1(Math.abs(dy)),
    };
  }

  private create(): void {
    const board = this.board;
    const elements = board.writableElements();
    const style = board.prefs.get(this.kind);
    this.id = newId();
    board.beginGesture();
    const g = this.geometry(this.last!);
    this.ymap = elementToYMap({
      id: this.id,
      type: this.kind,
      ...g,
      color: style.color,
      size: board.prefs.size(this.kind),
      opacity: 1,
      fill: style.fill && (this.kind === "rect" || this.kind === "ellipse") ? style.color : undefined,
      z: board.nextZ(),
      author: board.authorId,
    });
    const m = this.ymap;
    board.transact(() => elements.set(this.id, m));
  }

  frame(): void {
    if (!this.dirty || !this.ymap || !this.last) return;
    this.dirty = false;
    const m = this.ymap;
    const g = this.geometry(this.last);
    if (this.board.elements?.get(this.id) !== m) return; // erased by a peer
    this.board.transact(() => setFields(m, g));
  }

  up(p: ToolPointer): void {
    if (!this.start) return;
    this.last = p;
    if (this.ymap) {
      this.dirty = true;
      this.frame();
      const g = this.geometry(p);
      if (Math.abs(g.w) < 1 && Math.abs(g.h) < 1) {
        this.board.transact(() => this.board.elements?.delete(this.id));
        this.board.endGesture(true);
      } else {
        this.board.endGesture();
      }
    }
    this.start = null;
    this.ymap = null;
  }

  cancel(): void {
    if (this.ymap) {
      const id = this.id;
      this.board.transact(() => this.board.elements?.delete(id));
      this.board.endGesture(true);
    }
    this.start = null;
    this.ymap = null;
  }
}
