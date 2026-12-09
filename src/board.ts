// The whiteboard controller: binds a Y.Doc, owns the viewport, routes input
// to tools, and schedules rendering. It never opens a network connection.

import * as Y from "yjs";
import type { Awareness } from "y-protocols/awareness";
import { expandRect, isEmptyRect } from "./geometry/geom.js";
import { checkYjsInstance, ensureStructure, getElementsMap, getRoot, readElement, type ElementsMap } from "./model/doc.js";
import { clearElements, createUndoManager } from "./model/ops.js";
import { DEFAULT_ROOT_KEY } from "./model/schema.js";
import { generateKeyBetween } from "./model/zindex.js";
import { Prefs, isStyledTool, type ToolId } from "./prefs.js";
import type { Theme } from "./render/draw.js";
import { Renderer } from "./render/renderer.js";
import { ElementStore } from "./render/store.js";
import { Viewport } from "./render/viewport.js";
import { EraserTool } from "./tools/eraser.js";
import { PanTool } from "./tools/pan.js";
import { PencilTool } from "./tools/pencil.js";
import type { PointerSample, Tool, ToolPointer } from "./tools/tool.js";

export interface WhiteboardUser {
  id: string | number;
  name: string;
  color: string;
}

export interface BoardOptions {
  doc: Y.Doc;
  awareness?: Awareness;
  user: WhiteboardUser;
  readOnly?: boolean;
  rootKey?: string;
  theme?: "dark" | "light";
}

const THEME_FALLBACK = {
  bg: "#0d0f14",
  panel: "#171a22",
  border: "#252a36",
  text: "#e6e8ee",
  textDim: "#8b92a5",
  accent: "#7c5cff",
  fontFamily: '"Inter", "Segoe UI", system-ui, sans-serif',
};

const DRAW_TOOLS = new Set<ToolId>(["pencil", "highlighter", "eraser", "rect", "ellipse", "line", "arrow", "text", "sticky"]);

export class Board {
  readonly root: HTMLDivElement;
  readonly doc: Y.Doc;
  readonly awareness: Awareness | null;
  readonly user: WhiteboardUser;
  readonly rootKey: string;
  /** Unique per mount: the only origin this board's UndoManager tracks. */
  readonly origin: object = { source: "codeshare-whiteboard" };
  readonly vp = new Viewport();
  readonly store = new ElementStore();
  readonly prefs = new Prefs();
  /** Elements drawn elsewhere (the live local stroke on the overlay). */
  readonly hidden = new Set<string>();
  /** Elements shown faded (eraser preview). */
  readonly faded = new Set<string>();
  readonly selection = new Set<string>();
  readonly renderer: Renderer;

  theme!: Theme;
  readOnly: boolean;
  tool: ToolId;
  editingId: string | null = null;
  elements: ElementsMap | null = null;
  undoManager: Y.UndoManager | null = null;

  private readonly yroot: Y.Map<unknown>;
  private readonly tools: Partial<Record<ToolId, Tool>>;
  private readonly panTool: PanTool;
  private readonly ac = new AbortController();
  private readonly resizeObserver: ResizeObserver;
  private readonly listeners = new Set<() => void>();
  private gesture: { pointerId: number; tool: Tool; pointerType: string } | null = null;
  private gestureUndoDepth = -1;
  private touches = new Map<number, { sx: number; sy: number }>();
  private pinch: { dist: number; cx: number; cy: number; zoom: number; panX: number; panY: number } | null = null;
  private penActiveUntil = 0;
  private spaceDown = false;
  private altDown = false;
  private sceneDirty = true;
  private overlayDirty = true;
  private raf = 0;
  private destroyed = false;
  private hoverPointer: ToolPointer | null = null;
  private userMovedViewport = false;
  private autoFitUntil = 0;

