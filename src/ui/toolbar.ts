// Left tool palette and the style bar (colors, sizes, fill).

import type { Board } from "../board.js";
import { PALETTE, SIZES, STICKY_PALETTE, type StyledTool, type ToolId } from "../prefs.js";
import { h, iconButton } from "./dom.js";
import { icon } from "./icons.js";

const TOOL_GROUPS: { id: ToolId; label: string; key: string }[][] = [
  [
    { id: "select", label: "Select", key: "V" },
    { id: "hand", label: "Hand", key: "X" },
  ],
  [
    { id: "pencil", label: "Pencil", key: "P" },
    { id: "highlighter", label: "Highlighter", key: "H" },
    { id: "eraser", label: "Eraser", key: "E" },
  ],
  [
    { id: "rect", label: "Rectangle", key: "R" },
    { id: "ellipse", label: "Ellipse", key: "O" },
    { id: "line", label: "Line", key: "L" },
    { id: "arrow", label: "Arrow", key: "A" },
  ],
  [
    { id: "text", label: "Text", key: "T" },
    { id: "sticky", label: "Sticky note", key: "S" },
  ],
];

export class Toolbar {
  readonly el: HTMLDivElement;
  private readonly buttons = new Map<ToolId, HTMLButtonElement>();
  private readonly badge: HTMLDivElement;

  constructor(private readonly board: Board) {
    const signal = board.signal;
    this.el = h("div", "wb-panel wb-toolbar", { role: "toolbar", "aria-label": "Tools", "aria-orientation": "vertical" });
    TOOL_GROUPS.forEach((group, i) => {
      if (i > 0) this.el.append(h("div", "wb-sep"));
      for (const t of group) {
        const b = iconButton(t.id, `${t.label} (${t.key})`, "right", () => board.setTool(t.id), signal);
        b.setAttribute("aria-pressed", "false");
        this.buttons.set(t.id, b);
        this.el.append(b);
      }
    });
    this.badge = h("div", "wb-panel wb-readonly-badge");
    this.badge.innerHTML = `${icon("eye")}<span>View only</span>`;
    board.root.append(this.el, this.badge);
  }

  update(): void {
    const ro = this.board.readOnly;
    this.el.hidden = ro;
    this.badge.hidden = !ro;
    for (const [id, b] of this.buttons) {
      const active = id === this.board.tool;
      b.classList.toggle("wb-active", active);
      b.setAttribute("aria-pressed", String(active));
    }
  }
}

export class StyleBar {
  readonly el: HTMLDivElement;
  private readonly colors: HTMLDivElement;
  private readonly sizes: HTMLDivElement;
  private readonly fillBtn: HTMLButtonElement;
  private readonly custom: HTMLInputElement;
  private readonly customWrap: HTMLLabelElement;
  private readonly colorSep: HTMLDivElement;
  private readonly fillSep: HTMLDivElement;
  private renderedFor = "";

  constructor(private readonly board: Board) {
    const signal = board.signal;
    this.el = h("div", "wb-panel wb-stylebar", { role: "toolbar", "aria-label": "Style" });
    this.colors = h("div", "wb-row");
    this.customWrap = h("label", "wb-swatch wb-swatch-custom wb-tip-bottom", { "data-tip": "Custom color" });
    this.custom = h("input", "", { type: "color", "aria-label": "Custom color" });
    this.customWrap.append(this.custom);
    this.custom.addEventListener("change", () => board.applyStyle({ color: this.custom.value }), { signal });
    this.colorSep = h("div", "wb-sep wb-sep-v");
    this.sizes = h("div", "wb-row");
    this.fillSep = h("div", "wb-sep wb-sep-v");
    this.fillBtn = iconButton("fill", "Fill shape", "bottom", () => {
      const s = board.currentStyle();
      if (s) board.applyStyle({ fill: !s.fill });
    }, signal);
    this.el.append(this.colors, this.colorSep, this.sizes, this.fillSep, this.fillBtn);
    board.root.append(this.el);
  }

  private build(target: StyledTool): void {
    const signal = this.board.signal;
    const palette = target === "sticky" ? STICKY_PALETTE : PALETTE;
    this.colors.replaceChildren();
    for (const c of palette) {
      const b = h("button", "wb-swatch wb-tip-bottom", { type: "button", "aria-label": `Color ${c}`, "data-tip": c, "data-color": c });
      b.style.setProperty("--swatch", c);
      b.addEventListener("click", () => this.board.applyStyle({ color: c }), { signal });
      this.colors.append(b);
    }
    this.colors.append(this.customWrap);
    this.sizes.replaceChildren();
    const sizes = SIZES[target];
    const label = target === "text" || target === "sticky" ? "Font size" : target === "eraser" ? "Eraser size" : "Stroke width";
    sizes.forEach((v, i) => {
      const b = h("button", "wb-size wb-tip-bottom", { type: "button", "aria-label": `${label} ${v}`, "data-tip": `${label} ${v}` });
      const dot = h("span", "wb-size-dot");
      const px = target === "text" || target === "sticky" ? 4 + i * 3 : Math.min(16, 3 + i * 3.5);
      dot.style.width = dot.style.height = `${px}px`;
      b.append(dot);
      b.addEventListener("click", () => this.board.applyStyle({ sizeIndex: i }), { signal });
      this.sizes.append(b);
    });
  }

  update(): void {
    const target = this.board.styleTarget();
    const style = this.board.currentStyle();
    if (!target || !style) {
      this.el.hidden = true;
      return;
    }
    this.el.hidden = false;
    if (this.renderedFor !== target) {
      this.build(target);
      this.renderedFor = target;
    }
    const eraser = target === "eraser";
    this.colors.hidden = eraser;
    this.colorSep.hidden = eraser;
    const fillable = target === "rect" || target === "ellipse";
    this.fillBtn.hidden = !fillable;
    this.fillSep.hidden = !fillable;
    this.fillBtn.classList.toggle("wb-active", style.fill);
    this.fillBtn.setAttribute("aria-pressed", String(style.fill));
    let matched = false;
    for (const b of this.colors.querySelectorAll<HTMLButtonElement>("button[data-color]")) {
      const on = b.dataset.color!.toLowerCase() === style.color.toLowerCase();
      matched ||= on;
      b.classList.toggle("wb-active", on);
    }
    this.customWrap.classList.toggle("wb-active", !matched);
    if (/^#[0-9a-f]{6}$/i.test(style.color)) this.custom.value = style.color;
    this.customWrap.style.setProperty("--swatch", matched ? "transparent" : style.color);
    this.sizes.querySelectorAll("button").forEach((b, i) => b.classList.toggle("wb-active", i === style.sizeIndex));
  }
}
