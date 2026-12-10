// Demo: two boards on two Y.Docs synced in memory, plus BroadcastChannel sync
// between browser tabs and localStorage persistence. This file plays the role
// codeshare's client plays: it owns the docs and the transport.

import * as Y from "yjs";
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from "y-protocols/awareness";
import { boardToJSON, loadBoardJSON, mountWhiteboard, type WhiteboardHandle } from "../src/index.js";
import { elementToYMap, ensureStructure, getElementsMap } from "../src/model/doc.js";
import { newId } from "../src/model/ids.js";
import { generateKeyBetween } from "../src/model/zindex.js";

const STORAGE_KEY = "codeshare-whiteboard-demo:board";
const tabTag = Math.random().toString(36).slice(2, 5);

const docA = new Y.Doc();
const docB = new Y.Doc();
const awA = new Awareness(docA);
const awB = new Awareness(docB);

// codeshare sets `user` on awareness itself; the board must not overwrite it.
awA.setLocalStateField("user", { id: `ada-${tabTag}`, name: `Ada · ${tabTag}`, color: "#f97316", colorLight: "#f9731633" });
awB.setLocalStateField("user", { id: `grace-${tabTag}`, name: `Grace · ${tabTag}`, color: "#22c55e", colorLight: "#22c55e33" });

// ---- in-memory link A <-> B -------------------------------------------------
const LINK = "link";
docA.on("update", (u: Uint8Array, origin: unknown) => {
  if (origin !== LINK) Y.applyUpdate(docB, u, LINK);
});
docB.on("update", (u: Uint8Array, origin: unknown) => {
  if (origin !== LINK) Y.applyUpdate(docA, u, LINK);
});

type AwChange = { added: number[]; updated: number[]; removed: number[] };
function relayAwareness(from: Awareness, to: Awareness, skipOrigin: unknown, origin: unknown) {
  from.on("update", ({ added, updated, removed }: AwChange, o: unknown) => {
    if (o === skipOrigin) return;
    const changed = added.concat(updated, removed);
    applyAwarenessUpdate(to, encodeAwarenessUpdate(from, changed), origin);
  });
}
relayAwareness(awA, awB, LINK, LINK);
relayAwareness(awB, awA, LINK, LINK);

// ---- BroadcastChannel: tabs share doc A (and with it doc B) -----------------
const BC = "bc";
const channel = "BroadcastChannel" in window ? new BroadcastChannel("codeshare-whiteboard-demo") : null;
let heardFromPeer = false;

type Msg =
  | { t: "hello"; sv: Uint8Array }
  | { t: "sync"; sv: Uint8Array }
  | { t: "update"; u: Uint8Array }
  | { t: "aw"; u: Uint8Array };

function post(m: Msg) {
  channel?.postMessage(m);
}

if (channel) {
  channel.onmessage = (ev: MessageEvent<Msg>) => {
    const m = ev.data;
    if (m.t === "hello" || m.t === "sync") {
      post({ t: "update", u: Y.encodeStateAsUpdate(docA, m.sv) });
      if (m.t === "hello") {
        post({ t: "sync", sv: Y.encodeStateVector(docA) });
        post({ t: "aw", u: encodeAwarenessUpdate(awA, Array.from(awA.getStates().keys())) });
      }
    } else if (m.t === "update") {
      heardFromPeer = true;
      Y.applyUpdate(docA, m.u, BC);
    } else if (m.t === "aw") {
      applyAwarenessUpdate(awA, m.u, BC);
    }
  };
  docA.on("update", (u: Uint8Array, origin: unknown) => {
    if (origin !== BC) post({ t: "update", u });
  });
  awA.on("update", ({ added, updated, removed }: AwChange, origin: unknown) => {
    if (origin === BC) return;
    post({ t: "aw", u: encodeAwarenessUpdate(awA, added.concat(updated, removed)) });
  });
  post({ t: "hello", sv: Y.encodeStateVector(docA) });
}

window.addEventListener("pagehide", () => {
  removeAwarenessStates(awA, [awA.clientID, awB.clientID], "unload");
});

