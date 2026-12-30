# Miko's window

`pnpm miko` opens the interactive window the owner works in: a loop in the current terminal. It signs its
messages `[mikoshi]` and hands itself on by writing `miko.md` and ending its process, and the loop starts
the next one ([README, Mikoshi, constructs and other words](https://github.com/E1i/mikoshi-construct#mikoshi-constructs-and-other-words)).
The loop is `scripts/window/loop.ts`; its siblings in `scripts/window/` are `pnpm miko:watch`,
`pnpm miko:pull`, `pnpm miko:exit` and the handoff scripts.

- The owner's decisions reach the factory only through `construct say`, which writes to the
  owner channel of the repository's own bus under `~/.construct-owner/answers/`
  ([CLI reference](/cli#construct-say)). Run from the window itself, `construct say` refuses and
  writes nothing: the window carries no owner identity, even when it relays the owner's chat words. `construct-answer Q<N> <option>` answers one open wait
  in one step, and says why when nothing closes ([CLI reference](/cli#construct-answer)).
- `construct board` shows the window beside the bus pulse ([CLI reference](/cli#construct-board)).
- `construct limit --quiet on|off` writes the `quiet` flag into the machine-wide `limit.json`; a file
  without it reads as off ([CLI reference](/cli#construct-limit)).
- `construct client` shows which client, provider and model this checkout runs on and where each comes from.
  `construct client --id <client>` writes the choice to `clients.json` of this machine, never to the
  repository ([CLI reference](/cli#construct-client)).
- `construct-intake verify-client <id>` proves a client you described yourself on this machine before the
  factory starts it. It costs tokens of your own account; `construct verify-client` names that command
  ([CLI reference](/cli#construct-verify-client)).
- The window's rules are `architecture/window.md` and `architecture/window-core.md`.
- In a repository only attached, the window hooks are described under
  [the window hooks](/cli#the-window-hooks).

The factory around the window is [the factory and its two modes](/guide/factory).
