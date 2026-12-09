// Live cursors over y-protocols awareness.
//
// Fields this board writes on its own awareness state:
//   user      { id, name, color, colorLight }  only if the host hasn't set it
//   wbCursor  { x, y } | null                   world coordinates, ~30 Hz
//   wbTool    string | null                     current tool id

import type { Awareness } from "y-protocols/awareness";
import type { Board } from "../board.js";
import { isValidColor } from "../model/validate.js";
import type { ToolId } from "../prefs.js";

const SEND_INTERVAL = 33;
const STALE_MS = 10_000;

const TOOL_LABELS: Partial<Record<string, string>> = {
  select: "Select",
  hand: "Viewing",
  view: "Viewing",
  pencil: "Pencil",
  highlighter: "Highlighter",
  eraser: "Eraser",
  rect: "Rectangle",
  ellipse: "Ellipse",
  line: "Line",
  arrow: "Arrow",
  text: "Text",
  sticky: "Sticky note",
};

export interface RemoteUser {
  clientId: number;
  name: string;
  color: string;
  tool: string | null;
  cursor: { x: number; y: number } | null;
  /** Cursor moved within the last 10 s. */
  active: boolean;
}

interface AwarenessChange {
  added: number[];
  updated: number[];
  removed: number[];
}

function hashColor(n: number): string {
  const palette = ["#f97316", "#22c55e", "#3b82f6", "#e879f9", "#facc15", "#14b8a6", "#f43f5e", "#a78bfa"];
  return palette[Math.abs(n) % palette.length];
}

