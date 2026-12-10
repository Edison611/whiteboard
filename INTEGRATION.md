# Integrating `codeshare-whiteboard` into codeshare

This is a checklist for wiring the whiteboard into codeshare. The board opens no
network connection of its own. It works on a `Y.Doc` (plus an optional y-protocols
`Awareness`) that you pass in, so `.board` files can use codeshare's existing
per-path sync: `open` / `doc-state` / `doc-update` / `awareness`. There is no new
message type.

---

## 1. Install

Install from a packed tarball, not a symlink:

```sh
# in codeshare-whiteboard/
npm pack                      # runs the build, produces codeshare-whiteboard-0.1.0.tgz

# in codeshare/
npm install ../codeshare-whiteboard/codeshare-whiteboard-0.1.0.tgz
```

Don't use a plain `file:../codeshare-whiteboard` dependency. npm creates a symlink,
and both esbuild and Node resolve `yjs` from the symlink's *real* path. They would
load the whiteboard repo's dev copy of Yjs next to codeshare's copy. Two Yjs
instances break sync silently. Updates apply, but `instanceof` checks fail and
nested types go missing.

If you do want a symlink for local development, resolve from the link location in
both places:

- esbuild: `preserveSymlinks: true` (CLI: `--preserve-symlinks`)
- node: `node --preserve-symlinks --preserve-symlinks-main …`

`yjs` and `y-protocols` are **peer dependencies** (`^13.6.0` / `^1.0.6`). Codeshare
already depends on `yjs ^13.6.33` and `y-protocols ^1.0.7`, so nothing else is
needed. `lib0` comes in through those packages. `perfect-freehand` is bundled into
`dist/`.

If the board ever gets a doc from a different Yjs copy, it prints a console
warning once, starting with `[codeshare-whiteboard] The Y.Doc passed in was not
created by the same Yjs module…`. Treat that warning as a bug.

The package ships compiled ESM in `dist/`. That matters because Node refuses to
strip types from `.ts` files inside `node_modules`.

| import | what | where |
|---|---|---|
| `codeshare-whiteboard` | `mountWhiteboard()` + types (also re-exports the server helpers) | browser |
| `codeshare-whiteboard/server` | `isBoardFile`, `loadBoardJSON`, `boardToJSON`, `BOARD_EXTENSION` (no DOM) | Node 22+ |
| `codeshare-whiteboard/style.css` | all styles, scoped under `.wb-root` | browser |

## 2. Files and UI

- Any `*.board` file in the shared folder opens as a **whiteboard tab** instead of
  CodeMirror. Use `isBoardFile(path)` on both sides.
- Add a **"＋ Whiteboard"** button that creates `untitled.board` (or
  `untitled-2.board` and so on if the name is taken). Create it the same way the
  file tree creates files. The initial content can be an empty string, because
  `loadBoardJSON(doc, "")` yields an empty board.
- Hide the **▶ Run** button for board tabs.

## 3. Server (`src/host.ts`)

Three changes:

1. **Load:** in `loadDoc`, for board files call `loadBoardJSON(doc, raw)` instead
   of inserting the text.
2. **Save:** write `boardToJSON(doc)` instead of `text.toString()`.
3. **Keep the rest:** the existing `doc-update` broadcast and the debounced write
   stay as they are.

Before writing, check the result against the 1 MB file limit.

Size rule of thumb: a simplified pencil stroke takes about 200–600 bytes, so
1 MB holds roughly 2,000–4,000 strokes. The demo's "5k strokes" stress board is
about 2.2 MB.

`loadBoardJSON` accepts any input and never throws:
- invalid JSON, wrong types and unknown element types are dropped;
- numbers are clamped and points per stroke are capped;
- `__proto__` and similar keys are ignored.

`boardToJSON` is deterministic: elements are sorted by z, then id, with a fixed
key order. Unchanged boards therefore produce identical files, and diffs stay
small.

The example below assumes helper names (`OpenDoc`, `docs`, `broadcast`, `toB64`,
`scheduleWrite`, …). Map them onto what `host.ts` actually has.

