import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { ensureStructure, getElementsMap, readElement } from "../src/model/doc.js";
import { createUndoManager, deleteElements, moveElements, StrokeWriter } from "../src/model/ops.js";
import { readAllElements } from "../src/model/serialize.js";
import type { ElementData } from "../src/model/schema.js";
import { hitTest } from "../src/geometry/geom.js";

/** Two docs that exchange updates only when flush() is called (simulated latency). */
function pair() {
  const a = new Y.Doc();
  const b = new Y.Doc();
  const sync = () => {
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)));
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)));
  };
  return { a, b, sync };
}

function stroke(id: string, x = 0, y = 0, points = [0, 0, 0.5]): ElementData & { points: number[] } {
  return { id, type: "stroke", x, y, points, color: "#e6e8ee", size: 4, opacity: 1, z: "a0" };
}

describe("structure creation", () => {
  it("concurrent ensureStructure on two peers does not lose data", () => {
    const { a, b, sync } = pair();
    const ea = ensureStructure(a);
    const eb = ensureStructure(b);
    new StrokeWriter(a, ea, "A", stroke("fromA"));
    new StrokeWriter(b, eb, "B", stroke("fromB"));
    sync();
    for (const doc of [a, b]) {
      expect(readAllElements(doc).map((e) => e.id).sort()).toEqual(["fromA", "fromB"]);
    }
    // Both peers still write into the same map instance after the merge.
    expect(getElementsMap(a)).toBe(ea);
    expect(getElementsMap(b)).toBe(eb);
  });
});

describe("two docs syncing", () => {
  it("concurrent strokes from both sides survive", () => {
    const { a, b, sync } = pair();
    ensureStructure(a);
    sync();
    const wa = new StrokeWriter(a, getElementsMap(a)!, "A", stroke("sa", 0, 0));
    const wb = new StrokeWriter(b, getElementsMap(b)!, "B", stroke("sb", 50, 50));
    for (let i = 1; i <= 20; i++) {
      wa.add(i, i, 0.5);
      wb.add(-i, i, 0.5);
      wa.flush();
      wb.flush();
      if (i % 5 === 0) sync();
    }
    wa.finish(0.3);
    wb.finish(0.3);
    sync();
    for (const doc of [a, b]) {
      const els = readAllElements(doc);
      expect(els.map((e) => e.id).sort()).toEqual(["sa", "sb"]);
    }
    expect(JSON.stringify(readAllElements(a))).toBe(JSON.stringify(readAllElements(b)));
    // Straight strokes simplify down to their end points.
    expect(readAllElements(a).find((e) => e.id === "sa")!.points).toEqual([0, 0, 0.5, 20, 20, 0.5]);
  });

  it("a concurrent erase and move on the same element converges", () => {
    const { a, b, sync } = pair();
    const ea = ensureStructure(a);
    new StrokeWriter(a, ea, "A", stroke("x", 10, 10, [0, 0, 0.5, 5, 5, 0.5]));
    sync();
    deleteElements(a, ea, ["x"], "A");
    moveElements(b, getElementsMap(b)!, [["x", 100, 200]], "B");
    sync();
    expect(readAllElements(a)).toEqual(readAllElements(b));
    expect(readAllElements(a)).toEqual([]);
  });

  it("concurrent moves converge to the same position", () => {
    const { a, b, sync } = pair();
    const ea = ensureStructure(a);
    new StrokeWriter(a, ea, "A", stroke("x"));
    sync();
    moveElements(a, ea, [["x", 1, 1]], "A");
    moveElements(b, getElementsMap(b)!, [["x", 2, 2]], "B");
    sync();
    const pa = readElement("x", getElementsMap(a)!.get("x"))!;
    const pb = readElement("x", getElementsMap(b)!.get("x"))!;
    expect([pa.x, pa.y]).toEqual([pb.x, pb.y]);
  });
});

