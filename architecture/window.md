# Window procedures

Read on demand by the coordinating window; the laws it must know first are in [window-core.md](window-core.md).

## Status and the board

A question about the state of the work — "status", "what's there", "where are we", in any language — is answered as
`/status` answers it ([.claude/commands/status.md](../.claude/commands/status.md)). Every report on the state of tasks
starts from `pnpm board`, never from the session's memory of them. With no flag it prints a short text reading — the
release progress, what waits for the owner, the cards by stage, the live backlog by lane and the services — sized for a
window's context; `pnpm board --json` prints the bus as JSON for a script, a megabyte with every card the bus ever held,
and `pnpm board --json --live` prints the same object with only the live cards (`isLive` in `src/commands/board/screens.ts`:
a card with a body, not closed, in a flow stage and a live state), which is the window's reading of the cards on demand, never before its first action; `pnpm board --html`
prints the HTML page, megabytes long, for a browser and never for a window's reading.

While any Ghost is running, the coordinating window keeps `pnpm board --every 180` running in the background, which
rewrites `board.txt` in the handoff directory with every frame. Every report to the owner in that time starts with the
tasks `board.txt` shows as running or waiting, read from the file at the moment of writing, never from the session's
memory of them.

A release is an entity in the bus — an id, a goal, and a gate as its exit criterion — and holds no list of cards: a
card carries the field `release` (none is the backlog). The window moves a card in with `pnpm bus:request plan --op add
--plan <release> --card <N>` and out with `pnpm bus:request plan --op remove --card <N>`, one `card.planned` or
`card.unplanned` event each; `pnpm intake --release <release>` puts every card it admits into an open release with no
other step, and so does a line `release: <release>` in the card's header, beside `who` and `priority`, read at
admission; a line naming no open release, or another release than the flag, admits nothing. Taking the card out stays
`plan --op remove`, and the line goes with it, or the next amendment puts the card back. A gate stays a word on the
release. `plan --op open` takes the gate as `--gate <word>`; `plan --op backfill --plan <release> --gate <word>`
gives each card the release's plan items link its release, and the release its gate, in one `plan.backfilled` event.

A pull request of an owner-merged kind is ready when CI on its current head is green, and that is the whole
definition: ready is derived from CI, never announced as an event of its own. A later push, a merge of `main` into the
branch included, makes a new head, and the pull request is ready again only once CI on that head is green.
`pnpm board` derives ready the same way.

## The boundary

The coordinating window stops at a boundary rather than at the limit. It checks the boundary after each finished step.
The boundary is the stop reason `stopReasonOf` in `scripts/window/exit.ts` decides: the context warn (`contextLimit` ×
`warnRatio`, a session with `CONSTRUCT_CARD`: `cardContextLineBySize[CONSTRUCT_CARD_SIZE]`, else `cardContextLine`), the spend warn (`sessionSpend` × `warnRatio`), all in
`.claude/eddies.json`, a core change, or `STATUS: DONE`. From then on it takes no new work.
It waits for the subagents it started itself, writes their results into the handoff, and stops. The wait is
mechanical: a `SubagentStart` and a `SubagentStop` hook (`.claude/hooks/window-agents.mjs`) pair each subagent by its
`agent_id` and keep the live ones in `.construct/window-agents.jsonl`, and `pnpm miko:exit` (`scripts/window/exit.ts`) refuses, naming them,
while any is live or a worktree of the repository holds uncommitted changes. It does not wait for
Ghosts: their state is in the ledger and the journal, and the next session reads it there. Eddies enforces the budget
part of this rule: `.claude/hooks/eddies.mjs` refuses `Agent`, `Workflow`, a nested `claude -p` and `ghosts:launch` once
either session threshold is reached, an agent's or a workflow run's further calls past `agentSpend` or `runSpend`, and
records each stop in `.construct/eddies.jsonl`; the thresholds live only in `.claude/eddies.json`. A line there names the
`task` whose `task:start` line in `ghosts.jsonl` carries the session, and has no `task` when none does. No flag switches Eddies off in Ghost Protocol yet; #394 asks for one.

