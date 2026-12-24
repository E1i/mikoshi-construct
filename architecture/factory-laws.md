# The laws of the factory

A class is one kind of defect the factory kept repeating. Each class listed here has a law, and each law is held
by tests. This document explains them to a person. The list itself lives only in
[scripts/contract/factory-laws.ts](../scripts/contract/factory-laws.ts), and
`scripts/tests/contract/factory-laws.test.ts` fails when the two disagree.

The ratchet row `factory-laws-unwitnessed` counts the classes whose law is not fully held. A class counts when it
has no card, when one of its cards has no witness yet, or when a named witness is not a live test in the tree: the
file is gone, no test has that title, or the test is skipped. Release 0.51 waits for the row to reach 0
(owner decision D-1157).

A card that is still open is listed with no witness. After it merges, a later change names its test in the list and
here, and `pnpm generated:update` lowers the row. A title that ends in `%s` belongs to a test that runs once per case.

## C1 — a prediction is not a contract

**Law.** The factory checks what a card or a session really did against the authority of the owner, and never stops a card because reality differs from a prediction.

A prediction made before the work, such as the list of paths a card will touch, used to stop the card as soon as the
work differed. Launch now widens the card to the files its own change leads to, and a line moved between two files is
no longer read as a new command. A path the owner reserved still stops the card.

- Card #3022: `launch widens a direct importer of a touch and records scope.widened on the admission`, in `scripts/tests/nodes/launch/launch-widens-within-the-concept.test.ts`.
- Card #3022: `launch widens the registry row of a module file the card creates`, in `scripts/tests/nodes/launch/launch-widens-within-the-concept.test.ts`.
- Card #3023: `a command line moved unchanged from one file to another is not a new command`, in `scripts/tests/policy/moved-line-is-not-a-new-command.test.ts`.

## C2 — the smoke certifies the candidate

**Law.** The consumer smoke reads the real result of every role on the candidate head, and a red caused by the environment is reported as such and can be rerun on the same head.

A release was blocked by a red that said nothing about the release, such as a tool missing on the machine, while a
push that failed was read as a success. The first card tells the two kinds of red apart. The second one runs an
environment red again on the same head.

- Card #3017: `a missing tool posts error and names the capability, not failure`, in `scripts/tests/release/consumer-smoke.test.ts`.
- Card #3017: `a git push that printed a fatal line is failed even when the call reported no error`, in `scripts/tests/release/consumer-smoke.test.ts`.
- Card #3024: `an error status starts the smoke again on the same head until three errors stand on it`, in `scripts/tests/release/smoke-on-version-head.test.ts`.
- Card #3024: `a failure status is final for its head`, in `scripts/tests/release/smoke-on-version-head.test.ts`.

## C3 — an owner move reaches the window

**Law.** Every owner move written into the bus wakes the window that must act on it, quiet mode included.

The owner answered, the bus recorded the answer, and the window slept on. Every kind of owner move now wakes it, and
an answer that starts no work raises an alarm.

- Card #3025: `a quiet watch wakes on every owner move the bus records`, in `scripts/tests/window/owner-move-wakes-the-window.test.ts`.
- Card #3025: `an owner answer that queues nothing on a stopped card or on no card raises one alarm for the window`, in `scripts/tests/window/owner-move-wakes-the-window.test.ts`.

## C5 — derived files have one command

**Law.** One command rebuilds every file derived from the tree, so a new file needs no registration by hand in a generated record.

A new file left several generated records stale, and a session had to know which command rebuilds each one. There is
one command now, and a derived file it leaves out must say why.

- Card #3026: `every registered derived file is rebuilt by generated:update or carries a reason`, in `scripts/tests/core/generated-update.test.ts`.

## C6 — the gate does not depend on where it runs

**Law.** The gate gives the same verdict in any tree and in any session that runs it.

The same commit was green in one place and red in another. The causes were the variables of the launching session,
tools killed by the host, packages linked from a neighbour tree, and a native file macOS refused in every tree that
shared its inode with the pnpm store.

