// Select tool: click / shift-click / marquee, move, resize with handles,
// line endpoint editing, double-click to edit text.

import type { Board } from "../board.js";
import { geomBounds, isEmptyRect, rectContains, rectFromPoints, unionRect, EMPTY_RECT, type Rect } from "../geometry/geom.js";
import { replacePoints, setFields } from "../model/doc.js";
import { moveElements } from "../model/ops.js";
import { LIMITS, isLineType, isPointType, isTextType, type ElementData } from "../model/schema.js";
import { clamp, round1, round2 } from "../model/validate.js";
import { snap45 } from "./shape.js";
import type { Tool, ToolPointer } from "./tool.js";

type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
const HANDLE_CURSORS: Record<Handle, string> = {
  nw: "nwse-resize",
  se: "nwse-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
  n: "ns-resize",
  s: "ns-resize",
  e: "ew-resize",
  w: "ew-resize",
};
const HANDLE_PX = 8;

type Mode =
  | { kind: "none" }
  | { kind: "pending"; sx: number; sy: number; x: number; y: number; originals: Map<string, { x: number; y: number }> }
  | { kind: "move"; x: number; y: number; originals: Map<string, { x: number; y: number }>; last: ToolPointer }
  | { kind: "resize"; handle: Handle; start: Rect; originals: ElementData[]; last: ToolPointer }
  | { kind: "endpoint"; end: 0 | 1; original: ElementData; last: ToolPointer }
  | { kind: "marquee"; x0: number; y0: number; x1: number; y1: number; base: Set<string> };

function handlePoint(r: Rect, h: Handle): [number, number] {
  const cx = (r.minX + r.maxX) / 2;
  const cy = (r.minY + r.maxY) / 2;
  const x = h.includes("w") ? r.minX : h.includes("e") ? r.maxX : cx;
  const y = h.includes("n") ? r.minY : h.includes("s") ? r.maxY : cy;
  return [x, y];
}

export class SelectTool implements Tool {
  readonly cursor = "default";
  private mode: Mode = { kind: "none" };
  private lastClick = { time: 0, id: "" };
  private dirty = false;

  constructor(private readonly board: Board) {}

  private selectedData(): ElementData[] {
    const out: ElementData[] = [];
    for (const id of this.board.selection) {
      const it = this.board.store.get(id);
      if (it) out.push(it.data);
    }
    return out;
  }

  /** Union of the geometric bounds of the selection. */
  selectionRect(): Rect {
    let r = EMPTY_RECT;
    for (const el of this.selectedData()) r = unionRect(r, geomBounds(el));
    return r;
  }

  private singleLine(): ElementData | null {
    const sel = this.selectedData();
    return sel.length === 1 && isLineType(sel[0].type) ? sel[0] : null;
  }

  private hitHandle(p: ToolPointer): { handle?: Handle; end?: 0 | 1 } | null {
    if (this.board.selection.size === 0) return null;
    const tol = (HANDLE_PX / 2 + 3) / this.board.vp.zoom;
    const line = this.singleLine();
    if (line) {
      const ends: [number, number][] = [
        [line.x, line.y],
        [line.x + (line.w ?? 0), line.y + (line.h ?? 0)],
      ];
      for (let i = 0; i < 2; i++) {
        if (Math.abs(p.x - ends[i][0]) <= tol && Math.abs(p.y - ends[i][1]) <= tol) return { end: i as 0 | 1 };
      }
      return null;
    }
    const r = this.selectionRect();
    if (isEmptyRect(r)) return null;
    for (const h of HANDLES) {
      const [hx, hy] = handlePoint(r, h);
      if (Math.abs(p.x - hx) <= tol && Math.abs(p.y - hy) <= tol) return { handle: h };
    }
    return null;
  }

