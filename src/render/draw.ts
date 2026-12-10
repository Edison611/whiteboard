// Canvas drawing of elements, the dot grid and text layout. Shared by the
// live renderer and PNG export.

import { arrowWings } from "../geometry/geom.js";
import {
  FILL_OPACITY,
  LINE_HEIGHT,
  STICKY_PADDING,
  STICKY_TEXT_COLOR,
  type ElementData,
} from "../model/schema.js";
import { outlinePath2D } from "./outline.js";
import type { CachedElement } from "./store.js";
import type { Viewport } from "./viewport.js";

export interface Theme {
  light: boolean;
  bg: string;
  panel: string;
  border: string;
  text: string;
  textDim: string;
  accent: string;
  grid: string;
  fontFamily: string;
}

// The default "ink" color is near-white on the dark theme; swap it on light.
const INK_DARK = "#e6e8ee";
const INK_LIGHT = "#1f2330";

export function resolveColor(color: string, theme: Theme): string {
  if (theme.light && color.toLowerCase() === INK_DARK) return INK_LIGHT;
  if (!theme.light && color.toLowerCase() === INK_LIGHT) return INK_DARK;
  return color;
}

export function fontString(fontSize: number, family: string): string {
  return `${fontSize}px ${family}`;
}

let measureCtx: CanvasRenderingContext2D | null = null;
function measurer(): CanvasRenderingContext2D {
  if (!measureCtx) measureCtx = document.createElement("canvas").getContext("2d")!;
  return measureCtx;
}

/** Size of unwrapped (auto-width) text. */
export function measureTextBox(text: string, fontSize: number, family: string): { w: number; h: number } {
  const ctx = measurer();
  ctx.font = fontString(fontSize, family);
  const lines = text.split("\n");
  let w = 0;
  for (const line of lines) w = Math.max(w, ctx.measureText(line).width);
  return { w: Math.ceil(w * 10) / 10, h: Math.ceil(lines.length * fontSize * LINE_HEIGHT * 10) / 10 };
}

