// Board schema shared by the browser bundle and the Node-safe server helpers.
// No DOM, no Yjs imports here.

export const FORMAT_VERSION = 1;
export const DEFAULT_ROOT_KEY = "whiteboard";

export const ELEMENT_TYPES = [
  "stroke",
  "highlight",
  "rect",
  "ellipse",
  "line",
  "arrow",
  "text",
  "sticky",
] as const;

export type ElementType = (typeof ELEMENT_TYPES)[number];

/** Plain, validated snapshot of one element. */
export interface ElementData {
  id: string;
  type: ElementType;
  x: number;
  y: number;
  /** strokes/highlights: flat [dx, dy, pressure, ...] relative to x,y */
  points?: number[];
  /** shapes, text, sticky. Lines/arrows: vector to the end point (may be negative). */
  w?: number;
  h?: number;
  color: string;
  size: number;
  opacity: number;
  fill?: string;
  text?: string;
  fontSize?: number;
  z: string;
  author?: string;
}

/** Field order used for serialization (stable diffs) and for reading Y.Maps. */
export const ELEMENT_FIELDS = [
  "id",
  "type",
  "x",
  "y",
  "w",
  "h",
  "points",
  "color",
  "size",
  "opacity",
  "fill",
  "text",
  "fontSize",
  "z",
  "author",
] as const;

export const LIMITS = {
  /** |x|, |y|, |w|, |h| and point offsets are clamped to this. */
  coord: 1_000_000,
  minSize: 0.5,
  maxSize: 200,
  minFontSize: 4,
  maxFontSize: 512,
  minOpacity: 0.05,
  /** Points (triples) per stroke. */
  maxPointsPerStroke: 5000,
  maxElements: 20_000,
  maxTextLength: 10_000,
  maxIdLength: 64,
  maxAuthorLength: 128,
  maxZLength: 128,
  /** loadBoardJSON ignores inputs longer than this (characters). */
  maxInputLength: 16 * 1024 * 1024,
} as const;

export const DEFAULT_COLOR = "#e6e8ee";
export const STICKY_TEXT_COLOR = "#1b1d24";
export const HIGHLIGHT_OPACITY = 0.35;
export const FILL_OPACITY = 0.3;
export const LINE_HEIGHT = 1.25;
export const STICKY_PADDING = 12;
export const DEFAULT_FONT_SIZE = { text: 24, sticky: 18 } as const;

export function isElementType(v: unknown): v is ElementType {
  return typeof v === "string" && (ELEMENT_TYPES as readonly string[]).includes(v);
}

export function isPointType(t: ElementType): t is "stroke" | "highlight" {
  return t === "stroke" || t === "highlight";
}

export function isLineType(t: ElementType): t is "line" | "arrow" {
  return t === "line" || t === "arrow";
}

export function isTextType(t: ElementType): t is "text" | "sticky" {
  return t === "text" || t === "sticky";
}

export function supportsFill(t: ElementType): t is "rect" | "ellipse" {
  return t === "rect" || t === "ellipse";
}