  down(p: ToolPointer): void {
    const board = this.board;
    const hh = this.hitHandle(p);
    if (hh?.end !== undefined) {
      board.beginGesture();
      this.mode = { kind: "endpoint", end: hh.end, original: this.singleLine()!, last: p };
      return;
    }
    if (hh?.handle) {
      board.beginGesture();
      this.mode = { kind: "resize", handle: hh.handle, start: this.selectionRect(), originals: this.selectedData(), last: p };
      return;
    }
    const hit = board.hitTop(p.x, p.y, 6);
    if (hit) {
      const now = p.time;
      if (isTextType(hit.data.type) && this.lastClick.id === hit.id && now - this.lastClick.time < 450) {
        this.lastClick = { time: 0, id: "" };
        this.mode = { kind: "none" };
        board.editText(hit.id);
        return;
      }
      this.lastClick = { time: now, id: hit.id };
      if (p.shift) {
        if (board.selection.has(hit.id)) {
          board.selection.delete(hit.id);
          board.selectionChanged();
          this.mode = { kind: "none" };
          return;
        }
        board.selection.add(hit.id);
      } else if (!board.selection.has(hit.id)) {
        board.selection.clear();
        board.selection.add(hit.id);
      }
      board.selectionChanged();
      const originals = new Map<string, { x: number; y: number }>();
      for (const el of this.selectedData()) originals.set(el.id, { x: el.x, y: el.y });
      this.mode = { kind: "pending", sx: p.sx, sy: p.sy, x: p.x, y: p.y, originals };
      return;
    }
    this.lastClick = { time: 0, id: "" };
    const base = p.shift ? new Set(board.selection) : new Set<string>();
    if (!p.shift && board.selection.size) {
      board.selection.clear();
      board.selectionChanged();
    }
    this.mode = { kind: "marquee", x0: p.x, y0: p.y, x1: p.x, y1: p.y, base };
  }

  move(p: ToolPointer): void {
    const m = this.mode;
    switch (m.kind) {
      case "pending":
        if (Math.hypot(p.sx - m.sx, p.sy - m.sy) < 3) return;
        this.board.writableElements();
        this.board.beginGesture();
        this.mode = { kind: "move", x: m.x, y: m.y, originals: m.originals, last: p };
        this.dirty = true;
        break;
      case "move":
      case "resize":
      case "endpoint":
        m.last = p;
        this.dirty = true;
        break;
      case "marquee": {
        m.x1 = p.x;
        m.y1 = p.y;
        const r = rectFromPoints(m.x0, m.y0, m.x1, m.y1);
        const sel = this.board.selection;
        sel.clear();
        for (const id of m.base) sel.add(id);
        for (const it of this.board.store.items.values()) {
          if (!this.board.hidden.has(it.id) && rectContains(r, geomBounds(it.data))) sel.add(it.id);
        }
        this.board.selectionChanged();
        break;
      }
      default:
        return;
    }
    this.board.requestFrame();
    this.board.invalidateOverlay();
  }

