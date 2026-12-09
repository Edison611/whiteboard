// Yjs access layer. Everything that touches Y types lives here so the rest of
// the code works with plain ElementData.

import * as Y from "yjs";
import { DEFAULT_ROOT_KEY, ELEMENT_FIELDS, FORMAT_VERSION, type ElementData } from "./schema.js";
import { sanitizeElement } from "./validate.js";

export type ElementsMap = Y.Map<Y.Map<unknown>>;

/** Origin for structural writes and bulk loads. Never tracked by undo. */
export const LOAD_ORIGIN = "codeshare-whiteboard:load";

let warnedDuplicateYjs = false;

/**
 * Warns (once) when `doc` comes from a different copy of Yjs than this package
 * imports. Mixing copies breaks sync silently, so this is worth the noise.
 */
export function checkYjsInstance(doc: unknown): boolean {
  if (doc instanceof Y.Doc) return true;
  if (!warnedDuplicateYjs) {
    warnedDuplicateYjs = true;
    console.warn(
      "[codeshare-whiteboard] The Y.Doc passed in was not created by the same Yjs module this " +
        "package imports. Two copies of Yjs are loaded; sync will break. Make sure `yjs` " +
        "resolves to a single copy (see INTEGRATION.md).",
    );
  }
  return false;
}

export function getRoot(doc: Y.Doc, rootKey = DEFAULT_ROOT_KEY): Y.Map<unknown> {
  return doc.getMap<unknown>(rootKey);
}

/** The elements map if it exists. Never writes. */
export function getElementsMap(doc: Y.Doc, rootKey = DEFAULT_ROOT_KEY): ElementsMap | null {
  const els = getRoot(doc, rootKey).get("elements");
  return els instanceof Y.Map ? (els as ElementsMap) : null;
}

/** FNV-1a, so each rootKey gets its own deterministic template client id. */
function templateClientId(rootKey: string): number {
  let h = 0x811c9dc5;
  const s = "codeshare-whiteboard:" + rootKey;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) || 1;
}

/**
 * Makes sure root.elements and root.meta exist and returns the elements map.
 *
 * Two peers that each `root.set("elements", new Y.Map())` concurrently conflict:
 * one map wins and everything written into the other disappears. To avoid that,
 * the structure is created in a scratch doc with a fixed client id and merged
 * in, so every peer (and the server) produces byte-identical structs that Yjs
 * deduplicates instead of treating as a conflict.
 */
export function ensureStructure(doc: Y.Doc, rootKey = DEFAULT_ROOT_KEY): ElementsMap {
  const root = getRoot(doc, rootKey);
  if (root.get("elements") === undefined && root.get("meta") === undefined) {
    const template = new Y.Doc({ gc: false });
    template.clientID = templateClientId(rootKey);
    const troot = template.getMap<unknown>(rootKey);
    template.transact(() => {
      troot.set("elements", new Y.Map());
      const meta = new Y.Map<unknown>();
      troot.set("meta", meta);
      meta.set("version", FORMAT_VERSION);
    });
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(template), LOAD_ORIGIN);
    template.destroy();
  }
  // Fallback for docs whose structure was damaged or built some other way.
  if (!(root.get("elements") instanceof Y.Map) || !(root.get("meta") instanceof Y.Map)) {
    doc.transact(() => {
      if (!(root.get("elements") instanceof Y.Map)) root.set("elements", new Y.Map());
      if (!(root.get("meta") instanceof Y.Map)) {
        const meta = new Y.Map<unknown>();
        root.set("meta", meta);
        meta.set("version", FORMAT_VERSION);
      }
    }, LOAD_ORIGIN);
  }
  return root.get("elements") as ElementsMap;
}

/** Builds a Y.Map for a validated element. Points become a Y.Array. */
export function elementToYMap(el: ElementData): Y.Map<unknown> {
  const m = new Y.Map<unknown>();
  for (const key of ELEMENT_FIELDS) {
    if (key === "id") continue;
    const v = el[key];
    if (v === undefined) continue;
    if (key === "points") {
      const arr = new Y.Array<number>();
      arr.push(v as number[]);
      m.set("points", arr);
    } else {
      m.set(key, v);
    }
  }
  return m;
}

/** Reads and validates one element. Returns null for anything malformed. */
export function readElement(id: string, value: unknown): ElementData | null {
  if (!(value instanceof Y.Map)) return null;
  const raw: Record<string, unknown> = Object.create(null);
  for (const key of ELEMENT_FIELDS) {
    if (key === "id") continue;
    const v = value.get(key);
    if (v === undefined) continue;
    raw[key] = key === "points" ? (v instanceof Y.Array ? v.toArray() : v) : v;
  }
  return sanitizeElement(raw, id);
}

/** Overwrites the points array of a stroke element in place. */
export function replacePoints(m: Y.Map<unknown>, points: number[]): void {
  const arr = m.get("points");
  if (arr instanceof Y.Array) {
    arr.delete(0, arr.length);
    arr.push(points);
  } else {
    const fresh = new Y.Array<number>();
    fresh.push(points);
    m.set("points", fresh);
  }
}

/** Sets plain fields on an element, skipping unchanged values. */
export function setFields(m: Y.Map<unknown>, fields: Partial<Omit<ElementData, "id" | "points">>): void {
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined) {
      if (m.has(k)) m.delete(k);
    } else if (m.get(k) !== v) {
      m.set(k, v);
    }
  }
}
