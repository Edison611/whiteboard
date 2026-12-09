import { describe, expect, it } from "vitest";
import { escapeXml, exportSVG } from "../src/render/export.js";
import { ElementStore } from "../src/render/store.js";
import type { Theme } from "../src/render/draw.js";
import type { ElementData } from "../src/model/schema.js";

const theme: Theme = {
  light: false,
  bg: "#0d0f14",
  panel: "#171a22",
  border: "#252a36",
  text: "#e6e8ee",
  textDim: "#8b92a5",
  accent: "#7c5cff",
  grid: "rgba(255,255,255,.1)",
  fontFamily: '"Inter", sans-serif',
};

function svgFor(list: ElementData[]): string {
  const store = new ElementStore();
  for (const el of list) store.set(el.id, el);
  return exportSVG(store.sorted(), theme);
}

describe("SVG export", () => {
  it("escapes markup characters", () => {
    expect(escapeXml(`<a href="x">&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&apos;&lt;/a&gt;");
  });

  it("escapes text content and the font family, and drops invalid XML characters", () => {
    const svg = svgFor([
      {
        id: "t",
        type: "text",
        x: 0,
        y: 0,
        w: 100,
        h: 30,
        text: '</tspan><script>alert("x")</script>\u0001 & more',
        fontSize: 24,
        color: "#e6e8ee",
        size: 2,
        opacity: 1,
        z: "a0",
      },
    ]);
    expect(svg).not.toContain("<script");
    expect(svg).toContain("&lt;/tspan&gt;&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; more");
    expect(svg).toContain('font-family="&quot;Inter&quot;, sans-serif"');
    expect(svg).not.toContain("\u0001");
  });

  it("renders every non-text element type", () => {
    const base = { color: "#7c5cff", size: 2, opacity: 1 };
    const svg = svgFor([
      { ...base, id: "s", type: "stroke", x: 0, y: 0, points: [0, 0, 0.5, 10, 10, 0.5, 20, 5, 0.5], z: "a0" },
      { ...base, id: "h", type: "highlight", x: 0, y: 0, points: [0, 0, 0.5, 30, 0, 0.5], z: "a1", opacity: 0.35 },
      { ...base, id: "r", type: "rect", x: 0, y: 0, w: 50, h: 40, fill: "#7c5cff", z: "a2" },
      { ...base, id: "e", type: "ellipse", x: 60, y: 0, w: 50, h: 40, z: "a3" },
      { ...base, id: "l", type: "line", x: 0, y: 50, w: 50, h: 0, z: "a4" },
      { ...base, id: "a", type: "arrow", x: 0, y: 60, w: 50, h: 0, z: "a5" },
    ]);
    expect(svg.match(/<path /g)?.length).toBe(4); // stroke, highlight, line, arrow
    expect(svg).toContain("<rect x=\"0\" y=\"0\" width=\"50\" height=\"40\"");
    expect(svg).toContain("<ellipse ");
    expect(svg).toContain('fill-opacity="0.3"');
  });

  it("exports an empty board as a small valid document", () => {
    const svg = svgFor([]);
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg.trim().endsWith("</svg>")).toBe(true);
  });
});
