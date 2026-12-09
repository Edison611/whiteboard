// Per-tool style (color, size, fill), remembered in localStorage.

import { isValidColor } from "./model/validate.js";

export type ToolId =
  | "select"
  | "hand"
  | "pencil"
  | "highlighter"
  | "eraser"
  | "rect"
  | "ellipse"
  | "line"
  | "arrow"
  | "text"
  | "sticky";

export type StyledTool = Exclude<ToolId, "select" | "hand">;

export const PALETTE = ["#e6e8ee", "#8b92a5", "#f43f5e", "#f97316", "#facc15", "#22c55e", "#3b82f6", "#7c5cff"];
export const STICKY_PALETTE = ["#fde68a", "#fed7aa", "#fecaca", "#fbcfe8", "#ddd6fe", "#bfdbfe", "#bbf7d0", "#e5e7eb"];

/** Size presets per tool: stroke width, font size, or eraser radius in screen px. */
export const SIZES: Record<StyledTool, number[]> = {
  pencil: [2, 4, 8, 14],
  highlighter: [12, 20, 30, 44],
  eraser: [6, 12, 20, 32],
  rect: [1, 2, 4, 8],
  ellipse: [1, 2, 4, 8],
  line: [1, 2, 4, 8],
  arrow: [1, 2, 4, 8],
  text: [16, 24, 36, 56],
  sticky: [14, 18, 24, 32],
};

export interface ToolStyle {
  color: string;
  sizeIndex: number;
  fill: boolean;
}

const DEFAULTS: Record<StyledTool, ToolStyle> = {
  pencil: { color: PALETTE[0], sizeIndex: 1, fill: false },
  highlighter: { color: "#facc15", sizeIndex: 1, fill: false },
  eraser: { color: PALETTE[0], sizeIndex: 1, fill: false },
  rect: { color: PALETTE[7], sizeIndex: 1, fill: false },
  ellipse: { color: PALETTE[6], sizeIndex: 1, fill: false },
  line: { color: PALETTE[0], sizeIndex: 1, fill: false },
  arrow: { color: PALETTE[0], sizeIndex: 1, fill: false },
  text: { color: PALETTE[0], sizeIndex: 1, fill: false },
  sticky: { color: STICKY_PALETTE[0], sizeIndex: 1, fill: false },
};

export const STYLED_TOOLS = Object.keys(DEFAULTS) as StyledTool[];

export function isStyledTool(t: ToolId): t is StyledTool {
  return t !== "select" && t !== "hand";
}

const STORAGE_KEY = "codeshare-whiteboard:prefs:v1";

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // e.g. disabled cookies, sandboxed iframes
  }
}

export class Prefs {
  private styles: Record<StyledTool, ToolStyle>;
  tool: ToolId = "pencil";

  constructor() {
    this.styles = structuredClone(DEFAULTS);
    try {
      const raw = storage()?.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== "object" || parsed === null) return;
      const p = parsed as { styles?: Record<string, Partial<ToolStyle>>; tool?: string };
      for (const t of STYLED_TOOLS) {
        const s = p.styles && Object.prototype.hasOwnProperty.call(p.styles, t) ? p.styles[t] : undefined;
        if (!s || typeof s !== "object") continue;
        if (isValidColor(s.color)) this.styles[t].color = s.color;
        if (Number.isInteger(s.sizeIndex) && s.sizeIndex! >= 0 && s.sizeIndex! < SIZES[t].length) this.styles[t].sizeIndex = s.sizeIndex!;
        if (typeof s.fill === "boolean") this.styles[t].fill = s.fill;
      }
      const tools: string[] = ["select", "hand", ...STYLED_TOOLS];
      if (typeof p.tool === "string" && tools.includes(p.tool) && p.tool !== "eraser") this.tool = p.tool as ToolId;
    } catch {
      // corrupt prefs: keep defaults
    }
  }

  get(tool: StyledTool): ToolStyle {
    return this.styles[tool];
  }

  size(tool: StyledTool): number {
    return SIZES[tool][this.styles[tool].sizeIndex];
  }

  set(tool: StyledTool, patch: Partial<ToolStyle>): void {
    Object.assign(this.styles[tool], patch);
    this.save();
  }

  setTool(tool: ToolId): void {
    this.tool = tool;
    this.save();
  }

  private save(): void {
    try {
      storage()?.setItem(STORAGE_KEY, JSON.stringify({ styles: this.styles, tool: this.tool }));
    } catch {
      // quota or disabled storage: preferences are best-effort
    }
  }
}