- Card #2907: `the shared test setup clears every variable that names the launching session`, in `scripts/tests/scratch/session-env-cleared.test.ts`.
- Card #3027: `a witness the host kills once is run again and takes the second verdict`, in `scripts/tests/nodes/witness/killed-check-is-not-red.test.ts`.
- Card #3027: `a launcher killed with 137 is recreated with the same content and the step is repeated once`, in `scripts/tests/ports/bin-launcher.test.ts`.
- Card #3098: `every start of a launcher goes through the repair or carries its reason`, in `scripts/tests/ports/every-bin-launch-is-repaired.test.ts`.
- Card #3028: `a tree whose package links into a neighbour tree is not whole and is installed again`, in `scripts/tests/ports/tree-with-foreign-modules.test.ts`.
- Card #3147: `an install leaves executables and .node files as copies and the other files linked`, in `scripts/tests/ports/native-files-load.test.ts`.
- Card #3147: `a native file that does not load is replaced by a fresh copy before the session starts`, in `scripts/tests/ports/native-files-load.test.ts`.
- Card #3195: `every launcher of a tree is a fresh copy before the session starts`, in `scripts/tests/ports/native-files-load.test.ts`.
- Card #3195: `a tree whose vitest, tsc or eslint does not start gets no session`, in `scripts/tests/ports/native-files-load.test.ts`.

## C8 — a shown command works where it is shown

**Law.** Every command the factory shows comes from one registry that knows where it runs, and each one works from the installed package.

The factory told people to run commands that exist only in its own repository. The card brings the registry of
commands and a test that starts each of them from the installed package.

- Card #3029: `every bin of the package has a registry row and every row names a bin of the package`, in `scripts/tests/supervisor/consumer-commands-resolve.test.ts`.
- Card #3029: `every registered command answers --help from the installed package`, in `tests/package-factory.test.ts`.

## C9 — sync covers what it ships

**Law.** What a shipped tool leaves in a consumer tree is covered by the files sync owns, and the rules a repository gets follow the stacks detected in it, not the preset.

A shipped tool wrote a folder that turned the lint of the consumer red, and a web application inside a monorepo got no
frontend rules. A consumer cannot repair either one without leaving the files sync owns.

- Card #3030: `the shipped gitignore ignores every folder a shipped tool writes`, in `tests/tool-output-ignored.test.ts`.
- Card #3030: `every shipped eslint config ignores every folder a shipped tool writes`, in `tests/tool-output-ignored.test.ts`.
- Card #2966: `a monorepo gets .claude/rules/css.md with a web package apps/web and does not get it without one`, in `tests/sync-replay.test.ts`.

## C13 — a card has one identity

**Law.** A card number is unique over the whole history of the bus, a draft is admitted once, and every edit of a written card has one standard command.

A second card under a used number was read as already merged, so its dependants started too early. The first card
refuses a draft that was admitted before. The second one gives the missing edits their command.

- Card #3018: `the same draft admitted twice is refused and names the card it already is: %s`, in `tests/intake-factory-numbers.test.ts`.
- Card #3020: `an amend with --clear-unclear removes the answered unclear line and keeps the others`, in `scripts/tests/bus/card-amend-request.test.ts`.
- Card #3020: `an amend with --revive queues a dropped card again under its own number`, in `scripts/tests/bus/card-amend-request.test.ts`.

## C14 — a wait ends with its cause

**Law.** A wait or an alarm is closed by the same event that removes its cause.

Alarms and waits stayed on the board after the problem was gone, so the board no longer showed what needs attention.

- Card #3032: `an alarm is cleared once when its card merges, its pull request closes or its head moves`, in `scripts/tests/supervisor/wait-lifts.test.ts`.
- Card #3032: `a stop on a question is lifted by an amend of its card and queues the launch again`, in `scripts/tests/supervisor/wait-lifts.test.ts`.

## C16 — a ready card reaches the merge

**Law.** A card with a review pass on its head and green required checks reaches the merge without a human or names why it does not, and an owner who accepts it as is sends it to the merge; a card no session could write is refused at admission, not at launch; a technical refusal that does not lift itself raises an alarm at once and wakes the window.

Pull requests with a pass and green checks stood for hours with no record of the reason. The first card makes every
skip name its reason. The second one takes an answer that accepts the work as is to the merge. The third one refuses
a shift card with a path closed to card sessions while it is being admitted, where it used to stop at its launch. The
fourth one raises one alarm at the first merge or launch refusal that only an amend, a new head or a person can lift.

