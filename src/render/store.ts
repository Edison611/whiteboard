// Render-side cache of validated elements: bounds, stacking order and lazily
// built Path2D outlines. Updated incrementally from Yjs events.

import { elementBounds, EMPTY_RECT, unionRect, type Rect } from "../geometry/geom.js";
import type { ElementData } from "../model/schema.js";
import { compareElements } from "../model/validate.js";

export interface CachedElement {
  id: string;
  data: ElementData;
  bounds: Rect;
  /** 0 = highlights (always under everything else), 1 = the rest. */
  layer: number;
  /** Stroke outline, built on first draw and dropped when points change. */
  path?: Path2D;
  pathD?: string;
  /** Text layout cache (sticky wrapping / shrink-to-fit). */
  layout?: { key: string; lines: string[]; fontSize: number };
}

function sameGeometry(a: ElementData, b: ElementData): boolean {
  if (a.type !== b.type || a.size !== b.size) return false;
  const pa = a.points;
  const pb = b.points;
  if (pa === pb) return true;
  if (!pa || !pb || pa.length !== pb.length) return false;
  for (let i = 0; i < pa.length; i++) if (pa[i] !== pb[i]) return false;
  return true;
}

export class ElementStore {
  readonly items = new Map<string, CachedElement>();
  private order: CachedElement[] | null = null;

  clear(): void {
    this.items.clear();
    this.order = null;
  }

  get(id: string): CachedElement | undefined {
    return this.items.get(id);
  }

  get size(): number {
    return this.items.size;
  }

  /** Inserts, updates (data) or removes (null) an element. */
  set(id: string, data: ElementData | null): void {
    const prev = this.items.get(id);
    if (!data) {
      if (prev) {
        this.items.delete(id);
        this.order = null;
      }
      return;
    }
    const layer = data.type === "highlight" ? 0 : 1;
    if (!prev) {
      this.items.set(id, { id, data, bounds: elementBounds(data), layer });
      this.order = null;
      return;
    }
    if (prev.data.z !== data.z || prev.layer !== layer) this.order = null;
    if (!sameGeometry(prev.data, data)) {
      prev.path = undefined;
      prev.pathD = undefined;
    }
    prev.data = data;
    prev.layer = layer;
    prev.bounds = elementBounds(data);
  }

  /** Back-to-front render order. */
  sorted(): CachedElement[] {
    if (!this.order) {
      this.order = Array.from(this.items.values()).sort(
        (a, b) => a.layer - b.layer || compareElements(a.data, b.data),
      );
    }
    return this.order;
  }

  maxZ(): string | null {
    let max: string | null = null;
    for (const it of this.items.values()) if (max === null || it.data.z > max) max = it.data.z;
    return max;
  }

  minZ(): string | null {
    let min: string | null = null;
    for (const it of this.items.values()) if (min === null || it.data.z < min) min = it.data.z;
    return min;
  }

  contentBounds(ids?: Iterable<string>): Rect {
    let r = EMPTY_RECT;
    if (ids) {
      for (const id of ids) {
        const it = this.items.get(id);
        if (it) r = unionRect(r, it.bounds);
      }
    } else {
      for (const it of this.items.values()) r = unionRect(r, it.bounds);
    }
    return r;
  }
}
