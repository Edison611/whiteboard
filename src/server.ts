// Node-safe entry point: no DOM, no canvas. Used by codeshare's server to load
// and save `.board` files. Importable from plain Node 22+.

export { boardToJSON, loadBoardJSON, parseBoardJSON } from "./model/serialize.js";
export { ensureStructure, checkYjsInstance } from "./model/doc.js";
export { FORMAT_VERSION, DEFAULT_ROOT_KEY, LIMITS } from "./model/schema.js";
export type { ElementData, ElementType } from "./model/schema.js";

export const BOARD_EXTENSION = ".board";

/** True for paths ending in ".board" (case-insensitive), with either slash style. */
export function isBoardFile(path: string): boolean {
  if (typeof path !== "string") return false;
  const name = path.split(/[\\/]/).pop() ?? "";
  return name.length > BOARD_EXTENSION.length && name.toLowerCase().endsWith(BOARD_EXTENSION);
}
