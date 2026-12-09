// Hand tool; also used for Space+drag, middle mouse and read-only boards.

import type { Board } from "../board.js";
import type { Tool, ToolPointer } from "./tool.js";

export class PanTool implements Tool {
  readonly cursor = "grab";
  private start: { sx: number; sy: number; panX: number; panY: number } | null = null;

  constructor(private readonly board: Board) {}

  down(p: ToolPointer): void {
    this.start = { sx: p.sx, sy: p.sy, panX: this.board.vp.panX, panY: this.board.vp.panY };
    this.board.setCursor("grabbing");
  }

  move(p: ToolPointer): void {
    const s = this.start;
    if (!s) return;
    this.board.panTo(s.panX + p.sx - s.sx, s.panY + p.sy - s.sy);
  }

  up(): void {
    this.start = null;
    this.board.updateCursor();
  }

  cancel(): void {
    this.up();
  }
}
