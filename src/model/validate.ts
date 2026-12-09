// Turns untrusted input (parsed JSON, remote Y.Map contents) into ElementData,
// or null. Never throws. Only known fields are read, with own-property checks,
// so "__proto__" and friends are inert.

import {
  DEFAULT_COLOR,
  DEFAULT_FONT_SIZE,
  HIGHLIGHT_OPACITY,
  LIMITS,
  LINE_HEIGHT,
  isElementType,
  isLineType,
  isPointType,
  supportsFill,
  type ElementData,
} from "./schema.js";
import { isValidOrderKey } from "./zindex.js";

const ID_RE = /^[A-Za-z0-9_-]+$/;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

export function isValidId(v: unknown): v is string {
  return (
    typeof v === "string" &&
    v.length > 0 &&
    v.length <= LIMITS.maxIdLength &&
    ID_RE.test(v) &&
    !FORBIDDEN_KEYS.has(v)
  );
}

export function isValidColor(v: unknown): v is string {
  return typeof v === "string" && COLOR_RE.test(v);
}

export const round1 = (n: number): number => Math.round(n * 10) / 10;
export const round2 = (n: number): number => Math.round(n * 100) / 100;

export function clamp(n: number, min: number, max: number): number {
  return n < min ? min : n > max ? max : n;
}

function finite(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function coord(v: unknown): number | undefined {
  return finite(v) ? round2(clamp(v, -LIMITS.coord, LIMITS.coord)) : undefined;
}

function own(obj: object, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(obj, key)
    ? (obj as Record<string, unknown>)[key]
    : undefined;
}

/**
 * Validates a flat [dx, dy, pressure, ...] array. Non-numbers drop the whole
 * array (returns null); length is truncated to a multiple of 3 and capped.
 */
export function sanitizePoints(v: unknown): number[] | null {
  if (!Array.isArray(v)) return null;
  const n = Math.min(v.length - (v.length % 3), LIMITS.maxPointsPerStroke * 3);
  if (n < 3) return null;
  const out = new Array<number>(n);
  for (let i = 0; i < n; i += 3) {
    const dx = v[i];
    const dy = v[i + 1];
    const p = v[i + 2];
    if (!finite(dx) || !finite(dy) || !finite(p)) return null;
    out[i] = round1(clamp(dx, -LIMITS.coord, LIMITS.coord));
    out[i + 1] = round1(clamp(dy, -LIMITS.coord, LIMITS.coord));
    out[i + 2] = round1(clamp(p, 0, 1));
  }
  return out;
}

function sanitizeText(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  return v.replace(/\r\n?/g, "\n").slice(0, LIMITS.maxTextLength);
}

/** Rough text box estimate for elements that arrive without w/h. */
function estimateTextBox(text: string, fontSize: number): { w: number; h: number } {
  const lines = text.split("\n");
  const longest = lines.reduce((m, l) => Math.max(m, l.length), 0);
  return { w: round1(longest * fontSize * 0.6), h: round1(lines.length * fontSize * LINE_HEIGHT) };
}

/**
 * Returns a validated copy, or null if the element can't be rendered.
 * `idOverride` is used for Y.Map entries, whose id is the map key.
 */
export function sanitizeElement(raw: unknown, idOverride?: string): ElementData | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const type = own(raw, "type");
  if (!isElementType(type)) return null;

  const id = idOverride ?? own(raw, "id");
  if (!isValidId(id)) return null;

  const x = coord(own(raw, "x"));
  const y = coord(own(raw, "y"));
  if (x === undefined || y === undefined) return null;

  const rawColor = own(raw, "color");
  const rawSize = own(raw, "size");
  const rawOpacity = own(raw, "opacity");
  const rawZ = own(raw, "z");
  const rawAuthor = own(raw, "author");

  const el: ElementData = {
    id,
    type,
    x,
    y,
    color: isValidColor(rawColor) ? rawColor : DEFAULT_COLOR,
    size: finite(rawSize) ? round2(clamp(rawSize, LIMITS.minSize, LIMITS.maxSize)) : 2,
    opacity: finite(rawOpacity)
      ? round2(clamp(rawOpacity, LIMITS.minOpacity, 1))
      : type === "highlight"
        ? HIGHLIGHT_OPACITY
        : 1,
    z: isValidOrderKey(rawZ) ? rawZ : "a0",
  };

  if (typeof rawAuthor === "string" || (typeof rawAuthor === "number" && Number.isFinite(rawAuthor))) {
    el.author = String(rawAuthor).slice(0, LIMITS.maxAuthorLength);
  }

  if (isPointType(type)) {
    const points = sanitizePoints(own(raw, "points"));
    if (!points) return null;
    el.points = points;
    return el;
  }

  let w = coord(own(raw, "w"));
  let h = coord(own(raw, "h"));

  if (isLineType(type)) {
    if (w === undefined || h === undefined) return null;
    el.w = w;
    el.h = h;
    return el;
  }

  const rawFontSize = own(raw, "fontSize");
  if (type === "text" || type === "sticky") {
    const text = sanitizeText(own(raw, "text"));
    const fontSize = finite(rawFontSize)
      ? round2(clamp(rawFontSize, LIMITS.minFontSize, LIMITS.maxFontSize))
      : DEFAULT_FONT_SIZE[type];
    el.fontSize = fontSize;
    if (type === "text") {
      if (!text || text.trim() === "") return null;
      el.text = text;
      if (w === undefined || h === undefined) {
        const est = estimateTextBox(text, fontSize);
        w ??= est.w;
        h ??= est.h;
      }
    } else {
      el.text = text ?? "";
    }
  }

  if (w === undefined || h === undefined) return null;
  // Boxes are stored normalized (non-negative size, x/y at the min corner).
  if (w < 0) {
    el.x = round2(el.x + w);
    w = -w;
  }
  if (h < 0) {
    el.y = round2(el.y + h);
    h = -h;
  }
  el.w = w;
  el.h = h;

  if (supportsFill(type)) {
    const fill = own(raw, "fill");
    if (isValidColor(fill)) el.fill = fill;
  }
  return el;
}

/** Orders by z, ties broken by id, so every peer renders the same stack. */
export function compareElements(a: { z: string; id: string }, b: { z: string; id: string }): number {
  if (a.z !== b.z) return a.z < b.z ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
