// Absolutely positioned <textarea> over the canvas for editing text and
// sticky notes. Text is written to the doc on every input so peers see typing
// live; the whole editing session is one undo step.

import type * as Y from "yjs";
import type { Board } from "../board.js";
import { elementToYMap, setFields } from "../model/doc.js";
import { newId } from "../model/ids.js";
import { LIMITS, LINE_HEIGHT, STICKY_PADDING, STICKY_TEXT_COLOR } from "../model/schema.js";
import { round1 } from "../model/validate.js";
import { measureTextBox, resolveColor, stickyLayout } from "../render/draw.js";

export interface TextEditTarget {
  /** Existing element id; omit to create a new text element on first input. */
  id?: string;
  type: "text" | "sticky";
  x: number;
  y: number;
  color: string;
  fontSize: number;
  /** The element was just created in the current undo step: keep editing in it. */
  continueGesture?: boolean;
}

export class TextEditor {
  readonly el: HTMLTextAreaElement;
  private target: TextEditTarget | null = null;
  private id = "";
  private ymap: Y.Map<unknown> | null = null;
  private committing = false;

  constructor(private readonly board: Board) {
    const ta = document.createElement("textarea");
    ta.className = "wb-text-editor";
    ta.spellcheck = false;
    ta.setAttribute("aria-label", "Text");
    ta.maxLength = LIMITS.maxTextLength;
    this.el = ta;
    const signal = board.signal;
    ta.addEventListener("input", () => this.onInput(), { signal });
    ta.addEventListener("blur", () => this.commit(), { signal });
    ta.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) {
          e.preventDefault();
          e.stopPropagation();
          this.commit();
          board.focus();
        }
      },
      { signal },
    );
    ta.addEventListener("pointerdown", (e) => e.stopPropagation(), { signal });
  }

  get isOpen(): boolean {
    return this.target !== null;
  }

  get editingId(): string | null {
    return this.target ? this.id : null;
  }

  open(target: TextEditTarget): void {
    if (this.target) this.commit();
    const board = this.board;
    this.target = { ...target };
    this.id = target.id ?? newId();
    this.ymap = null;
    if (!target.continueGesture) board.beginGesture();
    if (target.id) {
      const m = board.elements?.get(target.id);
      if (!m) {
        this.target = null;
        return;
      }
      this.ymap = m;
      const item = board.store.get(target.id);
      this.el.value = item?.data.text ?? "";
    } else {
      this.el.value = "";
    }
    this.el.classList.toggle("wb-sticky-editor", target.type === "sticky");
    board.root.append(this.el);
    board.setEditing(this.id);
    this.layout();
    this.el.focus({ preventScroll: true });
    const len = this.el.value.length;
    this.el.setSelectionRange(len, len);
  }

  private onInput(): void {
    const t = this.target;
    if (!t) return;
    const board = this.board;
    const text = this.el.value.replace(/\r\n?/g, "\n");
    if (!this.ymap) {
      if (text.trim() === "") return;
      const elements = board.writableElements();
      const box = measureTextBox(text, t.fontSize, board.theme.fontFamily);
      const m = elementToYMap({
        id: this.id,
        type: "text",
        x: round1(t.x),
        y: round1(t.y),
        w: box.w,
        h: box.h,
        text,
        fontSize: t.fontSize,
        color: t.color,
        size: 2,
        opacity: 1,
        z: board.nextZ(),
        author: board.authorId,
      });
      board.transact(() => elements.set(this.id, m));
      this.ymap = m;
    } else {
      const m = this.ymap;
      if (board.elements?.get(this.id) !== m) return;
      if (t.type === "text") {
        const box = measureTextBox(text, t.fontSize, board.theme.fontFamily);
        board.transact(() => setFields(m, { text, w: box.w, h: box.h }));
      } else {
        board.transact(() => setFields(m, { text }));
      }
    }
    this.layout();
  }

  /** Positions and sizes the textarea over the element (call after viewport changes). */
  layout(): void {
    const t = this.target;
    if (!t) return;
    const board = this.board;
    const vp = board.vp;
    const s = this.el.style;
    const item = board.store.get(this.id);
    if (t.type === "sticky") {
      const el = item?.data;
      if (!el) return;
      const { fontSize } = stickyLayout({ ...el, text: this.el.value }, board.theme.fontFamily);
      const p = vp.toScreen(el.x + STICKY_PADDING, el.y + STICKY_PADDING);
      s.left = `${p.x}px`;
      s.top = `${p.y}px`;
      s.width = `${Math.max(1, ((el.w ?? 0) - STICKY_PADDING * 2) * vp.zoom)}px`;
      s.height = `${Math.max(1, ((el.h ?? 0) - STICKY_PADDING * 2) * vp.zoom)}px`;
      s.fontSize = `${fontSize * vp.zoom}px`;
      s.color = STICKY_TEXT_COLOR;
    } else {
      const x = item?.data.x ?? t.x;
      const y = item?.data.y ?? t.y;
      const p = vp.toScreen(x, y);
      const box = measureTextBox(this.el.value || " ", t.fontSize, board.theme.fontFamily);
      s.left = `${p.x}px`;
      s.top = `${p.y}px`;
      s.width = `${(box.w + t.fontSize) * vp.zoom}px`;
      s.height = `${box.h * vp.zoom}px`;
      s.fontSize = `${t.fontSize * vp.zoom}px`;
      s.color = resolveColor(t.color, board.theme);
    }
    s.lineHeight = String(LINE_HEIGHT);
    s.fontFamily = board.theme.fontFamily;
  }

  /** Finishes editing. Empty text elements are removed. */
  commit(): void {
    const t = this.target;
    if (!t || this.committing) return;
    this.committing = true;
    const board = this.board;
    const m = this.ymap;
    if (m && t.type === "text" && this.el.value.trim() === "" && board.elements?.get(this.id) === m) {
      board.transact(() => board.elements!.delete(this.id));
    }
    board.endGesture(!m);
    this.close();
    this.committing = false;
  }

  /** Closes without further writes (e.g. the element was deleted by a peer). */
  close(): void {
    this.target = null;
    this.ymap = null;
    this.el.remove();
    this.board.setEditing(null);
  }
}
