// Zoom controls (bottom right) and the board menu (top right).

import type { Board } from "../board.js";
import { downloadBlob, h, iconButton } from "./dom.js";
import { icon } from "./icons.js";

export class ZoomControls {
  readonly el: HTMLDivElement;
  private readonly pct: HTMLButtonElement;

  constructor(private readonly board: Board) {
    const signal = board.signal;
    this.el = h("div", "wb-panel wb-zoom", { role: "group", "aria-label": "Zoom" });
    this.pct = h("button", "wb-btn wb-zoom-pct wb-tip-top", { type: "button", "aria-label": "Reset zoom (Shift+0)", "data-tip": "Reset zoom (Shift+0)" });
    this.pct.addEventListener("click", () => board.resetZoom(), { signal });
    this.el.append(
      iconButton("minus", "Zoom out", "top", () => board.zoomBy(1 / 1.25), signal),
      this.pct,
      iconButton("plus", "Zoom in", "top", () => board.zoomBy(1.25), signal),
      h("div", "wb-sep wb-sep-v"),
      iconButton("fit", "Zoom to fit (Shift+1)", "top", () => board.zoomToFit(), signal),
    );
    board.root.append(this.el);
  }

  update(): void {
    this.pct.textContent = `${Math.round(this.board.vp.zoom * 100)}%`;
  }
}

interface MenuItem {
  icon: string;
  label: string;
  hint?: string;
  danger?: boolean;
  editOnly?: boolean;
  /** Keep the menu open after running (inline confirm). */
  keepOpen?: boolean;
  run: () => void;
  enabled?: () => boolean;
}

export class BoardMenu {
  readonly el: HTMLDivElement;
  readonly presence: HTMLDivElement;
  private readonly undoBtn: HTMLButtonElement;
  private readonly redoBtn: HTMLButtonElement;
  private readonly toggle: HTMLButtonElement;
  private readonly dropdown: HTMLDivElement;
  private readonly items: { item: MenuItem; el: HTMLButtonElement }[] = [];
  private confirmRow: HTMLDivElement | null = null;
  private presenceKey = "";

