---
name: intake
description: Slice a person's free retelling of work into parking cards — one card per change, every field the retelling does not settle marked unclear, numbers assigned by construct intake, never by memory.
user-invocable: true
argument-hint: <the retelling, as the person said it>
---

Slice the retelling in `$ARGUMENTS` into parking cards. You decide what the retelling means; `construct intake`
numbers the cards, writes them in the parking format and checks each one with the same grammar `task:start` and
the shift read. There is no second format: never write a parking file by hand.

## 1. Slice

One card per change that merges on its own: one task, one branch, one pull request. Keep the person's order; a
card that needs another one first names it in `depends`. For each card settle:

- `name` — a slug of a-z, 0-9 and `-`.
- `kind` — `implement` (a change, in main once the bus records its pull request merged) or `probe`
  (knowledge, closed by its report).
- `milestone` — one of the closed list the card grammar holds; a refusal from `construct intake` prints it.
- `size` — `XS`, `S`, `M` or `L`.
- `contour` — `cheap` or `ladder`; `decision` — `owner` or `auto` for implement, `none` for probe.
- `touches` — the paths the change may edit, repository-relative, `*` only as a trailing `/**`.
- `depends` / `blocks` — another card of this draft by its `name`, or an existing card as `#<id>`.
- `who` — `shift` for a card the unattended shift may take, otherwise `window`.
- `task` — what to do, in the person's words where they are precise.
- `witnesses` — how the result is shown to hold, as fields: `id` (`W1`, `W2`, …), `run` (the command), `test` (the
  name for `vitest -t`, or `null`), `head` and `base` (`pass`, `fail` or `exit:N`), `proves`.
- `runs` — tests to run beside the touches, as a field: a list of test paths and trailing `/**` globs. `construct intake`
  adds the tests that cover the touches to it.

Prose in `task` is explanation only: a witness or a run written there as a `Witnesses:` heading or a `Runs:` line is
not a field.

## 2. Mark what is unclear, never guess it silently

A field the retelling does not settle goes into the card's `unclear` list as `{ "field", "reason" }`, with the
value you chose and why in the reason:

- `contour` and `decision`: leave them out. `construct intake` sets `ladder` and `owner` and marks each.
- `name`, `kind`, `milestone`, `size`, `touches`, `task`, `witnesses` have no default. Ask the person for any of
  them the retelling does not give; `construct intake` refuses a card that lacks one.
- In a repository reached through `construct attach`, the milestone list is not that repository's own: give an
  explicit milestone from the list and mark `milestone` unclear.
- A number the person names for a card is not used: `construct intake` assigns every number.

A card with an unclear field is not admitted: it holds the whole draft until the field is settled in the draft.

### Declare every choice

A draft carries `choices`, the list of every choice it makes, each `{ "question", "options", "answer", "by" }`:
the question, at least two options, the answer, and who gave it. `answer` and `by` come together; leave both out
while the choice is open. Never answer for the person. The field is required, and an empty list needs
`choicesChecked`, a sentence saying what was checked.

For each new write or call the task names between two modules, read `ALLOWED_INTERNAL_IMPORTS` in
`eslint.config.mjs` and the declared module boundaries first. A route they forbid is a choice, not a fact: put it in
`choices` with the routes that are allowed as its options.

A choice with no answer holds the whole draft, as an unclear field does. Ask the person all the open points at once,
write each answer into the draft and run the command again. Intake cannot prove that an empty list is true.

A card of size `L` needs `whole`, the reason it cannot be cut.

## 3. Write the draft and run intake

Write the draft outside the repository, for example `~/.construct/intake/<date>-<slug>.json`:

```json
{ "choices": [ { "question": "…", "options": ["…", "…"], "answer": "…", "by": "…" } ],
  "cards": [ { "name": "…", "kind": "implement", "milestone": "…", "size": "S", "touches": ["src/…/**"],
  "depends": [], "who": "shift", "task": "…",
  "witnesses": [ { "id": "W1", "run": "…", "test": null, "head": "pass", "base": "fail", "proves": "…" } ],
  "runs": ["tests/…/**"], "unclear": [] } ] }
```

Card numbers are shared with pull requests and issues, so write every number already taken to a file beside the
draft and hand that file over:

```bash
{ gh pr list --state all --limit 1000 --json number -q '.[].number'
  gh issue list --state all --limit 1000 --json number -q '.[].number'; } > <draft>.taken
construct intake --draft <draft.json> --taken <draft>.taken [--parking <dir>] [--dry-run]
```

`construct` is the installed CLI; `npx mikoshi-construct intake …` is the same command. In the repository that
builds construct, run it from the sources instead, `pnpm --silent dev intake --draft … --taken …`, so a global
older than the sources is not the only way in. The parking defaults to `~/.construct/parking`, outside the
repository, so an attached repository gets no file from this step.

`construct intake` checks each card against the repository `--dir` names (default: the current directory) and
against the closed and merged cards the bus records, and corrects what they settle: a `touches` path that does
not exist, a `depends` or `blocks` on a card the bus already holds closed or merged. A card with a correction is
not parked until a person has seen it:

- Without corrections, the cards are parked at once, exit `0`.
- With corrections, nothing is parked: every card is printed with its `corrected:` lines and a token, exit `2`.
  Show the person the held cards and their corrections. Once they confirm, run the same command again with
  `--confirm <token>`; a token for a different list of corrections is refused as stale and parks nothing.
- `--auto-confirm` accepts corrections in advance and parks at once. It is off by default; use it only when the
  person asked for it.
- With an open choice or an unclear field, nothing is admitted: every open point is printed with its options, exit `3`,
  and a bus-wired run opens one owner wait that lists them all.

Every parked card is recorded in the bus as one `card.admitted`, with its confirmation (`none`, `person` or
`auto`) and its corrections. A confirmed card keeps the `who` of the draft: confirmation, not `who: window`, is
what holds a corrected card back.

To amend an admitted card where the bus is wired, use `construct-intake --amend <#N>` or `pnpm bus:request amend --card <N>`:
`docs/cli.md`, "Amending an admitted card" and "Amending by request", says what each edits. For an edit they do not cover,
take its body with `pnpm intake --export '#N'`, edit it in a draft
outside the repository and hand it in with `pnpm intake --admit <draft>`; the draft is always taken from the bus with `pnpm intake --export '#N'`, never looked for in a parking directory.

## 4. Report

Report each card line `construct intake` printed and every `corrected:` and `unclear:` line under it. On exit `2`,
report the held cards, their corrections and the token, and wait for the person before running `--confirm`. On
exit `3`, report every open point with its options and wait for the person's answers. If it
refused, report its reasons and fix the draft; never edit a written card to get past the grammar.

This skill slices and hands over; `construct intake` checks and holds. It does not start a task.
