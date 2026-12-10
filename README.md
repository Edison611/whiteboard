# codeshare-whiteboard

A collaborative whiteboard for [codeshare](INTEGRATION.md), packaged as a
standalone npm module. It's built with vanilla TypeScript and Canvas 2D, with no
UI framework.

The board is **transport-agnostic**. It never opens a network connection. You pass
in a `Y.Doc`, and optionally a y-protocols `Awareness`. All shared state lives in
the doc, and live cursors go through the awareness. Any Yjs transport works: a
WebSocket relay, `BroadcastChannel`, WebRTC, or two docs in the same page.

- Pencil with pen pressure (simulated for mouse and touch), highlighter, object eraser
- Rectangle, ellipse, line, arrow, text, sticky notes
- Select, move, resize, duplicate, copy/paste, z-order, delete
- Live strokes: peers see you draw while you draw
- Per-user undo/redo with `Y.UndoManager`: one stroke is one step, and other people's work is never reverted
- Remote cursors with names and current tool
- Read-only mode, PNG/SVG export, dark and light themes
- Stays smooth with 5,000+ strokes (viewport culling, cached `Path2D` outlines, level of detail)

## Install

```sh
npm install codeshare-whiteboard yjs y-protocols
```

`yjs` and `y-protocols` are peer dependencies and are never bundled into `dist/`.
Two copies of Yjs in one app break sync silently. For local development against
another repo, install from `npm pack` rather than a `file:` symlink (see
[INTEGRATION.md](INTEGRATION.md#1-install)).

## Usage

```ts
import * as Y from "yjs";
import { Awareness } from "y-protocols/awareness";
import { mountWhiteboard } from "codeshare-whiteboard";
import "codeshare-whiteboard/style.css";

const doc = new Y.Doc();
const awareness = new Awareness(doc);
// …connect doc + awareness to your transport…

const board = mountWhiteboard(document.getElementById("board")!, {
  doc,
  awareness,
  user: { id: "u1", name: "Ada", color: "#f97316" },
  readOnly: false,
});

// later
board.setReadOnly(true);
const png = await board.exportPNG({ scale: 2 });
board.destroy();
```

The container must have a size. The board fills it and tracks resizes and
`devicePixelRatio`.

### API

```ts
interface WhiteboardUser { id: string | number; name: string; color: string }

interface WhiteboardOptions {
  doc: Y.Doc;
  awareness?: Awareness;          // enables live cursors and presence
  user: WhiteboardUser;
  readOnly?: boolean;             // pan, zoom, export and watch only
  rootKey?: string;               // default "whiteboard": data lives under doc.getMap(rootKey)
  theme?: "dark" | "light";       // default "dark"
}

interface WhiteboardHandle {
  setReadOnly(readOnly: boolean): void;
  undo(): void;
  redo(): void;
  zoomToFit(): void;
  exportPNG(opts?: { scale?: number; background?: boolean }): Promise<Blob>;
  exportSVG(): string;
  clear(): void;                  // undoable
  focus(): void;
  destroy(): void;                // removes listeners and DOM, clears own awareness fields
}

function mountWhiteboard(container: HTMLElement, opts: WhiteboardOptions): WhiteboardHandle;
```

You can mount the same doc more than once, e.g. in two tabs, or by unmounting and
remounting. `destroy()` leaves no listeners behind.

### Server helpers (`codeshare-whiteboard/server`)

These are Node-safe, with no DOM. Import them from plain Node 22+.

```ts
import { BOARD_EXTENSION, boardToJSON, isBoardFile, loadBoardJSON } from "codeshare-whiteboard/server";

isBoardFile("notes/plan.board");   // true
loadBoardJSON(doc, rawFileText);   // validates; ignores junk; "" = empty board; never throws
const json = boardToJSON(doc);     // compact, stable key order, sorted by z
```

## Data model

Under `root = doc.getMap(rootKey)`:

- `root.elements`: `Y.Map<Y.Map>`, keyed by random element id
- `root.meta`: `Y.Map` holding `{ version: 1 }`

| field | notes |
|---|---|
| `type` | `stroke`, `highlight`, `rect`, `ellipse`, `line`, `arrow`, `text`, `sticky` |
| `x`, `y` | origin in world coordinates. Moving changes only these two |
| `points` | strokes only: `Y.Array<number>`, flat `[dx, dy, pressure, …]` relative to `x,y`, 1 decimal |
| `w`, `h` | shapes, text, sticky notes. For lines and arrows, the vector to the end point (may be negative) |
| `color`, `size`, `opacity` | style |
| `fill` | optional fill color for rect and ellipse (drawn at 30% opacity) |
| `text`, `fontSize` | text and sticky notes (plain string) |
| `z` | fractional-index string for stacking order. Ties are broken by id |
| `author` | user id |

Details:

- **Structure.** `root.elements` and `root.meta` are created deterministically,
  from a scratch doc with a fixed client id. Two peers creating them concurrently
  produce identical structs, so neither peer's strokes get dropped. The board only
  creates them on its first write. A read-only peer never writes.
- **Highlights.** They always render underneath the other element types.
- **Malformed elements.** Malformed or unknown elements from peers are skipped
  when rendering.

**File format** (`*.board`):

```json
{"version":1,"elements":[{"id":"…","type":"stroke","x":10,"y":20,"points":[0,0,0.5,3.2,4.1,0.6],"color":"#e6e8ee","size":4,"opacity":1,"z":"a0","author":"u1"}]}
```

Finished strokes are simplified with Ramer–Douglas–Peucker. `loadBoardJSON`
clamps numbers, caps points per stroke (5,000), elements (20,000), text length and
input size, and drops prototype-pollution keys.

## Keyboard and input

These shortcuts work only while the board has focus and no text field is active.
Unhandled keys are left alone, so host shortcuts keep working.

| key | action |
|---|---|
| V / X | select / hand |
| P / H / E | pencil / highlighter / eraser |
| R / O / L / A | rectangle / ellipse / line / arrow |
| T / S | text / sticky note |
| Space + drag, middle mouse | pan |
| Ctrl + wheel, pinch | zoom around the cursor (10%–800%) |
| Shift+1 / Shift+0 | zoom to fit / reset to 100% |
| Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y | undo / redo |
| Del / Backspace | delete selection |
| Ctrl+D, Ctrl+C / X / V, Ctrl+A | duplicate, copy / cut / paste, select all |
| ] / [ | bring to front / send to back |
| Arrow keys (+Shift) | nudge selection |
| Enter / double-click | edit text or sticky note |
| Alt (while using the pencil or highlighter) | temporary eraser |
| Esc | cancel the current gesture, then clear the selection |

Shift constrains shapes to squares, circles and 45° lines, and keeps the aspect
ratio while resizing.

Input:

- **Pointer Events.** Pointer capture, coalesced events and `touch-action: none`.
- **Pen.** The pen's eraser end erases. Touch is ignored while a pen is in use
  (palm rejection).
- **Touch.** Two fingers pan and zoom.
- **Cancel.** `pointercancel` cancels the current stroke.

## Development

```sh
npm install
npm run dev        # demo on http://127.0.0.1:5173 (watch + serve)
npm run build      # dist/: esbuild bundles + tsc .d.ts files + style.css
npm test           # vitest unit tests
npm run typecheck
npm run test:e2e   # Playwright smoke tests (uses the installed Google Chrome)
```

The demo mounts two boards side by side on two `Y.Doc`s synced in memory. Each
board has its own awareness, so you can watch live cursors. Other features:

- **Tabs.** `BroadcastChannel` syncs other tabs.
- **Persistence.** The board is saved to `localStorage` with `boardToJSON`.
- **Buttons.** "Save JSON" / "Load JSON", "5k strokes" stress test.
- **Read-only.** A toggle switches the right board to read-only.

For Playwright with its bundled Chromium instead of Chrome, run
`npx playwright install chromium` and set `PW_CHANNEL=""`.

### Layout

```
src/
  index.ts        mountWhiteboard() and public types
  server.ts       Node-safe helpers (no DOM)
  board.ts        controller: doc binding, input routing, actions, render loop
  model/          schema, validation, Yjs access, ops, fractional z-index, JSON
  geometry/       bounds, hit-testing, RDP simplification
  render/         viewport, canvas renderer, outlines, export, remote cursors
  tools/          select, hand, pencil/highlighter, eraser, shapes, text/sticky
  ui/             toolbar, style bar, zoom controls, menu, text editor overlay
  style.css       everything scoped under .wb-root
demo/             two-board demo
test/             vitest
e2e/              Playwright smoke tests
```

### Out of scope for v1

Pixel erasing that splits strokes, images and file drops, multiple pages, laser
pointer, shape recognition, mobile-specific layout.
