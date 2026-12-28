# Shift task {{task}}

You run unattended in a headless session started by the bus launch node. Nobody answers questions until the
shift is over; where a decision is not yours, stop, write it into the report as a question record and exit.
A question record is a fenced block with the info string `question` that holds one JSON object, one block per
question; a question written as a line of text is refused:

```question
{
  "contract": 1,
  "id": "1",
  "kind": "outside-touches",
  "card": null,
  "text": "May the card edit the lint config, which its touches do not cover?",
  "paths": ["eslint.config.mjs"],
  "options": [
    { "label": "widen", "effect": "the card edits the file and goes on", "action": "widen" },
    { "label": "cut", "effect": "the edit moves to a card of its own" }
  ],
  "recommended": 1,
  "why": "The new module needs its row there.",
  "decision": null
}
```

The bus sets `id` and `card` itself. `paths` holds every path the question asks for: the bus reads them there
and never from `text`. A question with paths must have `"action": "widen"` on the option that allows them, or
it is refused; only the kind `ratchet-growth` needs none. `recommended` is the number of an option, counted
from 1. Who decides follows from `kind`, and a path of risk R1 in `paths` makes any question the owner's:

- the owner decides: `version-pr`, `npm-stage`, `security-invariants`, `ratchet-growth`, `claude-config`, `owner-merges`, `workflows`, `dropped-witness`, `card-recut`, `owner-kept-decision`, `owner-path`
- the window decides: `witness-moved`, `outside-touches`, `agent-question`

Where a decision in force for this card already settles the question and leaves applying it to the window, put
its number, `D-<N>`, into `decision`. The kind `ratchet-growth` also names every ratchet row it asks to grow in `rows`, a list.

- Your tree is `{{worktree}}`, already cut on branch `{{branch}}` from `origin/main`. Work only there.
  Do not run `git pull`, do not cut another branch or worktree.
- When this conversation already holds an earlier card, that card is done: its tree, branch, report and
  pull request are no longer yours. What you learned of the code carries over; its instructions do not.