  frame(): void {
    if (!this.dirty) return;
    this.dirty = false;
    const m = this.mode;
    const board = this.board;
    const els = board.elements;
    if (!els) return;
    if (m.kind === "move") {
      let dx = m.last.x - m.x;
      let dy = m.last.y - m.y;
      if (m.last.shift) {
        if (Math.abs(dx) > Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      const pos: [string, number, number][] = [];
      for (const [id, o] of m.originals) pos.push([id, o.x + dx, o.y + dy]);
      moveElements(board.doc, els, pos, board.origin);
    } else if (m.kind === "resize") {
      this.applyResize(m);
    } else if (m.kind === "endpoint") {
      const o = m.original;
      const ymap = els.get(o.id);
      if (!ymap) return;
      const x1 = o.x;
      const y1 = o.y;
      const x2 = o.x + (o.w ?? 0);
      const y2 = o.y + (o.h ?? 0);
      const p = m.last;
      if (m.end === 1) {
        let [dx, dy] = [p.x - x1, p.y - y1];
        if (p.shift) [dx, dy] = snap45(dx, dy);
        board.transact(() => setFields(ymap, { w: round1(dx), h: round1(dy) }));
      } else {
        let [dx, dy] = [p.x - x2, p.y - y2];
        if (p.shift) [dx, dy] = snap45(dx, dy);
        board.transact(() =>
          setFields(ymap, { x: round1(x2 + dx), y: round1(y2 + dy), w: round1(-dx), h: round1(-dy) }),
        );
      }
    }
  }

  private applyResize(m: Extract<Mode, { kind: "resize" }>): void {
    const board = this.board;
    const els = board.elements!;
    const b0 = m.start;
    const h = m.handle;
    const p = m.last;
    let { minX, minY, maxX, maxY } = b0;
    if (h.includes("w")) minX = Math.min(p.x, maxX - 1);
    if (h.includes("e")) maxX = Math.max(p.x, minX + 1);
    if (h.includes("n")) minY = Math.min(p.y, maxY - 1);
    if (h.includes("s")) maxY = Math.max(p.y, minY + 1);
    const w0 = b0.maxX - b0.minX;
    const h0 = b0.maxY - b0.minY;
    let sx = w0 > 1e-6 ? (maxX - minX) / w0 : 1;
    let sy = h0 > 1e-6 ? (maxY - minY) / h0 : 1;
    if (h === "n" || h === "s") sx = 1;
    if (h === "e" || h === "w") sy = 1;
    const corner = h.length === 2;
    const hasText = m.originals.some((el) => el.type === "text");
    if (corner && (p.shift || hasText)) sx = sy = Math.max(sx, sy);
    if (!corner && hasText && p.shift) sx = sy = h === "n" || h === "s" ? sy : sx;
    const ax = h.includes("w") ? b0.maxX : b0.minX;
    const ay = h.includes("n") ? b0.maxY : b0.minY;
    const tx = (x: number) => round1(ax + (x - ax) * sx);
    const ty = (y: number) => round1(ay + (y - ay) * sy);

    board.transact(() => {
      for (const o of m.originals) {
        const ymap = els.get(o.id);
        if (!ymap) continue;
        if (isPointType(o.type)) {
          const pts = o.points ?? [];
          const scaled = new Array<number>(pts.length);
          for (let i = 0; i < pts.length; i += 3) {
            scaled[i] = round1(pts[i] * sx);
            scaled[i + 1] = round1(pts[i + 1] * sy);
            scaled[i + 2] = pts[i + 2];
          }
          setFields(ymap, { x: tx(o.x), y: ty(o.y) });
          replacePoints(ymap, scaled);
        } else if (isLineType(o.type)) {
          const x1 = tx(o.x);
          const y1 = ty(o.y);
          setFields(ymap, { x: x1, y: y1, w: round1(tx(o.x + (o.w ?? 0)) - x1), h: round1(ty(o.y + (o.h ?? 0)) - y1) });
        } else if (o.type === "text") {
          const k = h === "e" || h === "w" ? sx : sy;
          const fontSize = round2(clamp((o.fontSize ?? 24) * k, LIMITS.minFontSize, LIMITS.maxFontSize));
          const real = fontSize / (o.fontSize ?? 24);
          setFields(ymap, {
            x: tx(o.x),
            y: ty(o.y),
            fontSize,
            w: round1((o.w ?? 0) * real),
            h: round1((o.h ?? 0) * real),
          });
        } else {
          setFields(ymap, {
            x: tx(o.x),
            y: ty(o.y),
            w: Math.max(1, round1((o.w ?? 0) * sx)),
            h: Math.max(1, round1((o.h ?? 0) * sy)),
          });
        }
      }
    });
  }

  up(p: ToolPointer): void {
    const m = this.mode;
    if (m.kind === "move" || m.kind === "resize" || m.kind === "endpoint") {
      m.last = p;
      this.dirty = true;
      this.frame();
      this.board.endGesture();
    }
    this.mode = { kind: "none" };
    this.board.invalidateOverlay();
  }

  cancel(): void {
    const m = this.mode;
    if (m.kind === "move" || m.kind === "resize" || m.kind === "endpoint") {
      // Put things back where they were, then drop the undo step.
      const els = this.board.elements;
      if (els) {
        if (m.kind === "move") {
          const pos: [string, number, number][] = [];
          for (const [id, o] of m.originals) pos.push([id, o.x, o.y]);
          moveElements(this.board.doc, els, pos, this.board.origin);
        } else {
          const originals = m.kind === "resize" ? m.originals : [m.original];
          this.board.transact(() => {
            for (const o of originals) {
              const ymap = els.get(o.id);
              if (!ymap) continue;
              setFields(ymap, { x: o.x, y: o.y, w: o.w, h: o.h, fontSize: o.fontSize });
              if (o.points) replacePoints(ymap, o.points);
            }
          });
        }
      }
      this.board.endGesture(true);
    }
    this.mode = { kind: "none" };
    this.board.invalidateOverlay();
  }

  hover(p: ToolPointer | null): void {
    if (!p) return;
    const hh = this.hitHandle(p);
    if (hh?.handle) this.board.setCursor(HANDLE_CURSORS[hh.handle]);
    else if (hh?.end !== undefined) this.board.setCursor("crosshair");
    else if (this.board.hitTop(p.x, p.y, 6)) this.board.setCursor("move");
    else this.board.setCursor("default");
  }

  deactivate(): void {
    this.mode = { kind: "none" };
  }

  drawOverlay(ctx: CanvasRenderingContext2D): void {
    const board = this.board;
    const z = board.vp.zoom;
    const accent = board.theme.accent;
    const m = this.mode;
    ctx.lineWidth = 1 / z;
    ctx.strokeStyle = accent;

    const sel = this.selectedData();
    if (sel.length) {
      const line = sel.length === 1 && isLineType(sel[0].type) ? sel[0] : null;
      if (line) {
        this.drawHandle(ctx, line.x, line.y, true);
        this.drawHandle(ctx, line.x + (line.w ?? 0), line.y + (line.h ?? 0), true);
      } else {
        if (sel.length > 1) {
          ctx.setLineDash([3 / z, 3 / z]);
          for (const el of sel) {
            const r = geomBounds(el);
            ctx.strokeRect(r.minX, r.minY, r.maxX - r.minX, r.maxY - r.minY);
          }
          ctx.setLineDash([]);
        }
        const r = this.selectionRect();
        const pad = 4 / z;
        ctx.strokeRect(r.minX - pad, r.minY - pad, r.maxX - r.minX + pad * 2, r.maxY - r.minY + pad * 2);
        if (m.kind !== "move") for (const h of HANDLES) this.drawHandle(ctx, ...handlePoint(r, h), false);
      }
    }
    if (m.kind === "marquee") {
      const r = rectFromPoints(m.x0, m.y0, m.x1, m.y1);
      ctx.fillStyle = "rgba(124,92,255,0.08)";
      ctx.fillRect(r.minX, r.minY, r.maxX - r.minX, r.maxY - r.minY);
      ctx.strokeRect(r.minX, r.minY, r.maxX - r.minX, r.maxY - r.minY);
    }
  }

  private drawHandle(ctx: CanvasRenderingContext2D, x: number, y: number, round: boolean): void {
    const z = this.board.vp.zoom;
    const s = HANDLE_PX / z;
    ctx.beginPath();
    if (round) ctx.arc(x, y, s / 2 + 1 / z, 0, Math.PI * 2);
    else ctx.rect(x - s / 2, y - s / 2, s, s);
    ctx.fillStyle = this.board.theme.panel;
    ctx.fill();
    ctx.lineWidth = 1.5 / z;
    ctx.strokeStyle = this.board.theme.accent;
    ctx.stroke();
  }
}
