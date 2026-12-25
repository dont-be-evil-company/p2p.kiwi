# Kiwi Boards

Kiwi Boards are p2p.kiwi's local-first collaboration surface. A board holds canvases, WYSIWYG docs, files, and chats. Every object is a **dot** with authorship metadata and bidirectional links.

## Session relationship

- Hosting a session creates a new board by default, or resumes an existing local board. Bonjour hosts can make the same choice before calling someone.
- During a call, the board opens over the full session view. Back to call returns to the call controls.
- Joiners receive the board id after MLS membership and sync over E2EE data channels.
- Leaving a session keeps the board on disk.
- A board can be opened later with no live session.
- Resuming a board in a new session starts a new MLS group. Peers merge with Yjs state vectors and missing updates.

Board identity is independent of room identity.

## Building blocks

- Infinite canvases with Excalidraw-like shapes. Each shape is a linkable dot. Drawing and dragging show a live preview of the real shape. A click places a text shape in a readable default box; dragging sizes the box, and the text font scales to fit the container. Shapes can be moved, resized, labeled, deleted, recolored, copied, cut, pasted, and undone or redone locally with Ctrl/Cmd+Z. Arrows snap to nearby shapes and stay attached at the chosen edge point when those shapes move or resize. Snap targets show small connection circles, and a snapped arrow can be resized from either end or dragged free to unsnap.
- TipTap docs with a Simple Editor-style toolbar: headings, lists, marks, alignment, links, quotes, code, images, and find/replace. Headings, paragraphs, list items, and selected spans are linkable dots. Document images are stored as board blobs. Document names are editable, and documents can be deleted. During a live session, document edits merge through Yjs and peers see each other's carets, selections, names, and colors.
- Live sessions also show each peer's pointer on the open canvas or document, using the same name and custom colors as virtual cursors.
- File library with optional title and description. Any file type. Files show their size and can be previewed, downloaded, or deleted from the library. Images, PDFs, audio, and video open in a larger preview.
- Chats with text, images, voice memos, and video clips. Chat media shows its name when present and its size, and can be previewed or downloaded. Chat names are editable, and chats can be deleted.
- Deleting a board, document, chat, or file asks for confirmation in a modal. Canvas shape deletes stay undoable and do not prompt.

Every dot can have an optional title and description. The inspector edits those fields on the selected dot. Linked dots are marked in the UI. The inspector lists connections in both directions and can jump to the other surface. After the destination view has rendered, the linked file, chat message, document block, or canvas shape flashes briefly. Linking uses a picker: open Canvases, Docs, Files, or Chats to navigate the live board, then choose a canvas, shape, document, block, file, chat, or message. Each picker row shows a semibold title, a muted description when set, and a type badge such as arrow, audio, image, list, or heading. Search matches title, description, type, and the fallback label. Linked files and chat media can be previewed or downloaded from the inspector.

## Sync and storage

- Renderer owns the Yjs document and command API.
- Electron main owns encrypted disk IO under `userData/boards/`.
- Board CRDT updates and awareness (pointers and carets) travel on the `board` data channel, sealed with the MLS `board` exporter.
- Blobs travel in chunks on `board-blob`, sealed with the MLS `board-blob` exporter.
- Bonjour, STUN, and TURN never see board plaintext.

Offline edits stay in the local Yjs document. When the board is resumed with peers, divergent histories merge. A conflicting file replace keeps both blobs and marks the file dot.

## Command API

UI and later scripting call the same operations: create/update/delete dots, link/unlink, canvas ops, canvas undo/redo, doc ops, add file, send message, rename, checkpoint, revert.

LuaJIT scripts, the local CLI, and hooks call this same API. See [kiwi-lua.md](./kiwi-lua.md) and [kiwi-cli.md](./kiwi-cli.md).

## Format

See [kiwiboard-format.md](./kiwiboard-format.md). Export and import use `*.kiwiboard.zip`.