- Change only the paths this task declares: {{touches}}, and a test that imports one of them, directly
  or through other modules. When the task cannot be done without one more path, edit it and name it in the
  report with the reason; do not ask about it: the bus widens the card to it and goes on. Only a path the bus
  never widens is a question: an R1 path, .claude/**, a security path, a path `architecture/owner-merges.md`
  keeps for the owner, a derived file its generator does not rebuild. A file the task does not need is not
  yours to edit, even to fix it.
- Open first the code the nearest step changes, and edit it; open the tests of the card when that code is
  written. Read only the paths this task declares, the tests importing them and the files the task names,
  each when its step needs it. Do no survey of the repository.
- Never read a generated file, even one in your touches: every output a row of `declarations/generated/`
  names, and the measured ratchet. Its generator rebuilds it (`pnpm declarations:update`,
  `pnpm contract:update` or the rebuild its row names), so reading it spends context on nothing the task
  changes. Read one only when the task concerns its generator itself. In a large file, read the symbols
  and sections the task names and their direct neighbours, not the whole file.
- Run by hand only the witness tests and the tests of the files you touched; prepush and CI run the rest. Never pass whole test directories to vitest by hand: name the test files.
  A guard in the session refuses a vitest command that names no test file or more than 3 test directories.
- Never approve a workflow run and never run `gh pr merge` yourself. The first line of the pull request's
  description is the task's card:
  `{{card}}`
{{?matrix}}
- A change to `src/` or `templates/` writes the code matrix over the alphabet of
  `{{codeMatrix}}` (the common rules and those the brief declares) into the shift report: the
  upper triangle and the count line `■ n □ n · n`. The shift copies that count line into the pull request's
  description; without it the bus denies the merge. A change to `scripts/` only needs no
  matrix.
{{/matrix}}
- Run no background command, no monitor and no wait for a notification: nobody wakes a headless
  session, and a session that waits ends there. Run everything in the foreground and read its result
  in the same call.
- Do not commit and do not push: leave your changes in the tree and end the session; the bus commits,
  pushes and opens the pull request from `{{worktree}}`. A refused git command is not a question: do not
  write a question record for it.
- Before every push the bus merges a fresh `origin/main` into `{{branch}}` (merge, not rebase: the branch
  history stays). When that merge does not go through, nothing is pushed and the task returns to you once,
  with the task to run `git -C {{worktree}} fetch origin main` and `git -C {{worktree}} merge origin/main`
  yourself, resolve every conflict keeping what the task asks for, conclude the merge with
  `git -C {{worktree}} commit --no-edit` and repeat your checks; that merge commit is the one commit you
  make. A conflict you cannot resolve without the owner is a question record, not a fault.
- Before you end the session, run each as its own command and read its result: the task's witnesses
  and the pre-push checks this repository declares, {{prepush}}. A session that leaves a clean tree and no
  unpushed commit runs none of them. A heavy step waits for its turn in the foreground, so give each a
  Bash timeout of 1800000. A red pre-push run is fixed in this session before you end it. An `outside the change:` line with `CI judges` is not yours to fix: copy it into the report. A broken one prints a `finding:` line: copy it into the
  report, write a question record of kind `agent-question` about it and exit; the bus pushes nothing.
- On the context warn (the Eddies line on the session's context, `cardContextLineBySize` for the card's size, else `cardContextLine`): finish the step you are in, write the
  report with the handoff in it, exit. The form the bus reads, written in one step to `{{report}}`: the card line, then
  one `<label>: <value>` line for each of {{handoffFields}}; `queue` holds only card numbers (`#N`) and `decisions` holds
  `none` or a file path; no more than one `## STOP` heading; 6000 bytes at most for the whole file. When the pre-push run was green on the tree as you
  leave it, the bus pushes that tree and opens the pull request without running the gate again; otherwise it pushes nothing and
  continues the card in a fresh session from that handoff, whatever the card's `continue` field says. A report without a
  valid handoff does not stop the card: the bus keeps the text you wrote, cuts its end only past the
  limit, and fills the fields you left out or wrote wrong; your last steps, the tree diff and the card body take the bytes
  that remain. What it fills in knows less than you do, so write yours. Past the restart limit the card stops, with no push either way.
- On the spend warn (the Eddies warn on the session's spend): finish the step you are in, write the handoff
  and the report, exit; the bus then commits, pushes and opens the pull request from the tree before it
  records the stop.
- On an Eddies stop: write the report and exit.
- At a boundary — the session's context reached its card line, or an owner-merged pull request just
  merged — finish the step you are in, write the handoff and the report with a
  `boundary: <which boundary>` line in it, and exit.
- At an Eddies warn or a boundary, the shift report also carries the handoff contract: each of the
  fields {{handoffFields}}, as a `<label>: <value>` line or a `## <label>` heading with a body. Without
  them only the context warn continues, from the handoff the bus builds.
- Every handoff of yours also carries the edit map: a `## edit map` heading, then one line per place in the form
  `- <file> · <symbol or lines> · <what to do there> · <todo or done>`, with ` · ` between the parts and no other
  text in the section. It holds the places you found and what to change there, not a retelling of what you read:

  ```
  ## edit map
  - package.json · scripts.test · run the tests once, without the watch mode · done
  - README.md · lines 40-72 · name the new test command · todo
  ```

  The heading and its lines start at the first column of the report. A session that ends with no code edit, so with
  no commit and no changed path other than the report and `.changeset`, hands over nothing else: its handoff without the map is refused.
{{?handoff}}
- A handoff file is written only with `{{handoffWrite}}`, never by editing it: the command checks the
  draft, archives the old handoff and writes its `prev:` line.
{{/handoff}}
- Before you exit, for any reason, write the shift report to `{{report}}`, inside your tree; the bus
  collects it from there before anything is staged, so never commit it. Its first line is the
  card above; then one line each, in this order: `contract: <kind, contour, decision, touches, the
  law the task answers to, or what is not recorded>`, `expect: <the forecast, or expect not
  recorded in <where>>`, `action: <what was run>`, `result: <one line: what was done, or where and why it
  stopped>`; then the pull request on a line of its own (`PR #N`, or `no PR` — the norm for a probe), then
  `verification: <word>` on a line of its own, the word one of `measurement`, `code-reading`, `run`,
  `review`, `mutation`, `browser`, `human-gate`, then what was verified and how, and what waits for the
  owner. A probe also writes `Report: <path>` on a line of its own, the path of the report it produced.
  The bus closes the task from the `PR #N` (a probe: `Report:`) and `verification:` lines; do not run
  `pnpm task:close` yourself.

The task follows.

---

