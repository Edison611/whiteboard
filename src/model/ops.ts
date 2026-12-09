// Board mutations, independent of the DOM so they can be unit-tested. Every
// write goes through doc.transact(fn, origin) with the caller's local origin,
// which is the only origin the UndoManager tracks.

import * as Y from "yjs";
import { simplifyPoints } from "../geometry/geom.js";
import { elementToYMap, replacePoints, type ElementsMap } from "./doc.js";
import type { ElementData } from "./schema.js";
import { round1 } from "./validate.js";

export function createUndoManager(elements: ElementsMap, origin: unknown): Y.UndoManager {
  return new Y.UndoManager(elements, {
    trackedOrigins: new Set([origin]),
    // Capturing is closed explicitly with stopCapturing() at the end of every
    // gesture/action, so a slow stroke never splits into several undo steps.
    captureTimeout: Number.MAX_SAFE_INTEGER,
  });
}

/** RDP tolerance in world units for finished strokes. */
export function simplifyTolerance(size: number): number {
  return Math.min(1.5, Math.max(0.3, size * 0.06));
}

/**
 * A stroke being drawn. Created on pointerdown, points appended in batches
 * (once per animation frame) so peers see it live, simplified on finish.
 */
export class StrokeWriter {
  readonly id: string;
  private readonly ymap: Y.Map<unknown>;
  private readonly yPoints: Y.Array<number>;
  /** Local copy of every point (relative), unsimplified. */
  readonly points: number[];
  private pending: number[] = [];

  constructor(
    private readonly doc: Y.Doc,
    private readonly elements: ElementsMap,
    private readonly origin: unknown,
    init: ElementData & { points: number[] },
  ) {
    this.id = init.id;
    this.points = init.points.slice();
    this.ymap = elementToYMap(init);
    doc.transact(() => elements.set(init.id, this.ymap), origin);
    // Prelim Y types only expose their children once integrated.
    this.yPoints = this.ymap.get("points") as Y.Array<number>;
  }

  /** False once a peer deleted the element (e.g. erased it mid-stroke). */
  get alive(): boolean {
    return this.elements.get(this.id) === this.ymap;
  }

  get pointCount(): number {
    return this.points.length / 3;
  }

  /** Queues relative points [dx, dy, p, ...]; they are written on flush(). */
  add(dx: number, dy: number, pressure: number): void {
    const t = [round1(dx), round1(dy), round1(pressure)];
    this.points.push(...t);
    this.pending.push(...t);
  }

  flush(): void {
    if (!this.pending.length) return;
    const batch = this.pending;
    this.pending = [];
    if (!this.alive) return;
    this.doc.transact(() => this.yPoints.push(batch), this.origin);
  }

  /** Writes the remaining points, then replaces them with a simplified copy. */
  finish(tolerance: number): void {
    this.pending = [];
    if (!this.alive) return;
    const simplified = simplifyPoints(this.points, tolerance);
    this.doc.transact(() => replacePoints(this.ymap, simplified), this.origin);
  }

  cancel(): void {
    this.pending = [];
    if (!this.alive) return;
    this.doc.transact(() => this.elements.delete(this.id), this.origin);
  }
}

export function addElements(doc: Y.Doc, elements: ElementsMap, list: ElementData[], origin: unknown): void {
  if (!list.length) return;
  doc.transact(() => {
    for (const el of list) elements.set(el.id, elementToYMap(el));
  }, origin);
}

export function deleteElements(doc: Y.Doc, elements: ElementsMap, ids: Iterable<string>, origin: unknown): void {
  doc.transact(() => {
    for (const id of ids) if (elements.has(id)) elements.delete(id);
  }, origin);
}

/** Sets x/y of each element. Moving never touches points or size. */
export function moveElements(
  doc: Y.Doc,
  elements: ElementsMap,
  positions: Iterable<[id: string, x: number, y: number]>,
  origin: unknown,
): void {
  doc.transact(() => {
    for (const [id, x, y] of positions) {
      const m = elements.get(id);
      if (!(m instanceof Y.Map)) continue;
      const rx = round1(x);
      const ry = round1(y);
      if (m.get("x") !== rx) m.set("x", rx);
      if (m.get("y") !== ry) m.set("y", ry);
    }
  }, origin);
}

export function clearElements(doc: Y.Doc, elements: ElementsMap, origin: unknown): void {
  deleteElements(doc, elements, Array.from(elements.keys()), origin);
}
