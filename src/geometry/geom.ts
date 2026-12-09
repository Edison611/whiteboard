// Pure geometry: bounds, hit-testing, simplification. No DOM.

import { isLineType, isPointType, type ElementData } from "../model/schema.js";

export interface Rect {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export const EMPTY_RECT: Rect = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };

export function isEmptyRect(r: Rect): boolean {
  return !(r.maxX >= r.minX && r.maxY >= r.minY);
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

export function rectContains(outer: Rect, inner: Rect): boolean {
  return inner.minX >= outer.minX && inner.maxX <= outer.maxX && inner.minY >= outer.minY && inner.maxY <= outer.maxY;
}

export function unionRect(a: Rect, b: Rect): Rect {
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
}

export function expandRect(r: Rect, d: number): Rect {
  return { minX: r.minX - d, minY: r.minY - d, maxX: r.maxX + d, maxY: r.maxY + d };
}

export function rectFromPoints(x1: number, y1: number, x2: number, y2: number): Rect {
  return { minX: Math.min(x1, x2), minY: Math.min(y1, y2), maxX: Math.max(x1, x2), maxY: Math.max(y1, y2) };
}

export function arrowHeadLength(size: number): number {
  return Math.max(10, size * 3.5);
}

/** Geometric bounds, without stroke width. Used for resizing. */
export function geomBounds(el: ElementData): Rect {
  if (isPointType(el.type)) {
    const p = el.points ?? [];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i];
      const y = p[i + 1];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    if (minX === Infinity) return { minX: el.x, minY: el.y, maxX: el.x, maxY: el.y };
    return { minX: el.x + minX, minY: el.y + minY, maxX: el.x + maxX, maxY: el.y + maxY };
  }
  return rectFromPoints(el.x, el.y, el.x + (el.w ?? 0), el.y + (el.h ?? 0));
}

/** Visual bounds including stroke width and arrow heads. Used for culling and hit pre-checks. */
export function elementBounds(el: ElementData): Rect {
  const g = geomBounds(el);
  let pad = el.size / 2 + 1;
  if (el.type === "arrow") pad += arrowHeadLength(el.size);
  if (el.type === "text" || el.type === "sticky") pad = 2;
  return expandRect(g, pad);
}

export function distToSegmentSq(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  let t = len > 0 ? ((px - ax) * dx + (py - ay) * dy) / len : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = ax + t * dx - px;
  const cy = ay + t * dy - py;
  return cx * cx + cy * cy;
}

/** Arrow head wing end points for an arrow from (x1,y1) to (x2,y2). */
export function arrowWings(x1: number, y1: number, x2: number, y2: number, size: number): [number, number, number, number] {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const len = Math.min(arrowHeadLength(size), Math.hypot(x2 - x1, y2 - y1) * 0.6 || arrowHeadLength(size));
  const spread = Math.PI / 7;
  return [
    x2 - len * Math.cos(angle - spread),
    y2 - len * Math.sin(angle - spread),
    x2 - len * Math.cos(angle + spread),
    y2 - len * Math.sin(angle + spread),
  ];
}

const ELLIPSE_SEGMENTS = 48;

/**
 * Does a circle of radius r at (px,py) touch the element? Strokes are tested
 * against their segments (not their bounding box); unfilled shapes against
 * their outline; text, sticky notes and filled shapes against their area.
 */
export function hitTest(el: ElementData, px: number, py: number, r: number): boolean {
  const half = el.size / 2;
  switch (el.type) {
    case "stroke":
    case "highlight": {
      const p = el.points ?? [];
      const reach = r + half;
      const reachSq = reach * reach;
      const lx = px - el.x;
      const ly = py - el.y;
      if (p.length === 3) {
        const dx = p[0] - lx;
        const dy = p[1] - ly;
        return dx * dx + dy * dy <= reachSq;
      }
      for (let i = 3; i < p.length; i += 3) {
        if (distToSegmentSq(lx, ly, p[i - 3], p[i - 2], p[i], p[i + 1]) <= reachSq) return true;
      }
      return false;
    }
    case "line":
    case "arrow": {
      const x2 = el.x + (el.w ?? 0);
      const y2 = el.y + (el.h ?? 0);
      const reachSq = (r + half) ** 2;
      if (distToSegmentSq(px, py, el.x, el.y, x2, y2) <= reachSq) return true;
      if (el.type === "arrow") {
        const [ax, ay, bx, by] = arrowWings(el.x, el.y, x2, y2, el.size);
        if (distToSegmentSq(px, py, x2, y2, ax, ay) <= reachSq) return true;
        if (distToSegmentSq(px, py, x2, y2, bx, by) <= reachSq) return true;
      }
      return false;
    }
    case "rect": {
      const w = el.w ?? 0;
      const h = el.h ?? 0;
      const inside = px >= el.x - r && px <= el.x + w + r && py >= el.y - r && py <= el.y + h + r;
      if (!inside) return false;
      if (el.fill) return true;
      const reach = r + half;
      const insideInner = px > el.x + reach && px < el.x + w - reach && py > el.y + reach && py < el.y + h - reach;
      return !insideInner;
    }
    case "ellipse": {
      const rx = Math.abs(el.w ?? 0) / 2;
      const ry = Math.abs(el.h ?? 0) / 2;
      const cx = el.x + rx;
      const cy = el.y + ry;
      if (el.fill && rx > 0 && ry > 0) {
        const nx = (px - cx) / (rx + r);
        const ny = (py - cy) / (ry + r);
        if (nx * nx + ny * ny <= 1) return true;
      }
      const reachSq = (r + half) ** 2;
      let prevX = cx + rx;
      let prevY = cy;
      for (let i = 1; i <= ELLIPSE_SEGMENTS; i++) {
        const a = (i / ELLIPSE_SEGMENTS) * Math.PI * 2;
        const x = cx + rx * Math.cos(a);
        const y = cy + ry * Math.sin(a);
        if (distToSegmentSq(px, py, prevX, prevY, x, y) <= reachSq) return true;
        prevX = x;
        prevY = y;
      }
      return false;
    }
    case "text":
    case "sticky": {
      const w = el.w ?? 0;
      const h = el.h ?? 0;
      return px >= el.x - r && px <= el.x + w + r && py >= el.y - r && py <= el.y + h + r;
    }
  }
}

/**
 * Ramer–Douglas–Peucker on flat [x, y, p, ...] triples (distance on x/y only).
 * Iterative, so long strokes can't overflow the stack.
 */
export function simplifyPoints(points: number[], tolerance: number): number[] {
  const n = Math.floor(points.length / 3);
  if (n <= 2) return points.slice(0, n * 3);
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const tolSq = tolerance * tolerance;
  const stack: number[] = [0, n - 1];
  while (stack.length) {
    const last = stack.pop()!;
    const first = stack.pop()!;
    let maxDist = -1;
    let index = -1;
    const ax = points[first * 3];
    const ay = points[first * 3 + 1];
    const bx = points[last * 3];
    const by = points[last * 3 + 1];
    for (let i = first + 1; i < last; i++) {
      const d = distToSegmentSq(points[i * 3], points[i * 3 + 1], ax, ay, bx, by);
      if (d > maxDist) {
        maxDist = d;
        index = i;
      }
    }
    if (index !== -1 && maxDist > tolSq) {
      keep[index] = 1;
      stack.push(first, index, index, last);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    if (keep[i]) out.push(points[i * 3], points[i * 3 + 1], points[i * 3 + 2]);
  }
  return out;
}

