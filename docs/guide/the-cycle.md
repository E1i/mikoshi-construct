# The development cycle

The construct exists so that a repository can be handed to a coding agent without hoping for the
best. The cycle below is what the tool bootstraps; each step produces an artifact the next one reads,
and the only step allowed to declare success is the one that runs your quality gate.

```
  init ──▶ discover ──▶ plan ──▶ implement ──▶ verify ──┐
                         ▲                              │
                         └──────── escalate ────────────┘
                                                        │
                    sync ◀── a new release lands ◀───────┘
```

## 1. `init` — the baseline

`construct init` writes the policy, the harness, the contract and the agent instructions, and records
in `construct.json` exactly what it wrote. Nothing after this step guesses what the baseline was: the
record is read, not inferred.

## 2. `/construct-discover` — the repository describes itself

The CLI never interprets your code. It detects facts — package manager, layout, workspace packages,
which files already exist — and everything requiring judgement is left as a marked block for the
agent:

> product · module map · commands · composition roots · dependency policy · high-effort areas ·
> composition · security invariants · defects vs accepted variance · open questions

Discovery fills them by reading the code, and the manifest records provenance: where each marker
lives, who authored it, and the hash of the tree it was written against. Two runs produce different
prose — discovery is not reproducible and does not claim to be — but the question *was this written
by the construct or by a person* always has an answer.

Run it again when the repository has moved: after a large refactor, a new app in the workspace, or a
boundary you have changed on purpose.

## 3. `/plan <feature>` — tasks with criteria, not a wish list

Planning turns a feature into two to six tasks, each independently verifiable, each with two to four
acceptance criteria a harness run or a test can confirm, and each classified `low`, `medium` or
`high`.

Two rules earn their place here, both learned the hard way:

**A criterion is verified by what the task changes itself.** If satisfying it needs an action outside
the task — a file written by a later step, a command someone runs by hand — it belongs to that task,
not this one. Criteria of the form *after X happens, assert Y* are the usual disguise.

**Contract and composition first.** Tasks are ordered so the contract and the composition model
change before the implementation that conforms to them, and before anything consuming the new
behaviour.

A third rule governs the criteria themselves and is recorded rather than restated here: **an
acceptance is red before the implementation exists**, because a criterion that cannot be shown
failing is a statement of intent whatever its wording. That rule, the two stops it carries and the
condition it depends on are
[decision 0027](https://github.com/E1i/mikoshi-construct/blob/main/architecture/decisions/0027-an-acceptance-is-red-before-the-implementation-exists.md).
Once the implementation is green, a criterion that guards a property is shown red again under one
named plausible wrong implementation
([decision 0029](https://github.com/E1i/mikoshi-construct/blob/main/architecture/decisions/0029-an-acceptance-is-red-under-a-named-wrong-implementation.md)).
`construct mutate apply` applies that wrong implementation from the brief, you run the suite with the
JSON reporter, and `construct mutate judge` restores the file from its copy and reads the outcome
from the report — see [the reference](/cli#construct-mutate).

Work often arrives as a retelling rather than a feature. The `intake` skill slices one into parking
cards — one card per change, every field the retelling does not settle marked unclear and left to a
person — and `construct intake` numbers them past every pull request and issue you hand it, checks
each card with the grammar `task:start` reads, and writes them to `~/.construct/parking`, outside the
repository — see [the reference](/cli#construct-intake). `pnpm task:start <branch> --card "<card>"`
reads the card's `touches` back from there, or from the directory `--parking <dir>` names, into the
contract it prints and records; a missing file is named in that contract, and a file holding another
card line is refused. A card already in the bus is edited there with `construct-intake --amend <#N>`,
never through a file.

## 4. `/implement <task>` — the ladder

Implementation starts at the lowest reasoning class the task can carry, under stronger constraints
rather than looser ones: implement only what was asked, follow the neighbouring pattern, add no
abstraction and no dependency, never weaken a test, ship the test with the logic.

See [the reasoning budget](/guide/reasoning-budget) for what each class means and what it costs.

Each run ends with one call, `construct run-record`, which records what the ladder did: one line in `.construct/runs.jsonl` where no bus is wired, and an event on the bus through `construct-intake run-record` where one is, see [the reference](/cli#construct-run-record).

`construct board` shows where each task stands while it runs, on one screen: Flow, the live Backlog, and Services with the window and its subagents, all read from the bus; without a bus it reads the ladder runs in `.construct/runs.jsonl` and the open pull requests, see [the reference](/cli#construct-board).

An agent the factory did not start can work a card too: `construct mcp` is an MCP server with five tools, from taking the card to handing in its evidence, served by `construct-intake mcp` in any repository that has a bus, see [the reference](/cli#construct-mcp).

The bus and the board live per repository, in `~/.construct/<owner>--<repo>/`, `<owner>/<repo>` read from the git remote of the checkout (`origin` first). The launchd job `scripts/supervisor/launchd/dev.mikoshi.bus.plist` starts the bus in the checkout `CONSTRUCT_FACTORY_DIR` names, so set it once with `launchctl setenv CONSTRUCT_FACTORY_DIR <checkout>` before loading the job; without it the job exits 1 and only `~/.construct/dev.mikoshi.bus.log` says why. The job passes no `GH_TOKEN`: gh answers with its active account.

## 5. Verify — the step that is allowed to say "done"

The implementer does not mark its own homework. A separate agent runs the repository's harness
against the working tree and returns a structured verdict: did it pass, what failed, did the diff
touch a contract, **and was a test deleted, skipped or narrowed**.

That last flag is the whole reason the step exists. An implementation can be made green by lowering
the assertion instead of raising the code, and that change passes every test by construction. When
the flag comes back true the run does not advance — the next attempt is told to restore the test and
make the implementation pass it.

Escalation is by evidence: a failed rung retries at the same class with the failure in hand, then the
next class up. Ambiguity goes to design, never to a guess.

## 6. `sync` — when a new release lands

New templates do not reach a repository by magic and never by re-running `init`.
[`construct sync`](/guide/upgrading) replays today's templates against the record the manifest cut,
classifies every path, reports, and writes only behind `--apply` — and only the paths it can prove
the construct owns.

## Who does what

| Step | Who runs it | What it may not do |
|---|---|---|
| `init` | You | Overwrite anything you wrote |
| `/construct-discover` | The agent | Invent what it cannot read in the code |
| `/plan` | The agent, reviewed by you | Write a criterion its own task cannot satisfy |
| `/implement` | The agent | Report success on its own verification |
| Verify | A separate agent | Edit the tree it is judging |
| `doctor` | You, or CI | Execute anything from the repository it inspects |
| `sync --apply` | You | Touch a conflict, a removal, or a merged file |

## What the cycle does not promise

It does not promise that an agent will write good code. It promises that a change which passes is a
change your harness accepted, that a weakened test is reported rather than absorbed, and that every
claim the tool makes about your repository is one it can point at evidence for —
[including the ones it refuses to make](/guide/what-it-refuses-to-claim).
