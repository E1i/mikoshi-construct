# construct board

The flow below is rendered from [composition/board.yaml](composition/board.yaml). Edit the model, then
run `pnpm composition:render`; `pnpm composition:check` fails when the diagram and the model drift
apart.

<!-- composition:board -->
`board` in `src/program.ts` is the composition root. It refuses a flag it cannot honour, then reads the two sources, each through its own reader and joined to nothing: the ladder's own record, `.construct/runs.jsonl`, through `readLedger`, and the pull request list that `gh pr list` wrote, from the file `--prs` names or from stdin. The CLI spawns no `gh`: the list is handed over, so the spawn row of the security invariants stands. `readBoard` turns what was read into items, `buildView` decides which are shown, stale, open or merged, and `printBoard` or `boardJson` renders it. With `--every` the root repeats the read and the render for each frame and clears the screen between them. Drawing the board writes nothing: not the board, not a frame, not a record. With `--terminal` the root draws no board: it refuses a window or card session, then `startBoardTerminal` starts the terminal server on 127.0.0.1 only, outside the read and render loop. The server refuses a request that carries a window or card session's marks, admits one only with the owner token in `~/.construct-owner`, and asks the shell port for a shell only on an admitted `POST /shell`; the port the board wires reports no shell until the pty lands. The board imports no bus-owned file but one: `src/commands/board/bus-binding.ts` binds the bus reads once, as `BOARD_BUS = boardBusOf(core)`, and `src/program.ts` hands that port to `readBoard`. `pnpm board` starts at `scripts/cli/board-root.ts`, which takes the same `BOARD_BUS` and binds the page port around it. The factory's keep-alive starts `scripts/cli/board-server-root.ts`, which serves the same live board and gives `serveLiveBoard` a `CardDropBus`. Only there does an admitted `POST /drop` write: `cardDropsOn` hands the card and the reason to `ownerDropAsked`, the writer `construct-answer` uses, on the bus the page shows, and waits a bounded time for the bus to answer. The server `construct board` starts has no such bus, answers 501 and writes nothing.

```mermaid
flowchart LR
  subgraph b_entry["Entry"]
    cli["construct board (citty) · refuses a bad flag, loops under --every"]
    port["BOARD_BUS = boardBusOf(core) · the bus reads bound once, injected"]
    page["pnpm board → board-root · binds the page port around BOARD_BUS"]
    kept["keep-alive → board-server-root · gives the server a CardDropBus"]
    run["readBoard(dir, board, options)"]
  end
  subgraph b_read["Read · two sources, nothing joined"]
    ledger["readLedger → .construct/runs.jsonl · what the ladder recorded about itself"]
    prs["readPrs → the file or stdin gh pr list wrote · nothing is spawned"]
  end
  subgraph b_view["View"]
    items["ladderItems / prItems · one item per run and per pull request"]
    view["buildView · shown, stale, open and merged"]
  end
  subgraph b_report["Report"]
    print["printBoard / boardJson · the table, the hint, the merged line"]
  end
  subgraph b_terminal["Terminal · 127.0.0.1, owner token only"]
    terminal["startBoardTerminal(ownerDirectory, port) · wires the shell port"]
    server["terminalHandler · refuses session marks (403), admits only the owner token (401)"]
    shell["ShellPort.open · asked only on an admitted POST /shell · NO_SHELL until the pty"]
    drop["cardDropsOn · asked only on an admitted POST /drop, waits for the bus · 501 without a bus"]
    word["ownerDropAsked · the owner's word and the owner.drop request, one writer"]
  end
  cli --> run
  port -.-> run
  port -.-> page
  run --> ledger
  run --> prs
  ledger -->|"fan-in"| items
  prs -->|"fan-in"| items
  items --> view
  view --> print
  cli --> terminal
  terminal -.-> server
  server --> shell
  kept --> terminal
  kept -.-> drop
  server --> drop
  drop --> word
```
<!-- /composition:board -->

## Two sources, and nothing joined

The ladder's record and the pull request list are read separately and shown as separate rows. A ladder
run is not matched to the pull request it opened, because nothing in either record says they belong
together, and a guessed join would be a claim the board cannot stand behind.

## The pull request list is handed over

`gh` is not run by the CLI: [decision 0040](decisions/0040-the-board-reads-what-the-repository-holds.md)
leaves execution to the runner, as 0031 does for tests, and the spawn row of
[security-invariants.md](security-invariants.md) stands. A board run without `--prs` says the pull requests
were not read and prints the command that writes the file.

## Nothing is written

`--every` redraws the screen. It writes no file, into the repository or anywhere else.

One route of the live board asks for a write: `POST /drop`, behind the same checks as `/shell`, hands a card
and a reason to an injected `CardDropPort`. `cardDropsOn` in `src/commands/board/card-drop.ts` is that port over
the bus of the repository the page shows; `serveLiveBoard` builds it from the `CardDropBus` it is given. Only
`scripts/cli/board-server-root.ts`, the root the factory's keep-alive starts, gives one, with `ownerDropAsked` of `scripts/owner/answer-process.ts`, the writer
`construct-answer` uses; the server `construct board` starts has no port, answers 501 and writes nothing.