```ts
// src/host.ts
import { promises as fs } from "node:fs";
import * as Y from "yjs";
import { boardToJSON, isBoardFile, loadBoardJSON } from "codeshare-whiteboard/server";

const MAX_FILE_BYTES = 1024 * 1024;

interface OpenDoc {
  doc: Y.Doc;
  abs: string;
  lastWritten: string;
  writeTimer?: NodeJS.Timeout;
}

async function loadDoc(path: string, abs: string): Promise<OpenDoc> {
  const raw = await fs.readFile(abs, "utf8").catch(() => "");
  const doc = new Y.Doc();
  if (isBoardFile(abs)) {
    loadBoardJSON(doc, raw); // validates; "" → empty board
  } else {
    doc.getText("content").insert(0, raw); // existing behaviour
  }
  const open: OpenDoc = { doc, abs, lastWritten: raw };

  // Unchanged: broadcast incremental updates and schedule a debounced write.
  doc.on("update", (update: Uint8Array, origin: unknown) => {
    broadcast(path, { t: "doc-update", path, update: toB64(update) }, origin);
    scheduleWrite(open);
  });
  return open;
}

function serialize(open: OpenDoc): string {
  return isBoardFile(open.abs) ? boardToJSON(open.doc) : open.doc.getText("content").toString();
}

function scheduleWrite(open: OpenDoc): void {
  clearTimeout(open.writeTimer);
  open.writeTimer = setTimeout(async () => {
    const out = serialize(open);
    if (out === open.lastWritten) return;
    if (Buffer.byteLength(out, "utf8") > MAX_FILE_BYTES) {
      // Don't write a file the server would refuse to load. Tell the clients.
      notifyClients({ t: "error", message: `${open.abs} is over 1 MB; not saved` });
      return;
    }
    await fs.writeFile(open.abs, out, "utf8");
    open.lastWritten = out;
  }, 500);
}
```

**Disk changes while the board is open:** pick one of these.

- **Skip them (simplest).** The in-memory doc wins and overwrites the file on the
  next save.
- **Reload the whole board:**

  ```ts
  watcher.on("change", async (abs) => {
    const open = openDocsByAbs.get(abs);
    if (!open || !isBoardFile(abs)) return;
    const raw = await fs.readFile(abs, "utf8").catch(() => null);
    if (raw === null || raw === open.lastWritten) return; // our own write
    open.lastWritten = raw;
    loadBoardJSON(open.doc, raw); // one transaction: replaces all elements
    // The doc "update" handler above broadcasts it as a normal doc-update.
  });
  ```

  Reloading replaces every element, so clients lose their undo history for those
  elements.

**Read role:** the board never writes to the doc for a read-only user. It doesn't
even create its structure on mount. The server should still drop `doc-update`
messages from `read` clients, as it does for text files.

## 4. Client (`client/main.ts`)

For a `.board` tab, set up the `Y.Doc` and `Awareness` exactly as for a text file:
- same `open` → `doc-state` handshake;
- same `doc-update` / `awareness` relaying;
- same `user = { id, name, color, colorLight }` field on the awareness.

Then mount the board instead of CodeMirror.

The board **reads** `user` for names and colors and never overwrites it when it's
already set. It adds three fields of its own:

| field | value |
|---|---|
| `wbCursor` | `{x, y}` in world coordinates, ~30 Hz, or `null` |
| `wbTool` | the current tool id, or `null` |

`destroy()` resets both fields to `null`.

