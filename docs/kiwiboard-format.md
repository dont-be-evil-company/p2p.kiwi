# Kiwi Board format

A Kiwi Board is a local-first collaboration document. The live session copy is a Yjs CRDT. The open interchange format is JSON inside a `*.kiwiboard.zip` archive.

## Archive layout

```
manifest.json
board.json
blobs/<sha256>
history/index.json
history/<snapshotId>.json
schema/kiwiboard.schema.json
```

`manifest.json` repeats the board identity and timestamps. `board.json` is the complete document. Other tools can read it without Yjs.

## Document

`board.json` fields:

- `formatVersion`: `1`
- `boardId`, `title`
- `createdBy`, `createdAt`, `lastModifiedBy`, `lastModifiedAt`
- `dots`: map of dot id to dot

Every dot has `id`, `kind`, `boardId`, `createdBy`, `createdAt`, `lastModifiedBy`, `lastModifiedAt`, and `linkedTo`.

Kinds: `canvas`, `shape`, `doc`, `block`, `span`, `file`, `chat`, `message`.

Links are stored on both dots. Readers should treat `linkedTo` as an undirected edge list and also accept a one-sided link.

## Blobs

Files, images, voice memos, video clips, and document images are stored as `blobs/<sha256>` of the raw bytes. Dots and document image nodes refer to them by `blobHash`.

## History

`history/index.json` lists snapshots `{ id, at, by, label }`. Each `history/<id>.json` is a full `board.json` at that point. Diffs are computed by comparing dots and fields.

## Local store

The app stores the same layout under Electron `userData/boards/<boardId>/`, encrypted at rest with a per-board key wrapped by `safeStorage`.
