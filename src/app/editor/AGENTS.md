# Visual editor: context for agents

`/editor` is a local-only, Google-Docs-like editor for newsletter editions. Read
this before changing anything under `src/app/editor/`.

## Intent

The author writes editions as TSX (`src/app/(email-content)/NNN.tsx`) and wants
to write in a visual editor with a live preview instead of a code editor.

**The hard requirement: the `.tsx` file in the repo is the source of truth, kept
as current as possible.** The editor is a view onto that file. It is not a
separate store that gets exported later.

## Design philosophy

1. **The file is the source of truth.** Every edit is written to disk about 0.4s
   after typing stops. There is no "export" or "copy back" step, because
   forgetting such a step was the failure mode the author worried about. Never
   add a step that lets the editor and the file drift apart.
2. **Lossless round-trip, or it doesn't ship.** Loading an edition and saving it
   unedited must leave the file byte-identical. Anything the editor can't model
   is kept verbatim (a `rawBlock` or `rawInline` node holding the exact source),
   never dropped or rewritten.
3. **Code stays a first-class way in.** The author may edit the same file in VS
   Code at the same time. The editor polls the file's hash and reloads on
   outside changes. If both change at once, the file wins and the editor's
   version is stashed (localStorage plus a banner) for the author to restore.
   Any block can become TSX ("</> TSX") and go back ("Back to editor").
4. **The component vocabulary is the schema.** The editor offers exactly the
   email components (Section, Heading, Paragraph, Aside, Em, Struck, Highlight,
   Link, List/ListItem, FoundList/FoundItem, Question) and their props, nothing
   more. That small, closed set is why the TSX round-trip works.
5. **What you see is the email.** The editor is styled from the email's theme,
   and the right pane is the real `/preview` HTML rendered from the file just
   written, not an imitation.
6. **Keep the file valid while typing.** Empty text blocks, empty containers and
   unfilled found items are left out of the output, so the file still
   type-checks mid-edit. Imports are synced to the components used.
7. **Local only.** Like `/preview`: the page calls `notFound()` and the server
   actions throw in production. TypeScript and Prettier (dev dependencies) are
   loaded only through dynamic `import()` after that check.

## Architecture

```
(lib)/model.ts       component ↔ node/mark registry, allowed children, imports
(lib)/from-tsx.ts    TSX → Tiptap JSON (TypeScript compiler API)
(lib)/to-tsx.ts      Tiptap JSON → TSX (pure, single-line; Prettier lays it out)
(lib)/edition-file.ts  load/save files: hash check, span edits, import sync, Prettier
actions.ts           server actions: load, hash, save, block ↔ TSX, fetchTitle
page.tsx             dev-only route; picks the edition (editions.ts imports)
(ui)/schema.ts       Tiptap nodes and marks (order matters, see below)
(ui)/node-views.tsx  React views: FoundItem, Question, raw TSX blocks
(ui)/commands.ts     / menu, block insert/move, list exit, link paste
(ui)/editor-app.tsx  layout, autosave loop, polling, conflicts, preview iframe
```

**Save flow:** the editor's JSON goes to `saveEdition(n, payload, baseHash)`.
The server re-reads the file and refuses with `conflict` if its hash differs
from `baseHash`. Otherwise it replaces only the source spans of `content`,
`vibe` and `colors`, syncs the component imports, formats with Prettier and
writes the file. A Prettier parse failure, such as broken code in a raw block,
returns an error and writes nothing.

**Preview:** after a save changes the file, the client fetches
`/preview?edition=N` and swaps the iframe's `srcdoc`, keeping its scroll
position. It retries briefly if Next hasn't recompiled the file yet.

## Decisions and why

- **Tiptap (ProseMirror) rather than a plain contenteditable.** The editing
  itself is the hard part: selection, undo, paste cleanup, overlapping marks,
  accented-character input. The rest is custom code.
- **Writing to disk locally, not a hosted app syncing through GitHub.** The
  author writes on desktop and already runs `yarn dev`. A hosted version could
  reuse `(lib)` with a GitHub-commit backend later.
- **The TypeScript compiler API to parse**, since it is already a dependency.
  **Prettier to print**, so output matches the repo's style and the round-trip
  is exact. The serializer emits one line; Prettier handles wrapping and adds
  `{' '}` where needed.
- **Aside depends on where it is:** directly in a Section or Question it is the
  `aside` block; inside text it is the `asideMark` mark.
- **No drag handle.** `@tiptap/extension-drag-handle` requires Tiptap's
  real-time collaboration packages (Yjs). ⌥↑/⌥↓ moves a block and ⌥⇧↑/⌥⇧↓ a
  section instead.
- **Server-action payloads go through `JSON.parse(JSON.stringify(...))`.**
  ProseMirror attrs are null-prototype objects, which React's server-action
  serialization rejects.
- **The editor page never imports the edition modules**, so saving a file
  doesn't hot-reload the editor and reset the cursor.

## Gotchas

- **Schema order matters.** Pressing Enter at the end of a block creates the
  first text block type in the content group, so Paragraph must stay first.
  Marks nest in the order listed, and `MARK_ORDER` in `model.ts` must match
  `schema.ts`.
- **FoundItem has its own Enter handler.** ProseMirror's default split copies
  the item's attrs; `splitFoundItem` clears them so the new item starts empty.
- **React's JSX whitespace rules** are reimplemented in `from-tsx.ts`
  (`jsxText`). Entities are decoded on read. Text containing `{}<>`, newlines or
  entity-like sequences is written as `{"..."}`.
- **Only editions listed in `editions.ts`** (011 onward) are offered. The legacy
  004–010 use other components and would load mostly as raw blocks.

## Extending

To make a new component editable:

1. Add it to `BLOCKS` or `MARKS`, `IMPORT_FROM`, and any parent's `children` in
   `(lib)/model.ts`.
2. Add the matching node or mark in `(ui)/schema.ts`, with a node view if it has
   props to edit.
3. Optionally, add a `/` menu item in `(ui)/commands.ts`.

Until then, the component appears as a raw TSX block, which is safe.

## Verifying changes

- **Round-trip:** for every edition, load it with `loadEditionFile` and save it
  unedited with `saveEditionFile(n, loaded, loaded.hash)`. The result must be
  `changed: false`. Run it with `npx tsx` from a file under `src/` so the `@/`
  paths resolve.
- **In the browser:** drive `/editor` with Playwright. Type, use the `/` menu,
  edit the file outside the editor, and check that the file and the preview
  update.
- **Repo checks:** `yarn lint` and `next build`, and confirm `/editor` returns
  404 under `next start`.