  constructor(container: HTMLElement, opts: BoardOptions) {
    this.doc = opts.doc;
    checkYjsInstance(this.doc);
    this.awareness = opts.awareness ?? null;
    this.user = opts.user;
    this.rootKey = opts.rootKey ?? DEFAULT_ROOT_KEY;
    this.readOnly = !!opts.readOnly;
    this.tool = this.readOnly ? "hand" : this.prefs.tool;

    this.root = document.createElement("div");
    this.root.className = "wb-root" + (opts.theme === "light" ? " wb-light" : "");
    this.root.tabIndex = 0;
    this.root.setAttribute("role", "application");
    this.root.setAttribute("aria-label", "Whiteboard");
    container.append(this.root);
    this.renderer = new Renderer(this.root);
    this.readTheme();

    this.panTool = new PanTool(this);
    this.tools = {
      hand: this.panTool,
      pencil: new PencilTool(this, "pencil"),
      highlighter: new PencilTool(this, "highlighter"),
      eraser: new EraserTool(this),
    };
    if (!this.tools[this.tool]) this.tool = "pencil";

    this.yroot = getRoot(this.doc, this.rootKey);
    this.yroot.observe(this.onRootChange);
    this.bindElements();
    this.autoFitUntil = performance.now() + 3000;

    this.resizeObserver = new ResizeObserver(() => this.onResize());
    this.resizeObserver.observe(this.root);
    this.attachInput();
    this.onResize();
    this.updateCursor();
  }

  // ---------------------------------------------------------------- doc binding

  private onRootChange = (e: Y.YMapEvent<unknown>): void => {
    if (e.keysChanged.has("elements")) this.bindElements();
  };

  /** (Re)binds to root.elements if present. Safe to call repeatedly. */
  private bindElements(): void {
    const els = getElementsMap(this.doc, this.rootKey);
    if (els === this.elements) return;
    if (this.elements) this.elements.unobserveDeep(this.onElementsChange);
    this.undoManager?.destroy();
    this.undoManager = null;
    this.elements = els;
    this.store.clear();
    if (els) {
      els.forEach((value, id) => this.store.set(id, readElement(id, value)));
      els.observeDeep(this.onElementsChange);
      this.undoManager = createUndoManager(els, this.origin);
      const emit = () => this.emit();
      this.undoManager.on("stack-item-added", emit);
      this.undoManager.on("stack-item-popped", emit);
      this.undoManager.on("stack-cleared", emit);
    }
    this.pruneSelection();
    this.invalidateScene();
    this.emit();
    if (this.store.size && !this.userMovedViewport) this.zoomToFit(false);
  }

  private onElementsChange = (events: Y.YEvent<any>[], txn: Y.Transaction): void => {
    const els = this.elements;
    if (!els) return;
    const ids = new Set<string>();
    for (const ev of events) {
      if (ev.target === els) {
        for (const k of (ev as Y.YMapEvent<unknown>).keysChanged) ids.add(k);
      } else {
        const key = ev.path[0];
        if (typeof key === "string") ids.add(key);
      }
    }
    let visibleChange = false;
    let added = false;
    for (const id of ids) {
      const had = this.store.get(id) !== undefined;
      this.store.set(id, readElement(id, els.get(id)));
      if (!had && this.store.get(id)) added = true;
      if (!this.hidden.has(id)) visibleChange = true;
    }
    if (visibleChange) this.invalidateScene();
    this.pruneSelection();
    if (added && !txn.local && !this.userMovedViewport && performance.now() < this.autoFitUntil) {
      // First content arriving shortly after mount (host sent doc-state late).
      this.zoomToFit(false);
    }
  };

  /** The elements map, created on first write (never on mount, so read-only peers never write). */
  writableElements(): ElementsMap {
    if (!this.elements) {
      ensureStructure(this.doc, this.rootKey);
      this.bindElements();
    }
    return this.elements!;
  }

  transact(fn: () => void): void {
    this.doc.transact(fn, this.origin);
  }

  /** Opens a fresh undo step. Call before the first write of a gesture. */
  beginGesture(): void {
    this.undoManager?.stopCapturing();
    this.gestureUndoDepth = this.undoManager?.undoStack.length ?? -1;
  }

  /** Closes the undo step. `discard` drops it (cancelled gestures leave no no-op step). */
  endGesture(discard = false): void {
    const um = this.undoManager;
    if (um) {
      um.stopCapturing();
      if (discard && this.gestureUndoDepth >= 0 && um.undoStack.length > this.gestureUndoDepth) {
        um.undoStack.pop();
        this.emit();
      }
    }
    this.gestureUndoDepth = -1;
  }

  /** Runs one discrete, undoable action as its own undo step. */
  commit(fn: () => void): void {
    this.writableElements();
    this.undoManager?.stopCapturing();
    this.transact(fn);
    this.undoManager?.stopCapturing();
  }

  /** z key above everything currently on the board. */
  nextZ(): string {
    return generateKeyBetween(this.store.maxZ(), null);
  }

  get authorId(): string {
    return String(this.user.id);
  }

  private pruneSelection(): void {
    let changed = false;
    for (const id of this.selection) {
      if (!this.store.get(id)) {
        this.selection.delete(id);
        changed = true;
      }
    }
    if (changed) {
      this.invalidateOverlay();
      this.emit();
    }
  }