/** Word-wraps text to maxWidth; words longer than a line are broken by character. */
export function wrapText(text: string, fontSize: number, family: string, maxWidth: number): string[] {
  const ctx = measurer();
  ctx.font = fontString(fontSize, family);
  const fits = (s: string): boolean => ctx.measureText(s).width <= maxWidth;
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const token of para.split(/(\s+)/)) {
      if (!token) continue;
      if (fits(line + token)) {
        line += token;
        continue;
      }
      const blank = token.trim() === "";
      if (line.trim() !== "" || blank) {
        out.push(line.trimEnd());
        line = "";
      }
      if (blank) continue;
      if (fits(token)) {
        line = token;
        continue;
      }
      for (const ch of token) {
        if (line !== "" && !fits(line + ch)) {
          out.push(line);
          line = ch;
        } else {
          line += ch;
        }
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}

/** Wrapped lines and the (shrunk-to-fit) font size for a sticky note. */
export function stickyLayout(el: ElementData, family: string, cache?: CachedElement): { lines: string[]; fontSize: number } {
  const text = el.text ?? "";
  const w = el.w ?? 0;
  const h = el.h ?? 0;
  const base = el.fontSize ?? 18;
  const key = `${text}\u0000${w}\u0000${h}\u0000${base}\u0000${family}`;
  if (cache?.layout && cache.layout.key === key) return cache.layout;
  const innerW = Math.max(1, w - STICKY_PADDING * 2);
  const innerH = Math.max(1, h - STICKY_PADDING * 2);
  let fontSize = base;
  let lines = wrapText(text, fontSize, family, innerW);
  while (fontSize > 8 && lines.length * fontSize * LINE_HEIGHT > innerH) {
    fontSize = Math.max(8, Math.floor(fontSize * 0.9));
    lines = wrapText(text, fontSize, family, innerW);
  }
  const layout = { key, lines, fontSize };
  if (cache) cache.layout = layout;
  return layout;
}

/**
 * Outline building is the expensive part of a cold render (thousands of
 * strokes appearing at once). The live renderer sets a deadline per frame;
 * strokes whose outline isn't ready by then are drawn as a cheap polyline and
 * finished on the following frames.
 */
export const outlineBudget = { deadline: Infinity, deferred: false };

function getPath(item: CachedElement): Path2D | null {
  if (!item.path) {
    if (performance.now() > outlineBudget.deadline) {
      outlineBudget.deferred = true;
      return null;
    }
    item.path = outlinePath2D(item.data.points ?? [], item.data.type as "stroke" | "highlight", item.data.size);
  }
  return item.path;
}

function drawPolyline(ctx: CanvasRenderingContext2D, el: ElementData, color: string): void {
  const p = el.points ?? [];
  ctx.beginPath();
  ctx.moveTo(el.x + p[0], el.y + p[1]);
  for (let i = 3; i < p.length; i += 3) ctx.lineTo(el.x + p[i], el.y + p[i + 1]);
  if (p.length === 3) ctx.lineTo(el.x + p[0] + 0.01, el.y + p[1]);
  ctx.strokeStyle = color;
  ctx.lineWidth = el.type === "highlight" ? el.size : el.size * 0.8;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.stroke();
}

export interface DrawOptions {
  /** Multiplies the element opacity (eraser preview). */
  alpha?: number;
  /** Draw the box but not the text (while the text editor is open). */
  hideText?: boolean;
  /** Current zoom; thin strokes far out are drawn as plain polylines. */
  zoom?: number;
}

/** Below this on-screen width the outline's shape is invisible anyway. */
const LOD_MIN_SCREEN_WIDTH = 1.5;

export function drawElement(ctx: CanvasRenderingContext2D, item: CachedElement, theme: Theme, opts: DrawOptions = {}): void {
  const el = item.data;
  const color = resolveColor(el.color, theme);
  ctx.globalAlpha = el.opacity * (opts.alpha ?? 1);
  switch (el.type) {
    case "stroke":
    case "highlight": {
      const path = el.size * (opts.zoom ?? 1) < LOD_MIN_SCREEN_WIDTH ? null : getPath(item);
      if (!path) {
        drawPolyline(ctx, el, color);
        break;
      }
      ctx.translate(el.x, el.y);
      ctx.fillStyle = color;
      ctx.fill(path);
      ctx.translate(-el.x, -el.y);
      break;
    }
    case "rect":
    case "ellipse": {
      const w = el.w ?? 0;
      const h = el.h ?? 0;
      ctx.beginPath();
      if (el.type === "rect") {
        const r = Math.min(6, Math.abs(w) / 4, Math.abs(h) / 4);
        ctx.roundRect(el.x, el.y, w, h, r);
      } else {
        ctx.ellipse(el.x + w / 2, el.y + h / 2, Math.abs(w / 2), Math.abs(h / 2), 0, 0, Math.PI * 2);
      }
      if (el.fill) {
        const a = ctx.globalAlpha;
        ctx.globalAlpha = a * FILL_OPACITY;
        ctx.fillStyle = resolveColor(el.fill, theme);
        ctx.fill();
        ctx.globalAlpha = a;
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = el.size;
      ctx.lineJoin = "round";
      ctx.stroke();
      break;
    }
    case "line":
    case "arrow": {
      const x2 = el.x + (el.w ?? 0);
      const y2 = el.y + (el.h ?? 0);
      ctx.beginPath();
      ctx.moveTo(el.x, el.y);
      ctx.lineTo(x2, y2);
      if (el.type === "arrow") {
        const [ax, ay, bx, by] = arrowWings(el.x, el.y, x2, y2, el.size);
        ctx.moveTo(ax, ay);
        ctx.lineTo(x2, y2);
        ctx.lineTo(bx, by);
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = el.size;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.stroke();
      break;
    }
    case "text": {
      if (opts.hideText) break;
      const fontSize = el.fontSize ?? 24;
      const lh = fontSize * LINE_HEIGHT;
      ctx.font = fontString(fontSize, theme.fontFamily);
      ctx.fillStyle = color;
      ctx.textBaseline = "middle";
      const lines = (el.text ?? "").split("\n");
      for (let i = 0; i < lines.length; i++) ctx.fillText(lines[i], el.x, el.y + lh * (i + 0.5));
      break;
    }
    case "sticky": {
      const w = el.w ?? 0;
      const h = el.h ?? 0;
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.35)";
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 3;
      ctx.fillStyle = el.color;
      ctx.beginPath();
      ctx.roundRect(el.x, el.y, w, h, 6);
      ctx.fill();
      ctx.restore();
      if (opts.hideText) break;
      const { lines, fontSize } = stickyLayout(el, theme.fontFamily, item);
      const lh = fontSize * LINE_HEIGHT;
      ctx.save();
      ctx.beginPath();
      ctx.rect(el.x, el.y, w, h);
      ctx.clip();
      ctx.font = fontString(fontSize, theme.fontFamily);
      ctx.fillStyle = STICKY_TEXT_COLOR;
      ctx.textBaseline = "middle";
      for (let i = 0; i < lines.length; i++) {
        ctx.fillText(lines[i], el.x + STICKY_PADDING, el.y + STICKY_PADDING + lh * (i + 0.5));
      }
      ctx.restore();
      break;
    }
  }
  ctx.globalAlpha = 1;
}

/** Dot grid in screen space; spacing doubles/halves to stay between 12 and 48 px. */
export function drawGrid(ctx: CanvasRenderingContext2D, vp: Viewport, theme: Theme): void {
  let step = 24 * vp.zoom;
  while (step < 12) step *= 2;
  while (step > 48) step /= 2;
  const ox = ((vp.panX % step) + step) % step;
  const oy = ((vp.panY % step) + step) % step;
  const dot = vp.zoom < 0.5 ? 1 : 1.5;
  ctx.fillStyle = theme.grid;
  ctx.beginPath();
  for (let x = ox; x < vp.width; x += step) {
    for (let y = oy; y < vp.height; y += step) ctx.rect(x - dot / 2, y - dot / 2, dot, dot);
  }
  ctx.fill();
}
