// Text (click to place) and sticky notes (click to drop a note).

import type { Board } from "../board.js";
import { elementToYMap } from "../model/doc.js";
import { newId } from "../model/ids.js";
import { LINE_HEIGHT } from "../model/schema.js";
import { round1 } from "../model/validate.js";
import type { Tool, ToolPointer } from "./tool.js";

const STICKY_SIZE = 200;

export class TextTool implements Tool {
  readonly cursor: string;
  /** The pointerdown only closed an open editor; don't start a new one. */
  private consumed = false;
  private downAt: { sx: number; sy: number } | null = null;

  constructor(
    private readonly board: Board,
    private readonly kind: "text" | "sticky",
  ) {
    this.cursor = kind === "text" ? "text" : "crosshair";
  }

  down(p: ToolPointer): void {
    this.consumed = this.board.textEditor.isOpen;
    if (this.consumed) this.board.textEditor.commit();
    this.downAt = { sx: p.sx, sy: p.sy };
  }

  move(): void {}

  up(p: ToolPointer): void {
    const start = this.downAt;
    this.downAt = null;
    if (this.consumed || !start) return;
    if (Math.hypot(p.sx - start.sx, p.sy - start.sy) > 6) return; // a drag, not a click
    const board = this.board;
    const hit = board.hitTop(p.x, p.y, 4);
    if (hit && hit.data.type === this.kind) {
      board.editText(hit.id);
      return;
    }
    const style = board.prefs.get(this.kind);
    const fontSize = board.prefs.size(this.kind);
    if (this.kind === "text") {
      board.textEditor.open({
        type: "text",
        x: p.x,
        // Put the click at the middle of the first line.
        y: p.y - (fontSize * LINE_HEIGHT) / 2,
        color: style.color,
        fontSize,
      });
      return;
    }
    const elements = board.writableElements();
    const id = newId();
    const x = round1(p.x - STICKY_SIZE / 2);
    const y = round1(p.y - STICKY_SIZE / 2);
    board.beginGesture();
    board.transact(() =>
      elements.set(
        id,
        elementToYMap({
          id,
          type: "sticky",
          x,
          y,
          w: STICKY_SIZE,
          h: STICKY_SIZE,
          text: "",
          fontSize,
          color: style.color,
          size: 2,
          opacity: 1,
          z: board.nextZ(),
          author: board.authorId,
        }),
      ),
    );
    board.textEditor.open({ id, type: "sticky", x, y, color: style.color, fontSize, continueGesture: true });
  }

  cancel(): void {
    this.downAt = null;
  }
}