  // ---------------------------------------------------------------- rendering

  invalidateScene(): void {
    this.sceneDirty = true;
    this.overlayDirty = true;
    this.requestFrame();
  }

  invalidateOverlay(): void {
    this.overlayDirty = true;
    this.requestFrame();
  }

  requestFrame(): void {
    if (!this.raf && !this.destroyed) this.raf = requestAnimationFrame(this.onFrame);
  }

  private onFrame = (): void => {
    this.raf = 0;
    if (this.destroyed) return;
    this.gesture?.tool.frame?.();
    if (this.renderer.resize(this.vp.width, this.vp.height)) this.sceneDirty = this.overlayDirty = true;
    if (this.sceneDirty) {
      this.sceneDirty = false;
      this.renderer.drawScene(this);
    }
    if (this.overlayDirty) {
      this.overlayDirty = false;
      this.renderer.drawOverlay(this);
    }
  };

  drawWorldOverlay(ctx: CanvasRenderingContext2D): void {
    const active = this.gesture?.tool ?? this.currentTool();
    active.drawOverlay?.(ctx);
  }

  drawScreenOverlay(_ctx: CanvasRenderingContext2D): void {
    // remote cursors (added with presence)
  }

  private readTheme(): void {
    const cs = getComputedStyle(this.root);
    const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
    const light = this.root.classList.contains("wb-light");
    this.theme = {
      light,
      bg: v("--wb-bg", THEME_FALLBACK.bg),
      panel: v("--wb-bg-panel", THEME_FALLBACK.panel),
      border: v("--wb-border", THEME_FALLBACK.border),
      text: v("--wb-text", THEME_FALLBACK.text),
      textDim: v("--wb-text-dim", THEME_FALLBACK.textDim),
      accent: v("--wb-accent", THEME_FALLBACK.accent),
      grid: v("--wb-grid", light ? "rgba(0,0,0,0.16)" : "rgba(255,255,255,0.11)"),
      fontFamily: v("--wb-sans", THEME_FALLBACK.fontFamily),
    };
  }

  private onResize(): void {
    const r = this.root.getBoundingClientRect();
    const firstLayout = this.vp.width === 0 && r.width > 0;
    this.vp.width = r.width;
    this.vp.height = r.height;
    if (firstLayout && this.store.size && !this.userMovedViewport) this.zoomToFit(false);
    this.invalidateScene();
  }

  // ---------------------------------------------------------------- viewport

  panTo(panX: number, panY: number): void {
    this.vp.panX = panX;
    this.vp.panY = panY;
    this.viewportChanged();
  }

  zoomAt(sx: number, sy: number, zoom: number): void {
    this.vp.zoomAt(sx, sy, zoom);
    this.viewportChanged();
  }

  zoomBy(factor: number): void {
    this.zoomAt(this.vp.width / 2, this.vp.height / 2, this.vp.zoom * factor);
  }

  resetZoom(): void {
    this.zoomAt(this.vp.width / 2, this.vp.height / 2, 1);
  }

  zoomToFit(byUser = true): void {
    if (!this.vp.width) return;
    const r = this.store.contentBounds();
    if (isEmptyRect(r)) {
      this.vp.zoom = 1;
      this.vp.panX = this.vp.width / 2;
      this.vp.panY = this.vp.height / 2;
    } else {
      this.vp.fit(expandRect(r, 0), 48, 1);
    }
    this.viewportChanged(byUser);
  }

  private viewportChanged(byUser = true): void {
    if (byUser) this.userMovedViewport = true;
    this.invalidateScene();
    this.emit();
  }

  // ---------------------------------------------------------------- tools & state

  currentTool(): Tool {
    if (this.readOnly) return this.panTool;
    if (this.spaceDown) return this.panTool;
    // Hold Alt to erase with the pencil or highlighter.
    if (this.altDown && (this.tool === "pencil" || this.tool === "highlighter") && this.tools.eraser) return this.tools.eraser;
    return this.tools[this.tool] ?? this.panTool;
  }

  setTool(tool: ToolId): void {
    if (this.readOnly && tool !== "hand") return;
    if (!this.tools[tool]) return;
    if (this.tool === tool) return;
    this.cancelGesture();
    this.tools[this.tool]?.deactivate?.();
    this.tool = tool;
    this.prefs.setTool(tool);
    this.updateCursor();
    this.invalidateOverlay();
    this.emit();
  }