function readCursor(v: unknown): { x: number; y: number } | null {
  if (typeof v !== "object" || v === null) return null;
  const { x, y } = v as { x: unknown; y: unknown };
  return typeof x === "number" && typeof y === "number" && Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

export class Presence {
  private readonly lastSeen = new Map<number, number>();
  private readonly lastKey = new Map<number, string>();
  private readonly timer: ReturnType<typeof setInterval>;
  private readonly ownsUser: boolean;
  private lastSent = 0;
  private sendTimer: ReturnType<typeof setTimeout> | null = null;
  private pending: { x: number; y: number } | null = null;
  private visibleCount = 0;

  constructor(
    private readonly board: Board,
    private readonly awareness: Awareness,
  ) {
    const local = awareness.getLocalState();
    // The host's `user` field wins; only fill it in when it's missing.
    this.ownsUser = !!local && !local.user;
    if (this.ownsUser) {
      const u = board.user;
      awareness.setLocalStateField("user", { id: u.id, name: u.name, color: u.color, colorLight: `${u.color}33` });
    }
    awareness.on("change", this.onChange);
    for (const id of awareness.getStates().keys()) this.track(id, Date.now());
    // Re-check staleness so idle cursors disappear without new events.
    this.timer = setInterval(() => {
      if (this.countVisible() !== this.visibleCount) {
        this.board.invalidateOverlay();
        this.board.emit();
      }
    }, 1000);
  }

  private track(id: number, now: number): void {
    if (id === this.awareness.clientID) return;
    const state = this.awareness.getStates().get(id);
    if (!state) {
      this.lastSeen.delete(id);
      this.lastKey.delete(id);
      return;
    }
    const key = JSON.stringify([state.wbCursor ?? null, state.wbTool ?? null]);
    if (this.lastKey.get(id) !== key) {
      this.lastKey.set(id, key);
      this.lastSeen.set(id, now);
    }
  }

  private onChange = ({ added, updated, removed }: AwarenessChange): void => {
    const now = Date.now();
    for (const id of added.concat(updated, removed)) this.track(id, now);
    this.board.invalidateOverlay();
    this.board.emit();
  };

  private countVisible(): number {
    return this.users().filter((u) => u.active && u.cursor).length;
  }

  users(): RemoteUser[] {
    const now = Date.now();
    const out: RemoteUser[] = [];
    this.awareness.getStates().forEach((state, clientId) => {
      if (clientId === this.awareness.clientID || !state) return;
      const user = state.user as { name?: unknown; color?: unknown } | undefined;
      if (!user || typeof user !== "object") return;
      const name = typeof user.name === "string" && user.name.trim() ? user.name.trim().slice(0, 32) : "Anonymous";
      const color = isValidColor(user.color) ? user.color : hashColor(clientId);
      const tool = typeof state.wbTool === "string" ? state.wbTool.slice(0, 32) : null;
      const seen = this.lastSeen.get(clientId) ?? 0;
      out.push({ clientId, name, color, tool, cursor: readCursor(state.wbCursor), active: now - seen < STALE_MS });
    });
    return out;
  }

  /** Throttled to ~30 Hz with a trailing send, so the final position always goes out. */
  setCursor(pos: { x: number; y: number } | null): void {
    this.pending = pos ? { x: Math.round(pos.x * 10) / 10, y: Math.round(pos.y * 10) / 10 } : null;
    if (!pos) {
      if (this.sendTimer) clearTimeout(this.sendTimer);
      this.sendTimer = null;
      this.flush();
      return;
    }
    const wait = SEND_INTERVAL - (performance.now() - this.lastSent);
    if (wait <= 0) this.flush();
    else if (!this.sendTimer) this.sendTimer = setTimeout(() => this.flush(), wait);
  }

  private flush(): void {
    this.sendTimer = null;
    this.lastSent = performance.now();
    const cur = this.awareness.getLocalState()?.wbCursor;
    const next = this.pending;
    if (cur === null && next === null) return;
    this.awareness.setLocalStateField("wbCursor", next);
  }

  setTool(tool: ToolId | "view"): void {
    if (this.awareness.getLocalState()?.wbTool !== tool) this.awareness.setLocalStateField("wbTool", tool);
  }

  /** Draws remote cursors in screen space. */
  draw(ctx: CanvasRenderingContext2D): void {
    const vp = this.board.vp;
    let visible = 0;
    ctx.font = `600 12px ${this.board.theme.fontFamily}`;
    ctx.textBaseline = "middle";
    for (const u of this.users()) {
      if (!u.cursor || !u.active) continue;
      visible++;
      const p = vp.toScreen(u.cursor.x, u.cursor.y);
      if (p.x < -40 || p.y < -40 || p.x > vp.width + 40 || p.y > vp.height + 40) continue;
      ctx.save();
      ctx.translate(Math.round(p.x), Math.round(p.y));
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, 16);
      ctx.lineTo(4.5, 12.2);
      ctx.lineTo(7.4, 18.6);
      ctx.lineTo(10, 17.4);
      ctx.lineTo(7.2, 11.2);
      ctx.lineTo(12.6, 11.2);
      ctx.closePath();
      ctx.fillStyle = u.color;
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = "rgba(0,0,0,0.6)";
      ctx.stroke();
      const label = u.tool && TOOL_LABELS[u.tool] ? `${u.name} · ${TOOL_LABELS[u.tool]}` : u.name;
      const tw = ctx.measureText(label).width;
      ctx.beginPath();
      ctx.roundRect(12, 18, tw + 14, 20, 6);
      ctx.fillStyle = u.color;
      ctx.fill();
      ctx.fillStyle = "#0d0f14";
      ctx.fillText(label, 19, 28.5);
      ctx.restore();
    }
    this.visibleCount = visible;
  }

  destroy(): void {
    clearInterval(this.timer);
    if (this.sendTimer) clearTimeout(this.sendTimer);
    this.awareness.off("change", this.onChange);
    if (this.awareness.getLocalState()) {
      this.awareness.setLocalStateField("wbCursor", null);
      this.awareness.setLocalStateField("wbTool", null);
      if (this.ownsUser) this.awareness.setLocalStateField("user", null);
    }
  }
}
