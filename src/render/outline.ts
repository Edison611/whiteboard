// perfect-freehand outlines for strokes and highlights, as SVG path data
// (usable both for Path2D on canvas and for SVG export).

import { getStroke, type StrokeOptions } from "perfect-freehand";

export function freehandOptions(type: "stroke" | "highlight", size: number, last: boolean): StrokeOptions {
  if (type === "highlight") {
    return {
      size,
      thinning: 0,
      smoothing: 0.5,
      streamline: 0.4,
      simulatePressure: false,
      last,
      start: { cap: true },
      end: { cap: true },
    };
  }
  // Pressure is recorded (or simulated for mouse/touch) at input time and
  // stored with the points, so every peer renders the same outline.
  return { size, thinning: 0.6, smoothing: 0.5, streamline: 0.45, simulatePressure: false, last };
}

const avg = (a: number, b: number): number => (a + b) / 2;
const f = (n: number): string => (Math.round(n * 100) / 100).toString();

function circlePath(x: number, y: number, r: number): string {
  return `M${f(x - r)},${f(y)}a${f(r)},${f(r)} 0 1,0 ${f(r * 2)},0a${f(r)},${f(r)} 0 1,0 ${f(-r * 2)},0Z`;
}

/** Outline path for flat [dx, dy, p, ...] points, relative to the element origin. */
export function outlinePath(points: ArrayLike<number>, type: "stroke" | "highlight", size: number, last = true): string {
  const input: [number, number, number][] = [];
  for (let i = 0; i + 2 < points.length; i += 3) input.push([points[i], points[i + 1], points[i + 2] || 0.5]);
  if (!input.length) return "";
  const outline = getStroke(input, freehandOptions(type, size, last));
  const len = outline.length;
  if (len < 4) {
    const [x, y, p] = input[0];
    return circlePath(x, y, type === "highlight" ? size / 2 : Math.max(0.5, size * (0.2 + p * 0.6) * 0.5));
  }
  let a = outline[0];
  let b = outline[1];
  const c = outline[2];
  let d = `M${f(a[0])},${f(a[1])}Q${f(b[0])},${f(b[1])} ${f(avg(b[0], c[0]))},${f(avg(b[1], c[1]))}T`;
  for (let i = 2; i < len - 1; i++) {
    a = outline[i];
    b = outline[i + 1];
    d += `${f(avg(a[0], b[0]))},${f(avg(a[1], b[1]))} `;
  }
  return d + "Z";
}