// ---- persistence ---------------------------------------------------------------
// Give other tabs a moment to answer; only the first tab loads from storage.
setTimeout(() => {
  if (!heardFromPeer) {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) loadBoardJSON(docA, saved);
  }
  let timer = 0;
  docA.on("update", () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEY, boardToJSON(docA));
      } catch (err) {
        setStatus(`Not saved to localStorage: ${(err as Error).message}`);
      }
    }, 400);
  });
}, channel ? 250 : 0);

// ---- boards ------------------------------------------------------------------
const left: WhiteboardHandle = mountWhiteboard(document.getElementById("left")!, {
  doc: docA,
  awareness: awA,
  user: { id: `ada-${tabTag}`, name: "Ada", color: "#f97316" },
});
let right: WhiteboardHandle = mountWhiteboard(document.getElementById("right")!, {
  doc: docB,
  awareness: awB,
  user: { id: `grace-${tabTag}`, name: "Grace", color: "#22c55e" },
});

const readonlyBox = document.getElementById("readonly") as HTMLInputElement;
readonlyBox.addEventListener("change", () => right.setReadOnly(readonlyBox.checked));

// ---- toolbar actions -----------------------------------------------------------
const statusEl = document.getElementById("status")!;
function setStatus(text: string) {
  statusEl.textContent = text;
}

document.getElementById("save")!.addEventListener("click", () => {
  const json = boardToJSON(docA);
  const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "whiteboard.board";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  setStatus(`Saved ${(json.length / 1024).toFixed(1)} KB`);
});

const loadInput = document.getElementById("load") as HTMLInputElement;
loadInput.addEventListener("change", async () => {
  const file = loadInput.files?.[0];
  if (!file) return;
  loadBoardJSON(docA, await file.text());
  loadInput.value = "";
  left.zoomToFit();
  right.zoomToFit();
  setStatus(`Loaded ${file.name}`);
});

document.getElementById("stress")!.addEventListener("click", () => {
  const t0 = performance.now();
  const els = ensureStructure(docA);
  let z: string | null = null;
  els.forEach((m) => {
    const k = m.get("z");
    if (typeof k === "string" && (z === null || k > z)) z = k;
  });
  const colors = ["#e6e8ee", "#f43f5e", "#f97316", "#facc15", "#22c55e", "#3b82f6", "#7c5cff"];
  docA.transact(() => {
    for (let i = 0; i < 5000; i++) {
      const x = Math.round(Math.random() * 8000 - 4000);
      const y = Math.round(Math.random() * 5000 - 2500);
      const n = 10 + Math.floor(Math.random() * 25);
      const points: number[] = [];
      let px = 0;
      let py = 0;
      let a = Math.random() * Math.PI * 2;
      for (let j = 0; j < n; j++) {
        points.push(Math.round(px * 10) / 10, Math.round(py * 10) / 10, 0.5);
        a += (Math.random() - 0.5) * 0.9;
        px += Math.cos(a) * 6;
        py += Math.sin(a) * 6;
      }
      z = generateKeyBetween(z, null);
      els.set(
        newId(),
        elementToYMap({
          id: "",
          type: "stroke",
          x,
          y,
          points,
          color: colors[i % colors.length],
          size: 2 + (i % 4) * 2,
          opacity: 1,
          z,
          author: "stress",
        }),
      );
    }
  }, "stress");
  setStatus(`Added 5000 strokes in ${Math.round(performance.now() - t0)} ms`);
  left.zoomToFit();
  right.zoomToFit();
});

// ---- element counts (also used by the Playwright smoke test) ------------------
function updateCounts() {
  for (const [id, doc] of [["count-left", docA], ["count-right", docB]] as const) {
    const n = getElementsMap(doc)?.size ?? 0;
    const el = document.getElementById(id)!;
    el.textContent = `${n} element${n === 1 ? "" : "s"}`;
    el.dataset.count = String(n);
  }
}
docA.on("afterTransaction", updateCounts);
docB.on("afterTransaction", updateCounts);
updateCounts();

// Handy for poking at things from the console.
Object.assign(window, { docA, docB, awA, awB, left, right, remountRight, boardToJSON });

function remountRight() {
  right.destroy();
  right = mountWhiteboard(document.getElementById("right")!, {
    doc: docB,
    awareness: awB,
    user: { id: `grace-${tabTag}`, name: "Grace", color: "#22c55e" },
    readOnly: readonlyBox.checked,
  });
  (window as unknown as { right: WhiteboardHandle }).right = right;
}