describe("undo", () => {
  it("one stroke is one undo step, even when appended over many transactions", () => {
    const doc = new Y.Doc();
    const els = ensureStructure(doc);
    const origin = { me: 1 };
    const um = createUndoManager(els, origin);
    for (const id of ["s1", "s2"]) {
      um.stopCapturing();
      const w = new StrokeWriter(doc, els, origin, stroke(id));
      for (let i = 0; i < 30; i++) {
        w.add(i, i * 2, 0.5);
        w.flush();
      }
      w.finish(0.3);
      um.stopCapturing();
    }
    expect(um.undoStack.length).toBe(2);
    um.undo();
    expect(readAllElements(doc).map((e) => e.id)).toEqual(["s1"]);
    um.undo();
    expect(readAllElements(doc)).toEqual([]);
    um.redo();
    expect(readAllElements(doc).map((e) => e.id)).toEqual(["s1"]);
    expect(readAllElements(doc)[0].points!.length).toBeGreaterThan(3);
  });

  it("reverts only local changes", () => {
    const { a, b, sync } = pair();
    const ea = ensureStructure(a);
    sync();
    const eb = getElementsMap(b)!;
    const originA = { a: 1 };
    const umA = createUndoManager(ea, originA);

    new StrokeWriter(b, eb, "B", stroke("remote1"));
    sync();
    umA.stopCapturing();
    new StrokeWriter(a, ea, originA, stroke("local"));
    umA.stopCapturing();
    sync();
    new StrokeWriter(b, eb, "B", stroke("remote2"));
    sync();

    umA.undo();
    sync();
    for (const doc of [a, b]) {
      expect(readAllElements(doc).map((e) => e.id).sort()).toEqual(["remote1", "remote2"]);
    }
    // Nothing else to undo: remote work is never reverted.
    umA.undo();
    sync();
    expect(readAllElements(b).map((e) => e.id).sort()).toEqual(["remote1", "remote2"]);
  });

  it("an erase drag (one transaction per element) is one undo step", () => {
    const doc = new Y.Doc();
    const els = ensureStructure(doc);
    const origin = {};
    const um = createUndoManager(els, origin);
    for (const id of ["a", "b", "c"]) {
      new StrokeWriter(doc, els, origin, stroke(id));
      um.stopCapturing();
    }
    deleteElements(doc, els, ["a"], origin);
    deleteElements(doc, els, ["b", "c"], origin);
    um.stopCapturing();
    expect(readAllElements(doc)).toEqual([]);
    um.undo();
    expect(readAllElements(doc).map((e) => e.id).sort()).toEqual(["a", "b", "c"]);
  });

  it("a cancelled stroke leaves the document unchanged", () => {
    const doc = new Y.Doc();
    const els = ensureStructure(doc);
    const w = new StrokeWriter(doc, els, "A", stroke("c"));
    w.add(5, 5, 0.5);
    w.flush();
    w.cancel();
    expect(readAllElements(doc)).toEqual([]);
  });
});

describe("eraser hit-testing", () => {
  const diagonal: ElementData = {
    id: "d",
    type: "stroke",
    x: 100,
    y: 100,
    points: [0, 0, 0.5, 200, 200, 0.5],
    color: "#fff",
    size: 1,
    opacity: 1,
    z: "a0",
  };

  it("hits a thin diagonal stroke between its points", () => {
    // Midpoint of the segment, far from both stored points.
    expect(hitTest(diagonal, 200, 200, 2)).toBe(true);
    // 5 units off the line (perpendicular), radius 6 reaches it.
    expect(hitTest(diagonal, 200 + 5 / Math.SQRT2, 200 - 5 / Math.SQRT2, 6)).toBe(true);
  });

  it("misses when outside the radius, even inside the bounding box", () => {
    // (250,150) is inside the stroke's bounding box but ~35 units from the line.
    expect(hitTest(diagonal, 250, 150, 10)).toBe(false);
    expect(hitTest(diagonal, 200 + 8 / Math.SQRT2, 200 - 8 / Math.SQRT2, 6)).toBe(false);
    // Beyond the end point.
    expect(hitTest(diagonal, 320, 320, 10)).toBe(false);
  });

  it("tests unfilled rectangles by outline and filled ones by area", () => {
    const rect: ElementData = { id: "r", type: "rect", x: 0, y: 0, w: 100, h: 100, color: "#fff", size: 2, opacity: 1, z: "a0" };
    expect(hitTest(rect, 50, 50, 5)).toBe(false);
    expect(hitTest(rect, 1, 50, 5)).toBe(true);
    expect(hitTest({ ...rect, fill: "#fff" }, 50, 50, 5)).toBe(true);
  });
});