  setReadOnly(readOnly: boolean): void {
    if (this.readOnly === readOnly) return;
    this.cancelGesture();
    this.readOnly = readOnly;
    if (readOnly) {
      this.selection.clear();
      this.tool = "hand";
    } else {
      this.tool = this.tools[this.prefs.tool] && this.prefs.tool !== "hand" ? this.prefs.tool : "pencil";
    }
    this.root.classList.toggle("wb-readonly", readOnly);
    this.updateCursor();
    this.invalidateScene();
    this.emit();
  }

  setCursor(cursor: string): void {
    this.renderer.overlay.style.cursor = cursor;
  }

  updateCursor(): void {
    this.setCursor(this.currentTool().cursor);
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(): void {
    for (const fn of this.listeners) fn();
  }

  isDrawingTool(t: ToolId): boolean {
    return DRAW_TOOLS.has(t) && isStyledTool(t);
  }

  // ---------------------------------------------------------------- actions

  undo(): void {
    if (this.readOnly || !this.undoManager) return;
    this.cancelGesture();
    this.undoManager.undo();
  }

  redo(): void {
    if (this.readOnly || !this.undoManager) return;
    this.cancelGesture();
    this.undoManager.redo();
  }

  /** Deletes everything, as one undoable step. */
  clear(): void {
    if (this.readOnly || !this.elements || this.elements.size === 0) return;
    this.cancelGesture();
    const els = this.elements;
    this.commit(() => clearElements(this.doc, els, this.origin));
    this.selection.clear();
    this.emit();
  }

  canUndo(): boolean {
    return !this.readOnly && !!this.undoManager && this.undoManager.undoStack.length > 0;
  }

  canRedo(): boolean {
    return !this.readOnly && !!this.undoManager && this.undoManager.redoStack.length > 0;
  }

  // ---------------------------------------------------------------- input

  private attachInput(): void {
    const signal = this.ac.signal;
    const target = this.renderer.overlay;
    target.addEventListener("pointerdown", this.onPointerDown, { signal });
    target.addEventListener("pointermove", this.onPointerMove, { signal });
    target.addEventListener("pointerup", this.onPointerUp, { signal });
    target.addEventListener("pointercancel", this.onPointerCancel, { signal });
    target.addEventListener("pointerleave", this.onPointerLeave, { signal });
    target.addEventListener("lostpointercapture", this.onLostCapture, { signal });
    target.addEventListener("contextmenu", (e) => e.preventDefault(), { signal });
    target.addEventListener("wheel", this.onWheel, { signal, passive: false });
    this.root.addEventListener("keydown", this.onKeyDown, { signal });
    this.root.addEventListener("keyup", this.onKeyUp, { signal });
    this.root.addEventListener("blur", this.onBlur, { signal });
  }

  private localPoint(e: { clientX: number; clientY: number }): { sx: number; sy: number } {
    const r = this.renderer.overlay.getBoundingClientRect();
    return { sx: e.clientX - r.left, sy: e.clientY - r.top };
  }

  private toToolPointer(e: PointerEvent, coalesce: boolean): ToolPointer {
    const r = this.renderer.overlay.getBoundingClientRect();
    const sx = e.clientX - r.left;
    const sy = e.clientY - r.top;
    const w = this.vp.toWorld(sx, sy);
    const samples: PointerSample[] = [];
    const list = coalesce && typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [];
    for (const c of list.length ? list : [e]) {
      const cw = this.vp.toWorld(c.clientX - r.left, c.clientY - r.top);
      samples.push({ x: cw.x, y: cw.y, pressure: c.pressure });
    }
    return {
      id: e.pointerId,
      pointerType: e.pointerType,
      sx,
      sy,
      x: w.x,
      y: w.y,
      pressure: e.pressure,
      shift: e.shiftKey,
      alt: e.altKey,
      mod: e.ctrlKey || e.metaKey,
      button: e.button,
      buttons: e.buttons,
      samples,
      time: e.timeStamp,
    };
  }

  /** Picks the tool for a new gesture (pan overrides, pen eraser, Alt-eraser). */
  private toolForGesture(e: PointerEvent): Tool | null {
    if (e.button === 1) return this.panTool;
    if (e.button === 2) return null;
    if (this.readOnly || this.spaceDown) return this.panTool;
    const eraser = this.tools.eraser;
    if (eraser) {
      if (e.pointerType === "pen" && (e.buttons & 32) !== 0) return eraser;
      if (e.altKey && (this.tool === "pencil" || this.tool === "highlighter")) return eraser;
    }
    return this.currentTool();
  }

  private onPointerDown = (e: PointerEvent): void => {
    if (this.destroyed) return;
    this.root.focus({ preventScroll: true });
    if (e.pointerType === "pen") this.penActiveUntil = e.timeStamp + 1000;
    if (e.pointerType === "touch") {
      // Palm rejection: ignore touch while a pen is in use.
      if (this.gesture?.pointerType === "pen" || e.timeStamp < this.penActiveUntil) return;
      const p = this.localPoint(e);
      this.touches.set(e.pointerId, p);
      if (this.touches.size === 2) {
        // Second finger: abandon the one-finger gesture and pinch/pan instead.
        this.cancelGesture();
        this.startPinch();
        return;
      }
      if (this.touches.size > 2 || this.pinch) return;
    }
    if (this.gesture) return;
    const tool = this.toolForGesture(e);
    if (!tool) return;
    if (tool !== this.panTool) this.userMovedViewport = true;
    e.preventDefault();
    this.renderer.overlay.setPointerCapture(e.pointerId);
    this.gesture = { pointerId: e.pointerId, tool, pointerType: e.pointerType };
    tool.down(this.toToolPointer(e, false));
    this.invalidateOverlay();
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (this.destroyed) return;
    if (e.pointerType === "pen") this.penActiveUntil = e.timeStamp + 1000;
    if (e.pointerType === "touch" && this.touches.has(e.pointerId)) {
      this.touches.set(e.pointerId, this.localPoint(e));
      if (this.pinch) {
        this.updatePinch();
        return;
      }
    }
    const g = this.gesture;
    if (g && g.pointerId === e.pointerId) {
      g.tool.move(this.toToolPointer(e, true));
      return;
    }
    if (!g && e.pointerType !== "touch") {
      const p = this.toToolPointer(e, false);
      this.hoverPointer = p;
      this.currentTool().hover?.(p);
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    this.touches.delete(e.pointerId);
    if (this.pinch && this.touches.size < 2) this.pinch = null;
    const g = this.gesture;
    if (!g || g.pointerId !== e.pointerId) return;
    this.gesture = null;
    g.tool.up(this.toToolPointer(e, false));
    if (this.renderer.overlay.hasPointerCapture(e.pointerId)) this.renderer.overlay.releasePointerCapture(e.pointerId);
    this.updateCursor();
    this.invalidateOverlay();
  };

  private onPointerCancel = (e: PointerEvent): void => {
    this.touches.delete(e.pointerId);
    if (this.pinch && this.touches.size < 2) this.pinch = null;
    if (this.gesture?.pointerId === e.pointerId) this.cancelGesture();
  };

  private onLostCapture = (e: PointerEvent): void => {
    // Capture lost without pointerup (e.g. element hidden): end the gesture cleanly.
    if (this.gesture?.pointerId === e.pointerId) {
      const g = this.gesture;
      this.gesture = null;
      g.tool.up(this.toToolPointer(e, false));
      this.updateCursor();
      this.invalidateOverlay();
    }
  };

  private onPointerLeave = (): void => {
    if (this.gesture) return;
    this.hoverPointer = null;
    this.currentTool().hover?.(null);
    this.invalidateOverlay();
  };

  /** Cancels the in-progress gesture, if any. */
  cancelGesture(): void {
    const g = this.gesture;
    if (!g) return;
    this.gesture = null;
    g.tool.cancel();
    if (this.renderer.overlay.hasPointerCapture(g.pointerId)) this.renderer.overlay.releasePointerCapture(g.pointerId);
    this.updateCursor();
    this.invalidateOverlay();
  }

  private startPinch(): void {
    const [a, b] = Array.from(this.touches.values());
    this.pinch = {
      dist: Math.max(1, Math.hypot(b.sx - a.sx, b.sy - a.sy)),
      cx: (a.sx + b.sx) / 2,
      cy: (a.sy + b.sy) / 2,
      zoom: this.vp.zoom,
      panX: this.vp.panX,
      panY: this.vp.panY,
    };
  }

  private updatePinch(): void {
    const p = this.pinch;
    if (!p || this.touches.size < 2) return;
    const [a, b] = Array.from(this.touches.values());
    const dist = Math.max(1, Math.hypot(b.sx - a.sx, b.sy - a.sy));
    const cx = (a.sx + b.sx) / 2;
    const cy = (a.sy + b.sy) / 2;
    // World point under the initial center follows the fingers' center.
    const wx = (p.cx - p.panX) / p.zoom;
    const wy = (p.cy - p.panY) / p.zoom;
    const zoom = Math.min(8, Math.max(0.1, (p.zoom * dist) / p.dist));
    this.vp.zoom = zoom;
    this.vp.panX = cx - wx * zoom;
    this.vp.panY = cy - wy * zoom;
    this.viewportChanged();
  }

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const { sx, sy } = this.localPoint(e);
    let dx = e.deltaX;
    let dy = e.deltaY;
    if (e.deltaMode === 1) {
      dx *= 16;
      dy *= 16;
    } else if (e.deltaMode === 2) {
      dx *= this.vp.width;
      dy *= this.vp.height;
    }
    if (e.ctrlKey || e.metaKey) {
      const d = Math.max(-50, Math.min(50, dy));
      this.zoomAt(sx, sy, this.vp.zoom * Math.exp(-d * 0.008));
    } else if (e.shiftKey && dx === 0) {
      this.panTo(this.vp.panX - dy, this.vp.panY);
    } else {
      this.panTo(this.vp.panX - dx, this.vp.panY - dy);
    }
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.destroyed || isTextInput(e.target)) return;
    if (this.handleKey(e)) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  /** Returns true if the key was handled (only then is preventDefault called). */
  private handleKey(e: KeyboardEvent): boolean {
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;

    if (key === " " && !mod) {
      if (!this.spaceDown && !this.gesture) {
        this.spaceDown = true;
        this.updateCursor();
      }
      return true;
    }
    if (key === "Alt") {
      this.altDown = true;
      this.refreshHover();
      return this.tool === "pencil" || this.tool === "highlighter";
    }
    if (mod && !e.altKey) {
      if (key === "z") {
        if (this.readOnly) return false;
        if (e.shiftKey) this.redo();
        else this.undo();
        return true;
      }
      if (key === "y" && !e.shiftKey) {
        if (this.readOnly) return false;
        this.redo();
        return true;
      }
      return false;
    }
    if (e.altKey) return false;

    if (e.shiftKey && e.code === "Digit1") {
      this.zoomToFit();
      return true;
    }
    if (e.shiftKey && e.code === "Digit0") {
      this.resetZoom();
      return true;
    }
    if (key === "Escape") {
      if (this.gesture) {
        this.cancelGesture();
        return true;
      }
      return false;
    }
    if (e.shiftKey) return false;
    const toolKeys: Record<string, ToolId> = {
      v: "select",
      x: "hand",
      p: "pencil",
      h: "highlighter",
      e: "eraser",
      r: "rect",
      o: "ellipse",
      l: "line",
      a: "arrow",
      t: "text",
      s: "sticky",
    };
    const t = toolKeys[key];
    if (t && Object.prototype.hasOwnProperty.call(toolKeys, key)) {
      if (this.readOnly && t !== "hand") return false;
      if (!this.tools[t]) return false;
      this.setTool(t);
      return true;
    }
    return false;
  }

  private onKeyUp = (e: KeyboardEvent): void => {
    if (e.key === " ") {
      this.spaceDown = false;
      this.updateCursor();
      if (!isTextInput(e.target)) e.preventDefault();
    } else if (e.key === "Alt") {
      this.altDown = false;
      this.refreshHover();
      // Stop Windows from focusing the browser menu bar after Alt-erasing.
      if (this.tool === "pencil" || this.tool === "highlighter") e.preventDefault();
    }
  };

  private onBlur = (): void => {
    this.spaceDown = false;
    this.altDown = false;
    this.updateCursor();
  };

  get isAltDown(): boolean {
    return this.altDown;
  }

  private refreshHover(): void {
    this.updateCursor();
    if (this.hoverPointer) this.currentTool().hover?.(this.hoverPointer);
    this.invalidateOverlay();
  }

  // ---------------------------------------------------------------- lifecycle

  focus(): void {
    this.root.focus({ preventScroll: true });
  }

  destroy(): void {
    if (this.destroyed) return;
    this.cancelGesture();
    this.destroyed = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.ac.abort();
    this.resizeObserver.disconnect();
    this.yroot.unobserve(this.onRootChange);
    this.elements?.unobserveDeep(this.onElementsChange);
    this.undoManager?.destroy();
    this.undoManager = null;
    this.elements = null;
    this.listeners.clear();
    this.store.clear();
    this.root.remove();
  }
}

export function isTextInput(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return t.isContentEditable || t.tagName === "TEXTAREA" || (t.tagName === "INPUT" && (t as HTMLInputElement).type !== "button");
}
