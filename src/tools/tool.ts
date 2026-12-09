// Tool interface. The board converts DOM pointer events into ToolPointer
// (world coordinates) and routes one gesture at a time to one tool.

export interface PointerSample {
  x: number;
  y: number;
  /** 0..1; 0 when the device reports none. */
  pressure: number;
}

export interface ToolPointer {
  id: number;
  pointerType: string;
  /** Screen position relative to the board (CSS px). */
  sx: number;
  sy: number;
  /** World position. */
  x: number;
  y: number;
  pressure: number;
  shift: boolean;
  alt: boolean;
  mod: boolean;
  button: number;
  buttons: number;
  /** Coalesced samples since the last event (world coords), at least one. */
  samples: PointerSample[];
  time: number;
}

export interface Tool {
  readonly cursor: string;
  down(p: ToolPointer): void;
  move(p: ToolPointer): void;
  up(p: ToolPointer): void;
  /** pointercancel, Escape, read-only switch, destroy: undo any partial work. */
  cancel(): void;
  /** Pointer moving without a gesture (null when it leaves the board). */
  hover?(p: ToolPointer | null): void;
  /** Called once per animation frame while the board is rendering. */
  frame?(): void;
  /** Draws on the overlay canvas; the context is in world coordinates. */
  drawOverlay?(ctx: CanvasRenderingContext2D): void;
  /** Tool was switched away from. */
  deactivate?(): void;
}
