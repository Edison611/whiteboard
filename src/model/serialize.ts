// Board <-> JSON. Format: {"version":1,"elements":[{id,type,x,y,...,"points":[...]}]}

import type * as Y from "yjs";
import { checkYjsInstance, elementToYMap, ensureStructure, getElementsMap, LOAD_ORIGIN, readElement } from "./doc.js";
import { newId } from "./ids.js";
import { DEFAULT_ROOT_KEY, ELEMENT_FIELDS, FORMAT_VERSION, LIMITS, type ElementData } from "./schema.js";
import { compareElements, sanitizeElement } from "./validate.js";

/** Plain object with keys in ELEMENT_FIELDS order, undefined fields omitted. */
export function toOrderedObject(el: ElementData): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of ELEMENT_FIELDS) {
    const v = el[key];
    if (v !== undefined) out[key] = v;
  }
  return out;
}

/** All valid elements of a board, in stacking order. */
export function readAllElements(doc: Y.Doc, rootKey = DEFAULT_ROOT_KEY): ElementData[] {
  const els = getElementsMap(doc, rootKey);
  const list: ElementData[] = [];
  if (!els) return list;
  els.forEach((value, id) => {
    const el = readElement(id, value);
    if (el) list.push(el);
  });
  return list.sort(compareElements);
}

export function boardToJSON(doc: Y.Doc, rootKey = DEFAULT_ROOT_KEY): string {
  checkYjsInstance(doc);
  const elements = readAllElements(doc, rootKey).map(toOrderedObject);
  return JSON.stringify({ version: FORMAT_VERSION, elements });
}

/**
 * Validates untrusted JSON into a list of elements. Never throws; invalid
 * input yields an empty list, invalid elements are dropped, duplicate or
 * missing ids get fresh ones.
 */
export function parseBoardJSON(json: unknown): ElementData[] {
  if (typeof json !== "string" || json.length > LIMITS.maxInputLength || json.trim() === "") return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return [];
  }
  let items: unknown = null;
  if (Array.isArray(parsed)) items = parsed;
  else if (typeof parsed === "object" && parsed !== null && Object.prototype.hasOwnProperty.call(parsed, "elements")) {
    items = (parsed as { elements: unknown }).elements;
  }
  if (!Array.isArray(items)) return [];

  const out: ElementData[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < items.length && out.length < LIMITS.maxElements; i++) {
    const item = items[i];
    let el = sanitizeElement(item);
    if (!el && typeof item === "object" && item !== null && !Array.isArray(item)) {
      // Salvage elements whose only problem is a bad id.
      el = sanitizeElement(item, newId());
    }
    if (!el) continue;
    if (seen.has(el.id)) el.id = newId();
    seen.add(el.id);
    out.push(el);
  }
  return out;
}

/**
 * Replaces the board under `rootKey` with the contents of `json`.
 * An empty string (or any invalid input) yields an empty board.
 */
export function loadBoardJSON(doc: Y.Doc, json: string, rootKey = DEFAULT_ROOT_KEY): void {
  checkYjsInstance(doc);
  const list = parseBoardJSON(json);
  const els = ensureStructure(doc, rootKey);
  doc.transact(() => {
    for (const key of Array.from(els.keys())) els.delete(key);
    for (const el of list) els.set(el.id, elementToYMap(el));
  }, LOAD_ORIGIN);
}