A launch or answer session at the context warn (a `context-line` event at the line of its card's size, `cardContextLineBySize` read through `CONSTRUCT_CARD_SIZE`, or at `cardContextLine` when the size is unknown, an absolute value `warnRatio` does not apply to; with the key absent, a `budget-warn` of level `session-context` at `contextLimit` × `warnRatio`)
writes a handoff and stops, and the bus pushes nothing: it continues the card in a fresh session from that handoff, whatever
the card's `continue` field says. A launch report with no valid handoff stops the card with `continuation-refused`, and past
`MAX_RESTARTS` in `scripts/nodes/launch/continuation.ts` the card stops with `continuation-limit`, both with no push. At the
spend warn a launch session still ends with the bus committing, pushing and opening its pull request from the tree.

At the Eddies warn the window writes its handoff with the fields `scripts/core/handoff-fields.ts` lists, one labelled line
or heading each, and runs `pnpm handoff:check <file>`. A handoff that fails is not a handoff, and the next window does not
start from it. The handoff does not grow and does not retell the queue: it holds exactly one STOP section, at most
`HANDOFF_LIMIT` bytes, UTF-8, by one measure in `handoff:check` and `handoff:write` (a refusal names the largest field), a `queue:` of card numbers only (`#N`, in an order the
cards' `depends` in the parking allow), an `in-flight:` of one `#N <stage> [PR #M]` line per card (or `none`), and a
`prev:` naming the archive the previous handoff went to. The handoff file is written only by
`pnpm handoff:write <handoff> <draft> [--parking <dir>]`, never by hand: it checks the draft, moves the old handoff to
`<dir>/archive/NNNN.md`, writes `prev:` under the STOP heading and replaces the file; a refused draft archives nothing. A Ghost's continuation under `continue: auto` is held to the same fields and bounds on its shift report — at most one
STOP section, `HANDOFF_LIMIT`, card numbers only in `queue:` — and a refusal ends the card with reason `handoff-invalid`
(`continues` in `scripts/nodes/launch/continuation.ts`).

Mikoshi, the interactive window the owner opens, runs under `pnpm miko`: a loop in the owner's own terminal (any terminal,
the one built into VS Code included) that starts `claude` (`$MIKO_CLAUDE`, default `claude --permission-mode dontAsk`). At
the limit Mikoshi writes its own handoff, `~/.construct/handoff/miko.md`, through `pnpm handoff:write` (in any other repository the same loop runs as the package bin `miko`, with
`miko handoff write`, `miko watch --once` and `miko exit` for the three `pnpm` scripts, its handoff in
`~/.construct/<owner>--<repo>/handoff` and its bus that repository's own), under the one
handoff contract (the fields, one STOP section, `HANDOFF_LIMIT`, `prev:` to the archive), and then ends its own
process. A session ends at exactly one of four stop reasons, decided by `stopReasonOf` in `scripts/window/exit.ts`: the context of its last answer is at or above `contextLimit` × `warnRatio` (a session with `CONSTRUCT_CARD`: `cardContextLine`) or this session already crossed that line by the hook's record, a `budget-warn` line of level `session-context` with its `session_id` in `.construct/eddies.jsonl`, whatever compaction has done to the context since, its spend is at or above the spend warn, `sessionSpend` × `warnRatio` (all three in `.claude/eddies.json`, both readings taken from the session's own transcript the way Eddies takes them), the last `STATUS:` of `miko.md` is `DONE`, or the session's loaded core is below the core on main: the `window-core vN` the loop read from `architecture/window-core.md` at launch and passed in `MIKO_LOADED_CORE` is lower than the one that file carries now. A session without that variable has no loaded core and is not stopped by this reason. A closed card, a wait for `merge.done`, `review.recorded` or `card.verified`, a wait for an answer, or a last `STATUS:` of `OWNER` is none of them: at `OWNER` the window writes its question as a `question:` line of the draft, one line each, and `pnpm handoff:write` opens the owner wait from it unless one with that text is open, with no `pnpm bus:request`, and records `Q<N> open` in the owner waits field; a draft with no `question:` line opens a wait naming the handoff, unless its owner waits field already names an open one; a bus it cannot reach leaves the handoff written and says the question stands only there. The window keeps settling every other card with `pnpm miko:watch --once` in the same session until the answer comes, closes the wait with `pnpm bus:request owner.wait.close`, then writes `STATUS: CONTINUE` with `pnpm handoff:write`; the window does not ask the owner about what the shard already allows it, and two checks hold that: `STATUS: OWNER` under a decisions shard is refused outside the boundaries the bus keeps, and `owner.wait --need merge` is refused for a pull request `mergePolicy` allows under the live window shard. A decision in free text cannot be judged mechanically, so no check reads it; the window waits with `pnpm miko:watch --once` in the same session and takes the next card in the same session, and `pnpm miko:exit` refuses with `not at a stop condition: wait with pnpm miko:watch --once --card <N> or take the next card`, followed by what it read: the context, the line, the source of each and whether a `budget-warn` of this session was found, an unread value as `unknown`. `pnpm handoff:write` at every boundary stays as insurance, without `pnpm miko:exit`. At the context warn, the spend warn or a core change the window runs `pnpm handoff:write`, then `pnpm miko:exit`. A context `miko:exit` cannot read (no session id, no transcript) counts as at the warn: the session ends with reason `context` and its counters journalled as `unknown`. `pnpm handoff:write` never runs `pnpm miko:exit`, whatever status it writes. Each exit appends one `session-exit` line to `.construct/eddies.jsonl` in the project directory: the session id, the counters of its first and last answer, its spend by the Eddies calculation, the reason, and the cards and bus events since the session started, each `unknown` when it could not be read; a refusal writes none. A session writes one handoff, named by `CONSTRUCT_HANDOFF` (unset or empty it is `miko.md` in `$CONSTRUCT_HANDOFF_DIR`, else in `~/.construct/handoff` in this checkout and in `~/.construct/<owner>--<repo>/handoff` in any other repository, an empty variable read as unset): the Eddies warn of a session without `CONSTRUCT_CARD` names that file, and `pnpm handoff:write` refuses a new handoff file that is not it. A session with `CONSTRUCT_CARD` writes its task handoff, whatever `CONSTRUCT_HANDOFF` it inherited, and `pnpm handoff:write` does not hold it to `miko.md`. `pnpm miko:exit`
(`scripts/window/exit.ts`) ends the nearest `claude` among its ancestors at `STATUS: DONE` unconditionally; at
the context, spend or core reason, only when a `scripts/window/loop.ts` process stands above that claude and `miko.md` was
written in the last two minutes (`FRESH_MS`), which proves the handoff exists for the next session and permits nothing
by itself; otherwise it refuses with the reason (the file's age, when that is the reason) and ends nothing. When the mtime of `miko.md` changed during the session, the loop at once
starts a new session with the prompt `CONTINUE_PROMPT` (`scripts/window/loop.ts`), whatever the exit code, which it never reads. A session that
ended without writing `miko.md`, or a Ctrl+C the loop receives, ends the loop and starts nothing. The first session
`pnpm miko` starts gets that prompt when `miko.md` exists, and no prompt when it does not. The prompt carries what the
STATUS means to the window: a `miko.md` whose last `STATUS:` line is `CONTINUE` is continued from its next task with no
question to the owner; one whose last `STATUS:` line is `OWNER` has its question asked in the window and the answer waited
for in the same session, then `pnpm handoff:write` with `STATUS: CONTINUE`, with no `pnpm miko:exit`.

A window is what miko started, not what a hook read: a hook gives no rights the launcher did not give. Mikoshi runs in
one of two modes, decided by `windowModeOf` in `scripts/ports/session.ts` (#1265): loop mode under `pnpm miko`
(`MIKO_WINDOW=1`, `MIKO_LOOP_PID` or `MIKO_EXIT_REQUEST` set), and tab mode under `pnpm miko --tab`, one session the
launcher marks `MIKO_WINDOW=tab`, with no loop above it. A session with neither, or with a `CONSTRUCT_CARD`, is no
window: a bare `claude` or an IDE tab writes no window heartbeat, `pnpm handoff:write` and `pnpm miko:watch` refuse it
and tell it to start a window (`noWindowRefusal` in `scripts/window/tab.ts`), and the SessionStart hook says the same.
A prompt whose first line names the `handoff/miko.md` of another factory is refused before the session reads it, naming
the window it belongs to (`misaddressedPromptRefusal`). Loop mode keeps the rules above. A tab window is a marked session
when it is interactive and not raised by the bus (`tabWindowOf` in `scripts/window/tab.ts`: a
`CLAUDE_CODE_ENTRYPOINT` of `sdk-cli`, the headless one a bus reviewer runs under, or `CONSTRUCT_BUS_RAISED=1` is no
tab window). A tab window continues by itself with nobody at a terminal. At Stop, `scripts/window/turn-watch.ts` reads
the last `STATUS:` of the session's handoff: `CONTINUE` blocks the stop with a reason telling the window to run
`pnpm miko:watch --once` and take the next move; `OWNER` blocks the stop unless a `window.heartbeat` of the session is
newer than `WINDOW_BEAT_MS`, because an owner question is an owner wait and not a turn end; `DONE`, `STOP` or no
handoff lets it stop. The loop guard is
`stop_hook_active` (the second stop in a row passes) and the watch's own timeout; the Stop hook
`.claude/hooks/turn-watch.mjs` asks `turn-watch.ts` for every session `windowSessionOf` or `tabWindowOf` names. Before
a compaction, the PreCompact hook `.claude/hooks/miko-relay.mjs pre-compact` runs `scripts/window/pre-compact.ts`, which
leaves a handoff written within `FRESH_MS` alone and otherwise writes an insurance handoff from it through
`pnpm handoff:write`. After a compaction, `.claude/hooks/window-core.mjs` on SessionStart with source `compact` appends
`CONTINUE_PROMPT` to its `additionalContext` when `scripts/window/compact-start.ts` finds the handoff of a tab window. At a context or
spend threshold, `pnpm miko:exit` in a tab window ends nothing and says so: the window writes the handoff and goes on,
and compaction carries the session on from it. No route leads from a spend threshold to a compaction. Compaction comes
only from the context filling, or from `/compact`, which the owner types and the model cannot run: the PreCompact
`trigger` is `auto` or `manual` and nothing else, and no hook output starts a compaction
([hooks reference](https://code.claude.com/docs/en/hooks)). So the spend warn in
a tab window reaches compaction only when the context fills as well. Below `sessionSpend` the window keeps working,
and at `sessionSpend` Eddies refuses new work. The hooks are thin wrappers in `.claude/hooks/`, and they work the same
in the IDE extensions as in the CLI.

Mikoshi, as foreman, does not poll: it waits on events, a stall, a repeated refusal and a dead session with `pnpm miko:watch --once` (#1081).

Owner decisions are not in the handoff, and the record of them is the bus: the `decisions` table holds the decisions in
force, each with its number, cards, release, term and what it supersedes. A decision lives as long as its card or its
release (D-1206). On the next tick after its end the bus writes `decision.expired` with the reason and deletes the row:
`cards` when every card it is bound to has ended and no card its text names is still open, `release` when the plan of its
release is closed, `until` when its term has passed; whichever comes first ends it. A superseding decision deletes the
rows it supersedes. No archive is kept or read: the journal of events keeps what was decided, and a number already given
is never given again. Only a standing rule lives without an end: a decision with no card, release or term is refused
unless `--standing` marks it, and the refusal prints the ready command. `pnpm decisions:add` writes a request into the
bus, whichever shell runs it, and what is in force has no limit in bytes.

`pnpm decisions` reads what is in force. `~/.construct/owner-decisions.md` is a projection the bus rebuilds on every tick, exactly the rows in force; a hand edit is
undone by the next rebuild, and it never reaches a merge, which reads the table. A rebuild the check below refuses keeps
the file as it was and prints its refusals to the log of the bus, once until they change. The bus never reads the file back: a
decision enters only through `pnpm decisions:add`. The projection is a numbered record: one line
per decision in the shape `DECISION_FORMAT` states, `- D-N · <date> — <decision>` with the tails of its cards, release,
standing mark and term. Headings and prose before the first list item are the preamble.

A session reads the decisions with `pnpm decisions`, which takes the file the handoff's `decisions:` field names and prints
only the decisions in force; under a card it prints the decisions of that card and the general ones. It refuses
the whole file for any of these: after the first list item, a non-blank line that is not a decision line in that shape
(a number other than `D-` and `[1-9][0-9]*`, no date, an empty decision, a line without the bullet, an ordered item, a
heading); a `superseded-by` anywhere but as the exact trailing `· superseded-by D-M`; a `D-N` twice; numbers that do not
rise in file order (a gap is allowed: an ended decision leaves one); a `superseded-by` naming the decision itself, an earlier number or no decision in the file; or two
identical decisions in force — so no prose reaches a session to reconcile, and no cycle of `superseded-by` can empty it.

Across a boundary between contours goes a numbered record, not prose. Mikoshi's messages across it
carry only references — a decision `D-N`, a card `#N`, a journal line — and one line of
substance; whatever a reference cannot carry is written into its record first (a decision into the decisions file, a
card change through `pnpm intake --admit`), and the message names it.

`STATUS: OWNER` stops a session only at a boundary [owner-merges.md](owner-merges.md) or the owner
decisions define, named on the line as `STATUS: OWNER — boundary: <name>` from the closed list `OWNER_BOUNDARIES` in
`scripts/window/handoff-write.ts`: the names of `OWNERS_OF_A_STOP` in `scripts/policy/shards.ts`, which the bus keeps from
the window's close of a stop (`version-pr` is the version pull request), `round-limit` (a decision past the review round
limit, recorded only from the owner channel), `owner-merged-kind` (an owner-merged kind no delegation decision covers),
`missing-right` (a right the window lacks under its permission mode), `owner-question` (an explicit new question from the owner). Review changes, red CI, a denied form that has an allowed route and `who: window`
cards are executor work, never OWNER; `pnpm handoff:write` refuses a draft whose last STATUS line is OWNER without a name
from the list, names the list in the refusal, and writes nothing.

A red CI is read through its annotations, never its job log, which GitHub serves from a host the sandbox keeps closed:
each vitest shard reports through `--reporter=github-actions`, so `gh api repos/E1i/mikoshi-construct/check-runs/<id>/annotations`
names every failing test and its file on the shard's own check run.

No session starts a chain or an answer session itself, and never with an inline `nohup … &` or `nohup claude -p`,
which the auto-mode classifier refuses as an unsafe agent (it refused an inline launch on 2026-10-08 and a chain waited
for the owner): the bus launch node starts the `who: shift` cards from their admission, in their lane's order once
their `depends` are merged, and the bus answer node answers a stopped or reviewed card.

The window does not write a card's tree: the card's session and the answer node do, and a third writer collides with
them. The one exit is `pnpm bus:request takeover --card <N> --reason <text>`, for a card the bus has no route for. The bus
accepts it when the card's latest turn is a `question.owner` stop with no lift or a `fault` stop with no live session
after it, when its latest witnesses are green with no open pull request, or when it needs an answer or launch task (a stop,
or an open pull request with red CI or a `changes` verdict) and none has moved for `TAKEOVER_AFTER_MINUTES`. It refuses,
naming the reason, a card that has ended, is held, has a queued or leased task of any node (reviews too) or a running
session. An accepted takeover appends `card.held` and `card.takeover`, both by the window with the reason, so the answer node
denies the card as held. The window makes the minimal change in the tree by hand, and `pnpm bus:request release --card <N>`
ends the takeover and requeues each answer task the hold withdrew. A hold, a takeover included, keeps launch, answer, merge, continuations and restarts until its `card.released`.

A card's dead end no window-recipes row names is diagnosed by a `scan` agent on a copy of the bus, not in the
window: it runs `pnpm bus:copy <dir>`, a copy of `bus.snapshot.db`, never `bus.db`, and returns only the cause and
the move; the window runs the move.

`pnpm bus:request drop --card <N> --reason <text>` drops an open card with no admitted body; one with a body keeps the `pnpm intake --move` route. The owner drops any: `construct-answer '#N' drop "<reason>"`, a live one after `owner.stop`.

`pnpm doctor:factory`
compares the permissions the factory needs, `contract/factory-permissions.json`, with `.claude/settings.local.json`
and names each missing rule, the deny of `gh pr merge` on every open version pull request (head `changeset-release/*`)
included. It names each command quoted in this document that names a contract rule without having its shape: a merge written with an env prefix,
GH_TOKEN=… before gh pr merge, matches no `Bash(gh pr merge:*)`. Global gh flags before the subcommand (`-R`,
`--repo`) are dropped before matching. `pnpm doctor:factory --apply` asks a person to confirm and only on that yes appends the missing rules to
`.claude/settings.local.json`; it never reads or writes `.claude/settings.json`.

## Handoff constants

What stays the same from one session to the next lives here, under version control, and not in the handoff:
`pnpm handoff:check` refuses each of these labels in a handoff, as a line or as a heading (`STATIC_FIELDS` in
`scripts/window/handoff-check.ts`), and names this section. A change to one of them is a change to this file.

- journal: `~/.construct/handoff/ghosts.jsonl`.
- card paths: the bus (`card_bodies`); a card's text is read with `pnpm intake --export '#N'`, never from a file. `~/.construct/parking` holds only drafts before admit.
- cloud runs: none.
- probe results: `~/.construct/scratch`.
- judge format: a test is named `<file> › <full describe chain> › <title>`, in a judge's verdict and in the red field of
  a mutation line alike.
- gates: D-131, D-175 (`pnpm decisions`).
- pnpm form: bare `pnpm <script>`, with no `cd`, no env prefix, no pipe and no redirect; a worktree run is
  `pnpm --dir <mc-N> exec|run …` and a worktree git call `git -C <mc-N> …`; `gh pr create` only with `--body-file`;
  `construct mutate` only as the global `construct mutate … --dir <mc-N>`. Subagents (brief, implementer) are denied
  pnpm, so the window runs every gate itself.
- denials: forms the window's `dontAsk` mode refuses, each with the route that is allowed instead —
  `pnpm ghosts:hash` (`pnpm morse:approve`), `pnpm ghosts:launch` (the bus launch node),
  an Edit under `.claude/**`, AskUserQuestion (ask as text in the window), `git -C` on the main
  checkout (git in the working directory), `sed -i` and `perl -pi` (Edit or Write), `python3`, `node -e` (Read),
  `cat` and `cp` over `~/.construct` (Read), a shell for-loop, `kill`, `gh api` with a query string (`gh pr` /
  `gh issue list`), `sqlite3` with a `~` path (the full path and `SELECT` only), `grep` with a pipe or a `\|`
  alternation, `grep --include` with a glob, `ls` with a glob, `find` with `2>/dev/null`, `pnpm --dir <mc-N> dev mutate`
  (the global `construct mutate`), a command followed by `; echo`, `jq`, `awk` and Read over session transcripts
  (`construct cost`), `sqlite3 -readonly` on `bus.snapshot.db` (the live `bus.db`, `-readonly`, full path, `SELECT`
  only), a redirect of `pnpm board --json` (bare `pnpm board --json`), an Edit under a scratch path with `.claude/` or
  `hooks/` in it (a scratch path without those names), a compound Bash with `cd` into a card tree (`git -C`,
  `pnpm --dir`), `gh` with a `GH_TOKEN` env prefix (bare `gh`), a brace group with a redirect around `gh` (each `gh` as
  its own command), `gh api` on a commit's statuses with `--jq` (`gh pr checks`), `npm view`, which fails on the npm
  cache in the sandbox (`curl` to `registry.npmjs.org`), `gh run download`, whose artifact host the sandbox keeps closed
  (`gh run view`, or the owner reads the run summary on its page), a browser-lab page in the sandbox (no route: it is a
  form for the owner to run), and a gate chained with what it guards (`git stash`,
  vitest and `git stash pop` run as three commands). A new denial is written into the day file the session it happens
  and lands here through a card; the allowlist is never touched to get past one.

## Local decisions

The window's working rules, given by the owner in the window. They are not owner decisions, which are read through
`pnpm decisions`; the handoff names a decision only by reference, `D-N`, or by the day-file heading that keeps the
owner's text verbatim. The handoff's local decisions field points here and does not restate them.

- A stale process the factory runs under launchd (the bus supervisor) is killed so launchd restarts it on current
  `main`, with no question to the owner.
- A parked card changes only through `pnpm intake --admit <draft>` (the dev entry refuses while a bus exists): its
  body is taken from the bus with `pnpm intake --export '#N'`, edited in a draft outside the repository and handed in
  with `pnpm intake --admit <draft>`, since a bus-wired intake writes no parking file; the draft is always the
  `intake --export` output, never a parking file. A card goes back to the parking root with `pnpm intake --move '#N' --to .`.
- A documentation line or a test that a change makes stale goes into that change's card, never a card of its own.
- The live `bus.db` is read only through the bus commands, `sqlite3 -readonly` with its full path and `SELECT` only
  (no dot-commands), or a scratch copy.
- Contour `cheap` is the default for every card, whatever its size and risk.
  The ladder is proposed only as a question to the owner, with its arguments: which proof the card needs and why the
  cheap path does not give it, the price against cheap (probe #550: about 12× the money and 2.6× the time), the number
  of attempts and the time. Without that question and the owner's yes no card takes the ladder. Where the risk table
  of `/plan` asks for the ladder (a critical risk, or a proof the cheap path does not give), that is the occasion for
  the question, not the choice. A card intake sets to `ladder` is corrected to `cheap` through `pnpm intake --admit`
  with a `corrected:` line that names this rule (owner order R5, 2026-10-17,
  `day-2026-10-17.archive.md § Owner order addendum, session 17`).

## The day file

The owner's day list, `~/.construct/handoff/day-<date>.md`, holds only what a session needs now: its title line, the
open owner questions and the owner texts of the current session, at most `DAY_FILE_LIMIT` bytes
(`scripts/window/day-archive.ts`).

- Owner texts, verbatim, each under an `## Owner …` heading naming its session (`session <N>`); the window never edits
  one after writing it. An owner order that holds longer than a day goes into the decisions, not into the day file,
  and an order file, the day file or a handoff is no source for one: the window writes them itself. The source is the
  owner channel, `~/.construct-owner/answers/`, outside every sandbox's `allowWrite`: the owner runs
  `pnpm owner:say "<words>"`, which puts the words and the time there as one file, and the window asks
  `pnpm bus:request decisions:add --from answer "[owner] <words>"`. `bus:run` records the decision only when the words
  are a whole line of a file of the channel not used yet, and marks that file used in the same step; with none it
  answers `window.request.refused` «слово владельца не найдено в канале владельца».
- Owner questions, one list under `## Owner questions`, one item each, `- Q<N> open — …` or `- Q<N> answered — …`; the
  handoff's owner-waits field names them as `Q<N> open|answered [PR #M]`.
- Everything else — answered questions, an earlier session's owner texts, progress lines, any other section — is moved
  verbatim by `pnpm handoff:write` to `day-<date>.archive.md` beside it, from the day file the draft names. When what
  stays is over the limit, `handoff:write` refuses as a question for the owner and writes nothing. The archive is read
  only by a named heading, `<archive> § <heading>`: `handoff:write` refuses a draft that names it without one or that
  orders a whole reading.

## Pull requests and branches

A pull request of no owner-merged kind: before it, run the gate `pnpm gate:window` prints (#1079). Then commit, push and open the pull request. The window does no more: the bus update node updates the branch and carries
a review, and the bus merges. A pull request of an
owner-merged kind is gated locally the same way, committed, pushed and opened; the owner merges.
When the owner commits a card tree's change themselves, the window builds the patch and the command it hands them only with
`pnpm owner:command --tree <worktree> --card <id> --message <m>`, never by hand: the patch carries every file the card
created, and the command commits without `-a`.
A pull request that changes `src/` or `templates/` ends its description with the code matrix over the alphabet of
[architecture/code-matrix.md](code-matrix.md), the common rules and those its brief declares, and its count line
`■ n □ n · n`; the merge queue withdraws one without that line. A pull request that changes only `scripts/`
needs none.

Under an active shard the window itself decides and merges everything except the owner's boundaries of
[architecture/owner-merges.md](owner-merges.md), the version pull request and the npm publish, and goes to the owner only
with those. A pull request of a kind whose «merges under a shard» is `no` — `release`, `release-workflow`, `workflows`,
`security-invariants`, `accepted-model` — stays the owner's; one of `own-instructions`, `agent-permissions` or `new-write-path` merges under
the shard. A handoff stops with `STATUS: OWNER` only at a named boundary — `version-pr`, `npm-stage`,
`security-invariants`, `ratchet-growth`, `claude-config`, `owner-merges`, `workflows`, `dropped-witness`, `round-limit`, `owner-merged-kind`,
`missing-right`, `owner-question` — and under a decisions shard only at those the bus keeps: the names of
`OWNERS_OF_A_STOP` from the window's close of a stop and `round-limit`, all but the last three. R1 in intake is a risk class, not an
owner boundary: R1 does not widen these boundaries.

Independent branches are cut in parallel by default (`/plan`). A branch the window cuts is a conventional-commit prefix
over a factual slug (`fix/ledger-cause`); lore goes into titles and changesets, never into branch names, and the
launcher names a Ghost's branch itself. A change under `templates/`, or one that changes what the published CLI does
for a user, is a `minor` changeset.

After the merge of the first card that adds a new user-facing command, the brain itself sets a probe of that command on
the foreign repositories A–D, as `~/.construct/probes/atlas-foreign/mapping.md` maps them, without waiting to be
asked. The repositories are named only as A–D, in the card, the report and every record; their paths stay in
`mapping.md`, which never leaves that folder.

## The version pull request lock

The lock is in force once the workflow runs of a `changeset-release/main` pull request have been approved. The
changesets action keeps that branch in sync by force-pushing it whenever `main` moves, and a force-push discards the
workflow approval already granted to it and restarts the required checks — with ten required contexts, every unrelated
merge after approval costs the maintainer another approval and keeps the release unmergeable for longer. Before
approval there is nothing to discard: a merge rebuilds the branch, which then carries both changesets into one release.
Runs waiting at `action_required` mean the lock is not yet in force. Once it is, finished work waits on its branch until
the release lands.

## Published claims

Before a release note, a changeset, a README line or a record is published: a note that lands several
changes leads with the order of actions, above all where honest new output looks like breakage; a
claim that work already planned will make false is corrected in the change that lands that work; a
stale figure is removed or given a producer, never re-typed with today's value; each claim is checked
against what it rests on and whether that was verified outside this tree; a derived figure names every
input, constants such as prices and rates included; and a change that makes a record authoritative
instead of recomputed says that its errors now persist until both the artifact and the record are
repaired.

## Role definitions are read when a session starts

A session reads the role definitions in `.claude/agents/**` once, when it starts; a pull inside the session does not
reach the roles it launches. When a pull inside a session changes `.claude/agents/**`, the window launches no role in
that session: it writes the handoff, and the work goes on in a new session. A night or other long prompt starts in a
fresh session opened after the pull. A PreToolUse hook on the Agent tool enforces this by refusing a role once the
definitions differ from what the session started with; this text only explains it.

The window pulls `main` only with `pnpm miko:pull`, never with `git pull`. The window's sandbox cannot write
`.claude/**`, and a `git pull` that cannot unlink a file there half-applies: `HEAD` stays while the other paths are
written, and old hooks call new scripts. When an incoming path is under `.claude/`, `pnpm miko:pull` pulls nothing
and prints the owner's pull command for the main tree; the owner runs it.

## Choosing the contour: cheap path or ladder path

The principle is *The cheapest contour that gives the required proof* in
[architecture/principles.md](principles.md), and the first step of `/plan`
([.claude/commands/plan.md](../.claude/commands/plan.md)) applies it: for each new task the contour is
chosen first, the cheap path (an ordinary session in its own worktree, `pnpm run
quality`, a pull request and CI, with no brief, witnesses, mutations or Ghost) or the ladder path (a
brief, witnesses and a Ghost). What fits each is listed there. The ladder is
not the default, and the cheap path keeps its discipline: CI and
[architecture/owner-merges.md](owner-merges.md) apply to it unchanged.

Work handed over has a card, and the journal, the shift report and the window's report only project it. The card is
one line, for a person and for the machine alike:
`#<id> <name> [<kind>/<milestone>/<size>/<contour>/<decision>] · depends <#id …|—> · blocks <#id …|—>`. The id is the
task's number in the parking list, the name a slug, `kind` is `implement` or `probe`, `size` one of `XS`, `S`, `M`,
`L`, `contour` `cheap` or `ladder`, `decision` `owner`, `auto` or `none`; the milestones are the project's: the
`milestones` list of its `construct.json`, which `intake --admit` and `task:start` hold a card to, or, with no list,
any slug or `—`; `blocks` may end in free text after its ids. The card is the owner's statement: the
machine checks its form and its mechanical consequences — a probe takes decision `none`, an implement task `owner`
or `auto` — and never re-classifies what it means. The window's report on a task opens with the card and then
the four signal fields of [0046](decisions/0046-four-signal-fields-and-their-sources.md), in their order:
`contract:`, `expect:`, `action:`, `result:`, each saying what it does not hold rather than staying empty; the first line
of its pull request description is the card.

A cheap-path task starts only through `task:start <branch> --card "<card>"`, which checks the card, cuts
`mc-<id>` from `origin/main` under the worktree home, `~/.construct/worktrees` (`CONSTRUCT_WORKTREE_HOME` moves it), not
beside the repository, and writes the journal start line carrying the card; a task with no start line was not
started on the cheap path, whatever its branch is called. A window never runs it: it asks the bus with
`pnpm bus:request tree.cut --card <N>`, and `task:start` in a session `windowModeOf` calls a window refuses with that
command before it touches git. The bus's two callers, the launch node and `tree.cut`, blank the window marks a bus raised
from a window inherited, so they keep cutting; a person in a plain terminal still runs it by hand. A failed
`git worktree add` removes the branch it created, so a refusal that says nothing was written holds. The bus removes a closed card's tree
(`removeCardTree` in `scripts/nodes/close/close-executor.ts`). Before it cuts anything, `task:start` passes the card through the intake
door: it takes a card only when the bus holds a `card.admitted` event for it, written through `pnpm intake` when it
sliced and confirmed the card, by `pnpm intake --admit <draft>` for a card amended or parked before the door, the
draft being always the body `pnpm intake --export '#N'` took from the bus, edited outside the repository, never a
parking file, or by a move into a lane; it reads no journal line, and a card with no such event, or one that changed since it, is refused
with nothing written. The one exception is `--without-intake "<reason>"`, which admits the card and records the flag and
its reason on the start line as `admission: {by: waiver}`; an admitted card's start line records `admission: {by: bus}`
with the event.
Waived or admitted, the entry line's `CONTRACT` takes the card's `touches` from `~/.construct/parking/<id>.md`, or
from `<dir>/<id>.md` under `--parking <dir>`; a missing file is named in it (`touches not recorded on the card: no
parking file for #<id>`), and a file whose card line is not the `--card` given is refused with nothing written. That
entry line carries `"schema":2`; the entry line `ghosts:launch` writes carries no `schema` and stays version 1. The
shift starts its tasks through the same `task:start`, so the door holds there too. It closes with `pnpm task:close <id> (--pr <N> | --report
<path>) --verification <word>`: a probe by its `report`, an implement task by its `pr`, or by its `report` while the bus
holds no pull request of the card, so a report never stands in for a review and a merge; `--pr` and `--report` together are
refused, and nothing closes a task whose start line carries no card. An implement task closes by a pull request only on its own: `task:close`, and the shift through it,
refuse with nothing written when the first line of the body names another card or the body cannot be read. A pull
request an owner decision shares closes with `--shared-by D-<N>`, an owner decision in force
that names both cards, and the line records it as `sharedBy`. That `event:path` line carries `verification`, and a closing line without that word
does not close the task: the board shows its verification as UNKNOWN until a line that carries it is written. The line
and the words are in
[AGENTS.md § The path line and its verification word](../AGENTS.md#the-path-line-and-its-verification-word).
A probe is run by `/probe` ([.claude/skills/probe/SKILL.md](../.claude/skills/probe/SKILL.md)).

Cheap-path cards run unattended. The bus launch node (`pnpm bus:launch`, [CONTRIBUTING.md](../CONTRIBUTING.md)) starts
each `who: shift` card from its admission, in its lane's order once its `depends` are merged, as a fresh headless
session in the tree `task:start` cuts. Once its pull request is open the bus merge policy decides it: a pull request on
an owner-merged path in [architecture/owner-merges.md](owner-merges.md) waits for the owner, and one that changes `src/`
or `templates/` with no matrix count line is refused with that reason. A card with `who: window` is the window's.

The risk is read in the same step, before the contour, by the table in `/plan`, which is the only statement
of the levels and their signs. Here the core has exactly three parts, each read
as critical: the mechanism of the ladder itself (the implement skill, the agent files, the
ladder script and check-acceptance); a write into a repository someone else owns (what `init`, `attach`,
`sync` and `detach` write, including the content of every carrier they write); and the security
invariants in [architecture/security-invariants.md](security-invariants.md). Every other
change under `.claude/**`, the rest of the own-instructions kind in
[architecture/owner-merges.md](owner-merges.md), is owner-merged with no brief, unless it shows another critical sign.
Five tasks from the journal are read by it after the fact.

| Task | What the change does | Sign | Risk and the contour it asks for | Chosen | Differs |
|------|----------------------|------|----------------------------------|--------|---------|
| allow-auto-merge, PR #365 | lets the agent arm auto-merge through an allow rule in .claude/settings.json | permissions, an allow rule that grants the agent a right | critical: ladder and a human | cheap, merged by the owner | yes: the ladder was not taken |
| detach-keeps-a-ledger-it-did-not-create, PR #374 | decides when detach deletes .construct/ in a user's repository | a deletion that cannot be rolled back, in a repository someone else owns | critical: ladder and a human | cheap, auto-merge | yes: neither the ladder nor a human |
| ladder-script-without-mjs, PR #375 | renames a file attach writes, and sync moves the old path in repositories that have it | a write into a repository someone else owns (no source path is named) | critical: ladder and a human | cheap, merged by the owner | yes: the ladder was not taken |
| changeset-style, PR #350 | a writing rule in CONTRIBUTING.md and one test on pending changesets | documentation and tests, the word points at the release path and the work publishes nothing | low: nothing beyond the cheap path | cheap | no |
| morse-v3, PR #314 | a tool under scripts/morse/ that runs only in this repository | tooling | low: nothing beyond the cheap path | ladder, for the proof it needed | no: risk does not lower a contour |

Morse is not introduced, and the classification is not designed in advance. Name the shots of a `visual:` card ([docs/cli.md](../docs/cli.md#a-visual-only-card)) in its pull request by `pr.body`.

## Ghosts

A Ghost, a ladder run in a session of its own, is started only by `pnpm ghosts:launch`, which checks
the owner's approval against the brief's hash (`pnpm ghosts:hash`). There is no hand route around it.
Approving a brief's hash is the permission to launch: the coordinating window then launches the Ghost
itself, after a dry run of `pnpm ghosts:launch` answered with anything but `yes`, which prints the
decision and opens nothing.
MORSE approves a brief of any risk with `pnpm ghosts:hash <brief> --by morse --card <N>`,
which computes the risk from the card's touches, refuses a card with an `unclear:` field, a fall or a revoked hash, a
brief that restates a line of the card's prose above its `Witnesses:` verbatim, and a forecast above its p75, and journals `event:approval` before it writes the line. The launcher accepts a morse line only
with that event and prints `by morse`; the owner revokes any approval with `pnpm ghosts:launch --revoke <sha256> --card
<N>` ([0053](decisions/0053-morse-approves-a-brief-the-risk-matrix-does-not-reserve-for-the-owner.md), [0058](decisions/0058-morse-approves-a-brief-of-every-risk.md)).
A ladder started by hand in a session opened for it runs only on the owner's explicit decision,
recorded as a row of the `policy` table in `status.md` before the session opens.
A brief that produced a working sketch names it on the line after its `/implement` line,
`Sketch: <branch> @ <sha>`, and the ladder starts from it: the launcher resets the card's tree to that
sha and moves HEAD back to `origin/main`, so the sketch is staged and the base the witnesses must be
red on is still `origin/main`. The exception is a brief that wants an independent implementation as
its witness, which says so, `Sketch: none — independent implementation is the witness`; a brief with
neither line is refused. The approval hash leaves the `Sketch:` line out and the approval line names the
approved sketch's sha; a sketch cut from an older `origin/main` is refused until it is rebased, and a
rebased one launches without a new approval only when `git range-diff` shows every commit as `=`,
otherwise it is refused with `re-approve`
([0043](decisions/0043-the-ladder-starts-from-the-sketch.md),
[0048](decisions/0048-an-approval-names-its-sketch-and-a-rebase-that-changes-no-commit-keeps-it.md)).
A rebased sketch that differs from the approved one only in a generated file `REGENERATED` in
`scripts/ladder/regenerated.ts` registers also launches without a new approval: the launcher runs that
file's check on the sketch after the install, frees the row with no session when it fails, and journals
`event:approval-carry` when it passes
([0052](decisions/0052-an-approval-carries-a-regeneration-and-a-review-carries-a-clean-update-branch.md)).

A Ghost runs in the tree and on the branch that its card's `task:start` line names; a task in the tasks
file is `{ id, brief, card }` and names no tree of its own. The launcher refuses a card with no
`task:start` line, a tree that is gone, on another branch, with uncommitted changes, or with commits
that neither `origin/main` nor the sketch holds. A relaunch on the same card runs in the same tree
under a new tasks id, and a ladder that ends blocked leaves the tree for the next attempt. `ghosts:cleanup` releases a done or blocked run
without a pull request whose brief's approval now names another sketch: it saves the work as a patch beside the
report, cleans the tree, and journals `event:superseded`; the tree and branch stay.

`pnpm ghosts:hash` prints the approval line only after a preflight, run in the repository it is started in
against `origin/main` fetched once and pinned: the build accepts the text; no witness names `origin/main`;
a Design that names a generated path says the implementer runs its generator without asking; every file
under `scripts/ladder/**` the brief names or the sketch adds has its row in
[ghosts-files.md](ghosts-files.md);
the sketch changes no Immutable path; then, in a clean worktree of the pinned base with nothing laid over
it, every Acceptance witness runs verbatim and exits nonzero for a reason other than a missing command,
and every Invariant exits 0, except that an Invariant with no witness the preflight can read is refused, and with a
sketch one whose command is the harness command is left to the harness run and printed as `I<n>: covered by harness`; with a sketch, staged on that base as the launcher stages it, every witness
and the harness command exit 0, the sketch's test files pass `eslint` without `--fix`, and a sketch that
touches an attach carrier passes `earlier-carriers --check`. A brief with ready witness files beside it
(`<brief>.witnesses/`) has them linted the same way. The first failure is named on stderr and no hash is
printed; the base sha and the time of each phase are printed on stderr either way.

`ghosts:hash` pins the base before the preflight starts, so `git fetch` runs before the P1 refusal of
an unread Invariant and the pin is not among the phase timings. A green preflight is remembered in the
handoff journal as `{"event":"preflight","sha256","base","witnesses","ok":true}`: `sha256` is the
approval sha256 of the `/implement` text, `base` the pinned sha, and `witnesses` a sha256 over the
paths and contents of `<brief>.witnesses/`, or `none` when there is none. A later `ghosts:hash` whose
three values match an `ok:true` line runs no witness and prints only the base, with `not run again`, on
stderr before the hash; any other text, base or witness file runs the whole preflight. A refused
preflight writes no line.

Window state lives in `status.md`, outside the repository, one row per window; each window edits only
its own row, with a one-line replacement. A tree is free only when its window writes `free`: a ledger
line `done` means the ladder finished, not that the tree was released, and until then others only read
it. A row marked `(by A)` was written by window A on another window's behalf and stands until that
window writes its own. Free writers are counted from the rows whose state is `free`. The `policy` table
holds the owner's decisions; only the owner, or a window at the owner's explicit instruction, edits
it, and a row whose condition is met gets "fulfilled, awaiting the owner's decision" appended, never a
rewrite.

Ghost worktrees are removed only with `pnpm ghosts:cleanup` (it carries the ledger); never `git worktree remove`.

A task is named by its component and its brief's version ("Launcher v0.1.1", "Ladder v5 (#271)"), an
issue number only in parentheses. A launch attempt lives in the journal, never in the name, and a batch
is named by its contents.

Before launching a `brief`, `scan` or `review` agent, the window prints that role's `role` line from
`pnpm ghosts:expect-sample` (median and p25–p75 of the last 20 runs of the role in `.construct/turns.jsonl`, or
`none` with its reason), and states it to the owner with both tokens and minutes, `review ≈ 119k · ≈ 4 min`; when the
sample holds no minutes it says `minutes not recorded` with the reason the command printed, never the tokens alone (Eli,
2026-10-07). While fewer than five runs of the role carry `startedAt`, that line reads `минуты: копится, n=k из 5`, `k` being the role's runs that carry it. With `--effort` the same command prints the task's contour, the sum of the step bands.

`CONSTRUCT_CLOUD` is one key: `1` sends work to the cloud, and any other value, `0` or unset among them, runs everything locally as before. With `CONSTRUCT_CLOUD=1` card bodies
and the `brief`, `scan` and `review` roles run as cloud sessions the window launches (routines) over the channel that
already works, a git branch and the final message; locally only the journal, intake, close and merge stay. `pnpm
ghosts:role <brief|scan|review> --task <id>` prints which route applies and the bus launch node spawns no
local session. A cloud review is accepted with `pnpm ghosts:verdict --from <ref> <path in ref> --commit <sha>`: the
verdict file and the report it names are read with `git show` and journaled as if given locally (Eli, 2026-10-08).

Every cloud prompt, a card body's or a role's, carries these lines besides the task, because a cloud session that
skips one turns `pnpm run quality` red after it pushed (#681, 2026-10-08):

```text
Register every file you add in every registry that lists its kind, in the same commit:
- a new scripts/ladder/** file: its row in architecture/ghosts-files.md with the kind ghosts or plain, the kind
  the card declares in creates:; name the kind in the final message;
- a new package.json script: its row in CONTRIBUTING.md § Scripts, and, when the harness does not run it, its entry
  in OUTSIDE_THE_HARNESS in tests/harness-membership.test.ts.
Push to the branch named above. Your final message is at most 1200 characters.
```

After every Ghost, a `scan` agent first runs a blind Design check (about two minutes). A blocker → a new attempt without a full review; none → the ordinary review.
This step is a trial until the first three Ghosts after 2026-09-28 have been through it; then the owner
keeps, changes or drops it.

### The ladder's four risks

Each is held by a test under `scripts/tests/` (D-154):

1. No journal, no `status.md`, the ladder still works: `bus/launch-node.test.ts` › `with no ghosts.jsonl and no status.md in the handoff, an admitted ladder card starts its brief step`; `ghosts/status.test.ts` › `with no status.md in the handoff the row reaches the bus and no file is created`.
2. Two falls in the bus, no third launch: `bus/launch-node.test.ts` › `a ladder card with two card.fell in the bus gets no launch task and spawns nothing`.
3. A brief changed after approval gets no Ghost on it: `bus/launch-node.test.ts` › `a brief edited after its approval is not launched on it`.
4. Launched once, never by the cheap path: `bus/launch-node.test.ts` › `an admitted ladder card is started once, by the ladder starter, never by the cheap one`.

### Two falls cut the task

A task that fell twice gets no third brief: it is cut into sub-cards (the owner, 2026-10-05, after #55
PR2). A fall is any of: the preflight found the base red (`base-red`); the ladder ended other than
`done` (`ladder-not-done`); the review found a hole that needs a new brief (`review-hole`); the session
went to a handoff without a pull request (`handoff-without-pr`); the brief's hash was recomputed after
approval more than once (`hash-recounted`).

The journal counts falls by card number. `ghosts:launch` writes `ladder-not-done` itself when a Ghost
ends other than `done`; the window records every other fall as it sees it, with
`pnpm ghosts:launch --tasks <file> --fall <kind> --card <N>`. A launch whose card already has two falls
is refused with "cut the task". Only the owner overrides it: the window then relaunches with
`--owner-allows <N>`, which writes an `owner-allows` line into the journal before the entries.

After the second fall the window stops, opens the sub-cards through `construct intake`, and shows them
to the owner. Cutting rules:

- the sub-cards' touches do not overlap;
- no more than about six files per pull request;
- the mechanism goes apart from agent prompts and from attach templates and carriers, and documents go
  apart from both;
- generated files (`earlier-carriers.json` and the like) are regenerated by one sub-card only, the last.

## Mutations

A mutation is applied only with `construct mutate apply` and undone only with `construct mutate judge`:
judge restores the file from the copy apply took, uncommitted changes included, checks it byte for byte
and deletes the record. Undoing a mutation with `git checkout`, `git restore` or `git stash` is
forbidden: each restores from git, not from that copy, and erases whatever the tree held uncommitted
(#139, #153). A mutation applied by hand, an editor or `sed` is forbidden for the same reason. Every
prompt the window writes for a subagent that mutates carries the same line. The hook that refuses
those commands while a `.construct/mutations/<id>.json` is open is #162.

## Giving the verdict

The depth of the review follows the card's risk level, and one function, `reviewDepth` in
`scripts/ladder/verdict.ts`, maps a level to a depth; the ladder's review step (the Ghost
verdict) and the shift chain's step wait both read it, from the risk `riskReading` gives the card's
touches. R4 gets no review agent: the witnesses and CI decide, and the chain arms the pull request
with no verdict line, but only after `riskReading` over the pull request's changed files reads R4
too; the deeper of the two decides, so a changed file above R4 sends it to the review wait. An empty
set of touches or changed files, or files the chain could not read, is a full review, never none.
R3 gets a short review of the diff only: no Design scan, no mutations, no
Design walk, and the verdict goes through `ghosts:verdict` as before, and after an update-branch
through `ghosts:verdict --commit <new head>`.
R1 and R2 get the full review: the witnesses, the mutations and the Design walk. The chain records
the depth as `review` on its `event:chain` wait line. The baseline to compare against is the
review-minutes-baseline probe (#707): on 2026-10-08 a median of 8.8 minutes from ready to verdict, R3
3.0 and R2 8.7.

The coordinating window gives the verdict. A small divergence from the brief is merged, with a
follow-up issue that names it. Opening an issue is never forbidden, but once more than ten are open,
the evening triage takes each one: close it, fold it into a wave, or drop it.
