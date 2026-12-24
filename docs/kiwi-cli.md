# CLI

The running app listens on a local socket and authenticates with a token file.

- Linux: `~/.config/p2p.kiwi/kiwi.sock` and `~/.config/p2p.kiwi/cli.token`
- macOS: `~/Library/Application Support/p2p.kiwi/`
- Windows: `\\.\pipe\p2p-kiwi` and `%APPDATA%\p2p.kiwi\cli.token`

Override the data directory with `KIWI_USER_DATA`.

```bash
pnpm exec tsx scripts/kiwi.ts boards
pnpm exec tsx scripts/kiwi.ts board <boardId>
pnpm exec tsx scripts/kiwi.ts open <boardId>
pnpm exec tsx scripts/kiwi.ts current
pnpm exec tsx scripts/kiwi.ts cmd createCanvas '{"title":"Sketch"}'
pnpm exec tsx scripts/kiwi.ts lua 'return kiwi.board.current()'
```

Each request is one JSON line: `{ "token", "op", "args" }`.

Operations: `boards.list`, `boards.load`, `boards.open`, `boards.current`, `boards.command`, `lua.run`.
