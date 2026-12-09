// Tiny DOM helpers for the UI.

import { icon } from "./icons.js";

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  attrs: Record<string, string> = {},
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

export type TipSide = "right" | "left" | "top" | "bottom";

/** Icon button with tooltip text (also used as its accessible name). */
export function iconButton(name: string, tip: string, side: TipSide, onClick: () => void, signal: AbortSignal): HTMLButtonElement {
  const b = h("button", `wb-btn wb-tip-${side}`, { type: "button", "aria-label": tip, "data-tip": tip });
  b.innerHTML = icon(name);
  b.addEventListener("click", onClick, { signal });
  return b;
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