  constructor(private readonly board: Board) {
    const signal = board.signal;
    this.el = h("div", "wb-topright");
    this.presence = h("div", "wb-presence");
    const bar = h("div", "wb-panel wb-menubar");
    this.undoBtn = iconButton("undo", "Undo (Ctrl+Z)", "bottom", () => board.undo(), signal);
    this.redoBtn = iconButton("redo", "Redo (Ctrl+Shift+Z)", "bottom", () => board.redo(), signal);
    this.toggle = iconButton("more", "Board menu", "bottom", () => this.setOpen(this.dropdown.hidden === true), signal);
    this.toggle.setAttribute("aria-haspopup", "menu");
    this.toggle.setAttribute("aria-expanded", "false");
    bar.append(this.undoBtn, this.redoBtn, this.toggle);

    this.dropdown = h("div", "wb-panel wb-dropdown", { role: "menu" });
    this.dropdown.hidden = true;
    const items: (MenuItem | null)[] = [
      { icon: "undo", label: "Undo", hint: "Ctrl+Z", editOnly: true, run: () => board.undo(), enabled: () => board.canUndo() },
      { icon: "redo", label: "Redo", hint: "Ctrl+Shift+Z", editOnly: true, run: () => board.redo(), enabled: () => board.canRedo() },
      null,
      { icon: "fit", label: "Zoom to fit", hint: "Shift+1", run: () => board.zoomToFit() },
      { icon: "download", label: "Export PNG", run: () => void board.exportPNG().then((b) => downloadBlob(b, "whiteboard.png")) },
      {
        icon: "download",
        label: "Export SVG",
        run: () => downloadBlob(new Blob([board.exportSVG()], { type: "image/svg+xml" }), "whiteboard.svg"),
      },
      null,
      { icon: "trash", label: "Clear board…", danger: true, editOnly: true, keepOpen: true, run: () => this.showConfirm(), enabled: () => board.store.size > 0 },
    ];
    for (const item of items) {
      if (!item) {
        this.dropdown.append(h("div", "wb-sep wb-sep-menu", { "data-edit-only": "" }));
        continue;
      }
      const b = h("button", "wb-menu-item" + (item.danger ? " wb-danger" : ""), { type: "button", role: "menuitem" });
      b.innerHTML = `${icon(item.icon)}<span class="wb-menu-label"></span><span class="wb-menu-hint"></span>`;
      b.querySelector(".wb-menu-label")!.textContent = item.label;
      b.querySelector(".wb-menu-hint")!.textContent = item.hint ?? "";
      b.addEventListener(
        "click",
        () => {
          if (!item.keepOpen) this.setOpen(false);
          item.run();
        },
        { signal },
      );
      this.items.push({ item, el: b });
      this.dropdown.append(b);
    }
    this.el.append(this.presence, bar, this.dropdown);
    board.root.append(this.el);

    // Close on outside clicks and Escape.
    document.addEventListener(
      "pointerdown",
      (e) => {
        if (!this.dropdown.hidden && !this.el.contains(e.target as Node)) this.setOpen(false);
      },
      { signal, capture: true },
    );
    this.el.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Escape" && !this.dropdown.hidden) {
          e.preventDefault();
          e.stopPropagation();
          this.setOpen(false);
          this.toggle.focus();
        }
      },
      { signal },
    );
  }

  private setOpen(open: boolean): void {
    this.dropdown.hidden = !open;
    this.toggle.setAttribute("aria-expanded", String(open));
    this.toggle.classList.toggle("wb-active", open);
    if (!open) this.hideConfirm();
    if (open) this.update();
  }

  /** Inline confirmation (never window.confirm). */
  private showConfirm(): void {
    if (this.confirmRow) return;
    const row = h("div", "wb-confirm", { role: "alertdialog", "aria-label": "Clear board?" });
    const text = h("span");
    text.textContent = "Clear the whole board?";
    const yes = h("button", "wb-btn-text wb-danger-solid", { type: "button" });
    yes.textContent = "Clear";
    const no = h("button", "wb-btn-text", { type: "button" });
    no.textContent = "Cancel";
    const signal = this.board.signal;
    yes.addEventListener("click", () => {
      this.board.clear();
      this.setOpen(false);
    }, { signal });
    no.addEventListener("click", () => this.hideConfirm(), { signal });
    row.append(text, yes, no);
    this.dropdown.append(row);
    this.confirmRow = row;
    no.focus();
  }

  private hideConfirm(): void {
    this.confirmRow?.remove();
    this.confirmRow = null;
  }

  private updatePresence(): void {
    const users = this.board.presence?.users() ?? [];
    const key = users.map((u) => `${u.clientId}:${u.name}:${u.color}:${u.tool}`).join("|");
    if (key === this.presenceKey) return;
    this.presenceKey = key;
    const shown = users.slice(0, 4);
    this.presence.replaceChildren(
      ...shown.map((u) => {
        const a = h("span", "wb-avatar wb-tip-bottom");
        a.style.setProperty("--avatar", u.color);
        a.textContent = u.name.trim().slice(0, 1) || "?";
        a.dataset.tip = u.name;
        a.setAttribute("aria-label", u.name);
        return a;
      }),
    );
    if (users.length > shown.length) {
      const more = h("span", "wb-avatar wb-avatar-more wb-tip-bottom");
      more.textContent = `+${users.length - shown.length}`;
      more.dataset.tip = users.slice(4).map((u) => u.name).join(", ");
      this.presence.append(more);
    }
  }

  update(): void {
    this.updatePresence();
    const ro = this.board.readOnly;
    this.undoBtn.hidden = ro;
    this.redoBtn.hidden = ro;
    this.undoBtn.disabled = !this.board.canUndo();
    this.redoBtn.disabled = !this.board.canRedo();
    for (const { item, el } of this.items) {
      el.hidden = !!item.editOnly && ro;
      el.disabled = item.enabled ? !item.enabled() : false;
    }
    for (const sep of this.dropdown.querySelectorAll<HTMLElement>("[data-edit-only]")) sep.hidden = ro;
    if (ro) this.hideConfirm();
  }
}
