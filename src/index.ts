// Public browser API.

import type * as Y from "yjs";
import type { Awareness } from "y-protocols/awareness";
import { Board, type WhiteboardUser } from "./board.js";

export type { WhiteboardUser } from "./board.js";
export type { ElementData, ElementType } from "./model/schema.js";
export { BOARD_EXTENSION, boardToJSON, loadBoardJSON, isBoardFile } from "./server.js";

export interface WhiteboardOptions {
  doc: Y.Doc;
  /** Enables live cursors and "who's drawing". */
  awareness?: Awareness;
  user: WhiteboardUser;
  /** codeshare "read" role: pan, zoom and watch only. */
  readOnly?: boolean;
  /** Default "whiteboard"; all data lives under doc.getMap(rootKey). */
  rootKey?: string;
  /** Default "dark". */
  theme?: "dark" | "light";
}

export interface WhiteboardHandle {
  setReadOnly(readOnly: boolean): void;
  undo(): void;
  redo(): void;
  zoomToFit(): void;
  exportPNG(opts?: { scale?: number; background?: boolean }): Promise<Blob>;
  exportSVG(): string;
  /** Undoable. */
  clear(): void;
  focus(): void;
  /** Removes listeners and DOM, and clears this board's awareness fields. */
  destroy(): void;
}

export function mountWhiteboard(container: HTMLElement, opts: WhiteboardOptions): WhiteboardHandle {
  const board = new Board(container, opts);
  return {
    setReadOnly: (readOnly) => board.setReadOnly(readOnly),
    undo: () => board.undo(),
    redo: () => board.redo(),
    zoomToFit: () => board.zoomToFit(),
    exportPNG: () => Promise.reject(new Error("not implemented")),
    exportSVG: () => "",
    clear: () => board.clear(),
    focus: () => board.focus(),
    destroy: () => board.destroy(),
  };
}