- Card #3033: `a ready pull request unmerged past the limit raises one ready_unmerged alarm that names why it was skipped`, in `scripts/tests/bus/merge-node.test.ts`.
- Card #3033: `every open pull request with a pass on its head is a merge candidate or a skip with a reason`, in `scripts/tests/bus/merge-node.test.ts`.
- Card #2444: `accept past the round limit queues the merge, opens no answer round and leaves the card body unchanged`, in `scripts/tests/window/round-limit-answer-keeps-a-cut.test.ts`.
- Card #3080: `a shift card whose touches reach a path closed to card sessions is refused at admission and admits nothing`, in `scripts/tests/intake/closed-path-is-refused-at-admission.test.ts`.
- Card #3080: `a window card with the same path and a shift card with an owner patched hook are admitted`, in `scripts/tests/intake/closed-path-is-refused-at-admission.test.ts`.
- Card #3079: `a merge refused with outside_touches raises one alarm at once that names the paths, while its task waits in the queue`, in `scripts/tests/bus/merge-refusal-wakes-the-window.test.ts`.
- Card #3079: `a launch refused with sandbox_unmet stops the card and raises one alarm that names the paths`, in `scripts/tests/bus/merge-refusal-wakes-the-window.test.ts`.

## C20 — a waiting card blocks nobody

**Law.** A card with no live task does not hold its lane against others, and every window request ends done or refused.

A card that waited for another card held the lane that other card needed, so neither could move. A request that threw
an error stayed without an answer and blocked the ones after it.

- Card #3021: `a card starts past a sessionless holder of its lane that depends on it through another card`, in `scripts/tests/bus/startable-without-holder-starts.test.ts`.
- Card #3021: `a window request that throws is refused with its error and the next request is executed`, in `scripts/tests/bus/no-silent-waits-requests.test.ts`.

## C21 — a node never switches off in silence

**Law.** When the end of a mode term switches a node off, one owner wait opens at that moment and the older shard waits close.

The mode term ended, the bus stopped merging, and nobody was told. The owner now gets one wait with the time, the
number of ready pull requests and the command that renews the term.

- Card #2919: `the term end opens one owner wait naming the time, the ready PRs and the renew command`, in `scripts/tests/supervisor/term-end-opens-owner-wait.test.ts`.
- Card #2919: `a second tick after the term end opens no second wait and older shard waits are closed`, in `scripts/tests/supervisor/term-end-opens-owner-wait.test.ts`.

## C24 — a dependency always names its blocker

**Law.** A dependency never holds a card without a recorded blocker, and the alarm on an idle slot reads the same predicate as launch.

A card that depends on a card the bus does not hold waited with no blocker shown, and the idle slot alarm named cards
that launch was holding on purpose.

- Card #2679: `a planned card launch holds for a beating session, a hold or a standing tree raises no idle_slot alarm`, in `scripts/tests/bus/lane-chain-only-real-overlap.test.ts`.
- Card #3019: `a draft whose depends names a card the bus does not hold is refused and nothing is admitted`, in `tests/intake-depends-bus.test.ts`.
- Card #3019: `a queued card whose parent has no body in the bus raises one dependency_absent alarm that names both`, in `scripts/tests/bus/reducer.test.ts`.

## C26 — one chosen GitHub account

**Law.** Once the owner chooses a GitHub account by flag, every write of the factory runs under it, in any repository.

The factory wrote to GitHub under whichever account was active on the machine, and its writes were refused when the
owner switched to another one.

- Card #3034: `a git push of a node carries the token of the chosen account in its environment and not in its arguments`, in `scripts/tests/supervisor/gh-account-flag.test.ts`.
- Card #3034: `every command that reaches the remote runs under the chosen account, and a local one does not`, in `scripts/tests/supervisor/gh-account-flag.test.ts`.

## C30 — an owner question goes to the owner

**Law.** A stop whose question names an owner decision opens an owner wait on its first occurrence and is never sent back to an answer round.

A question only the owner can answer went back to the agent, which asked it again. The launch node and the answer node
now recognise it with one function.

- Card #3035: `an answer question that asks for a re-cut or names a decision the owner kept opens an owner wait on its first occurrence: %s`, in `scripts/tests/nodes/owner-only-question-mutations.test.ts`.
- Card #3035: `a launch stop that asks to widen to an R1 path is question.owner and opens an owner wait`, in `scripts/tests/bus/outside-touches-stop.test.ts`.
- Card #3035: `a second question on the same closed wait opens an owner wait and is not denied again`, in `scripts/tests/nodes/owner-only-question-mutations.test.ts`.
