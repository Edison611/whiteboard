// PNG and SVG export of the whole board.

import { arrowWings, expandRect, isEmptyRect, type Rect } from "../geometry/geom.js";
import { FILL_OPACITY, LINE_HEIGHT, STICKY_PADDING, STICKY_TEXT_COLOR } from "../model/schema.js";
import { drawElement, outlineBudget, resolveColor, stickyLayout, type Theme } from "./draw.js";
import { outlinePath } from "./outline.js";
import type { CachedElement } from "./store.js";

const PADDING = 32;
const MAX_SIDE = 8192;
const MAX_PIXELS = 48_000_000;

function exportBounds(items: CachedElement[]): Rect {
  let r: Rect = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const it of items) {
    r = {
      minX: Math.min(r.minX, it.bounds.minX),
      minY: Math.min(r.minY, it.bounds.minY),
      maxX: Math.max(r.maxX, it.bounds.maxX),
      maxY: Math.max(r.maxY, it.bounds.maxY),
    };
  }
  if (isEmptyRect(r)) return { minX: 0, minY: 0, maxX: 200, maxY: 150 };
  return expandRect(r, PADDING);
}

export function escapeXml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);
}

/** Drops characters that are not allowed in XML 1.0 at all (escaping can't fix those). */
function xmlText(s: string): string {
  return escapeXml(s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, ""));
}

const n = (v: number): string => String(Math.round(v * 100) / 100);

export function exportSVG(items: CachedElement[], theme: Theme, background = true): string {
  const b = exportBounds(items);
  const w = b.maxX - b.minX;
  const h = b.maxY - b.minY;
  const font = escapeXml(theme.fontFamily);
  const out: string[] = [];
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${n(w)}" height="${n(h)}" viewBox="${n(b.minX)} ${n(b.minY)} ${n(w)} ${n(h)}">`,
  );
  if (background) out.push(`<rect x="${n(b.minX)}" y="${n(b.minY)}" width="${n(w)}" height="${n(h)}" fill="${escapeXml(theme.bg)}"/>`);
  let clipId = 0;
  for (const it of items) {
    const el = it.data;
    const color = escapeXml(resolveColor(el.color, theme));
    const op = n(el.opacity);
    const stroke = `stroke="${color}" stroke-width="${n(el.size)}" stroke-opacity="${op}" stroke-linecap="round" stroke-linejoin="round"`;
    switch (el.type) {
      case "stroke":
      case "highlight": {
        const d = outlinePath(el.points ?? [], el.type, el.size);
        out.push(`<path transform="translate(${n(el.x)} ${n(el.y)})" d="${escapeXml(d)}" fill="${color}" fill-opacity="${op}"/>`);
        break;
      }
      case "rect":
      case "ellipse": {
        const fw = el.w ?? 0;
        const fh = el.h ?? 0;
        const fill = el.fill
          ? `fill="${escapeXml(resolveColor(el.fill, theme))}" fill-opacity="${n(el.opacity * FILL_OPACITY)}"`
          : `fill="none"`;
        if (el.type === "rect") {
          const r = Math.min(6, fw / 4, fh / 4);
          out.push(`<rect x="${n(el.x)}" y="${n(el.y)}" width="${n(fw)}" height="${n(fh)}" rx="${n(r)}" ${fill} ${stroke}/>`);
        } else {
          out.push(`<ellipse cx="${n(el.x + fw / 2)}" cy="${n(el.y + fh / 2)}" rx="${n(fw / 2)}" ry="${n(fh / 2)}" ${fill} ${stroke}/>`);
        }
        break;
      }
      case "line":
      case "arrow": {
        const x2 = el.x + (el.w ?? 0);
        const y2 = el.y + (el.h ?? 0);
        let d = `M${n(el.x)} ${n(el.y)}L${n(x2)} ${n(y2)}`;
        if (el.type === "arrow") {
          const [ax, ay, bx, by] = arrowWings(el.x, el.y, x2, y2, el.size);
          d += `M${n(ax)} ${n(ay)}L${n(x2)} ${n(y2)}L${n(bx)} ${n(by)}`;
        }
        out.push(`<path d="${d}" fill="none" ${stroke}/>`);
        break;
      }
      case "text": {
        const fs = el.fontSize ?? 24;
        const lh = fs * LINE_HEIGHT;
        const lines = (el.text ?? "").split("\n");
        out.push(`<text font-family="${font}" font-size="${n(fs)}" fill="${color}" fill-opacity="${op}" xml:space="preserve">`);
        lines.forEach((line, i) => {
          out.push(`<tspan x="${n(el.x)}" y="${n(el.y + lh * (i + 0.5))}" dominant-baseline="central">${xmlText(line)}</tspan>`);
        });
        out.push(`</text>`);
        break;
      }
      case "sticky": {
        const sw = el.w ?? 0;
        const sh = el.h ?? 0;
        const id = `wb-clip-${clipId++}`;
        const { lines, fontSize } = stickyLayout(el, theme.fontFamily, it);
        const lh = fontSize * LINE_HEIGHT;
        out.push(`<clipPath id="${id}"><rect x="${n(el.x)}" y="${n(el.y)}" width="${n(sw)}" height="${n(sh)}" rx="6"/></clipPath>`);
        out.push(`<g clip-path="url(#${id})" opacity="${op}">`);
        out.push(`<rect x="${n(el.x)}" y="${n(el.y)}" width="${n(sw)}" height="${n(sh)}" rx="6" fill="${escapeXml(el.color)}"/>`);
        out.push(`<text font-family="${font}" font-size="${n(fontSize)}" fill="${STICKY_TEXT_COLOR}" xml:space="preserve">`);
        lines.forEach((line, i) => {
          out.push(
            `<tspan x="${n(el.x + STICKY_PADDING)}" y="${n(el.y + STICKY_PADDING + lh * (i + 0.5))}" dominant-baseline="central">${xmlText(line)}</tspan>`,
          );
        });
        out.push(`</text></g>`);
        break;
      }
    }
  }
  out.push(`</svg>`);
  return out.join("\n");
}

export function exportPNG(
  items: CachedElement[],
  theme: Theme,
  opts: { scale?: number; background?: boolean } = {},
): Promise<Blob> {
  const b = exportBounds(items);
  const w = b.maxX - b.minX;
  const h = b.maxY - b.minY;
  let scale = opts.scale && opts.scale > 0 ? opts.scale : 2;
  scale = Math.min(scale, MAX_SIDE / w, MAX_SIDE / h, Math.sqrt(MAX_PIXELS / (w * h)));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return Promise.reject(new Error("Canvas 2D is not available"));
  if (opts.background !== false) {
    ctx.fillStyle = theme.bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.setTransform(scale, 0, 0, scale, -b.minX * scale, -b.minY * scale);
  outlineBudget.deadline = Infinity;
  for (const it of items) drawElement(ctx, it, theme);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("PNG encoding failed"))), "image/png");
  });
}