```ts
// client/main.ts
import * as Y from "yjs";
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from "y-protocols/awareness";
import { isBoardFile, mountWhiteboard, type WhiteboardHandle } from "codeshare-whiteboard";

interface BoardTab {
  path: string;
  doc: Y.Doc;
  awareness: Awareness;
  handle: WhiteboardHandle | null;
}
const boardTabs = new Map<string, BoardTab>();
const REMOTE = Symbol("remote");

function openBoardTab(path: string, editorEl: HTMLElement): void {
  const doc = new Y.Doc();
  const awareness = new Awareness(doc);
  awareness.setLocalStateField("user", { id: me.id, name: me.name, color: me.color, colorLight: me.colorLight });
  const tab: BoardTab = { path, doc, awareness, handle: null };
  boardTabs.set(path, tab);

  // Local changes → server (same as text files).
  doc.on("update", (update: Uint8Array, origin: unknown) => {
    if (origin !== REMOTE) send({ t: "doc-update", path, update: toB64(update) });
  });
  awareness.on("update", ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
    if (origin === REMOTE) return;
    const changed = added.concat(updated, removed);
    send({ t: "awareness", path, update: toB64(encodeAwarenessUpdate(awareness, changed)) });
  });

  send({ t: "open", path });
}

// In the existing WebSocket message handler:
function onMessage(msg: ServerMessage): void {
  const tab = "path" in msg ? boardTabs.get(msg.path) : undefined;
  if (!tab) return; // not a board: existing text-file handling
  switch (msg.t) {
    case "doc-state":
      Y.applyUpdate(tab.doc, fromB64(msg.update), REMOTE);
      // Mount once the full state is in (see the note below).
      tab.handle ??= mountWhiteboard(editorEl, {
        doc: tab.doc,
        awareness: tab.awareness,
        user: { id: me.id, name: me.name, color: me.color },
        readOnly: role === "read",
      });
      tab.handle.focus();
      break;
    case "doc-update":
      Y.applyUpdate(tab.doc, fromB64(msg.update), REMOTE);
      break;
    case "awareness":
      applyAwarenessUpdate(tab.awareness, fromB64(msg.update), REMOTE);
      break;
  }
}

function closeBoardTab(path: string): void {
  const tab = boardTabs.get(path);
  if (!tab) return;
  tab.handle?.destroy(); // removes DOM + listeners, clears wbCursor/wbTool
  removeAwarenessStates(tab.awareness, [tab.doc.clientID], "close");
  tab.awareness.destroy();
  tab.doc.destroy();
  boardTabs.delete(path);
}

// When the server changes this user's role:
function onRoleChange(role: "read" | "edit" | "full"): void {
  for (const tab of boardTabs.values()) tab.handle?.setReadOnly(role === "read");
}
```

Notes:

- **When to mount.** Mounting after `doc-state` is recommended. On the first
  content that arrives within ~3 s of mounting, the board zooms to fit, unless the
  user has already moved the view. Mounting earlier is still safe. The board's
  `root.elements` / `root.meta` structure is created deterministically (identical
  Yjs structs on every peer and on the server), so concurrent creation can't make
  one peer's map win and drop the other's strokes.
- **Container size.** `editorEl` needs a size, e.g. the flex child that holds
  CodeMirror today. The board fills it and follows resizes with a
  `ResizeObserver`.
- **Undo.** Each mount has its own `Y.UndoManager` that tracks only that mount's
  transactions. Undo never reverts other users' work.
- **Keyboard.** Shortcuts only work while the board is focused (its root has
  `tabindex=0`) and no text field is active. The board calls `preventDefault` only
  on keys it handles, so codeshare shortcuts such as Ctrl+Enter keep working.
- **Theme.** The board reads codeshare's CSS variables (`--bg`, `--bg-panel`,
  `--border`, `--text`, `--text-dim`, `--accent`, `--danger`, `--radius`,
  `--sans`, …) and falls back to the same values when they're missing.

## 5. Styles

Import the stylesheet once. With esbuild:

```ts
import "codeshare-whiteboard/style.css";
```

esbuild then writes a CSS file next to the JS bundle (e.g. `main.css`), and the
page has to link it. If codeshare's HTML doesn't link a bundled CSS file today,
copy `node_modules/codeshare-whiteboard/dist/style.css` into the static folder at
build time and add `<link rel="stylesheet" href="/whiteboard.css">`.

## 6. Quick checklist

- [ ] `npm pack` + install the `.tgz`, not a symlink
- [ ] `isBoardFile()` decides between CodeMirror and the whiteboard on both server and client
- [ ] `loadDoc` uses `loadBoardJSON`, the save path uses `boardToJSON` with a 1 MB check
- [ ] Board tabs reuse `doc-state` / `doc-update` / `awareness`, with the same `user` field
- [ ] `mountWhiteboard(editorEl, { doc, awareness, user, readOnly: role === "read" })`
- [ ] `handle.destroy()` on tab close, `handle.setReadOnly()` on role change
- [ ] "＋ Whiteboard" button, ▶ Run hidden for boards
- [ ] `style.css` imported and linked once
- [ ] No `[codeshare-whiteboard] … same Yjs module` warning in the console
