// perfect-freehand outlines for strokes and highlights. The same smoothing
// (quadratic curves through outline midpoints) feeds both Path2D for the
// canvas and SVG path data for export.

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

interface PathSink {
  moveTo(x: number, y: number): void;
  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void;
  arc(x: number, y: number, r: number, a0: number, a1: number): void;
  closePath(): void;
}

function trace(points: ArrayLike<number>, type: "stroke" | "highlight", size: number, last: boolean, sink: PathSink): void {
  const input: [number, number, number][] = [];
  for (let i = 0; i + 2 < points.length; i += 3) input.push([points[i], points[i + 1], points[i + 2] || 0.5]);
  if (!input.length) return;
  const outline = getStroke(input, freehandOptions(type, size, last));
  const len = outline.length;
  if (len < 3) {
    const [x, y, p] = input[0];
    const r = type === "highlight" ? size / 2 : Math.max(0.5, size * (0.2 + p * 0.6) * 0.5);
    sink.moveTo(x + r, y);
    sink.arc(x, y, r, 0, Math.PI * 2);
    sink.closePath();
    return;
  }
  const [x0, y0] = outline[0];
  const [x1, y1] = outline[1];
  sink.moveTo((x0 + x1) / 2, (y0 + y1) / 2);
  for (let i = 1; i <= len; i++) {
    const [cx, cy] = outline[i % len];
    const [nx, ny] = outline[(i + 1) % len];
    sink.quadraticCurveTo(cx, cy, (cx + nx) / 2, (cy + ny) / 2);
  }
  sink.closePath();
}

/** Outline as a Path2D, relative to the element origin. */
export function outlinePath2D(points: ArrayLike<number>, type: "stroke" | "highlight", size: number, last = true): Path2D {
  const p = new Path2D();
  trace(points, type, size, last, p);
  return p;
}

const f = (n: number): string => String(Math.round(n * 100) / 100);

/** Outline as SVG path data, relative to the element origin. */
export function outlinePath(points: ArrayLike<number>, type: "stroke" | "highlight", size: number, last = true): string {
  let d = "";
  trace(points, type, size, last, {
    moveTo: (x, y) => (d += `M${f(x)},${f(y)}`),
    quadraticCurveTo: (cx, cy, x, y) => (d += `Q${f(cx)},${f(cy)} ${f(x)},${f(y)}`),
    arc: (x, y, r) => (d += `A${f(r)},${f(r)} 0 1,0 ${f(x - r)},${f(y)}A${f(r)},${f(r)} 0 1,0 ${f(x + r)},${f(y)}`),
    closePath: () => (d += "Z"),
  });
  return d;
}
