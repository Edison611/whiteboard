import { describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { BOARD_EXTENSION, boardToJSON, isBoardFile, loadBoardJSON, parseBoardJSON } from "../src/server.js";
import { getElementsMap, readElement } from "../src/model/doc.js";
import { readAllElements } from "../src/model/serialize.js";
import { LIMITS, type ElementData } from "../src/model/schema.js";

const sample: ElementData[] = [
  { id: "s1", type: "stroke", x: 10, y: 20, points: [0, 0, 0.5, 3.2, 4.1, 0.6, 8, 9.9, 0.7], color: "#e6e8ee", size: 4, opacity: 1, z: "a0", author: "u1" },
  { id: "h1", type: "highlight", x: -5, y: 5, points: [0, 0, 0.5, 40, 0, 0.5], color: "#facc15", size: 20, opacity: 0.35, z: "a1", author: "u1" },
  { id: "r1", type: "rect", x: 0, y: 0, w: 100, h: 50, color: "#7c5cff", size: 2, opacity: 1, fill: "#7c5cff", z: "a2", author: "u2" },
  { id: "e1", type: "ellipse", x: 200, y: 10, w: 80, h: 80, color: "#22c55e", size: 2, opacity: 1, z: "a3", author: "u2" },
  { id: "l1", type: "line", x: 5, y: 5, w: -50, h: 30, color: "#f43f5e", size: 3, opacity: 1, z: "a4", author: "u2" },
  { id: "a1", type: "arrow", x: 0, y: 100, w: 120, h: 0, color: "#3b82f6", size: 2, opacity: 0.8, z: "a5", author: 7 as unknown as string },
  { id: "t1", type: "text", x: 30, y: 300, w: 120, h: 30, text: "Hello <b>&\"world\"</b>\nline 2", fontSize: 24, color: "#e6e8ee", size: 2, opacity: 1, z: "a6", author: "u1" },
  { id: "k1", type: "sticky", x: 400, y: 300, w: 200, h: 200, text: "todo: ship it", fontSize: 18, color: "#fde68a", size: 2, opacity: 1, z: "a7", author: "u1" },
];

function docFrom(json: string): Y.Doc {
  const doc = new Y.Doc();
  loadBoardJSON(doc, json);
  return doc;
}

describe("boardToJSON / loadBoardJSON", () => {
  it("round-trips every element type", () => {
    const json = JSON.stringify({ version: 1, elements: sample });
    const doc = docFrom(json);
    const out = JSON.parse(boardToJSON(doc));
    expect(out.version).toBe(1);
    expect(out.elements).toHaveLength(sample.length);
    const byId = new Map(out.elements.map((e: ElementData) => [e.id, e]));
    for (const el of sample) {
      const expected = { ...el, author: el.author === undefined ? undefined : String(el.author) };
      expect(byId.get(el.id)).toEqual(JSON.parse(JSON.stringify(expected)));
    }
    // Loading the output again is a fixed point.
    expect(boardToJSON(docFrom(boardToJSON(doc)))).toBe(boardToJSON(doc));
  });

  it("stores points as a Y.Array and the rest as plain fields", () => {
    const doc = docFrom(JSON.stringify({ version: 1, elements: sample }));
    const els = getElementsMap(doc)!;
    const stroke = els.get("s1")!;
    expect(stroke.get("points")).toBeInstanceOf(Y.Array);
    expect(stroke.get("x")).toBe(10);
    expect(doc.getMap("whiteboard").get("meta")).toBeInstanceOf(Y.Map);
    expect((doc.getMap("whiteboard").get("meta") as Y.Map<unknown>).get("version")).toBe(1);
  });

  it("writes keys in a stable order and sorts by z", () => {
    const shuffled = [...sample].reverse();
    const json = boardToJSON(docFrom(JSON.stringify({ version: 1, elements: shuffled })));
    const ids = JSON.parse(json).elements.map((e: ElementData) => e.id);
    expect(ids).toEqual(sample.map((e) => e.id));
    expect(json.startsWith('{"version":1,"elements":[{"id":"s1","type":"stroke","x":10,"y":20,"points"')).toBe(true);
  });

  it("empty string gives an empty board with structure", () => {
    const doc = docFrom("");
    expect(boardToJSON(doc)).toBe('{"version":1,"elements":[]}');
    expect(getElementsMap(doc)).toBeInstanceOf(Y.Map);
  });

  it("replaces existing content", () => {
    const doc = docFrom(JSON.stringify({ version: 1, elements: sample }));
    loadBoardJSON(doc, JSON.stringify({ version: 1, elements: [sample[2]] }));
    expect(readAllElements(doc).map((e) => e.id)).toEqual(["r1"]);
  });

  it("honours rootKey", () => {
    const doc = new Y.Doc();
    loadBoardJSON(doc, JSON.stringify({ version: 1, elements: sample }), "other");
    expect(JSON.parse(boardToJSON(doc)).elements).toHaveLength(0);
    expect(JSON.parse(boardToJSON(doc, "other")).elements).toHaveLength(sample.length);
  });
});

describe("loadBoardJSON with hostile input", () => {
  const garbage: unknown[] = [
    "not json",
    "{",
    "null",
    "42",
    '"str"',
    "[]",
    "[1,2,3]",
    '{"elements":"nope"}',
    '{"elements":{"0":{}}}',
    '{"elements":[null,1,"x",[],true]}',
    '{"version":1,"elements":[{"type":"bogus","x":0,"y":0}]}',
    '{"version":1,"elements":[{"type":"stroke","x":"0","y":0,"points":[0,0,0.5]}]}',
    '{"version":1,"elements":[{"type":"stroke","x":0,"y":0,"points":"0,0,0.5"}]}',
    '{"version":1,"elements":[{"type":"stroke","x":0,"y":0,"points":[0,"a",0.5]}]}',
    '{"version":1,"elements":[{"type":"rect","x":0,"y":0}]}',
    '{"version":1,"elements":[{"type":"text","x":0,"y":0,"text":"   "}]}',
    '{"version":1,"elements":[{"type":"text","x":0,"y":0,"text":{"toString":1}}]}',
  ];

  it.each(garbage)("ignores %s without throwing", (input) => {
    const doc = new Y.Doc();
    expect(() => loadBoardJSON(doc, input as string)).not.toThrow();
    expect(JSON.parse(boardToJSON(doc)).elements).toEqual([]);
  });

  it("survives non-string input", () => {
    for (const v of [undefined, null, 5, {}, []]) {
      const doc = new Y.Doc();
      expect(() => loadBoardJSON(doc, v as unknown as string)).not.toThrow();
      expect(boardToJSON(doc)).toBe('{"version":1,"elements":[]}');
    }
  });

  it("ignores prototype-pollution keys", () => {
    const json =
      '{"__proto__":{"polluted":1},"version":1,"elements":[' +
      '{"__proto__":{"type":"rect","polluted":1},"id":"__proto__","type":"rect","x":1,"y":2,"w":3,"h":4,"constructor":{"prototype":{"polluted":1}}},' +
      '{"id":"constructor","type":"line","x":0,"y":0,"w":1,"h":1}]}';
    const doc = new Y.Doc();
    loadBoardJSON(doc, json);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
    const els = readAllElements(doc);
    expect(els).toHaveLength(2);
    for (const el of els) {
      expect(["__proto__", "constructor", "prototype"]).not.toContain(el.id);
      expect(Object.keys(el)).not.toContain("polluted");
    }
  });

  it("clamps numbers and caps points per stroke", () => {
    const points: number[] = [];
    for (let i = 0; i < LIMITS.maxPointsPerStroke + 500; i++) points.push(i, 1e12, 7);
    const json = JSON.stringify({
      version: 1,
      elements: [
        { id: "big", type: "stroke", x: 1e300, y: -1e300, points, size: 1e9, opacity: -4, color: "red" },
        { id: "nan", type: "rect", x: 0, y: 0, w: -10, h: 20, size: 0, fontSize: 1e9 },
      ],
    });
    const doc = new Y.Doc();
    loadBoardJSON(doc, json);
    const big = readElement("big", getElementsMap(doc)!.get("big"))!;
    expect(big.points!.length).toBe(LIMITS.maxPointsPerStroke * 3);
    expect(big.x).toBe(LIMITS.coord);
    expect(big.y).toBe(-LIMITS.coord);
    expect(big.points![1]).toBe(LIMITS.coord);
    expect(big.points![2]).toBe(1);
    expect(big.size).toBe(LIMITS.maxSize);
    expect(big.opacity).toBe(LIMITS.minOpacity);
    expect(big.color).toBe("#e6e8ee");
    const rect = readElement("nan", getElementsMap(doc)!.get("nan"))!;
    expect(rect.x).toBe(-10);
    expect(rect.w).toBe(10);
    expect(rect.size).toBe(LIMITS.minSize);
  });

  it("caps element count, dedupes ids, and refuses oversized input", () => {
    const many = Array.from({ length: LIMITS.maxElements + 10 }, (_, i) => ({
      id: i < 5 ? "dup" : `e${i}`,
      type: "line",
      x: i,
      y: 0,
      w: 1,
      h: 1,
    }));
    const list = parseBoardJSON(JSON.stringify({ version: 1, elements: many }));
    expect(list).toHaveLength(LIMITS.maxElements);
    expect(new Set(list.map((e) => e.id)).size).toBe(list.length);

    const huge = '{"elements":[' + " ".repeat(LIMITS.maxInputLength) + "]}";
    expect(parseBoardJSON(huge)).toEqual([]);
  });

  it("assigns fresh ids to elements with invalid ids", () => {
    const list = parseBoardJSON('{"elements":[{"id":"bad id!","type":"line","x":0,"y":0,"w":1,"h":1},{"type":"line","x":0,"y":0,"w":1,"h":1}]}');
    expect(list).toHaveLength(2);
    for (const el of list) expect(el.id).toMatch(/^[A-Za-z0-9]{16}$/);
  });

  it("drops junk written straight into the Y.Doc", () => {
    const doc = docFrom(JSON.stringify({ version: 1, elements: sample }));
    const els = getElementsMap(doc)! as unknown as Y.Map<unknown>;
    els.set("junk1", "a string");
    const m = new Y.Map<unknown>();
    m.set("type", "stroke");
    m.set("x", 0);
    m.set("y", 0);
    m.set("points", new Y.Text("nope"));
    els.set("junk2", m);
    expect(JSON.parse(boardToJSON(doc)).elements).toHaveLength(sample.length);
  });
});

describe("Yjs instance check", () => {
  it("warns once for a doc from another Yjs copy", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fake = { getMap: () => new Y.Doc().getMap("x"), transact: (f: () => void) => f() };
    try {
      boardToJSON(fake as unknown as Y.Doc);
    } catch {
      // the fake doc may not support everything; only the warning matters
    }
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain("same Yjs");
    warn.mockRestore();
  });
});

describe("isBoardFile", () => {
  it("matches .board paths", () => {
    expect(BOARD_EXTENSION).toBe(".board");
    expect(isBoardFile("untitled.board")).toBe(true);
    expect(isBoardFile("a/b/Plan.BOARD")).toBe(true);
    expect(isBoardFile("C:\\x\\y.board")).toBe(true);
    expect(isBoardFile("notes.md")).toBe(false);
    expect(isBoardFile("board")).toBe(false);
    expect(isBoardFile(".board")).toBe(false);
    expect(isBoardFile("x.board/readme.md")).toBe(false);
  });
});
