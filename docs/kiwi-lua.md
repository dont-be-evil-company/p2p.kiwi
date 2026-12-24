# Lua scripting

p2p.kiwi runs LuaJIT in a locked-down child process. Scripts talk to the app only through the `kiwi` table.

## Runtime

The app looks for `luajit` on `PATH`, then `lua`. Set `LUAJIT_BIN` to override the binary.

Scripts cannot use `io`, `os`, `package`, `require`, `dofile`, or `loadfile`. `print()` writes to the app log.

## Board API

```lua
kiwi.board.list()
kiwi.board.open(boardId)
kiwi.board.current()
kiwi.board.command(name, args)
```

`kiwi.board.command` accepts the same operations as the board engine: `getBoard`, `rename`, `createCanvas`, `createDoc`, `createChat`, `applyCanvasOp`, `applyDocOp`, `sendMessage`, `linkDots`, `unlinkDots`, `deleteDot`, `updateDot`, and `checkpoint`.

A board must be open in the app for live commands.

## Shell

`kiwi.shell(command)` exists only when **Allow scripts to run shell commands** is enabled in Settings.

## Hooks

Put `.lua` files in the app `userData/hooks` directory. Each file receives a `context` table.

Events:

- `incoming_call` with `callId`, `fromUserId`, and `kind`. Return `{ action = "decline" }` to reject the call.
- `chat_message` with `chatId` and `text`. Return `{ text = "..." }` to rewrite the message, or `{ drop = true }` to drop it.
- `board_change` with `boardId`, `title`, and `lastModifiedAt`.

Example:

```lua
if context.event == "chat_message" then
  kiwi.log("chat", context.text)
end
return nil
```
