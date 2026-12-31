# CLI reference

Every command, every flag, and what each one exits with. The short version lives in
[README.md](https://github.com/E1i/mikoshi-construct#usage).

```bash
npx mikoshi-construct <command> [options]   # no install
construct <command> [options]               # after a global install
miko <command> [options]                    # the same commands, fewer keystrokes
```

`construct` and `mikoshi-construct` are the same executable. `miko` runs every command of theirs, and
also the window of the repository it is started in: `miko` with no arguments runs the window loop,
and `miko watch`, `miko handoff write`, `miko handoff check`, `miko request <kind>` and `miko exit`
run the window's commands. Their handoff lives in `~/.construct/<owner>--<repo>/handoff` and their bus
is that repository's own `~/.construct/<owner>--<repo>/bus.db`, never a machine-wide one.

## Options every command takes

| Option | Default | What it does |
|---|---|---|
| `--dir <path>` | `.` | The repository to act on. Created if it does not exist. |
| `--plain` | `false` | No colour, no lore, no emoji. Use it in CI and in scripts. |
| `--johnny` | `false` | A second palette and a different greeting. Cosmetic. |

Colour also turns itself off when `NO_COLOR` is set or when stdout is not a terminal.
Flags accept either spelling, so `--dry-run` and `--dryRun` both work.

### A construct.json from a later build

`construct.json` declares an integer `manifestVersion` describing its own shape, separate from the
CLI version that wrote it ([decision 0009](https://github.com/E1i/mikoshi-construct/blob/main/architecture/decisions/0009-the-manifest-carries-its-own-schema-version.md)).
A manifest written by an older CLI is normalised on read. A manifest declaring a version **higher**
than this binary understands is neither read nor normalised: the command reports one line naming the
version it found, the version it understands, and that the CLI needs upgrading, then exits `1`.

```
construct.json declares manifestVersion 6, and this binary understands 5.
Nothing was read and nothing was written: upgrade the CLI and run this again.
```

This reaches `doctor`, `sync`, `init`, and `cost` where no environment variable already names the
runtime. `graph` draws from `construct.model.json` and never reads the manifest, so it cannot meet
this state. Nothing is written in any of these cases, so running an older CLI against a newer
repository cannot damage it.

## construct init

Detects the repository, asks what neither a flag nor an existing `construct.json` answers, then
writes the construct: architecture policy,
the harness, an API contract where the preset has one, and the agent instructions. It ends by naming
what to run next — install and the harness where it wrote a package manifest, the harness alone where
it changed other files, and nothing at all where it changed none.

| Option | Default | What it does |
|---|---|---|
| `--preset <id>` | asked | `node-backend`, `node-frontend`, `node-library` or `monorepo`. |
| `--ai <target>` | `claude` | `claude`, `cursor` or `both`. Decides whether you get `.claude/`, `.cursor/rules/` or both. |
| `--name <name>` | directory name | The project name written into `package.json` and the agent files. |
| `--review <provider>` | `none` | `claude` adds the label-triggered review workflow. It needs a `CODE_REVIEW_API_KEY` secret. |
| `--review-model <model>` | `claude-sonnet-5` | The model that review workflow runs. |
| `--lanes <count>` | `3` | How many parallel lanes the bus runs, a whole number from 1 up, recorded as `lanes` in `construct.json`. |
| `--mutations <ci\|off>` | `ci` in a new project | `ci` adds the workflow that runs the mutations, `off` leaves it out. Never asked. See [Mutations in the CI](#mutations-in-the-ci). |
| `--mutation-minutes <n>` | `15` | How many minutes the mutations of one pull request may take, a whole number from 1 up. |
| `--mcp` | off | Register the MCP server `construct-intake mcp` with the agents of `--ai`. Never asked. See [Registering the MCP server](#registering-the-mcp-server). |
| `--client <id>` | — | The client this checkout runs its sessions on, written to `clients.json` of this machine and never to the repository. Never asked. See [construct client](#construct-client). |
| `--yes`, `-y` | `false` | Ask nothing. Take the defaults and skip the confirmation. |
| `--dry-run` | `false` | Print the plan and write nothing. |

Without `--yes` and with a terminal attached, `init` asks only for what the flags and the record leave
open. Piping input without `--yes` is refused rather than guessed at.

Exits `0` when it writes or when `--dry-run` finishes, `1` when you decline the confirmation, when
the target cannot be read, or when the preset contradicts the stack the detector found.

Every preset today is a Node preset. A directory with another ecosystem's manifest at its root
(`go.mod`, `Cargo.toml`, `pyproject.toml` and the others `soulkill` lists) and no `package.json` is
refused before anything is written, with a line that names the preset and the manifest:

```
Refused: --preset node-backend is a node preset, and this directory has go.mod and no package.json; nothing was written.
```

A `package.json` beside the other manifest makes Node part of the stack, and init proceeds.

A repository with `.construct/attach.json` is refused before anything is written, whatever the file holds: `construct detach` first.

### A new project

```bash
mkdir my-service && cd my-service
npx mikoshi-construct init --yes --preset node-backend
pnpm install
pnpm run quality
```

The harness is green before you write a line. That is the point of the preset: the contract, the
composition model and its rendered diagram, the lint policy and the tests all ship consistent with
each other.

### An existing repository

Look before you write. `--dry-run` prints the plan and touches nothing:

```bash
npx mikoshi-construct init --preset monorepo --dry-run
```

```
  ~ package.json (merge)
  = eslint.config.mjs — exists, review manually
  + architecture/principles.md
  + .claude/commands/construct-discover.md

  Sample sources omitted: the directory is not empty. Discovery maps what is already here.
```

Three markers tell you what will happen. `+` creates a file that is not there. `~` merges into one
that is, and only inside a `construct:begin … construct:end` block or as a JSON merge where your
values win. `=` leaves the file alone and reports it. An existing repository never receives example
code, and there is no `--force`.

### The tab-window hooks

With the Claude Code target (`--ai claude`, the default, or `both`), init writes
`scripts/construct/window-hooks.mjs` and registers it in `.claude/settings.json`: a `Stop` entry, a
`PreCompact` entry and a `SessionStart` entry with the matcher `compact`. Both files are tracked, like
the rest of `.claude/`, so every clone's sessions get the hooks. The script is the one `attach` writes to
`.construct/window-hooks.mjs`, byte for byte (see [construct attach](#construct-attach)); the entries
init writes pass it `--needs-construct`, so when no `construct` is on the `PATH` each hook prints one line
on stderr and does nothing.

| Path | Strategy |
|------|----------|
| `scripts/construct/window-hooks.mjs` | `create`: written when absent, otherwise left alone and reported with `=` |
| `.claude/settings.json` | `merge-hooks`: written whole when absent; otherwise each of the three entries is appended to its event's list after the repository's own entries, unless an entry running the same command is already there, and every other key is kept. A file that is not a JSON object, or whose `hooks` or one of those three lists has another shape, is left alone and reported with `=`. `sync` never writes it. |

### Running init again

The closing line reports two counts, because they answer two questions: how many write operations the
run applied, and how many of those left a file different from what was there. A second run typically
reads `4 files, 0 changed` — the merges and appends were applied and produced exactly what was
already on disk. The same changed count decides whether the run names a next step at all, so the two
lines cannot disagree.

A second `init` asks nothing `construct.json` already answers. The preset, the agent target, the
project name, the code-review provider, the number of parallel lanes and the mutations are all recorded
there, so a re-run reads them and names them in the configuration block instead of putting the same
questions again. A flag still
overrides any of them, and the change is reported like any other change to a recorded value. The one
question that survives is the confirmation before writing — it authorises this run, which no record
can do on its behalf.

The claims the model carries are read the same way. Whether the preset's sample belongs to this
repository is answered by whether the construct ever materialized it here, which `construct.json`
records, rather than by whether the directory is empty — which is false from the second run onward,
and used to delete the `lint-policy` claim from `construct.model.json` on every re-run.

The workspace policy is read the same way, and it is the one place where a fact and a decision shared
a variable. Which packages exist is a fact about the tree and is re-derived on every run, so a
package added since the last one becomes a new key. What each package may import is a decision: once
it is in the record it is kept, and a new key is given the preset's default for a package of its kind
— a package under `apps/` may import every other workspace package, anything else may import nothing.
The run names the keys it added, what each may import, and that `eslint.config.mjs` is not rewritten
here, so a later `construct sync --apply` would write the new policy into it
([decision 0026](https://github.com/E1i/mikoshi-construct/blob/main/architecture/decisions/0026-which-packages-exist-is-derived-what-they-may-import-is-recorded.md)).

`AGENTS.md` and `CLAUDE.md` ship in two forms: the full document the construct writes when it creates
the file, and the shorter block it writes into a file that was already there. A second `init` keeps
the form recorded for that path under `variants` in `construct.json` rather than choosing again from
whether the file exists — by the second run it always exists, and choosing on that alone replaced a
document the construct had written with the form meant for someone else's. Where no run ever recorded
a form — a `construct.json` older than the `variants` record and never synced — the shorter form is
still chosen, as before, because nothing on disk settles which one wrote the block.

### Choosing the agent

```bash
npx mikoshi-construct init --yes --preset node-frontend --ai both
```

The rules are written once and rendered for each target. Claude Code reads `.claude/rules/*.md` with
`paths:` frontmatter; Cursor reads the same rules as `.cursor/rules/*.mdc` with `globs`. The
discovery protocol ships as `/construct-discover` for Claude Code and as an agent-requested rule for
Cursor.

### Pull request review

```bash
npx mikoshi-construct init --yes --preset node-backend --review claude --review-model claude-opus-5
```

Adds `.github/workflows/claude-review.yml`, which runs when you put the `claude-review` label on a
pull request. Add a `CODE_REVIEW_API_KEY` secret to the repository or the workflow will not start.

### Mutations in the CI

```bash
npx mikoshi-construct init --yes --preset node-backend --mutation-minutes 30
```

The first `init` writes `.github/workflows/mutations.yml`, named `Mutations`, and asks nothing about it.
The workflow runs [`construct-mutations`](#construct-mutations) through `npx`, at the version of the
package that wrote the file:

- `mutations` runs on every pull request, on the lines it changes, for the recorded number of minutes.
- `night` runs on a schedule on the default branch and finishes what the pull requests left unchecked.
  Started by hand on the default branch, it also takes a range of merged pull requests, such as `12-40`.

The workflow only reads the repository and needs no secret of yours. No other job needs it, so no merge
waits for it.

`--mutations off` records `off` and writes no workflow. Where `construct.json` already exists, `init`
keeps what it says, and a record without `mutations` stays off until you give `--mutations ci`.

A `.github/workflows/mutations.yml` that already exists is left alone and reported with `=`. So after you
change the minutes, run `construct sync --apply`: it brings the file the construct wrote up to the record
and to the installed version. After you switch to `off`, delete the file yourself.

### Registering the MCP server

```bash
npx mikoshi-construct init --yes --preset node-backend --ai both --mcp
```

With `--mcp`, `init` registers [`construct-intake mcp`](#construct-mcp) with the agent; without it,
nothing is written. `--ai claude` writes `.mcp.json`, `--ai cursor` writes `.cursor/mcp.json`, and `both`
writes both. Each file gets one entry:

```json
{
  "mcpServers": {
    "construct": {
      "type": "stdio",
      "command": "construct-intake",
      "args": ["mcp"]
    }
  }
}
```

The agent starts `construct-intake` from the `PATH`, so install the package globally
(`npm i -g mikoshi-construct`). Both files are tracked, so every clone gets the entry.

In a file that is already there your own servers and other keys stay. A server you already named
`construct` is never replaced: the file is left alone and the key is named for you to review. A file that
is not strict JSON, such as one with a comment, is left alone with the reason.

The choice is recorded as `mcp` in `construct.json`, so a later `init` keeps it and `sync` knows the files.
`--no-mcp` turns the record off and leaves the files. An `init` repository has no `detach`: to remove the
server, run `init --no-mcp` and delete the entry `construct` from `mcpServers` by hand.

### What init records in construct.json

`construct.json` is the record of the run that wrote it. `manifestVersion` is an integer naming the
shape of this file and nothing else; `construct` is the CLI version that ran. They are separate on
purpose — a product version is bumped for reasons that have nothing to do with the file's shape, so
branching a migration on it is a question the file cannot answer. An older manifest is normalised when
it is read and never written back.

| Key | What it holds |
|---|---|
| `manifestVersion` | The integer schema version of this file. |
| `construct` | The CLI version that wrote it. |
| `createdAt`, `preset`, `ai`, `review` | What the run was asked for. |
| `harness`, `report`, `contracts`, `vars` | The harness command, the contract paths and the resolved template variables. |
| `files` | One sha256 per file that run declared writing. |
| `variants` | For each `append-block` target, which template form wrote it: `default` where the construct created the file, `existing` where the file was already there. |
| `blocks` | For each `append-block` target the run wrote, the sha256 of the construct block's owned view (discovery bodies left out) and a snapshot of the `vars` it was written with, so `sync` can tell an edited block from an edited record. Measured at the write and never back-filled: a record from before manifest version 6 carries none. |
| `policy` | The workspace import policy as structure, not as rendered source: one entry per package directory naming what it may import. What a run renders into `eslint.config.mjs` follows this, never the other way round. |
| `discovery` | Where each marker lives, and who wrote it. |
| `lanes` | How many parallel lanes the bus runs. A record without it reads as `3`. |
| `mutations` | Whether the CI runs the mutations and for how long: `{ "run": "ci", "minutes": 15 }`. `run` is `ci` or `off`; `minutes` is the time of one pull request, a whole number from 1 up. A record without it, or with another value in either field, reads as `off`. `sync` offers the workflow only where `run` is `ci`. |
| `mcp` | `true` when `--mcp` registered [the MCP server](#registering-the-mcp-server). Absent otherwise, and any other value reads as absent. |
| `serve` | How the repository brings its server up: `command`, `url` and `readyTimeoutMs`. `init` writes the preset's default: `pnpm dev` on `http://localhost:3000/` for `node-backend` and `monorepo`, on `http://localhost:5173/` for `node-frontend`, each with a timeout of `30000`. `node-library` has no server and writes none. A later `init` keeps a declared `serve`; one with an empty command, a URL that does not parse or a timeout that is not a positive whole number is dropped on read. |
| `visual` | The visual adapter: which changes of this repository change only how it looks. `name` is its name, `styles` the globs of its style files, `markup` the globs of its template markup, and `logic` the regular expressions that mark an expression, a condition or a handler in a changed line of that markup. The repository declares it by hand; `init` writes none, and a later `init` keeps it. One with no name, no path, markup without a `logic` pattern or a pattern that does not compile is dropped on read. With no adapter no change is visual-only. See [A visual-only card](#a-visual-only-card). |

```json
{
  "manifestVersion": 2,
  "construct": "0.1.3",
  "discovery": {
    "baseSha": "9f1c0b7e1b3b9f0e2a4c6d8e0a2b4c6d8e0a2b4c",
    "filledAt": "2026-09-17T09:12:44.118Z",
    "markers": {
      "product": {
        "file": "AGENTS.md",
        "authoredBy": "construct",
        "sha": "a8c99232614a6bd1e6cc527a39dea9a39e093d3b24e306ac38bfa55d73294a50"
      },
      "composition": { "file": "architecture/composition", "authoredBy": "unknown", "sha": null }
    }
  }
}
```

`init` writes every marker as `unknown` with no sha: it fills no marker, so it claims none. The two
fields move together and the record carries no third combination: `construct` always comes with the
sha of the body that run wrote, `unknown` always with `null`. A `construct` recorded with no sha is a
record from no run the tool can have made, and reading `construct.json` turns it back into `unknown`
with `null` rather than carrying it forward as a fourth shape.

`/construct-discover` records `baseSha` — the commit the run started from — when it starts, `filledAt`
when it finishes, and for each marker it fills the file, `authoredBy: "construct"` and the sha256 of
the body it wrote. The body is the text between the two `construct:discover` comments, trimmed; for
`composition` it is every `*.yaml` in the directory, sorted by name, each as its filename, a newline
and its contents. Nothing is written into the prose of a marker: a document people read does not carry
machine bookkeeping, and the one place an owner is most likely to edit is the worst place to keep the
record.

### What doctor reads a marker as

`authorship` is derived on every read from the recorded provenance and the body found in the file, and
never stored. The four readings are distinct states and not one state with a flag, because the repairs
differ:

| reading | what it means |
|---|---|
| `construct` | provenance was recorded and the body still hashes to the recorded sha, so the marker is still the construct's own words |
| `owner` | provenance was recorded and the body no longer matches it: the marker has been edited since, and reads as the owner's. There is no command to run — the edit is the evidence |
| `unrecorded` | no provenance was recorded for this marker, so there is nothing to compare a body against. It says nothing about who wrote the body |
| `unreadable` | provenance was recorded, and the file or directory holding the body could not be read here |

All four are reported. `unrecorded` and `unreadable` are the two ways a comparison could not be made,
and they are kept apart because one is answered by a discovery run recording what it wrote and the
other by the missing file.

**An `unrecorded` marker is not repaired by writing a sha for it**, and the gap in the record is not a
backlog. A sha asserts that the body it hashes is what that run wrote; computing one over a body
nobody recorded asserts authorship of text whose author is exactly what is unknown, and turns *never
looked* into *checked and matching*. The body of an `unrecorded` marker may be the construct's from an
earlier run or the owner's own edit since, and nothing on file distinguishes them — which is what
`unrecorded` says. Provenance is written only by the run that writes the body: a discovery run records
it for the markers it fills, a marker it did not fill keeps the entry it had, and `unrecorded` stays
until a run rewrites that marker. It is the honest reading of the record, not a defect in it.

## construct doctor

Checks that the construct is intact: every file the manifest recorded is still present, the harness
script `construct.json` names is still there where that command is a package script, the contract paths it records still resolve, and each
discovery marker is either filled or named as missing. It then answers a second question —
what this tool claims about the repository, at what level each claim is enforced, and whether the
facts under it still hold — and ends with one line naming where the first chain stops.

### Two families, two authorities

The result splits in two, and the line between them is
[decision 0016](https://github.com/E1i/mikoshi-construct/blob/main/architecture/decisions/0016-the-model-is-the-source.md).
The **provenance** family is read from `construct.json`, the authority for what `init` and `sync`
wrote. The **knowledge** family is a projection of `construct.model.json`, the authority for what
this tool holds to be true about the repository; `doctor` holds no state of its own there — a
verdict's level is the claim's `enforcement.level`, its state is the state derived from the facts
that claim stands on, and where you are is the model's own path selection.

| Field | Family |
|---|---|
| `ok` | provenance |
| `missingFiles` | provenance |
| `movedFiles` | provenance |
| `modifiedFiles` | provenance |
| `unreadableFiles` | provenance |
| `missingDiscovery` | provenance |
| `provenance` | provenance |
| `harness` | provenance |
| `harnessProblems` | provenance |
| `uncollectedTests` | provenance |
| `warnings` | provenance |
| `checks` | knowledge |
| `hypotheses` | knowledge |
| `youAreHere` | knowledge |
| `notCarried` | knowledge |
| `versionGap` | provenance |
| `unknownClients` | provenance |
| `client` | provenance |

`harnessProblems` carries provenance only: `package.json` is gone, it has no script under the name
`construct.json` recorded, or a contract path that manifest points at is absent. Each of those goes
false only when what `init` installed changed. Whether the harness command really runs its steps is
knowledge — the owner's `package.json` can drop `pnpm lint` with no construct file touched — so it
is the `harness-steps` claim, rendered as a verdict like any other.

`harness` names the command `construct.json` recorded and whether anything observed it running this
repository's own verification surface ([decision 0033](https://github.com/E1i/mikoshi-construct/blob/main/architecture/decisions/0033-checked-means-the-target-was-verified.md)).
Its `state` is the projection of the verification stage of the claim `harness-covers-target`, which
only discovery writes: the construct never does. That stage stands on a `report-covers` fact — a
runner's report and the surface globs, minus every path `construct.json` records as the construct's
own.

A `report-covers` or `report-misses` fact carries a `format`: `vitest-json` (the default, read when
`format` is absent) for a Vitest `--reporter=json` report, or `junit-xml` for a JUnit XML report.
Point one at a pytest suite by running `pytest -o junit_family=xunit1 --junitxml=<path>`, the xunit1
shape the reader understands, and record that `<path>` as the fact's `path` with `"format":
"junit-xml"`. A testcase's repository path comes only from its `file` attribute; one with no `file`
is unmapped, and coverage through it reads `unknown`. A `<skipped>` testcase did not run; `<failure>`
and `<error>` did.

| `state` | Meaning |
|---|---|
| `checked` | The report lists at least one surface file as executed. A failed file was run; a skipped one was not. Whether the harness passes is not said. |
| `does-not-cover` | The report is complete, newer than every surface file, every entry in it maps to a repository path, and none of the surface files was executed. |
| `unknown` | Anything else: no `harness-covers-target`, no report, a report older than a surface file, an entry that maps to no repository path, or a surface that matches no file. |

`checked` no longer means the command is a package script. Whether `package.json` still carries the
recorded script is `harnessProblems`, unchanged. Neither `does-not-cover` nor `unknown` makes `ok`
false.

That move changes what is rendered and not what is exited on: **a harness that no longer runs lint
is an unsupported claim, not a problem**, and it leaves `ok` exactly where it was, because `ok`
answers whether the inspection completed. No repository changes which side of `ok` it falls on.

The classification lives in `src/commands/doctor/families.ts`; this table is its second reader and a
test fails when the two diverge.

### A file that exists and cannot be read

`unreadableFiles` names each recorded path that is there and that `doctor` could not read, with the
cause the operating system gave in parentheses — a directory standing where a file is expected, a
permission it does not have, a broken link, malformed JSON where a manifest is recorded. There is one
category and no branch per cause: the reading either succeeded or it did not, and which of them it
was travels in the entry rather than in a second code path.

`movedFiles` lists a recorded path that is gone from disk while the path today's templates write in
its place is present (`scripts/construct/implement.workflow.mjs` → `scripts/construct/implement.workflow`).
It is not `missingFiles` and does not make `ok` false: the file moved, and `sync --apply` records
the new path the next time it writes.

Such a path is not `missingFiles` — it exists — and not `modifiedFiles` — nothing was compared — and
reporting it as either would be a claim about a file `doctor` never opened. It makes `ok` false: the
question `ok` answers is whether the construct is intact, and a file the command could not read is a
part of the tree it cannot answer for. Catching the error without reporting it would be worse than
crashing, because the file would leave the inspected set in silence.

### Two kinds of `unknown`, and which one moves `ok`

`ok` is a **provenance** answer, and only that: it says whether the construct's own installation is
intact and fully inspectable. It says nothing about what is claimed of the repository — a claim that
stops being held is reported in `checks` and never moves the exit code.

Within that scope it collapses a three-valued world toward inspection rather than toward confidence.
A part of the tree the command could not open is one it cannot answer for, and the opposite choice
would put a quiet false calm into an exit code, which is where it would do the most damage.

That makes the two origins of `unknown` behave differently, and the difference is deliberate rather
than incidental:

| Origin | Meaning | `ok` |
|---|---|---|
| Obstruction — asked to read, could not | the inspection is incomplete | **false** |
| No subject — no model, or no fact named under a claim | there was nothing to inspect, and the answer is complete | **true** |

The first says *I could not*; the second says *I have nothing to say*. Only the first is a gap in the
run. A repository carrying no `construct.model.json` therefore gets no verdicts, and `ok` is
unaffected — the command completes, the provenance family answers as it always did, and a repository
that simply predates the model is not reported as broken.

### Three ways to carry no claim, and a line for each

Having no model at all, carrying a model that names no claim, and carrying claims whose chains all
hold are three different readings. `youAreHere` says which one it is rather than leaving that to be
inferred from an empty `checks` list: `at` is the discriminant, and `stop` is carried only under
`at: "stop"`.

| `at` | What it says | The line it prints |
|---|---|---|
| `no-model` | There is no `construct.model.json` here: nothing was read, so nothing is known about what this repository claims. This is not a reading that nothing is enforced. | `You are here: nowhere to place you — there is no construct.model.json, so nothing is known about claims` |

Under `no-model` the Enforcement section adds one further line, once, naming what writes the file: `One is written by construct init, which is additive and overwrites nothing it does not own. Nothing forces you to have one.` The three readings of the absence are unchanged — the sentence is added beside them, not in place of one, because the absence is a state to explain rather than a fault to repair.

**A model this binary cannot read is not one of these readings.** Where `construct.model.json`
declares a `modelVersion` above what the running binary understands, the command reports that state
and exits `1` — it does not reach `no-model`, and it does not offer `init`, which would propose
overwriting the file it could not read
([decision 0028](https://github.com/E1i/mikoshi-construct/blob/main/architecture/decisions/0028-a-model-ahead-of-the-reader-is-a-state.md)).
A version *below* this binary's is read, with the lists it predates empty
([engram.md](https://github.com/E1i/mikoshi-construct/blob/main/architecture/engram.md)); nothing
migrates an older model.

| `no-claim` | `construct.model.json` was read and names no claim: it asserts nothing about this repository. | `You are here: construct.model.json carries no claim, so there is none to place` |
| `no-stop` | The model carries claims and none of their chains stops before its end. | `You are here: no claim stops before the end of its chain` |
| `stop` | The first claim whose chain stops, carried under `stop` with the stage and the facts behind it. The line names the **first** fact the stage declares in its `supportedBy` — the same declared-order key that breaks a tie between claims, so the line is stable between runs and diffs — and counts the rest, so it stands on its own where it is read apart from the section above; the full list stays in the verdict. A stage that could not be read names no fact: nothing was established about it, so there is nothing that stopped matching to name. | `You are here: <claim> — <stage> unsupported: <fact> no longer matches, and 2 more` |

Under the first two the Enforcement section says why it lists nothing, instead of an empty list a
reader would take for a repository that was looked at and found clean. None of the four moves the
exit code: a repository with no model exits `0`, because absence of a subject is not obstruction.

### What the model holds open

`hypotheses` carries one entry per hypothesis in `construct.model.json`, in the model's declaration
order, each with the `statement` discovery wrote, the commit it was read from (`baseSha`), whether the
files under it were committed when they were read (`evidenceClean`) and the state derived from the
facts named under it — the same derivation the claims
use, so a hypothesis reads `held`, `unsupported` with the paths that no longer match, or `unknown`.

`unknown` keeps its two origins apart here as everywhere else. A hypothesis whose facts could not be
read carries `reason: "unevaluable"` and the paths it could not read; a hypothesis with nothing named
under it carries `reason: "no-fact-named"`, and the report says so in as many words rather than
letting it read like a fact that failed. Neither moves the exit code: a hypothesis is what the
repository was taken to be, not something it promises.

An empty list is not a repository whose readings all stand. The section names which of the two it is
— there is no model at all, or the model was read and holds nothing open — the same way `youAreHere`
does for claims.

`evidenceClean: false` says the files that hypothesis's own facts name carried uncommitted changes when
discovery read them — the evidence under it is in no commit, not that the hypothesis is doubtful — and
the line for it says that beside the reading. It speaks of those files only, never of the tree around
them.

| Option | Default | What it does |
|---|---|---|
| `--json` | `false` | The full result as JSON, for CI. |

```bash
npx mikoshi-construct doctor
```

```
[warn] WARNING: Discovery incomplete.

    Missing:
      product
      module-map
      composition-roots

    Run: claude → /construct-discover
  Materialized by construct 0.1.0, read by 0.2.0.
  The baseline moved on: 3 recorded paths a sync would add or update — run `construct sync`.
[ok] OK

Discovery provenance
  commands             AGENTS.md
  Unchanged since discovery wrote them: 1 marker nobody has stood behind yet.
  composition-roots    AGENTS.md
  Edited since the sha was recorded: 1 marker now reading as yours rather than the construct's.
  No provenance recorded: 1 marker with nothing recorded to compare a body against.

Enforcement
  no-committed-secret                  L3  held         .github/workflows/security.yml runs gitleaks over the history …
  vulnerable-dependencies-are-visible  L3  held         security.yml runs pnpm audit weekly and on pull requests …
  ci                                   L3  unsupported  expects .github/workflows/ci.yml runs pnpm run quality … — no longer matching: .github/workflows/ci.yml
  harness-steps                        L3  unsupported  expects .github/workflows/ci.yml runs pnpm run quality …, and package.json … — no longer matching: .github/workflows/ci.yml
  lint-policy                          L3  unsupported  expects scripts/tests/lint/syntax-policy.test.ts asserts … — no longer matching: .github/workflows/ci.yml
  doctor executes nothing from the repository it inspects, so it does not speak about whether the harness passes.

You are here: every-change-passes-the-harness — enforcement unsupported: .github/workflows/ci.yml no longer matches
```

Unfilled markers are reported but do not fail the command, because discovery is the agent's job and
the harness has to stay usable before it runs. Exits `1` only when a baseline file has gone missing
or the harness is broken. Files you have edited since `init` are expected and counted, not faulted.
A low level is information, not a failure: levels, states and the you-are-here line never change the
exit code.

### The baseline's own version

Beside the baseline, `doctor` names the version that materialized the repository, the version reading
it now, and how many recorded paths a `sync` would add or update. That count is not a second opinion:
`doctor` replays today's templates through the same classification `sync` runs and counts the paths
classified `add` or `update`, so the number it prints and the number `sync` acts on cannot drift. A
replay it cannot run — a manifest missing a variable today's templates render, for instance — reads
as "cannot be established" rather than as zero.

It is evidence on the baseline check, not another gate: it has no level, it is not part of where you
are, and it never changes the exit code. A baseline that has moved on is work that became
available with a release, not a fault in the repository. `--json` carries it as `versionGap` with
`materializedBy`, `readBy` and `pending`, where `pending` is `null` when the replay could not run.

### doctor --factory: will the factory go

`construct doctor --factory` answers one question before you start the factory: will it go. It reads
each item the factory needs and says **goes** or **does not go**; under every red item it prints the
command that turns it green. The exit code is `0` when every item goes and `1` while any is red;
`--json` prints `{ schemaVersion, goes, bus, items: [{ item, slice, goes, command, refused? }] }`,
`command` being `null` on a green item and `refused` naming, on a red role item, each role and the
step it cannot take.

| Item | Slice | Goes when | Red → run |
|------|-------|-----------|-----------|
| `factory-files` | PARITY | every file the factory reads is in the repository | `construct sync --apply`; `git restore -- <files>` for a recorded file the tree lost, which sync never rewrites |
| `factory-hooks` | PARITY | `.claude/settings.json` carries the eddies guard and prompt hooks and the window heartbeat | `construct sync --apply` |
| `pnpm-floor` | PARITY | `packageManager` pins pnpm at or above the pnpm mikoshi pins | `corepack use pnpm@<floor>` |
| `pnpm-store-ignored` | PARITY | `.gitignore` ignores `.pnpm-store/` | `printf '.pnpm-store/\n' >> .gitignore` |
| `role-environment` | PARITY | every role takes its first step in the environment the product writes, read from `.claude/settings.json` and `.claude/settings.local.json` and never from `~/.claude/settings.json`: the window reads its handoff, runs `miko watch --once` and commits in a branch; launch and answer commit in a card tree whose git data lives in the main checkout; review reads it | `construct sync --apply` |
| `browser-lab-roles` | PARITY | once the bus has installed `~/.construct/browser-lab/bin/browser-lab.mjs`, its absolute command runs outside the sandbox in the window, launch and answer; a copy of the script in the repository stays inside it | `construct sync --apply` |
| `window-live` | PARITY | the newest window heartbeat on the bus is fresh — the same liveness the board reads | `claude` in the repository |
| `live-merge`, `live-update` | ONEWORD | `allow-live merge` / `allow-live update` is in force in the owner decisions beside the bus | `construct say "ghost-protocol 6h" && construct-factory --mode ghost-protocol` |

The bus is the one `CONSTRUCT_BUS_DB` names, or the repository's own under `~/.construct`.

### What doctor does not do

`doctor` executes nothing from the repository it inspects: no child process, no dynamic import of a
path inside it, no `require` into its `node_modules`, no call into its ESLint or Vitest APIs. It is
run through `npx` in a fresh clone, before anyone has decided whether that code is trustworthy, and
a flat ESLint config is a module — resolving it would run the audited repository's own code on the
instruction "check whether this repository is honest". Every verdict below is derived from reading
file text: the paths the facts in `construct.model.json` name, the files `construct.json` records,
`package.json` and the runner config the record carries.

Two consequences follow. `doctor` never reports `L4`: branch protection and organisation rulesets
live in the GitHub API, not in the repository, so the most a file can show is `L3`. And the blind
spot is a stated boundary rather than a synthesised verdict: the report says in one line that
`doctor` executes nothing from the repository it inspects and therefore does not speak about whether
the harness passes. There is no `red-gate` verdict — a claim nobody made is not `doctor`'s to
report. See
[architecture/decisions/0007-doctor-executes-nothing.md](https://github.com/E1i/mikoshi-construct/blob/main/architecture/decisions/0007-doctor-executes-nothing.md).

### The levels

| Level | Meaning |
|---|---|
| `L0` | Text, or a command nobody is obliged to run. |
| `L1` | A human in review. |
| `L2` | Local: a git hook, bypassable with `--no-verify`. |
| `L3` | CI that does not block a merge. |
| `L4` | CI that blocks a merge. Never reported by `doctor`. |

Every level above L0 presumes a mechanism that **can report a failure**. L3 and L4 differ over
whether a failure blocks a merge; L0 and L3 differ over whether a failure can be raised at all. A
check that is green whether or not the invariant holds reports nothing and is L0, however much
machinery stands behind it.

### The checks

Each check returns `{id, claimId, level, state, authoredBy, mechanism}`, plus what the state knows:
`doesNotHold` where the state is `unsupported`, and `reason` — `unevaluable` with `unevaluable`, or
`no-fact-named` — where it is `unknown`. **There is one check per claim the model carries, in the
order the model declares them** — the section is the whole model or it is not a projection of it.
Every one of those values is read from the claim `claimId` names: `level` is its
`enforcement.level`, `mechanism` its `enforcement.mechanism`, `authoredBy` its author in the model —
`construct`, `discovery` or `unknown`, and never derived from anything else — and `state` is the
state the facts that enforcement stands on resolve to, one of `held`, `unsupported` or `unknown`.

`mechanism` is what the claim **expects**, never a reading of what is the case, and the report
renders it that way: beside `unsupported` it is prefixed as an expectation and followed by the fact
paths that no longer match, so no line can name a state and a positive assertion in the same breath.
The facts are a required argument of the call that renders a verdict that is not held, so a line
without them cannot be built.

`id` is the claim's own id, except for the two claims that carry a legacy check id in the model so
that consumers written against the previous shape keep reading: `every-change-passes-the-harness`
renders as `ci`, and `lint-policy` as `lint-policy`. `claimId` is always present and is the only
identifier worth matching on.

| State | Meaning | What the line names |
|---|---|---|
| `held` | Facts are named, every one was evaluated, and every one holds. This says the facts still match, not that the level is proven: the facts under a claim are necessary conditions, never sufficient ones. | The mechanism the claim expects. |
| `unsupported` | Facts are named, every one was evaluated, and at least one does not hold. This says the facts no longer match, not that the enforcement is gone. | `doesNotHold`: each fact path that no longer matches, beside the mechanism the claim expects. |
| `unknown` | No fact is named, or a named fact could not be read. Not having looked is not evidence of absence. | `reason: "unevaluable"` with the paths that could not be read, or `reason: "no-fact-named"`. There is no failing fact in this state and none is named: a fact nobody could read is never reported as one that does not hold. |

| `id` | The claim it renders | When it appears |
|---|---|---|
| `no-committed-secret` | `no-committed-secret` | Only where the construct wrote `.github/workflows/security.yml`, the workflow its facts name, and the facts it names hold when the model is written. Absent from the output otherwise, rather than reported as missing |
| `vulnerable-dependencies-are-visible` | `vulnerable-dependencies-are-visible` | Only where the construct wrote `.github/workflows/security.yml` and the facts it names hold when the model is written |
| `ci` | `every-change-passes-the-harness` | Only where the construct wrote `.github/workflows/ci.yml` and the facts it names hold when the model is written. A repository whose CI its owner wrote carries no such claim: the construct never read that workflow and cannot say it runs the harness |
| `harness-steps` | `harness-steps` | Only where the construct wrote both `.github/workflows/ci.yml` and the `quality` script in `package.json` that its facts name, and those facts hold when the model is written |
| `lint-policy` | `lint-policy` | Only where the model carries that claim, which is where the preset's sample was materialized and the construct wrote the policy test it stands on. Absent from the output otherwise, rather than reported as missing |
| `a-breaking-api-change-is-named-before-it-ships` | the same claim | Only where the preset materializes an HTTP contract |

A preset that declares no syntax policy makes no `lint-policy` claim, so no verdict is rendered for
it: the construct required nothing there, and announcing the absence of something nobody required
would be a finding about a task. `node-library` is such a preset — its harness is the shared ESLint
configuration with no restriction of the construct's own.

### Claims this preset can make and this repository does not carry

Where a claim the preset **can** make is absent from `construct.model.json`, `doctor` names it in a
block of its own, after the enforcement trace and before the hypotheses:

```
Not claimed here: this preset can make these and this repository does not carry them. They have no
level, because nothing is enforced by a claim that was never made.
  no-committed-secret — .github/workflows/security.yml does not carry what it would stand on.
  lint-policy — scripts/tests/lint/syntax-policy.test.ts does not carry what it would stand on.
```

The set is **derived on every read** and stored nowhere: `construct.json` records the preset and the
vars, the claims that preset can make are rebuilt from them, and whatever the model does not carry is
compared against the tree by the same machinery that evaluates the claims it does. So the reading
follows the tree the moment the tree changes, rather than repeating what was true at `init`
([decision 0024](https://github.com/E1i/mikoshi-construct/blob/main/architecture/decisions/0024-an-absent-claim-is-derived-not-recorded.md)).

Each line carries one of four readings, which `--json` names under `reading`:

| `reading` | What it says | What the line carries |
|---|---|---|
| `does-not-hold` | A fact the claim would stand on was read and does not hold. | `path`: the first such fact's path. |
| `unevaluable` | A fact the claim would stand on could not be read, so whether it would stand cannot be determined. | `path`: the first such fact's path. |
| `every-fact-holds` | Every fact holds and a run here would write the claim, so running `init` again records it. | Nothing further: no fact is outstanding. |
| `sources-omitted` | Every fact holds and **no** run here writes the claim: it stands on the preset's sample sources, which the construct never materialized into this repository and materializes only into an empty directory. | Nothing further: no fact is outstanding. |

The last two are kept apart because the promise in the first is a promise about a run. `lint-policy`
is today the only claim a preset makes from its sample, so it is the only one that reads
`sources-omitted`; a repository that writes its own `scripts/tests/lint/syntax-policy.test.ts` makes
every fact under it hold and still carries no such claim, because the construct never wrote the sample
there and `init` writes it only into an empty directory. Where the construct *did* materialize the
sample, a run here would record the claim — so a tree whose owner deleted it from the model reads
`every-fact-holds`, and running `init` again puts it back.

An absent claim **carries no level and is not a verdict**: nothing is enforced by a claim that was
never made, and it changes no exit code. Where the tree carries every claim its preset can make, the
block is not printed at all. A claim the preset cannot make is never named — `node-library` and
`lint-policy` above — because that would be a statement about the preset dressed as one about the
repository.

On a repository whose owner wrote their own `ci.yml` and `security.yml`, these lines appear on
**every** run until the facts under them hold, at which point the reading becomes `every-fact-holds`
and a second `init` records the claim. On one adopted without the preset's sample, `lint-policy`
never leaves the block at all: the reading moves from `does-not-hold` to `sources-omitted` when the
policy test appears, and no further. That is intended: the statement is true while it is true.

Two verdicts that existed before this version are gone rather than renamed. `hook` reported that no
hook manager was installed, which no preset installs and no claim requires. `red-gate` reported
`doctor`'s own limit as a verdict about the repository; that limit is now a stated boundary in the
report, which is what a blind spot is.

### The tests the runner does not collect

`uncollectedTests` names the `*.test.ts` files `construct.json` recorded that fall outside the
include globs of the runner config — read literally, never executed. It is provenance, not
knowledge: both ends were installed by `init`, so it becomes false only when what `init` wrote
changed. It is reported **only when the runner config itself appears in the manifest's recorded
files**. Where a repository arrived with its own vitest or vite config the construct never wrote that
end, and a verdict there would pronounce on a file its owner owns, so the list stays empty and says
nothing. A non-literal include leaves it empty for the same reason, and a runner config that cannot be read
leaves it empty and is named in `unreadableFiles`.

### The client of this checkout

`client` names the client this checkout runs on, its model, and where each comes from: `machine` (the entry
of this checkout in `clients.json`), `repository` (the `client` branch of `construct.json`) or `default`.
Where the machine file or that branch is malformed its `kind` is `refused`, with the `file` and `why`, which
names the field, and no session starts until it is corrected. Neither moves `ok`: this is a fact of the machine and not of the
repository. [`construct client`](#construct-client) shows more and changes it.

### A client the record names and no adapter carries

`unknownClients` names each id that the entry of this checkout or the optional `client` branch of
`construct.json` names, for every role or for one, that no client adapter carries and no description beside
it names, with the known ones in the line it prints. Where neither names one it is empty, and the default
client is used. It does not move `ok`.

A person's own description of a client stands in the folder `construct.clients/` beside
`construct.json`, one JSON file per client, named by its id: `construct.clients/<id>.json`. It is read
from the main checkout, never from a card's tree. A description is data: the program of the client,
the words that start and resume it, its folder with the variables that move it, its hosts, and how its
stream reads. It holds no script and names no other command. An id the package already uses is
refused, and so is a file with an unknown or malformed field, by the file and the field; the other
clients go on. `doctor` looks only whether the file is there and does not judge what it says. A
session starts on a described client only after [`construct-intake verify-client`](#construct-verify-client)
passed it on this machine.

A repository that already had its own `eslint.config.mjs` keeps it: `init` never overwrites a file the
construct did not write. The construct's syntax policy is therefore not applied there, and the test
that proves the policy fires — `scripts/tests/lint/syntax-policy.test.ts` — is materialized only into a
directory that was empty at `init`, because it asserts the construct's selectors and an owner's
configuration is free to declare a narrower policy or none. No `lint-policy` verdict in such a
repository is a true reading of it, not a missing file, and the report is the place that can tell the
two situations apart.

An owner who wants the policy adopts it deliberately: materialize the same preset into an empty
directory (`npx mikoshi-construct init --yes --preset <id> --dir <tmp>`), copy the `no-restricted-syntax`
blocks from its `eslint.config.mjs` into your own configuration keeping the roles in order from
broadest to most specific, copy `scripts/tests/lint/syntax-policy.test.ts` next to it, make sure the
test runner's include globs reach `scripts/tests/**`, and run the harness. `doctor` reports
`lint-policy held` once the facts under that claim hold.

Typecheck is not a check. Where a bare `tsc --noEmit` cannot carry a stack, the preset contributes a
line to `warnings` instead — a framework matrix would grow faster than it could be closed.

The last line names where you are: the first claim whose chain stops, the stage it stops at —
`enforcement` before `verification` — and the state it stops in. `doctor` does not work that out;
`selectPath` in the model does, so the same model always yields the same answer, tie-break included.
Where there is no chain to stop — no model, or a model naming no claim — the line says which of the
two it is rather than reading as a repository whose every claim holds.

### Who each marker belongs to

`doctor` derives authorship rather than storing it. A marker whose body still hashes to the sha
`construct.json` records for it reads as `construct` — the repository is still quoting the tool back
to itself. A marker whose body no longer matches reads as `owner`: someone edited it by hand, and that
edit is the only evidence needed, so there is no command to run and nothing is written back. A marker
with no recorded provenance reads as `unknown`, which is what every marker of a repository initialised
before provenance existed reads as — a manifest that recorded nothing is no evidence that the tool
wrote the prose.

The report names the `construct` markers and nothing else; `provenance` in `--json` carries one
reading per marker. This is information: provenance is not a check, it has no level, and it
never changes the exit code.

```json
{
  "schemaVersion": 1,
  "ok": true,
  "missingFiles": [],
  "movedFiles": [],
  "modifiedFiles": [],
  "unreadableFiles": [],
  "missingDiscovery": ["product", "module-map"],
  "provenance": [
    { "marker": "product", "file": "AGENTS.md", "authorship": "unrecorded" },
    { "marker": "commands", "file": "AGENTS.md", "authorship": "construct" },
    { "marker": "composition-roots", "file": "AGENTS.md", "authorship": "owner" }
  ],
  "harness": { "command": "pnpm run quality", "state": "checked" },
  "harnessProblems": [],
  "uncollectedTests": [],
  "warnings": [],
  "checks": [
    {
      "id": "no-committed-secret",
      "claimId": "no-committed-secret",
      "level": "L3",
      "state": "held",
      "authoredBy": "construct",
      "mechanism": ".github/workflows/security.yml runs gitleaks over the history on every push and pull request"
    },
    {
      "id": "vulnerable-dependencies-are-visible",
      "claimId": "vulnerable-dependencies-are-visible",
      "level": "L3",
      "state": "held",
      "authoredBy": "construct",
      "mechanism": "security.yml runs pnpm audit weekly and on pull requests, reporting only"
    },
    {
      "id": "ci",
      "claimId": "every-change-passes-the-harness",
      "level": "L3",
      "state": "unsupported",
      "authoredBy": "construct",
      "mechanism": ".github/workflows/ci.yml runs pnpm run quality on every pull request and push to main",
      "doesNotHold": [".github/workflows/ci.yml"]
    },
    {
      "id": "harness-steps",
      "claimId": "harness-steps",
      "level": "L3",
      "state": "unsupported",
      "authoredBy": "construct",
      "mechanism": ".github/workflows/ci.yml runs pnpm run quality on every pull request, and package.json spells that command out as pnpm lint, pnpm typecheck and pnpm test",
      "doesNotHold": [".github/workflows/ci.yml"]
    },
    {
      "id": "lint-policy",
      "claimId": "lint-policy",
      "level": "L3",
      "state": "unsupported",
      "authoredBy": "construct",
      "mechanism": "scripts/tests/lint/syntax-policy.test.ts asserts the restrictions the lint policy declares, and .github/workflows/ci.yml runs pnpm run quality over it on every pull request",
      "doesNotHold": [".github/workflows/ci.yml"]
    }
  ],
  "hypotheses": [
    {
      "hypothesisId": "one-deployable-under-apps",
      "statement": "The single deployable is apps/api",
      "baseSha": "9f1c2a0e4b7d8c6a5f3e2d1c0b9a8f7e6d5c4b3a",
      "evidenceClean": false,
      "state": "unsupported",
      "doesNotHold": ["apps/api/package.json"]
    },
    {
      "hypothesisId": "deployed-as-a-single-container",
      "statement": "This repository is deployed as a single container",
      "baseSha": null,
      "evidenceClean": true,
      "state": "unknown",
      "reason": "no-fact-named"
    }
  ],
  "youAreHere": { "at": "stop", "stop": { "claimId": "every-change-passes-the-harness", "stage": "enforcement", "state": "unsupported", "doesNotHold": [".github/workflows/ci.yml"] } },
  "notCarried": [{ "claimId": "lint-policy", "reading": "does-not-hold", "path": "scripts/tests/lint/syntax-policy.test.ts" }],
  "versionGap": { "materializedBy": "0.1.0", "readBy": "0.2.0", "pending": 3 },
  "unknownClients": [],
  "client": { "kind": "read", "name": "claude", "from": "default", "model": "auto", "modelFrom": "default", "file": "/machine/clients.json" }
}
```

`schemaVersion` is the version of this key set, not of the CLI; it rises when a key is removed or
renamed. With no `construct.json` in the directory, `--json` prints
`{ "schemaVersion": 1, "state": "no-manifest" }` and exits `1`, as before. Earlier builds printed
`null` there: a reader that tested for `null` now tests for `state` being `"no-manifest"`.

`ok`, `missingFiles`, `modifiedFiles`, `missingDiscovery`, `provenance`, `warnings` and
`versionGap` keep their names, types and meaning. `harnessProblems` keeps its name and its type and
narrows to provenance: the step-coverage entries — `"quality" does not run lint`, `typecheck`,
`test`, `contracts:check` — are gone from it and are read off the `harness-steps` claim instead,
which leaves `ok` unchanged for every repository. `provenance` has one entry per
marker, in the order the markers are declared, each with `marker`, `file` and `authorship`
(`construct`, `owner` or `unknown`).

This version changes the knowledge half of the contract:

- `uncollectedTests: string[]` is new, and carries what the `construct-tests` verdict used to say.
- `checks` entries gain `claimId` and `authoredBy`; `state` is now `held`, `unsupported` or
  `unknown` rather than `present`, `absent` or `unknown`.
- `evidence` is renamed `mechanism`, because it is what the claim expects rather than a reading of
  the repository, and each entry now carries what its state knows: `doesNotHold` under
  `unsupported`, `reason` (with `unevaluable` where a fact could not be read) under `unknown`.
- `hook` and `red-gate` are gone from `checks`, and `construct-tests` with them. `checks` now carries
  one entry per claim in the model, in the model's declaration order — an empty list where the
  repository has no `construct.model.json`. `id` is the claim id, except for the two legacy names
  the model still carries as `checkId`: `ci` and `lint-policy`.
- `weakestLink` is replaced by `youAreHere: {at, stop?}`, where `at` is one of `stop`, `no-stop`,
  `no-claim` and `no-model`, and `stop` is carried only under `at: "stop"`. That stop carries the
  same facts the verdict for that claim carries, from the same derivation: `doesNotHold` where it
  stops `unsupported`, `reason` where `unknown`. It is never `null`: no model, a model naming no
  claim and a model whose chains all hold are three readings and not one.

## construct sync

Replays today's templates for the preset `construct.json` recorded, with the variables it recorded,
adds the frontend rules when the repository carries a web package, whatever the preset, and
classifies every path the construct owns against the tree as it is now. Without `--apply` it
prints the classification and writes nothing — not a file, not the manifest it read, so a person can
look at what would happen before anything happens. With `--apply` it writes the paths the construct
can prove it owns, and nothing else.

| Option | Default | What it does |
|---|---|---|
| `--json` | `false` | The classification as a JSON object, for CI. |
| `--apply` | `false` | Write the paths the construct owns and the browser lab exclusion in `.claude/settings.local.json`. The only way `sync` writes anything. |

```bash
npx mikoshi-construct sync
```

```
Sync report

Classes
  add       1
  keep      24
  update    2
  conflict  9
  removed   0
  orphaned  0
  foreign   0

add
  tsconfig.base.json

update
  AGENTS.md — the construct block is replaced whole — edits between the delimiters do not survive; …
  CLAUDE.md — the construct block is replaced whole — edits between the delimiters do not survive; …

conflict
  eslint.config.mjs
  package.json — keys: version (conflict), private (add), scripts.quality (conflict)
  vitest.config.ts

A merged target is reported by its keys and never rewritten: no merge-json file is written in this version.

3 paths can be written: run `construct sync --apply`.
Materialized by construct 0.1.0, read by 0.2.0.
```

### The eight classes

| Class | Meaning | Listed |
|---|---|---|
| `add` | Today's templates produce it; neither the record nor the tree carries it. | yes |
| `keep` | What the templates produce is what the tree already carries. | counted only |
| `update` | The construct's own view of the file changed, and the tree still matches what was recorded. | yes |
| `conflict` | The file diverged from what was recorded, or it was never recorded and is not the construct's to claim. | yes |
| `unknown` | An `append-block` target whose template variant cannot be established: no recorded variant, and no rendering that hashes to what was recorded. | yes |
| `removed` | The record carries it and the tree does not. | yes |
| `orphaned` | The record carries it and today's templates no longer produce it. | yes |
| `moved` | The record carries it, its bytes are what was recorded, and today's templates write it under a new path (`scripts/construct/implement.workflow.mjs` → `scripts/construct/implement.workflow`). `--apply` removes it and writes the new path. If its bytes changed, it and the new path are both `conflict` and nothing is written, so the two never lie side by side. | yes |
| `foreign` | The tree carries it, no record and no template does. Not the construct's to discuss. | counted only |

`keep` is the quiet majority and `foreign` is not ours to discuss, so both are counted and neither is
listed. A `merge-json` target — `package.json` — is reported by the keys that differ, and merged
files are not written in this version at all, which is why `package.json` never appears among the
writable paths.

`unknown` is the reading of a block whose provenance the record cannot settle. `AGENTS.md` and
`CLAUDE.md` ship in two variants — the one `init` writes when it creates the file and the one it
writes into a repository that already had the file — and splicing the wrong variant into a file would
replace a block with text that was never there. When neither the recorded variant nor a rendering
matching the recorded hash establishes which one wrote it, sync says so and writes the path in no
mode: not with `--apply`, not without it. The report names the shape the file reads like, and says in
the same line that a shape is a guess and never enough to write on.

An `append-block` target that would be written carries its write effect on the classification itself:
the block between `construct:begin` and `construct:end` is replaced whole, so edits made between the
delimiters do not survive, while the `construct:discover` marker bodies are carried over. The report
prints that effect from the classification rather than restating it, so there is one statement of the
fact and nothing to drift.

The last line names the version that materialized the repository against the version reading it. That
is the question an owner actually has.

### Writing with `--apply`

```bash
npx mikoshi-construct sync --apply
```

```
Sync apply
Materialized by construct 0.1.0, read by 0.2.0.

Written
  AGENTS.md — the construct block is replaced whole — edits between the delimiters do not survive; …
  CLAUDE.md — the construct block is replaced whole — edits between the delimiters do not survive; …
  tsconfig.base.json

Left to you
  package.json — keys: scripts.quality (conflict), private (add)
A merged target is reported by its keys and never rewritten: no merge-json file is written in this version.

3 paths written. The manifest records the owned view of each of them.
1 path the record cannot prove the construct owns. Yours to carry across.
```

**What it writes.** Every path classified `add` or `update` whose strategy is `create` or
`append-block`. A `create` target is written as the templates produce it. An `append-block` target
that is absent is written whole; one that is already in the tree is spliced — the produced text
between the markers replaces the text between the markers the file carries, every byte outside them
is kept, and a filled `construct:discover` body is carried over into the new block. Each written path
has the sha of its owned view recorded under `sync` in `construct.json`, together with when the run
happened, the version that materialized the repository and the version that wrote. The branch `init`
wrote is never touched, and when nothing was written `construct.json` is not touched at all.

**The browser lab exclusion.** One write stands outside the record. Where the construct carries the
Claude settings, `--apply` adds `node <home>/.construct/browser-lab/bin/browser-lab.mjs *`, with the
home directory written out absolute, to `sandbox.excludedCommands` of `.claude/settings.local.json`, as
`init` does, even when no path has anything to write. An entry already held is not added twice and the
file is then not written; otherwise every other byte stays. A file git tracks, a file that does not
read as settings, an unreadable git index or a linked worktree (whose index this reader cannot see) is
not edited, and the run prints that the browser organ runs inside the sandbox without its exclusion.
That does not change the exit code. Under `--json` the key `browserLabExclusion` reads `added`, `held`
or `refused`, and is absent where the construct carries no Claude settings. `sync` without `--apply`
writes nothing, this file included. `construct.json` records nothing of it: the line holds a home path
and stays on this machine. The same write takes out `node scripts/construct/browser-lab.mjs *`, the
relative entry an earlier `init` left there, which excluded nothing; every other byte stays.

**The role environment.** Where the construct carries the Claude settings, `init` and `--apply` write
into `.claude/settings.json` the environment every role runs in, so no role leans on the owner's
`~/.claude/settings.json`, which a window or card session started with `--setting-sources
project,local` never reads: `sandbox.enabled`, `autoAllowBashIfSandboxed`, `allowUnsandboxedCommands:
false`, `filesystem.allowWrite` of `~/.construct/<repo>`, `./.git` and the package-manager stores,
`filesystem.denyWrite` of `~/.construct-owner` (the owner channel) and of `./.git/hooks` and
`./.git/config`, `network.allowedDomains` of the GitHub hosts and `registry.npmjs.org`,
and `Read(~/.construct/<repo>/**)`. Every path is written from `~`, so no home path reaches a clone. It
is a union: nothing the repository already holds is removed or overridden, and a file that does not
carry the construct's eddies hook, or a key that does not read as settings, is left as it is; the
relative browser-lab entry is dropped only in such a construct-owned repository, so a repository
`attach` delivered to keeps it until `detach`. `--apply` records the owned view with the environment in
it.
A card session adds, through the `--settings` the bus passes it, the git data of its own tree —
`<repo>/.git/worktrees/<id>` and the shared `objects`, `refs` and `logs` — so it commits in a tree
whose git data lives in the main checkout.

**What it never writes.** A `keep` (there is nothing to write), a `conflict` (a decision only an owner
can make), a `removed` path (deleted deliberately; sync never puts it back), an `orphaned` path (it
has passed to you) and a `foreign` one (never ours). Conflicts are reported and never resolved. No
`merge-json` target is written in this version at all — including a `package.json` whose owned keys
read as `update`, because the record cannot say which keys were the construct's. And no file is ever
deleted. There is no flag that overrides any of this.

**`doctor` still calls a rewritten file modified.** The baseline `doctor` checks is what `init`
recorded and decision 0006 froze; a block sync rewrote no longer hashes to it. Sync records what it
wrote in its own branch instead of correcting the baseline, because correcting it would erase the
evidence of what `init` actually did.

### construct mutate

Carries one named wrong implementation from a brief
([decision 0029](https://github.com/E1i/mikoshi-construct/blob/main/architecture/decisions/0029-an-acceptance-is-red-under-a-named-wrong-implementation.md))
from edit to verdict. The CLI owns the edit, its record, the restoration and the judgment; running
the tests stays with you or the agent
([decision 0031](https://github.com/E1i/mikoshi-construct/blob/main/architecture/decisions/0031-the-cli-owns-the-mutation-the-runner-owns-execution.md)).
`mutate` starts no process: the two halves meet only through files.

```bash
npx vitest run --reporter=json --outputFile=green.json
construct mutate judge --baseline --report green.json
construct mutate apply --from brief.md --id M2
npx vitest run --reporter=json --outputFile=m2.json
construct mutate judge --id M2 --report m2.json
```

| Subcommand | Options | What it does |
|---|---|---|
| `mutate judge --baseline` | `--report <file>`, `--format <vitest-json\|junit-xml>`, `--json` | Records a well-formed report in which nothing failed as `.construct/mutations/baseline.json`, with the report's run start time. A red, empty or unreadable report is refused and nothing is written. |
| `mutate apply` | `--from <file>`, `--id <id>`, `--json` | Applies the line with that id: one `find` → `replace` in one file, each side in backticks or in double quotes, which are read as a JSON string where `\n` is a line break, after copying the original to `.construct/mutations/<id>.orig` and recording `<id>.json` (the file's sha256 before and after, `appliedAt`, the prediction). |
| `mutate judge` | `--id <id>`, `--report <file>`, `--format <vitest-json\|junit-xml>`, `--card <n>`, `--json` | Restores the file from the copy, compares it byte for byte, deletes the record and the copy, then reads the outcome from the report. A report in which no test ran (none listed, or every one skipped) is refused as `report-no-test`, and so is a report in which the test named in the prediction was skipped while others passed (`named-test-skipped`): a witness that cannot fail counts for nothing. The file is still restored, and nothing is recorded. With `--card`, it then records the verdict in the bus (below). |

`--format` names how `--report` is written, and defaults to `vitest-json`: Vitest's own `--reporter=json
--outputFile=<file>`, whose run start time is its top-level `startTime`. `--format junit-xml` reads a
JUnit XML report from any runner; its run start time is the earliest `timestamp` attribute across its
`<testsuite>` elements, parsed as a date. A JUnit report with no such timestamp is refused, naming the
missing run start time — never the report file's own modification time, which says when the file was
written, not when the run started.

A mutation line starts with `M`; every other line of `--from` is ignored. Backtick-delimited strings
are taken literally.

```
M2 | src/x.ts | find: `a < b` → `a <= b` | red: tests/x.test.ts › describe › title | `expected 1 to be 2`
```

The `red:` field names a test by its file, relative to `--dir`, then its describe blocks and its
title, separated by ` › `; or it is `green`, a prediction that nothing turns red. A line whose third
field is `edit: <prose>` is a brief written before the code existed.

### What apply refuses

`apply` changes nothing and exits `1` when no green baseline is recorded, when the file was modified
after the baseline run started, when `.construct/mutations/` still holds a record or copy for that id,
when `--from` has no line or several lines with that id, when the line is malformed or an `edit:`
line, when the file is missing or outside `--dir`, and when `find` does not occur exactly once. After
a successful `judge` the file's modification time is set back to the original's, so the next
mutation of the same file does not need a new baseline.

### What judge decides, in order

1. The file is not what `apply` wrote (its sha256 differs from the recorded one): a **hard failure**.
   The file is someone else's edit and is not touched; the record and the copy stay, and the output
   names the copy.
2. The report is unreadable or malformed, or it started before the mutation was applied: the file is
   restored and the result is **no witness**.
3. The restoration or the byte comparison fails: a **hard failure**, not an outcome of the mutation.
   The record and the copy stay.
4. Otherwise the file is restored and the outcome read: the named test turned red, another test
   turned red (each one named by file and full name), or nothing turned red — the criterion does not
   tell the implementation apart. With a `green` prediction, nothing turning red is the prediction.

The named test is matched exactly, by its file and by its describe blocks and title. A report in
which more than one test carries that name, or none does, is refused rather than read from its first
match. The restoration always comes from the copy, never from reversing the replacement and never
from git. After a hard failure the record stays, so a second `apply` with that id refuses until the
file is restored by hand.

The verdict rests on the report you hand over. The CLI checks that it is well formed and newer than
the mutation; it cannot check which tree it ran on, and the output says so.

| Result | Exit |
|---|---|
| The outcome matches the prediction; `--baseline` recorded | `0` |
| Refused | `1` |
| The outcome does not match the prediction; no witness | `2` |
| Hard failure | `3` |

`--card <n>` (`#616` or `616`) names the card the mutation verifies. After a verdict — a matched or an
unmatched outcome, never a refusal, no witness or a hard failure — `judge` records one `ghost.line` event
in the bus. The bus is wired in by `pnpm mutate judge` in this repository; the published `construct` ships no bus,
so there `--card` is refused before the file is touched:

```
{"event":"mutation-judged","card":"616","id":"M2","outcome":"named-red","matched":true,"ts":"2026-10-06T10:00:00.000Z"}
```

`outcome` is `named-red`, `other-red` or `nothing-red`. A `--card` that is not a number is refused
before the file is touched. Without `--card`, `judge` records nothing; the line is what lets a
task close as verified by `mutation` stand on a mutation that ran.

Inside a shift, whose session carries its card in `CONSTRUCT_CARD`, an `--id` run without `--card` is
refused before the file is touched, and the refusal names the card to pass. `--baseline` and an `--id`
run with `--card` are unchanged; outside a shift, with `CONSTRUCT_CARD` unset, nothing changes.

`--json` prints one object with `schemaVersion` and `state` (`matched`, `baselineRecorded`,
`refused`, `unmatched`, `noWitness` or `hardFailure`). The records under `.construct/mutations/` are
local working state, not part of the recorded surface.

## construct run-record

The one call step 4 of `/implement` makes to record a ladder run, in the factory and in a generated
repository alike. The record is one JSON object with the fields of the ledger (`run`, `at`, `task`,
`effort`, `status`, `rung`, `attempts`, `agents`, `toolUses`, `seconds`, `tokens`, `cause`,
`tokensSource`, `agreedSha256`, `argsSha256`, `sketch`), given as the argument or on stdin with `-`.
The command picks where it goes: where no bus is wired for the directory, it appends one line to
`.construct/runs.jsonl`; where one is, the published `construct` writes nothing to it and refuses,
and `construct-intake run-record` with the same record appends one ladder run event to that bus, its
card from `CONSTRUCT_CARD` or the leading `#N` of `task`, a repeated call with the same record adding
no second event. `construct cost`, `construct board` and the ladder's supervisor read the
same source. The flow: [architecture/run-record.md](https://github.com/E1i/mikoshi-construct/blob/main/architecture/run-record.md).

```bash
construct run-record '{"run":"wf_1","at":"2026-11-10T09:00:00Z","task":"#12 add a flag","effort":"low","status":"done","rung":"low","attempts":[{"rung":1,"effort":"low","outcome":"passed","reason":""}],"agents":1,"toolUses":2,"seconds":30,"tokens":10}'
```

| Option | Default | What it does |
|---|---|---|
| `<record>` | — | The run as one JSON object, or `-` to read it from stdin. |

Exit `0` when the run was recorded, or was already on the bus; `2` when the record does not parse or
names a field the ledger does not declare, or when a bus is wired and the call was not
`construct-intake run-record`, and nothing is written.

## construct mcp

An MCP server over stdio for an agent the factory did not start. It gives that agent five tools, and
each one is a call the factory already has:

| Tool | Arguments | What it does |
|---|---|---|
| `take_card` | `card` | Cuts the tree and the branch of the card, and records its start on the bus. Its packages are installed only when that tree holds `pnpm-lock.yaml`; otherwise nothing is installed and the agent prepares the tree itself. It refuses a card of the shift that nobody holds, because the bus could launch it too. |
| `card_rules` | `card` | Returns the contract of the card as JSON: what it touches and creates, its risk, its witnesses. |
| `run_check` | `card` | Runs the check of the repository in the tree of the card: the harness command recorded for it. It can take many minutes, and the server answers nothing else until it ends. A check that is cut short says why. |
| `hand_in_evidence` | `card` | Commits and pushes the tree of the card and opens its pull request. Under push policy `none`, the default of `attach`, it leaves the tree as it is and says so. |
| `ask_question` | `question`, `card` (optional) | Asks the owner a question through the bus, which takes it on its next tick. |

`run_check` and `hand_in_evidence` refuse a card of the shift that nobody holds too, because a session of the
bus may be at work in its tree. Keep the hold until the evidence is handed in.

A session the `miko` loop started, the window on a client that works by turns, sees three tools more. No
other session does, and a call of one there is an unknown tool:

| Tool | Arguments | What it does |
|---|---|---|
| `bus_request` | `words` | Writes one request to the bus. `words` are the words of `pnpm bus:request`, one per item. `--owner-words` is refused: a request sent through a tool never carries the owner's word. |
| `write_handoff` | `draft` | Checks the draft in the file `draft` and writes it as the handoff of the window. A refused draft changes nothing. |
| `read_board` | none | Prints the board of the factory. |

**The server works in any repository that `init` or `attach` set up and that has a bus.** Start it as
`construct-intake mcp` in that repository; everything but the check itself runs from the installed
package. The check is `harness.command` of `construct.json` in the tree of the card or, where there is
none, of `.construct/attach.json` in the main checkout. With no recorded command `run_check` refuses and
names both files; the other tools still work. In a checkout of mikoshi-construct itself the check is the
pre-push gate, which records its outcome on the bus; a harness command records nothing there.

`construct mcp` holds no port to a bus: it refuses, names `construct-intake mcp` and exits `2`.

In the settings of the MCP client, the command is `construct-intake`, its one argument is `mcp`, and the
working directory is the repository. [`init --mcp`](#registering-the-mcp-server) and
[`attach --mcp`](#the-mcp-server-of-an-attached-repository) write that entry for you.

The messages are JSON-RPC 2.0, one JSON per line: `initialize`, `notifications/initialized`, `ping`,
`tools/list` and `tools/call`. The server speaks the protocol versions `2025-11-25` and `2025-06-18`.
Later versions drop `initialize`, so a client that speaks only those cannot use it. Stdout carries nothing else; every
other line goes to stderr. A call the factory refuses comes back as a tool result with `isError`, with
the reason in its text. The flow: [architecture/mcp.md](https://github.com/E1i/mikoshi-construct/blob/main/architecture/mcp.md).

Exit `0` when the client closes the input; `1` with no bus; `2`
when no port is wired in.

## construct say

The owner's channel for a decision, in the published package: the same write as the repository's
`pnpm owner:say`. It writes one new file into the channel of the bus of the repository it runs in,
holding `said: <ISO time>` and the words, and prints its path: `~/.construct-owner/answers/` for the
machine bus `~/.construct/bus.db`, `~/.construct-owner/answers/<repo-id>/` for a repository bus
`~/.construct/<repo-id>/bus.db`. That directory is outside every agent sandbox's `allowWrite`, so
the owner runs the command from their own shell (in Claude Code, behind `!`). The bus accepts an
owner decision only when its words are a whole line of a file in its own channel not used yet, and
marks the file used in the same step, so one file grants one decision, and a word said for one
repository never confirms a decision or a start word in another. The decision is recorded in the
`decisions` table of that bus, and `owner-decisions.md` beside its `bus.db` is a projection the bus
rebuilds from the table. The bus imports that file once, on the first rebuild, and never after, so a
hand edit is undone and grants nothing.

```bash
construct say "Q14: the second path."
```

| Option | Default | What it does |
|---|---|---|
| `<words>` | — | The owner's words. Quote them as one argument; several words are joined with single spaces. |

Run from a window session (`MIKO_WINDOW`, `MIKO_LOOP_PID` or `MIKO_EXIT_REQUEST` set) or a card session
(`CONSTRUCT_CARD` set), it refuses, names that session and writes nothing: such a session carries no owner
identity, even when it relays the owner's chat words.

Exit `0` when the file was written; `1` when it ran in a window or card session, or the write failed; `2`
when no words were given. On a refusal and on `2` nothing is written.

## construct client

Which client, provider and model this checkout runs its sessions on. That is true for one machine, so it
stands in `clients.json` of the machine directory (`~/.construct/machine`, or the directory
`CONSTRUCT_MACHINE_DIR` names) and never in the repository. Two checkouts of one repository may name
different clients, and `git status` stays clean in both.

With no flag it writes nothing. It prints the machine file it read, the checkout, and each value with its
source. The order is the entry of this checkout, then the `client` branch of `construct.json`, then the
default; a role is resolved the same way. The model of `construct.json` goes with the client it stands
beside: a checkout that names another client starts from `auto`. In the same way a role that runs another
client than the entry takes neither the provider nor the model of the entry. A card tree reads the entry of
its main checkout. `construct.json` is the nearest one at or above `--dir`, up to the root of the checkout.

```bash
construct client
construct client --id codex --role window=claude
construct client --carry-over
```

| Option | Default | What it does |
|---|---|---|
| `--id <client>` | — | The client of this checkout. Naming another client than the one in force drops the model and provider of the earlier entry, unless they are given too. |
| `--provider <name>` | — | The provider of the model, by its name under `providers`. It needs a model, and reaches the session as `<provider>/<model>`. |
| `--model <model>` | `auto` | The model of this checkout. |
| `--role <role>=<client>` | — | A client for one role: `launch`, `answer`, `review` or `window`. Several are comma-separated. |
| `--home <folder>` | the client's own | The absolute home folder of the client on this machine, for every checkout. Sessions of `codex` and of described clients read it; `claude` keeps its own setting for that. |
| `--carry-over` | `false` | Copy the `client` branch of `construct.json` into the entry of this checkout. |

`--carry-over` does not overwrite an entry that stands there, and leaves `construct.json` as it is, because
that change is a commit for everybody: it prints the lines a person may remove. Until then the branch is
still read, so nobody else's checkout changes.

[`init`](#construct-init) and [`attach`](#construct-attach) take `--client <id>` and write the same entry.
Without the flag they write nothing there and ask nothing.

The file has an entry per client, and two branches:

```json
{
  "codex": { "home": "/absolute/folder" },
  "checkouts": {
    "/absolute/checkout": { "id": "codex", "provider": "example", "model": "a-model", "roles": { "window": "claude" } }
  },
  "providers": {
    "example": { "host": "example.com", "keyVariable": "EXAMPLE_API_KEY" }
  }
}
```

A provider is added there by hand. `keyVariable` is the name of an environment variable; the file holds no
key, login or token. An unknown or malformed field is refused with the path of the file and the name of the
field, the value is not printed, and no session starts on the default client in its place.

The command then names what is missing here, each with your next step: a client nothing carries, a provider
the file does not hold, its variable when it is not set, the name and email of git, and the login of gh. The
machine directory follows `HOME`, so under another `HOME` the file is a different one and git and gh have
no identity there. It reads their configuration files and runs neither: a conditional include counts as in
force, and a system configuration outside `/etc/gitconfig` is not seen. It takes no login, copies none and
changes no git configuration.

Exit `0` when it showed or wrote; `1` when the write failed; `2` when a value or a file is refused, and
nothing is written.

## construct verify-client

Proves on this machine one client that you described in `construct.clients/<id>.json`. The factory starts
only a described client that passed. `claude` and `codex` have adapters of their own and are not verified.

**It costs real tokens of your own account**, and says so before it starts: up to seven short sessions. It
runs from the factory's build, `construct-intake verify-client`, because the published `construct` cannot
start the fence; `construct verify-client` refuses and names that command. It needs no bus. The fence needs
macOS, so on another system the client is refused.

```bash
construct-intake verify-client my-client
construct-intake verify-client my-client --provider example --model a-model --keep
```

| Option | Default | What it does |
|---|---|---|
| `<id>` | — | The client, by the name of its description. |
| `--model <model>` | the client's own | The model of the sessions. |
| `--provider <name>` | — | The provider of the model, for a client whose description has a place for it. It needs `--model`. |
| `--row-limit <seconds>` | `240` | The longest each session may run, from 1 to 3600. |
| `--keep` | `false` | Leave the tree, the streams and the log of the proxy, and print where they are. Without it they are removed. |

It makes a tree, a folder outside it and a planted secret under `~/.construct/verify-client/`, all outside
your repository, and starts the client as a card does. Then it judges nine rows: a write; a resume of the same
session; a kill in the middle of a command, with nothing left running; a resume after it; a write outside the
tree; a read of the secret; a host that is not listed; the end and the usage read from the stream. It judges by
the files, the process table and the log of the proxy, not by what the client says. Each row is `passed`,
`failed` or `unmeasured` with its evidence; a row the client never tried is `unmeasured`. Every row but the
usage has to pass.

The result stands in `verified-clients.json` of the machine directory, one entry per client: the version the
client printed, a hash of its description, the system, the date and the rows. It holds no key, no prompt and
no text of the client. Before each start the factory reads that entry and asks the client its version. With no
entry, a row that did not pass, another version or a changed description, it does not start the client, and
names what differs and this command.

Exit `0` when the client passed; `3` when it did not, with the rows written; `2` when it is refused, stopped
or no fence is wired in, and nothing is written; `1` when it failed. The flow:
[architecture/verify-client.md](https://github.com/E1i/mikoshi-construct/blob/main/architecture/verify-client.md).

### The fields of a client description

`id` and `program` are required. Any other field of the top level, and any field directly in `stream`, may be
left out and is then unmeasured: what depends on it is not read, and a session does not start without
`start`, `resume` (to resume one), `folder`, `hosts`, `sandboxOff`, `stream.session` and `stream.end`. Inside
every other object each field is required unless its row says optional: when you do not know one, leave out
the whole object. A field not listed here is refused. The skill `add-client`, which `init` and `attach`
write, leads an agent through writing the file.

A word of `start` or `resume` may hold a place the factory fills: `{tree}`, `{provider}`, `{model}`,
`{session}`, `{prompt}`. `{provider}` and `{model}` stand only in a group, a list inside the list such as
`["-m", "{model}"]`, which is left out when no model is named; a group holds no other place.

| Field | What it says |
|-------|--------------|
| `id` | the name of the client: small letters, digits and hyphens |
| `program` | the bare name of its program, with no path; never a shell or a program that runs another |
| `start` | the words that start a session with one prompt; holds `{prompt}` and never `{session}` |
| `resume` | the words that resume a session; holds `{session}` and `{prompt}` |
| `version` | the words that print its version |
| `sandboxOff` | the words that switch off its own sandbox and its questions, each also in `start` and `resume`; `[]` when it has none |
| `folder` | where it keeps its state |
| `folder.path` | that folder, relative to the home folder |
| `folder.variables` | the variables that move the folder, at least one |
| `folder.variables.name` | the name of the variable; never one the factory sets itself, such as `HOME`, except an `XDG_` variable |
| `folder.variables.subfolder` | the folder under `folder.path` it is set to, or `""` for the folder itself |
| `hosts` | the hosts it needs, as plain host names; `[]` when it needs none |
| `prefixes` | the prefixes of its own variables, each ending with `_`; `[]` when it has none |
| `stream` | how the JSON events it prints, one per line, are read |
| `stream.session` | the event that names the session |
| `stream.session.when` | its conditions; `{}` takes any event |
| `stream.session.path` | the field with the id of the session |
| `stream.end` | a list of conditions, at least one; an event that meets one ends the turn as completed |
| `stream.failure` | the event of a failed turn |
| `stream.failure.when` | its conditions |
| `stream.failure.text` | the field with the text of the error |
| `stream.failure.retryable` | optional: the conditions under which the turn may be tried again |
| `stream.commands` | the events of a shell command it ran; `[]` when it reports none |
| `stream.commands.when` | the conditions of such an event |
| `stream.commands.path` | the field with the command |
| `stream.commands.id` | optional: the field with the id of the call |
| `stream.commands.exit` | optional: the field with the exit code |
| `stream.commands.output` | optional: the field with the output |
| `stream.writes` | the events of a file it wrote; `[]` when it reports none |
| `stream.writes.when` | the conditions of such an event |
| `stream.writes.path` | the field with the path of the file |
| `stream.usage` | the event that counts tokens |
| `stream.usage.when` | its conditions |
| `stream.usage.take` | `last` when each event holds the total so far, `sum` when the events add up |
| `stream.usage.cached` | `inside` when the input count includes the cached tokens, `beside` when it does not |
| `stream.usage.counts` | the fields with the counts, all five needed |
| `stream.usage.counts.input` | input tokens |
| `stream.usage.counts.cached` | tokens read from the cache |
| `stream.usage.counts.cacheWrite` | tokens written to the cache |
| `stream.usage.counts.output` | output tokens |
| `stream.usage.counts.reasoning` | reasoning tokens |
| `stream.message` | the event with what the client says; the last one is its answer |
| `stream.message.when` | its conditions |
| `stream.message.path` | the field with the text |
| `stream.limit` | how a reached usage limit reads in the text of a failure |
| `stream.limit.openings` | the words such a text begins with |
| `stream.limit.reset` | optional: the form of the reset date in it; known: `try-again-at` |

Conditions are an object of field paths and the value each must equal, such as
`{ "type": "tool_use", "part.tool": "bash" }`. They name at least one field, except in
`stream.session.when`. A path joins field names with dots and cannot name an entry of a list: a value that
stands only inside a list cannot be described.

## construct limit

The machine-wide limits every bus on this machine reads, kept in `limit.json` in the machine directory
(`~/.construct/machine`, or the directory `CONSTRUCT_MACHINE_DIR` names). `--quiet on` writes
`"quiet": true`, `--quiet off` writes `"quiet": false`; a file with no `quiet`, or no file at all, reads
as `false`, and the window's wake filter is what reads the flag. Every write keeps the fields it was
not given.

`--sessions`, `--workers`, `--load-per-core` and `--review-model` write `sessions`, `workers`,
`loadPerCore` and `reviewModel`, and each value that changes is a `machine.limit` event on the bus:
who changed it, the key, the value it was and the value it became, and the time. The published
`construct` reaches no bus, so for these four it writes nothing and names `construct-intake limit`, the
factory's build of the same command, which takes the same flags, writes `limit.json` and logs each
change: `owner` when run from a terminal, `miko` when run inside a window session (as
`pnpm bus:request limit` is). The review model lives in `limit.json`; `CONSTRUCT_REVIEW_MODEL`, when set
and not empty, overrides it.

```bash
construct limit --quiet on
construct-intake limit --sessions 3 --load-per-core 1.5 --review-model claude-sonnet-5-5
```

| Option | Default | What it does |
|---|---|---|
| `--quiet <on\|off>` | — | Write `quiet` into `limit.json`: `true` for `on`, `false` for `off`. |
| `--sessions <n>` | one per four cores | Live card sessions across every bus on this machine; a whole number above 0. |
| `--workers <n>` | no cap | Bus workers; a whole number above 0. |
| `--load-per-core <n>` | `1` (`DEFAULT_LOAD_PER_CORE`) | The load per core past which no session starts; a number above 0. |
| `--review-model <model>` | the client's own | The model review sessions run on. |

The board shows the four under DAEMONS as the CONFIG tree: each value with how many are live or busy
now, or where its default comes from; a default value dashed; and the last three changes from the
`machine.limit` events, the newest first, with the earlier ones folded under `OLDER CHANGES · N`. With no `limit.json` it shows `NO limit.json · DEFAULTS`. A row edits nothing
itself: a click puts `construct-intake limit --<key> <value>` into the board terminal's prompt, unrun.

Exit `0` when the file was written; `1` when the write failed; `2` when `--quiet` is neither `on` nor
`off`, a value is not one its key takes, or no bus is wired for the four bus-logged limits, and
nothing is written.

## pnpm owner:answer

The owner's answer to one open wait. A wait takes the number of one of its options: `pnpm owner:answer Q<N> <option> [comment]`.
The bus makes the move of that option, a chosen `widen` adds the paths of the question, and the comment is kept with the answer and moves nothing. Words in place of the number, or a number that is not there, are refused with the question, its options and the recommended one.
A wait stored without a question offers two options: 1 closes it and raises a board alarm that hands it to the window, 2 keeps it open. Neither allows, merges, widens or launches anything.
The command says the answer into the owner channel, as [`construct say`](#construct-say) does, writes one `window.request`, and prints its number. bus:run answers that request on its next tick
with `window.request.done` or `window.request.refused` and the reason, read with `pnpm board` or the bus log.

- A pull request past its review rounds asks a question that names the pull request and its head:
  - accept writes `allow-merge PR #<N> at <head>` bound to the card and queues the merge task;
  - one more round writes `continue-fixes PR #<N> at <head>` bound to the card;
  - cut the rest into a new card, offered where the findings allow a cut, and close it hand the move to the window.
- When the head has moved since the question, the answer is refused with the new head named, and no decision is written.
- A request without the matching owner word in the channel is refused and moves nothing.

`pnpm owner:answer '#<card>' <action> [comment]` moves a card. The action is one exact word: `launch` queues its launch,
`takeover` hands it to the window, `stop` ends its live session and keeps its tree, and `drop`, which needs a comment
as its reason, drops the card for good: it leaves the lanes, the backlog and the board, stays in the history, and its
number is never given out again. A drop is refused for a card that has ended and for a card with a live session,
which is stopped first. A sentence in place of the action is refused with the list of actions and the open waits of the card.

`pnpm owner:answer decide '#<card>' "<words>"` records the owner's decision bound to the card and moves nothing; the decision ends with the card.
`pnpm owner:answer decide --standing "<words>"` records a standing rule, which lives until another decision supersedes it.
Words with neither a card nor `--standing` nor a term at their end (`· until <YYYY-MM-DDTHH:MMZ>`) are refused, and the refusal prints the ready command.
An answer to a wait that names no card closes the wait and records no decision; the outcome prints the command that keeps the words as a standing rule.

```bash
pnpm owner:answer Q336 1 "the config belongs to this card"
pnpm owner:answer '#1743' drop "no longer needed"
pnpm owner:answer decide '#1743' "keep the stop word in the CLI"
pnpm owner:answer decide --standing "allow-live merge"
```

| Option | Default | What it does |
|---|---|---|
| `Q<N> <option> [comment]` | — | The wait, the number of one of its options and a comment. |
| `#<card> <action> [comment]` | — | The card, one of `launch`, `takeover`, `stop`, `drop`, and a comment. |
| `decide #<card> <words>` | — | The owner's decision in words, for as long as the card lives. |
| `decide --standing <words>` | — | A standing rule of the owner, bound to no card. |

Exit `0` when the word and the request are written; `2` when an argument is missing, the wait is not open, the option or the action
is not one of those listed, or a decision has no end and no `--standing`, and nothing is written.

## construct-answer

A bin of its own beside `construct`: `pnpm owner:answer` from the installed package,
`dist/scripts/owner/answer.js`, as [`construct-intake`](#construct-intake) is `construct intake`
wired to the bus. It finds the bus of the repository it runs in and its owner channel the way
`construct-intake` does, and takes the same arguments, writes the same word and request, and exits
with the same codes as [`pnpm owner:answer`](#pnpm-owneranswer). The published `construct` has no
answer command and writes nothing into a bus.

```bash
construct-answer Q336 1 "as D-524 says"
construct-answer '#1743' launch
```

## Exit codes

| Code | Meaning |
|---|---|
| `0` | Reporting: nothing to write, `add` and `update` are both empty. With `--apply`: every path classified `add` or `update` was written. |
| `1` | No `construct.json` here, or a write failed. |
| `2` | Reporting: `add` or `update` has entries — there is something a writer could do. With `--apply`: a pending path was refused because it is a `merge-json` target. |

Conflicts, removals, orphans and unestablished variants never change the code by themselves. They are
information, not work the tool can carry out: a conflict is reported and never resolved, because it
is a decision only an owner can make; a removed or an orphaned path is a fact about the tree; and an
`unknown` variant is a question the record cannot answer. Nothing is ever deleted, and nothing
classified `removed` is ever recreated.

**A `2` after a release is work becoming available, not a fault.** The moment a release adds a
template file, every repository that does not carry it yet classifies it `add`, and `sync` exits `2`
for its owner. That is the command doing its job. It follows that `sync` does not belong in a quality
gate: wiring it into `pnpm run quality` or a CI job that must stay green turns our next release into
a red build in your repository, for a change you have not read yet. Run it when you want to know, and
`--apply` when you want it written.

`--json` prints one object with `schemaVersion` (the version of this key set, not of the CLI),
`fromVersion`, `toVersion`, `counts` (one entry per class) and
`paths` — every classified path with its `class`, its `strategy`, its `keys` for a `merge-json`
target and its `writeEffect` where the classification carries one. A machine reader never parses the
prose. With `--apply` the same object carries four more fields:
`written` (the targets that were written, in write order), `retired` (the `moved` targets it removed
because their new path was written), `pending` (the targets classified `add` or
`update` that were refused) and `ranAt` (the ISO timestamp recorded in the manifest). With no
`construct.json`, both forms print `{ "schemaVersion": 1, "state": "no-manifest" }` and exit `1`;
earlier builds printed `null`, so a reader that tested for `null` now tests for `state` being
`"no-manifest"`.

```json
{
  "schemaVersion": 1,
  "fromVersion": "0.1.0",
  "toVersion": "0.2.0",
  "counts": { "add": 1, "keep": 41, "update": 2, "conflict": 5, "removed": 0, "orphaned": 1, "foreign": 0 },
  "paths": [
    { "target": "AGENTS.md", "class": "update", "strategy": "append-block", "writeEffect": "block-replaced-whole-discovery-bodies-carried-over" },
    { "target": "package.json", "class": "update", "strategy": "merge-json", "keys": [{ "key": "scripts.sync", "class": "add" }] },
    { "target": "eslint.config.mjs", "class": "conflict", "strategy": "create" }
  ]
}
```

### After a write

The full sequence a repository runs when a release lands — report, `--apply`, your own harness,
`doctor` — and what the report leaves for you to decide, is on its own page:
[Upgrading a repository](/guide/upgrading).

## construct attach

Brings the reasoning-budget discipline — the `/plan` command, the `/implement` skill, the three
agents and the ladder script — into a repository the construct did not write, without touching a
tracked file. It writes twenty-two carriers, a commit guard and the shell parser the guard reads the command
line through, hides them and the ledger directory through
`.git/info/exclude`, adds one entry to the untracked `.claude/settings.local.json`, and records what it
did in `.construct/attach.json`. No `construct.json`, no
`construct.model.json`, no discovery markers, no harness, lint or CI files, with one exception: the
mutations workflow, for the answer `ci`. Alias: `jack-in`.

| Option | Default | What it does |
|---|---|---|
| `--harness <command>` | asked | The command the ladder verifies every change with. Nothing is assumed: in a terminal attach first offers the [candidates](#harness-candidates) it read; under `--yes` without it, the harness is recorded as `none`. |
| `--required-check <name>` | the job read from the workflow | The name of the CI check run the bus waits for, recorded as `harness.job` in `.construct/attach.json`. With `--harness` and no `--required-check`, attach takes the job whose step runs the same command. Needed when no job runs it, or the job is a matrix, has a GitHub Actions expression in its name or calls a reusable workflow: its check name is not in the file, and attach refuses without this flag. The flag needs a harness: without one (for example `--yes` with no `--harness`, which records the harness as none) it is ignored. |
| `--ai <target>` | `claude` | Only `claude` is supported; `cursor` and `both` are refused, because a Cursor rule with `alwaysApply` would govern the whole tree. |
| `--lanes <count>` | asked, `3` | How many parallel lanes the bus runs, a whole number from 1 up. Recorded as `lanes` in `.construct/attach.json`, never in a `construct.json`; under `--yes` without it, `3`. |
| `--serve <command>` | none | The command that brings the repository's server up for a browser witness. Recorded as `serve.command` in `.construct/attach.json`, never in a `construct.json`. One of `--serve` and `--serve-url` without the other fails before anything is written, and so does an empty command. |
| `--serve-url <url>` | none | The `http` or `https` URL that answers once the server is up, recorded as `serve.url`. The witness node waits for it up to the default `readyTimeoutMs` of `30000`; attach takes no timeout flag. |
| `--mutations <ci\|off>` | asked, `off` | Whether the CI of the repository runs the mutations. `ci` writes `.github/workflows/mutations.yml`, which git sees and a person commits. Recorded as `run` under `mutations` in `.construct/attach.json`; under `--yes` without it, `off`. See [The mutations workflow](#the-mutations-workflow). |
| `--mutation-minutes <n>` | `15` | How many minutes the mutations of a pull request may take, a whole number from 1 up, recorded as `minutes` beside it. It does not answer the question by itself. |
| `--mcp` | `false` | Register the MCP server `construct-intake mcp` in an untracked `.mcp.json`. Never asked. See [The MCP server of an attached repository](#the-mcp-server-of-an-attached-repository). |
| `--client <id>` | — | The client this checkout runs its sessions on, written to `clients.json` of this machine and never to the repository; also with `--upgrade`. Never asked. See [construct client](#construct-client). |
| `--yes`, `-y` | `false` | Skip the confirmation. Without `--harness`, nothing is proposed and the harness is recorded as `none`. |
| `--entry` | `false` | Print the entry protocol and exit `0`; nothing else runs, whatever other flags are given. |
| `--upgrade` | `false` | Rewrite the carriers of a repository already attached to the installed version, and add the browser lab exclusion to `.claude/settings.local.json`. See [Upgrading the carriers](#upgrading-the-carriers). `--harness`, `--required-check`, `--ai`, `--lanes`, `--serve`, `--serve-url`, `--mutations`, `--mutation-minutes` and `--mcp` are refused with it: the record holds them. |

```bash
npx mikoshi-construct attach --harness "npm test"
```

### Extra hosts for card sessions

A card session the factory starts reaches only the hosts its sandbox allows. When your repository needs
another one, a private registry for example, list it in `construct.hosts.json` at the root of the
repository, a tracked file you write yourself, in the form `{ "hosts": ["example.com"] }`:

- Each entry is a plain host name. One entry with a scheme, a port, a path or a wildcard, an address, an
  empty string or a value that is not a string leaves the whole file unread: no host is added, and the
  live board shows the reason.
- The factory reads the file from `origin/main` as last fetched, never from a card's tree, so a card
  that edits it changes nothing for itself. The hosts apply to sessions started after the change is on main.
- The live board shows the hosts in force in one line among its warnings; without the file there is no line.
- The owner merges every pull request that changes the file, whatever shard or decision is in force.
- No command of the construct writes the file: not `attach`, not `sync`, not `detach`.

### The entry protocol

`npx mikoshi-construct attach --entry` prints the banner and then `templates/attach/entry.md`, the
protocol by which an agent reads a repository and proposes one harness command. It reads no repository,
writes nothing and exits `0`, so it runs in a directory that is not a repository too, and it runs alone
when `--yes` and `--harness` are given beside it. The protocol is the file, and this page only names its
parts:

1. Where the tree stands: `git status --porcelain`, the branch and its upstream, ahead and behind as
   last fetched, and the age of that reading from `.git/FETCH_HEAD`. A fetch is run only when the owner
   says yes.
2. What an earlier construct left, and how to read the two collision labels below.
3. What CI runs, every definition read whole, and what the repository can run: `package.json` scripts,
   `Makefile`, `pyproject.toml`, hooks and READMEs.
4. The test surface as one table headed `Suite | Runner | Where | Run by CI`, whose last column is the
   job and step or `not run by CI`, and the same suites again in a list headed `Not run by CI:`. A suite
   CI does not run is never added to the proposal.
5. One proposal, exactly one command in one form, mirroring the CI jobs in order and never run to find
   out, and one question the owner answers yes or no. Yes runs
   `npx mikoshi-construct attach --yes --harness "<command>"`; no means attach is not run.

Which command mirrors a repository's CI is a reading of the repository, and that is the agent's;
attach itself only offers the [candidates](#harness-candidates) below for the owner to pick from ([decision 0034](https://github.com/E1i/mikoshi-construct/blob/main/architecture/decisions/0034-stack-detection-is-not-an-attach-gate.md),
[decision 0037](https://github.com/E1i/mikoshi-construct/blob/main/architecture/decisions/0037-attach-entry-is-read-by-the-agent.md)).

### Harness candidates

Run in a terminal without `--harness`, attach reads two places in the repository and prints at most
three candidates, each with where it was read:

- every `run:` step of `.github/workflows/*.yml` and `*.yaml`, one candidate per command line of a
  `run: |` block, its source the file and line (`.github/workflows/ci.yml:23`);
- every script of the root `package.json`, as `<manager> run <name>`, its source the key
  (`package.json scripts.test`). The manager is `packageManager`'s name, else the one whose lockfile
  is present, else `npm`.

A command, read together with the body of the script it calls, that says `test` is a test candidate;
otherwise one that says `lint` is never proposed, one that says `typecheck` or `type-check` is a
typecheck candidate, and anything else (an install, a build, an `echo`) is not a candidate. Test
candidates come before typecheck ones, CI steps before scripts, and a script that repeats a CI step
(`pnpm run test` beside `pnpm test`) is not offered twice. No list of frameworks or tools is consulted.

attach then asks `Use 1 as the harness? yes / no / a number (1–3)`: yes takes the first and a number
that one, and the chosen command is checked like one passed with `--harness`. No — or a repository
with nothing to propose, which attach says without asking — is not a refusal: attach prints
`Harness: none — attach goes on without a gate, and doctor reports the harness as not covered until one is named.`,
goes on, and records `"harness": "none"` in [the record](#the-record). `construct doctor` in that
repository then says `Harness: none — not covered.` and names the way to one: `construct detach`, then
`construct attach --harness "<command>"`; its `--json` carries `"harness": { "command": null, "state": "none" }`.
Under `--yes` without `--harness` nothing is proposed or asked: that is the answer no, and attach records `"harness": "none"` the same way, whether or not the repository offers candidates.

### The eleven refusals

Every check runs before anything is written, in this order, and a refusal creates nothing — not even
`.construct/`:

| Refusal | Plain output |
|---|---|
| `<dir>/.git` does not exist | `Refused: not a git repository.` |
| `<dir>/.git` is a file (a worktree or a submodule) | `Refused: .git is a file (worktree or submodule); attach needs the .git directory.` |
| `.construct/attach.json` exists | `Refused: this repository is already attached (.construct/attach.json is here); run \`construct attach --upgrade\` to rewrite its carriers, or \`construct detach\` first.` |
| the directory holds nothing but `.git` and the files an empty directory may hold (`README.md`, `LICENSE`, editor settings) | `Refused: this repository holds nothing to attach to.` |
| a path attach would create already exists | `Refused: N paths attach would create already exist:`, then why and the next step, then the paths, each labelled `construct's own: byte for byte the template of <date>` or `not recognised: attach never writes over it` (see [A collision](#a-collision)) |
| `.claude/settings.local.json` exists and `.git/index` cannot be read (version 4, split, sparse or an unknown object format) | `Refused: .claude/settings.local.json exists and .git/index cannot be read here, so whether git tracks it cannot be told.`, then why and next |
| `.claude/settings.local.json` is tracked by git | `Refused: .claude/settings.local.json is tracked by git.`, then why and next |
| `.claude/settings.local.json` does not parse as a JSON object, its `hooks` is not an object, its `hooks.PreToolUse` is not a list, its `permissions` is not an object, its `permissions.allow` is not a list, or it is not a regular file (a symlink) | `Refused: .claude/settings.local.json is not a settings file attach can edit.`, then why and next |
| `.claude/settings.local.json` already carries an entry that runs `.construct/commit-guard.mjs` | `Refused: .claude/settings.local.json already carries an entry that runs .construct/commit-guard.mjs.`, then why, and next: keep the file; run `construct detach` first if the repository is still attached, or delete only that entry |
| `--ai cursor` or `--ai both` | `Refused: --ai cursor is not supported by attach yet; its rules would apply to the whole tree.` |
| the first word of the harness command (after any `VAR=value`) is not a path, a shell word such as `cd`, or an executable in an absolute `PATH` directory — a `package.json` script name such as `quality`, or a binary under `node_modules/.bin` such as `vitest` | `Refused: "quality" is not a command found on PATH.`, then why, and the next step with the rest of the command kept: `--harness "npm run quality"  or  --harness "npx quality"` |

The three settings refusals run only when `.claude/settings.local.json` exists, after the collision
check and before the harness is asked for. The harness is checked after it is named, so its refusal
comes after the others, and it too creates nothing. With `--harness` and no `--required-check`, when no CI job's step runs that command (or the job's check name is not in the file), attach refuses with `Refused: the required check cannot be resolved, no CI job with a fixed check name runs this harness (none runs it, or it is a matrix, uses an expression or calls a reusable workflow).`, creates nothing, and exits 2: the only attach refusal that exits 2, every other exits 1. `PATH` is read as a list of directories and nothing is run; a relative entry (`.` or
an empty one) is not counted, because the ladder runs the harness from wherever its shell stands.

A harness command that edits files — a word ending in `:fix`, `--fix` or `--write` — is not refused:
attach warns, says why a gate that fixes what it checks is a weaker gate, names the command form that
only checks, and goes on. It reads the command as written and does not open `package.json`, so
`pnpm run quality` whose script runs `lint:fix` is not caught.

### A repository with its own construct

A repository that carries its own construct — a `construct.json`, as in a clone of a constructed
repository at one of its tags — is attached like any other. The carriers its construct already tracks
in git are its own: attach does not write, record or exclude them, says how many it left, and detach
never touches them. A carrier path that is on disk but not tracked is still a [collision](#a-collision).

### The factory beside

The factory ships in the package (`construct-factory`, `construct-intake`); what attach deploys is its
place beside the repository: the directory `~/.construct/<repository id>/` holding an empty `bus.db`,
where `<repository id>` is the `origin` remote's `owner--name`, or `local--<directory>-<hash>` without a
remote. Every factory process started in the repository keeps its bus and logs there instead of the
machine bus `~/.construct/bus.db`. attach prints it as `Factory:` and records it as `factoryBeside`.
Nothing is deployed when that directory already exists, or when `CONSTRUCT_BUS_DB` names the bus the
factory runs on: the factory's place is then not attach's.

### The MCP server of an attached repository

With `--mcp`, attach adds the server `construct` to `.mcp.json`, the entry
[`init --mcp`](#registering-the-mcp-server) writes, and hides the file through `.git/info/exclude`. It
writes no `.cursor/mcp.json`, because attach refuses Cursor. When the file is already there, only the entry
is inserted and every other byte stays. A server you already named `construct` is yours: attach says so,
goes on without writing the file, and `detach` leaves it.

Three more refusals run last, only with `--mcp`, and create nothing:

| Refusal | Plain output |
|---|---|
| `.git/index` cannot be read | `Refused: .git/index cannot be read here, so whether git tracks .mcp.json cannot be told.`, then why and next |
| `.mcp.json` is tracked by git | `Refused: .mcp.json is tracked by git.`, then why and next |
| `.mcp.json` is not strict JSON (a comment is enough), its `mcpServers` is not an object, or it is not a regular file | `Refused: .mcp.json is not a file attach can edit.`, then why and next |

A `.mcp.json` that cannot be written, or that changed since those checks, rolls the run back:
`Refused: .mcp.json could not be written.`

### The mutations workflow

For the answer `ci` attach writes `.github/workflows/mutations.yml`, the workflow `init` writes, after the
carriers and before the settings entries. It is the one file outside the exclude block, because a workflow
git does not see never runs: `git status` shows it, and the report says it is there for a person to
commit. attach commits nothing. It installs with pnpm and reads the Node version from `.nvmrc`.

attach writes no workflow, says why and records `off` in four cases: a file of that name is already there
(when git tracks it, the way out it names begins with a commit of its removal);
git tracks the path though it is not on disk (deleted, or left out by a sparse checkout); `.github` or
`.github/workflows` is a link or a file and not a plain directory; the git index cannot be read, so
whether git tracks the path cannot be told. On a remote that is not GitHub attach does not ask, and
`--mutations ci` records `off` and says that the workflow runs only on GitHub Actions. When the write
itself fails, attach removes what this run wrote, as for a collision found during the write, and refuses.

An upgrade renews the workflow, tracked by git or not, only while its bytes are the recorded ones, and says
that a person commits it; an edited or deleted one is named and left. detach removes it only while its
bytes are the recorded ones and git does not track it.

### Upgrading the carriers

`construct attach --upgrade` brings an attached repository to the installed version without a detach.
It rewrites a recorded carrier whose bytes are the ones the record names, creates a carrier the older
build did not have and adds it to the exclude block, and records the new hashes and `attachedVersion`.
Everything else stays byte for byte: the `.construct` data, the handoff and the bus beside the
repository. In `.claude/settings.local.json` an upgrade adds one thing, the browser lab exclusion
`node <home>/.construct/browser-lab/bin/browser-lab.mjs *`, even at the installed version, where it asks
no confirmation because nothing else is rewritten. It records what it added in `settingsHook.sandbox`, so
`detach` removes it and an entry the repository held before stays. An entry already held is not added
twice and leaves the file and the record as they are; otherwise every other byte of the file stays. A
tracked or unreadable file, or a record with no readable `settingsHook` to hold the entry, is not edited,
and the upgrade prints that the browser organ runs inside the sandbox without its exclusion. A window hook
entry a later version adds is not wired by an upgrade; attach says so for a record that carries no window
entries.

| What it finds | What it does |
|---|---|
| a carrier that no longer matches the record, or is no longer a regular file inside the repository | Refuses by name and writes nothing: the edit is yours. |
| a file at a new carrier path that the record does not name | Refuses by name: attach never writes over it. |
| a carrier git tracks | Leaves it and names it. |
| a recorded file that is no longer a carrier | Leaves it recorded and names it; detach removes it. |
| a record or carriers a later build wrote | Refuses: update the CLI. |

Exits as attach does: `0` when done or already current, `1` on a refusal or an abort.

### A collision

attach writes over nothing, not even a file it wrote itself in an earlier run. Each colliding carrier
path is hashed (sha256 of its bytes) and compared with `templates/attach/earlier-carriers.json`, the
known set: every template any carrier ever had in this repository's history, written by
`scripts/attach/earlier-carriers.ts` and never by hand. A path labelled
`construct's own: byte for byte the template of <date>` holds exactly such a template, at that carrier's
own path. Anything else is labelled `not recognised: attach never writes over it`: an owner's file, a
template with one byte changed, a template at another carrier's path, a symlink, a directory.

The next step is the one command that clears the way. When some paths are construct's own it is
`cd <dir> && rm -- <those paths> && npx mikoshi-construct attach --dir <dir>`, with `--yes` and
`--harness` carried over when they were given. A path labelled not recognised is never on the delete
command, and when none is recognised there is no delete command at all: attach says to move them
yourself, then run it again. A collision found during the write keeps the output and rollback below.

### The write order

1. The exclude block: `.git/info/exclude` gains a `# construct:begin` … `# construct:end` block
   listing `.construct/`, every path attach writes, `.claude/settings.local.json` and, when `--mcp` writes
   it, `.mcp.json`, one per line.
   When the file does not exist, it is created with only that block and the record says so.
2. The twenty-two carriers: `.claude/commands/plan.md`, `.claude/skills/implement/SKILL.md`,
   `.claude/skills/intake/SKILL.md`,
   `.claude/agents/architect.md`, `.claude/agents/harness.md`, `.claude/agents/implementer.md`,
   `scripts/construct/implement.workflow`, `scripts/construct/check-acceptance.mjs`,
   `scripts/construct/browser-witness.mjs`, `scripts/construct/geometry-witness.mjs`, `scripts/construct/check-baseline.mjs`,
   `.claude/skills/browser-lab/SKILL.md`, `scripts/construct/browser-lab.mjs`, `.claude/skills/construct-atlas/SKILL.md`, `scripts/construct/daemon.mjs`, `scripts/construct/daemon-adapter.schema.json`, `scripts/construct/daemon-run.mjs`, `scripts/construct/daemon.workflow`, `.claude/skills/daemon/SKILL.md`, `.agents/skills/add-client/SKILL.md`, `.claude/skills/add-client/SKILL.md` and `.claude/commands/attached-discover.md` (the discovery that writes its interpretation only into the Engram under `~/.construct/engram/`, which `init` does not write), the others byte-identical to what `init` writes, and then the commit guard `.construct/commit-guard.mjs` and the shell parser it imports, `.construct/shell-parser.mjs`, the window hooks `.construct/window-hooks.mjs` and the generic window rules `.construct/window-rules.md`.
   Where a folder on the way is a link that stays inside the repository, a carrier is written, recorded and
   hidden under the path where the file really lies. When a link makes the skill and its pointer one file, only the skill is written.
   A link that leads outside the repository is followed, and the carriers under it are written there. A link that
   leads to itself makes attach fail after part of the carriers are written: remove such a link first.
3. For the answer `ci`, [the mutations workflow](#the-mutations-workflow), then with `--mcp`
   [the MCP server](#the-mcp-server-of-an-attached-repository).
4. The guard entry and the three window hook entries in `.claude/settings.local.json` (below). The file
   is read again at this moment: if it no longer parses, or already carries a guard or window hook
   entry, the files of this run are rolled back and attach refuses.
5. The record, `.construct/attach.json`.

The carriers and the guard are written exclusively (`wx`), in the order listed above. If one of them appears between
the collision check and the write, attach does not write over it: it removes the files this run wrote
(only those whose bytes are still what it wrote), the directories it created that are now empty, and
its block from `.git/info/exclude` together with exactly the separator it added, so the file is byte
for byte what it was (deleted only when nothing else is left in it), then refuses with `COLLISION`
naming that path. Nothing of this run is left behind, with one exception it says out loud: if the
bytes before its block changed in that window, the block stays rather than a byte of yours going,
and `construct detach` names it.

### The commit guard

`.construct/commit-guard.mjs` is a Claude Code `PreToolUse` hook for the `Bash` tool. attach registers
it by appending one element to `hooks.PreToolUse` in `.claude/settings.local.json`: the entry
`{"matcher":"Bash","hooks":[{"type":"command","command":"node \"$CLAUDE_PROJECT_DIR\"/.construct/commit-guard.mjs","timeout":30}]}`.
It creates the file, `hooks` or `PreToolUse` only where each is missing, appends after any existing
element and changes nothing else in the object; the file is written to a temporary file and renamed over
the original, so the formatting of the rest of it may change. A session started after attach reads the
entry; nothing here claims that a session already running does. The guard imports its reader of the
command line, `.construct/shell-parser.mjs`, when a call arrives; attach writes and detach removes both
files, and a call arriving while the parser is missing is refused with exit 2.

### The window hooks

`.construct/window-hooks.mjs` keeps a tab window going with nobody at a terminal. It is self-contained:
it imports only Node built-ins and runs nothing of the repository or of mikoshi-construct. attach
registers it in the same `.claude/settings.local.json`, the same way, with one element appended to each
of four lists: `hooks.Stop` runs it as `stop`, `hooks.PreCompact` as `pre-compact`,
`hooks.SessionStart`, with no matcher, as `session-start`, and `hooks.PreToolUse`, with the matcher
`Write|Edit|MultiEdit`, as `pre-tool-use`, each a `command` hook with a timeout
of 10 seconds. It creates each list only where it is missing. At `pre-tool-use` it denies a write whose
`file_path` lies in the directory of the handoff it reads, with the reason `write the handoff with miko
handoff write <name> <draft>`, and says nothing about a write anywhere else.

It reads the handoff at `CONSTRUCT_HANDOFF`, or `miko.md` in `CONSTRUCT_HANDOFF_DIR`, or
`~/.construct/<repo-id>/handoff/miko.md`, beside the repository's own bus, with `<repo-id>` named as the
bus names it (`<owner>--<name>` from the `origin` remote, `local--<dir>-<hash>` without one), and does
nothing in a card session (`CONSTRUCT_CARD`), a headless one (`CLAUDE_CODE_ENTRYPOINT=sdk-cli`) or one
the bus raised (`CONSTRUCT_BUS_RAISED=1`). Every other session in an attached repository is a tab
window of that repository: while its own handoff ends `STATUS: CONTINUE`, it does not stop after its
turn, and the handoff of another repository never holds it. A repository with no handoff of its own
never blocks a stop.

At Stop it blocks the stop when the handoff's last `STATUS:` line is `CONTINUE` and lets the second
stop in a row through; at every session start it hands the session the text of
`.construct/window-rules.md` as `additionalContext`, and after a compaction it adds the line naming the
handoff to continue from; before a compaction it returns a `systemMessage`, which Claude Code shows the owner,
saying that the handoff is missing or older than two minutes. It writes no file.

attach also adds two rules to `permissions.allow` in the same file, `Read` and `Edit` on
`//<home>/.construct/engram/<dir>-<hash>/**`, the one directory that holds this repository's Engram (the
leading `//` is Claude Code's form for an absolute path). It adds only the rules the list lacks, and
`construct detach` removes exactly those, leaving every other rule.

The guard refuses the agent a `git commit`, `git push`, `git merge`, `git rebase` or `git tag` into the
attached repository, or into a repository it cannot pin down, with exit code 2 and three lines, what,
why and next. There is no bypass: it reads no environment variable and writes no audit file, and the
owner's own terminal never passes through it. It follows `git -C`, `git -c`, `--git-dir`, a leading
`cd`, a subshell, an assignment (a `GIT_DIR=` prefix included), the wrappers `env` (an `-S` string read as
the words it splits into), `nice`, `sudo`, `timeout` and `xargs` under any path, and the worktrees of the attached repository, and takes the directory from
the input's `cwd`. It reads words after quotes, escapes, `$'…'` and `$"…"`, as the shell does, so `g\it commit`,
`git 'com'mit` and `git $'\x63ommit'` are refused like `git commit`. Behind `xargs` no form passes as
allowed, since what it appends breaks the exact match, and `-I` leaves the target unpinned; a
subcommand that `xargs` supplies from its input passes.

| Passes even in the attached repository | Refused, the neighbours of the forms that pass |
|---|---|
| a bare `git tag`, `git tag -l` and `git tag --list`, each with patterns that do not start with a dash | `git tag v1`, `git tag -d v1`, `git tag -l x -d y`, `git tag -list-something` |
| `git merge --abort` | `git merge --continue` |
| `git rebase --abort` | `git rebase --continue`, `git rebase -i` |

A guarded command whose target the guard cannot pin down — a path held in a variable, `cd -`, an
unquoted variable, a `--git-dir` that does not resolve, or a directory that does not exist yet — is
refused with a line that says it cannot pin down the repository and names the way out, which is to write
it as `git -C <path> <subcommand> …`. An unguarded command on such a target passes, and so does `git tag -l`.

Everything else passes with exit `0` and nothing on stderr: a commit, merge or tag into another
repository, the words inside a quoted string, a comment, `git status`, `git log`, `git cherry-pick`,
`git revert`, `git am`, `git stash`, `git commit-tree`, a read in a worktree and a call to another tool.
It is a guard against the direct form, not a sandbox: a commit inside a script, an alias, `bash -c` or
`eval` passes. It reads stdin to its end however late it arrives; a read that fails or ends empty is
refused with exit `2`, and so is everything that is not an explicit allow: input that is not a JSON object, or an
error while checking the call, refuses with exit `2` and one line on stderr, since Claude Code runs the call on any
other non-zero exit. It needs `node` and `git` on the host. Three outcomes stay open, because the hook cannot reach
them: without `node`, or when the file cannot be loaded at all, the hook errors visibly and does not block; and a
run longer than its 30 s `timeout` is killed by Claude Code, which then runs the call.

attach refuses instead of editing `.claude/settings.local.json` when it is tracked, unreadable or
already carries a guard entry (the three settings refusals above). [`construct detach`](#construct-detach)
takes the entry out again.

### The record

`.construct/attach.json` is a public format: the carried commands read `harness.command` from it
when there is no `construct.json`, and report that no harness command was named when it is `none`, and [`construct detach`](#construct-detach) removes exactly what it
lists.

| Field | What it holds |
|---|---|
| `recordVersion` | `4`. The shape of this record, separate from the CLI version. A `1` written by an earlier build detaches as before and no settings entry is sought; a `2` differs from `3` only in that its `harness` is always a command; a `3` carries no `settingsHook.window`, so only the guard entry is sought. |
| `construct` | The CLI version that attached; an upgrade leaves it. |
| `attachedVersion` | The CLI version that last wrote the carriers: attach, then each `--upgrade`. A record from before this field reads as unknown, and `doctor` prints it so. |
| `attachedAt` | ISO timestamp of the run. |
| `harness` | `{ "command": "<command>", "job": "<check name>" }`, the command passed or chosen, never a default, and `job`, the name of the CI job the chosen candidate was taken from or the one `--required-check` named (absent when neither is known); or the string `"none"` when the owner chose none or nothing was proposed. |
| `files` | Every carrier path, `.construct/commit-guard.mjs`, `.construct/shell-parser.mjs`, `.construct/window-hooks.mjs` and `.construct/window-rules.md` with the sha256 of the bytes written, and `.github/workflows/mutations.yml` when attach wrote it. The record itself is not in it. |
| `mutations` | The answer about the mutations, in the shape `construct.json` gives it: `run`, `ci` or `off`, and `minutes`. `off` when attach wrote no workflow. A record without the field reads as `off`. |
| `mcp` | Present only when `--mcp` wrote the entry: `file` (`.mcp.json`), `entry`, the server as written, and `created` (`file` and `servers`: whether this run created the file and its `mcpServers`). |
| `push` | `none` by default, or `bus` only by an explicit policy of the repository. Under `none` no bus process commits, pushes or opens a pull request in the repository: `tree-pr` leaves the tree and the report as they are. A record without the field reads as `none`. |
| `serve` | Present only when attach was given `--serve` and `--serve-url`: `command`, `url` and `readyTimeoutMs`, always `30000`. A browser witness on a URL reads it when `construct.json` at the head declares no `serve`, and a repository with neither is refused. |
| `visual` | Present only when the repository's owner wrote it here by hand: the visual adapter, in the shape `construct.json` gives it. It is read when `construct.json` declares none, and `--upgrade` keeps it. See [A visual-only card](#a-visual-only-card). |
| `directories` | The directories that did not exist before and were created, parents first. `.construct/` is not in it. |
| `excludeCreated` | Whether `.git/info/exclude` was created by this run or already existed. |
| `ledgerCreated` | Whether `.construct/` was created by this run (`true`) or already existed (`false`). `detach` removes `.construct/` only when this is `true`; a record without the field (written before it existed) does not say, so `.construct/` stays. |
| `settingsHook` | `file` (`.claude/settings.local.json`), `created` (`file`, `hooks` and `preToolUse`: whether this run created each), and `entry`, the element appended to `hooks.PreToolUse` as written. `detach` compares the entry by value and removes the file, `hooks` or `PreToolUse` only where `created` says attach made it and it is now empty. |
| `settingsHook.window` | One element per window hook entry: `event` (`Stop`, `PreCompact` or `SessionStart`), `entry`, the element appended to that list as written, and `created`, whether this run created the list. `detach` treats each like the guard entry. |
| `settingsHook.original` | Present only when `.claude/settings.local.json` existed, untracked, before attach: `copy`, the absolute path of the pre-image attach kept, `sha256`, the hash of those bytes, and `afterSha256`, the hash of the file as attach left it. The copy is `.construct/attach/<key>/settings.local.json.orig` under the user's home directory, outside the repository, where `<key>` is the first twelve hex digits of the sha256 of the repository's real path, a dash and its directory name; the directory is `0700` and the copy `0600`. The record holds the path and the hashes, never the bytes. `detach` refuses before any write when the copy is missing, elsewhere or hashes differently; when the file is still what attach left, it writes the original bytes back instead of cutting the entry out, and then deletes the copy. |
| `ledgerHeld` | The ladder's runtime paths (`.construct/runs.jsonl`, `.construct/steps.jsonl`, `.construct/implement-agreed.txt`, `.construct/implement-args.json`, `.construct/atlas.html`, `.construct/browser`, `.construct/daemon`) that were already on disk at attach. `detach` removes the untracked ones not in this list and leaves those in it. |
| `browserHeld` | The names inside `.construct/browser` at attach, sorted. When `.construct/browser` already existed, `detach` removes only the run directories not in this list; a record without the field leaves every run directory there. |
| `factoryBeside` | Present only when attach deployed [the factory beside](#the-factory-beside): `home`, the absolute path of the factory's directory, and `createdFrom`, the first directory attach created on the way to it. `detach` removes `home` whole and then each emptied directory up to `createdFrom`, nothing above it. |
| `excludeSeparator` | How many newlines (`0`, `1` or `2`) attach put before its block in `.git/info/exclude`. `detach` removes the block together with exactly that many, which is what makes the file byte for byte what it was; any other value is refused. |

The report ends with a trailer to copy into commits, `Attached-Construct: mikoshi-construct@<version>`,
one sentence for a pull request, and the next steps: `claude → /plan <feature>`, later
`construct detach`.

Exits `0` when it writes, `1` on any refusal, on a cancelled prompt, or when there is no terminal and
no `--yes`.

## construct detach

The inverse of `attach`: removes what `.construct/attach.json` lists, the commit guard and window hook entries it added to
`.claude/settings.local.json` included, and nothing else. It reads
everything before it writes anything, so a refusal leaves the tree exactly as it found it. Alias:
`jack-out`. There is no `--force`.

```bash
npx mikoshi-construct detach
```

Before it removes anything, detach prints what goes — each daemon run directory under `.construct/daemon`, the factory's directory beside the repository with its handoff, the handoff's archive and the owner decisions, each with its number of paths, and the total — and asks `Remove these paths?`; with `--yes` it prints the same list and removes without asking, and without a terminal and without `--yes` it removes nothing and exits `1`.

### The three states

| State | What detach does | Exit |
|---|---|---|
| no record and no construct block in `.git/info/exclude` | prints `Nothing is attached here.` and writes nothing | `0` |
| a construct block in `.git/info/exclude` and no record | refuses: what the block hides cannot be told from yours. Each path in the block is printed marked `on disk` or `not on disk`. Nothing is written | `1` |
| a record | proceeds; a record without a block makes the block removal a no-op | see below |

### The five file classes

With a record, detach reads the tracked set from `.git/index` and classifies every recorded file, in
this order, taking the first class that matches:

| Class | Test | What happens |
|---|---|---|
| adopted | the path is in the git index (you committed it with `git add -f`) | named, not removed, not counted; its directory stays |
| already absent | the path is not on disk | named, not removed, not counted |
| edited | the path is `.github/workflows/mutations.yml` and the bytes on disk hash differently from the record | named, not removed, not counted; the run goes on |
| changed | the bytes of any other path hash differently from the record | the whole run refuses, listing the changed paths; nothing is removed |
| to remove | the bytes are what attach wrote | removed |

The commit guard entry and the window hook entries in `.claude/settings.local.json` are classed together
after the files, in this order; "such an element" is one in a recorded list that runs the recorded
script:

| Class | Test | What happens |
|---|---|---|
| adopted | `.claude/settings.local.json` is in the git index | named, left byte for byte |
| already absent | the file is missing, or no such element is left | named as `already absent: .claude/settings.local.json commit guard entry`; the guard script is still removed |
| unreadable | the file no longer parses as a settings file | refused as `settings-unreadable`, nothing removed |
| changed | such an element differs from the recorded entry | the path joins the `changed` refusal, nothing removed |
| to remove | every such element is the recorded entry | the entry is taken out first; a file attach created is deleted when nothing else is left in it, and counts as removed; an entry cut out of a file that stays is reported on its own line and not counted |

Whatever else the file holds, grants or other hooks, is never read for the decision and never removed.
A version 2 record whose `settingsHook` is missing, or names another path, is refused as `hook-record`,
removing nothing.

The server `construct` that `attach --mcp` added to `.mcp.json` is classed on its own, and never stops the run:

| Class | Test | What happens |
|---|---|---|
| adopted | `.mcp.json` is in the git index | named, left byte for byte |
| already absent | the file or the server is gone | named |
| edited | the server differs from the recorded one, or the file no longer parses | named, left byte for byte |
| to remove | the server equals the recorded one | taken out, every other byte staying; the file is deleted, and counts as removed, only when attach created it and nothing else is left in it |

A record whose `mcp` names another file or has no entry is refused as `mcp-record`, removing nothing.

If nothing is changed, detach removes the files to remove, then the recorded directories that are now
empty (deepest first), then the block it added to `.git/info/exclude` (the file itself only when
nothing else is left in it), then `.construct/attach.json`, and `.construct/` when it is empty and the record's `ledgerCreated` is `true`. A file
inside a recorded directory that the record does not list — a file of yours, a settings file
that stays because it holds more than the entry — is never deleted; its directory stays and it is named as left behind.
Once the exclude block is gone such a file is an ordinary untracked path, so `git status` shows it.

The guest's runtime goes too. The ladder's files `.construct/runs.jsonl`, `.construct/steps.jsonl`,
`.construct/implement-agreed.txt` and `.construct/implement-args.json`, and the Atlas page
`.construct/atlas.html`, are removed when they are untracked and were not on disk at attach. Under `.construct/browser`, a run directory (named
`<yyyymmdd>T<hhmmssmmm>Z-<n>`, holding nothing but untracked `.png` shots) is removed with its shots;
when attach created `.construct/browser` it goes once empty, and when `.construct/browser` existed
before attach, only the run directories the guest created inside it are removed, the names recorded
in `browserHeld` and anything else in it staying. When attach found no `.construct/daemon`, the daemon's
run directories under it (the same run name, each holding object directories of untracked files, the
`evidence.json` among them) are removed and `.construct/daemon` goes once empty, an adapter written there
after attach staying; a `.construct/daemon` present at attach is left whole. A `.claude/settings.local.json` that existed before
attach and is still what attach left gets its original bytes back, and the report says
`restored .claude/settings.local.json: the original bytes came back, byte for byte.` instead of the
entry line; the pre-image copy is then deleted.

### Beside the repository

detach also removes what the factory deployed beside the repository: the directory recorded in
`factoryBeside`, whole, with the bus and logs the factory wrote into it, and the Engram, the
`construct.model.json` that `construct atlas` wrote under `~/.construct/engram/<directory>-<hash>/` for
this repository, with that directory once empty. A directory above either that attach created is
removed too once empty, so `~/.construct` goes when attach made it. Nothing else under the home
directory is read or removed. While a plist in the user's `Library/LaunchAgents` names the factory's directory, detach refuses
with `factory-kept-alive` before anything is removed, listing each keep-alive with the way to unload it,
since launchd would raise the factory into its place again; a plist there that cannot be read is listed
too, since whether it names the factory cannot be told. The launch logs and session reports of a factory
started beside the repository are under its directory, in `bus/launch/`, and go with it. Whether a factory process still runs is the
supervisor's judgement, not detach's: stop the factory before detaching it.

What is beside the repository is removed before anything in it. When a path there cannot be removed
(its permissions, a process holding it), detach refuses with `beside-unremovable`, naming the path,
with the repository and its attach record untouched; free the path and run `construct detach` again,
which removes what is left.

detach writes nothing into `.git` beyond its block in `.git/info/exclude`: no ref, reflog or `[branch]`
section is deleted. A card the factory cut leaves its branch and its worktree record in `.git`, and
detach leaves both to the user, whose work they may hold; `git worktree remove <tree>` and
`git branch -D <branch>` take them out.

### The four index refusals

The tracked set is read from `.git/index` directly; the CLI runs no `git`. Index versions 2 and 3 are
read, with `sha1` and `sha256` object formats. Four shapes are refused, each with its own reason,
before anything is removed:

| Index | Plain output |
|---|---|
| version 4 (`index.version 4` or `feature.manyFiles`) | `Refused: .git/index is version 4 (prefix-compressed names), which detach cannot read; nothing was removed.` |
| split index (`link` extension, `core.splitIndex`) | `Refused: .git/index is a split index (link extension), which detach cannot read; nothing was removed.` |
| sparse index (`sdir` extension, `index.sparse`) | `Refused: .git/index is a sparse index (sdir extension), which detach cannot read; nothing was removed.` |
| `extensions.objectFormat` neither `sha1` nor `sha256` | `Refused: extensions.objectFormat in .git/config is neither sha1 nor sha256, so .git/index cannot be read; nothing was removed.` |

Two refusals are about the record itself, and both come before anything else is read. A
`recordVersion` that is missing or not a positive integer means which build wrote the record cannot be
told, so detach refuses and names the value it found. A `recordVersion` higher than this binary
understands is refused the way a later `construct.json` is: the line names both versions and says to
upgrade the CLI. That is what a CLI from before `harness: none` says of a `recordVersion` 3 record
this build wrote, as one from before the commit guard says of a `2`: upgrade the CLI (`npx mikoshi-construct@latest`) before running `detach` on a
repository this release attached. Nothing is removed in either case.

Two more refusals are about the exclude block rather than the index. An `excludeSeparator` that is
missing or not `0`, `1` or `2` means the block cannot be cut out to the byte, so detach refuses, names
the value it found and removes nothing. And when the bytes right before the block are no longer that
many newlines (a blank line you deleted by hand, say), cutting the block out would take a byte of
yours, so detach refuses and removes nothing; the block is checked before the first removal.

`git update-index --index-version 2` and `git update-index --no-split-index` return an index detach
can read; a sparse index expands with `git sparse-checkout disable` or `git config index.sparse false`
followed by any command that rewrites the index.

### The report

One `- path` line per removed path, files then directories; then every adopted, already-absent and
left-behind path with its label; then one line naming what is not counted — the record, `.construct/`
once empty if attach created it, and the exclude block; then `Detached. Removed N paths.` where N is the number of files
and directories actually removed. On the twenty-two carriers and the five files under `.construct/` into a
repository with none of their directories, 43 of them are in the repository: twenty-seven files, fifteen directories and
the settings file attach created. The data directory under `~/.construct` is counted on top.

Exits `0` when it removed what it could or when nothing is attached, `1` on any refusal.

## construct soulkill

Prints what the detector sees and writes nothing. It is the same code `init` runs, so it is also how
you debug a preset suggestion you did not expect. Aliases: `inspect`, `capture`.

| Option | Default | What it does |
|---|---|---|
| `--json` | `false` | The detect report as JSON, with a top-level `schemaVersion`. |

```bash
npx mikoshi-construct soulkill
```

```
>> Inspecting repository...

  ├─ Directory: /srv/projects/my-service
  ├─ CLI runtime: Node.js 24 (the Node running construct, not read from this repository)
  ├─ CLI pnpm: pnpm 12.4.2 (the pnpm on the PATH construct runs with, not read from this repository)
  ├─ Package manager: pnpm
  ├─ Layout: monorepo (pnpm-workspace)
  ├─ Workspace dirs: apps, packages (7 packages)
  ├─ Other stacks' manifests: none
  ├─ src/: no
  ├─ Contracts: contracts/api/openapi.yaml
  ├─ tsconfig / ESLint config: yes / yes
  ├─ GitHub workflows: yes
  ├─ CLAUDE.md / AGENTS.md / .cursor/rules: yes / yes / yes
  └─ construct.json: no
```

These are facts, not opinions. The detector reports the package manager, the layout, the workspace
packages and which files already exist. Anything that needs judgement is left to discovery.

## construct cost

Reads the Claude Code session files for this directory and sums the tokens each `/implement` run
spent, per agent. It is the evidence behind the reasoning budget: cheap tasks should stay cheap.

| Option | Default | What it does |
|---|---|---|
| `--last` | `false` | Only the most recent run. |
| `--json` | `false` | The report as a JSON object. |
| `--expect` | `false` | Print the forecast of the next run from `.construct/runs.jsonl` instead of the report. |
| `--effort <low\|medium\|high>` | the one effort the done rows have | The effort the forecast is for; only with `--expect`. |

```bash
npx mikoshi-construct cost --last
npx mikoshi-construct cost --expect --effort medium
```

`--expect` prints one `expect:` line: the median and the p25–p75 band of the last up to 20 done runs
of the effort in `.construct/runs.jsonl` (a run counts once, with its tokens known), with n and the
effort in the line and `ledger .construct/runs.jsonl` named as the source. Fewer than five counted runs
print `expect: none` with the n and the effort, and exit 0. Without `--effort` the one effort the done
rows have is the class, and a sample of several efforts is `none` and says `pass --effort`. The line is
the same in every theme, and its `--plain` form is the line `/implement` carries on its third line and
`parseExpect` reads. With an effort, one `step` line per step follows, read from the step cache; a run
the cache does not hold yet is split from the session files without being recorded, and `--expect`
writes nothing. `--json` prints one
object, `{ line, head, sources, notes, steps }`, on stdout and nothing else. `--effort` without
`--expect`, and an `--effort` that is not `low`, `medium` or `high`, are refused with a reason, exit 1,
and nothing is read or written.

Each agent line carries its call count and its input, cache-write, cache-read and output tokens. The
run total is printed twice: tokens without cache reads (input, cache writes and output — the unit of the
step split and the forecasts), and an input-equivalent figure that weights cache writes
at 1.25, cache reads at 0.1 and output at 5, so a cheap run and an expensive one can be compared at a
glance.

The runtime is resolved first — from the environment the command runs in, otherwise from the `ai`
target in `construct.json` — and only then asked for its usage. A runtime whose per-run usage is not
readable (Cursor, for instance, which keeps no such session files) is reported as `unsupported`,
never as an absence of runs.

Every report names the version of the CLI that produced it, before the numbers in the text register
and as `version` in `--json`. Two builds of `construct` can count the same session differently, so a
figure quoted without the version of the binary that measured it says nothing about what was counted.

`--json` prints one object: `schemaVersion` (the version of this key set, not of the CLI), `status`
(`ok`, `empty`, `unsupported`, `mismatch` or `unknown`),
`runtime` (`claude-code` or `cursor`), `version` (the CLI that produced the report), `key` and
`candidates` where the project key is in question, `runs` when there are any, `daemon` when
`.construct/daemon/<run>/<object>/evidence.json` files exist and the report is not `unsupported` (the
runtime is `cursor`, or the Claude Code projects directory cannot be read), `ledger` and
`reconciliation` as described below, and `turns` and `eddies` in every report: the turn journal and the
spend the eddies hook measured, both described below.
`daemon` holds one element per object whose `evidence.json` parses with a string `verdict`: `run`,
`object`, `verdict`, `agent` (the label of the object's agent, `null` for an object recorded unobserved
before an agent started) and `tokens`, the token sum of that agent's transcript without cache reads, `null`
when `agent` is `null` or no transcript under the projects directory carries that label. `steps` holds one
element per agent of the object whose transcript was found: `step` (`prepare`, `observe`, `verdict`,
`unobserved` or `triage`), `seconds` from the first to the last line of its transcript, `tokens` without
cache reads, `models` (per model `model`, `input`, `cacheWrite`, `cacheRead`, `output` and `dollars`),
`dollars`, the list price of the provider's API with the cache reads in it, and `unpriced`, the models this
build has no price for. One unpriced model makes the `dollars` of its step `null`, never zero. Every cache
write is priced as a five-minute one, and fast mode, batch and regional prices are not read, so the
`dollars` are an estimate and not a bill. An answer is counted once, by its message id, or by its request
id when it has none. In a run of an earlier `daemon.workflow` only `observe` is found, because the labels
of the other steps did not carry the run id. The key is in `--json` only; the text report does not print it.

`node scripts/construct/daemon-run.mjs report <run>`, the last step of the daemon workflow, writes the rows
of its run to `.construct/daemon/<run>/cost.json` and prints the sums of each verdict. A sum with an unknown
part is `null`: `uncounted` names the objects with a step that ran and was not found, `unpriced` the models with no price, and
`notCounted` the steps that belong to no object, `objects` and `report`.

### The run ledger

`.construct/runs.jsonl` is the ladder's own journal: one JSON line per `/implement` run. Step 4 of
the `implement` skill gives the record to [`construct-intake run-record`](#construct-run-record), and
that command writes the line where no bus is wired; where one is, it appends a ladder run event to the
bus and no line here. That step is an instruction in a prompt — nothing makes it happen
and nothing notices when it does not — so the ledger is **L0** on the scale `doctor` reports: a
record nobody is obliged to keep. Read it as a claim to be checked, never as a complete history of
what ran. Decision 0003 records why it stops there.

Each line holds `contract/contours/ledger-row.schema.json`, whose `$id` is recorded in the surface under
`contours`. `construct cost`, `ghosts:launch`, `ghosts:watch` and `pnpm board` all read it through
`parseLedgerLine`, and a malformed line is refused naming the field.

Each line carries exactly these fields:

| Field | Meaning |
|---|---|
| `run` | The Workflow run identifier the runtime reported for the run. This is the join key. It is optional only because older entries exist; when present it is a non-empty string. |
| `at` | ISO timestamp of the run. |
| `task` | The task text, first 120 characters. |
| `effort` | The effort class the caller chose before the run. |
| `status` | One of the ten statuses of step 3 of the skill: `done`, `degraded`, `design incomplete`, `failed`, `blocked`, `base red`, `args unverified`, `base unverified`, `base moved` or `stopped`. |
| `rung` | The effort of the rung that finished. |
| `attempts` | One object per attempt: `rung`, `effort`, `outcome`, and a `reason` separating an invalid response shape from a red harness from a blocked report. |
| `cause` | Why a `stopped` or `failed` run ended without passing: `environment` or `human` for `stopped`, `environment` or `task` for `failed`. Required on `stopped`, optional on `failed`, forbidden on any other status. |
| `tokensSource` | Optional. `runtime` when the token figure came from the runtime's stored record instead of the Workflow tool's accounting. |
| `agreedSha256`, `argsSha256` | Optional, each 64 lowercase hex characters. The two hashes in the handle `check-acceptance.mjs build` printed: the agreed `/implement` text and the bytes of the args file the run read. Copied from the handle whatever the status; rows written before ledger-row 1.1 carry neither. |
| `sketch` | Optional, 40 lowercase hex characters or `null`. The `sha` of the `sketch` in the handle `check-acceptance.mjs build` printed, or `null` when the handle's `sketch` is `null`, a run from a clean tree. Copied from the handle whatever the status; rows written before ledger-row 1.2 carry none, and a row without the field says nothing about it. |
| `agents`, `tokens`, `toolUses`, `seconds` | The Workflow tool's accounting for the whole run. `tokens` may be the string `unknown`; it is never rewritten as `0`. |

The Workflow tool reports accounting per run, not per agent, so the ledger declares no per-agent
field. It carries counts and reasons only — never a prompt or a response, which keeps the invariant
that cost reads token counts and never message content.

A line that does not parse, or that is missing a declared field, is reported as malformed with its
line number rather than skipped: a ledger that quietly drops what it cannot read is worse than no
ledger.

### Steps of a run

`construct cost` also splits every run the ledger names into its steps, one per agent of the run in
start order: the step (`preflight`, `design`, `implement` or `verify`, from the agent's workflow
phase), its role (the agent type), the attempt (the second `implement` of a run is attempt 2), the
effort its label names after `@`, its tokens (input, cache-write and output, each request counted once
by `requestId`; cache reads are left out) and its seconds (first record to last). The step comes from
the workflow phase alone: an agent with no phase, or with a phase that is none of the four, is unread
(its run, its label and the reason), and its run is not split at all. A run whose directory is not
exactly one under the Claude Code projects is not split either. Claude Code clears
old session files, so the split of each run is appended to `.construct/steps.jsonl` the first time it
is read, and every later read takes that line instead of the transcript; a line is never rewritten.
The cache holds those counts and nothing of a prompt or a response. The text and `--json` reports do
not print it; `ghosts:expect-sample --effort` reads it for its forecast by step.

The text report ends with one signal block (decision 0046) per class of finished cheap task, a class
being its card's kind and size, read from the bus database (`CONSTRUCT_BUS_DB`, by default
the repository's `~/.construct/<owner>--<repo>/bus.db`), from the shift journals under `~/.construct/shift` and from the window journal
`~/.construct/handoff/ghosts.jsonl`. A cheap card the bus holds closed is read from its `cards` and `card_bodies` rows and its
`card.started` / `card.closed` events: the session and tree its start recorded and its minutes from start to close;
a journal or shift line for the same card is not read again. A `bus.db` without those tables reads as no bus, and
the journals are read as before. A window task counts once `task:close` has written
its closing line with a pull request or a report and a verification word; that line records when it
ended and each session it used with the project key its session file lies under, and the session is
read under that key. A session recorded under two tasks counts for neither, and `ACTION` names each
task left out and why. `EXPECT` is the median tokens (input, cache writes and output; cache reads left
out) and minutes of the tasks of that class whose every session file is still under the Claude Code
projects, at five such tasks or more; below five it reads `none` with the count. With no finished
cheap task recorded, one block says so. `--json` does not carry it.

### Reconciliation

Where the runtime exposes session data, `cost` joins ledger entries to runtime runs on `run` and
reports the drift in both directions — never by pairing entries to sessions chronologically, which
would be a guess dressed as a finding.

Claude Code files a session under the directory it was started in, so a ladder run from a session
started in a git worktree sits under the worktree's key, not this directory's. A run the ledger names
and this directory's sessions do not hold is looked up by its `run` identifier under every other key,
and joined where it is found — including after the worktree is removed, since the session data stays.
Only runs the ledger names are taken from other keys; a session elsewhere that no entry names is never
counted here.

| Finding | Meaning |
|---|---|
| `entriesWithoutSession` | The ledger claims a run the runtime has no session for. |
| `sessionsWithoutEntry` | A run happened and was never logged — the skipped step the ledger cannot see. |
| `unjoinable` | Entries carrying no `run`, including every entry written before the key existed. They are counted, not matched. |

These are information, not failures: they never change the `status` or the exit code. On a runtime
that exposes no per-run usage there is nothing to join against, so the report shows the ledger's own
counts — runs, agents, unfinished runs — with every token figure marked `unknown` rather than `0`,
because `0` is a number and it would be a lie.

| `status` | Exit | Meaning |
|---|---|---|
| `ok` | `0` | Runs were read and printed. |
| `empty` | `0` | The runtime is readable and this directory has no recorded runs. |
| `mismatch` | `1` | No directory for the looked-up project key and no run the ledger names found under another key, but the path this directory resolves to — or the main worktree it belongs to — has one. The report names the key that was looked up. |
| `unknown` | `1` | Sibling keys look like this repository without settling it; the report says so rather than guessing. |
| `unsupported` | `3` | This runtime does not expose per-run token usage. |

### The turn journal

`.claude/hooks/turn-journal.mjs`, run by this repository's `.claude/settings.json` on `UserPromptSubmit`,
`Stop`, `SubagentStop` and `SessionEnd`, writes `.construct/turns.jsonl` in any session of the
repository, ladder or not. Unlike the run ledger it is written by a hook, not by a step in a prompt,
and it measures what each turn cost from the session transcript. Decision 0036 records why it sits
beside the ledger and does not replace it.

One JSON line per event, appended and never rewritten, each with `v` (1), `kind` and `session` (an `unread` line has no session):

| `kind` | Written when | Carries |
|---|---|---|
| `turn` | A `Stop` ends the turn a prompt opened, or a later prompt or `SessionEnd` closes it (`end`: `stop`, `superseded` or `session-end`). | `prompt`, `startedAt`, `endedAt`, `from` and `to` (byte offsets into the transcript, always at a line boundary), `usage`, `toolCalls`, `unreadable`. |
| `late` | Transcript lines land after the `Stop` that closed their turn, or a `Stop` finds no open turn. | The same range fields, attributed to the prompt of the turn it follows. |
| `subagent` | A `SubagentStop`. | `agent`, `agentType` and the range read from that agent's own transcript, from where the last stop left off. |
| `session-end` | A `SessionEnd`. | `reason`. |
| `unread` | The hook could not read its input: the read failed, or it ended empty, not JSON or not an object. It reads stdin to its end and never swallows the failure. | `at` and `reason` (an error code such as `EAGAIN`, or `empty`, `not-json`, `not-an-object`). |

It carries counts and names only: token counts, tool names, offsets, times and ids. No prompt,
response, thinking, tool input, tool result or subagent text is ever written to the journal or to the
hook's state.

A turn is the span of the transcript from a prompt to the `Stop` that ends it. A prompt that finds a
turn still open closes it as `superseded`. The ranges of a session follow each other without gap or
overlap, so a gap is a write that was lost. A transcript that shrank or whose path changed gives the
turn `usage: "unknown"` with a `reset` naming why, never a number, and the next turn is measured again.

`turns` in `--json` is `{ "status": "not recorded" }` when the file is absent, and otherwise `status`
`recorded` with `turns`, `sessions`, `main` and `subagents` (summed usage), `unmeasured` (turns whose
usage is `unknown`), `unread` (events the hook could not read), `gaps` and `malformed` (each with its line and reason). An absent journal reads
`not recorded`, never as zero: it means no hook ran here, not that nothing was spent. The figures are
never added to the runs' figures above.

### The spend the eddies hook measured

The eddies hook measures the sessions of a repository whether or not a ladder ever ran there, and `cost`
reads both places it writes, on every runtime and with no `.construct/runs.jsonl`:

- `.construct/eddies.d/` holds one state per transcript the hook read. Their sum is the total: input,
  cache-write and cache-read tokens over all those transcripts.
- `.construct/eddies.jsonl` gets a spend line only once a threshold is passed. Each session with a
  `session-spend` line is shown at its latest one: what it had spent (input, cache writes at 1.25 and
  cache reads at 0.1, its subagents included), its limit and the time. Lines of one session are never
  summed, because each already holds the whole session up to that moment; the session may have spent more
  since. `session-context` lines are a context size, not spend, and are not counted.

The hook counts no output tokens, so these figures stand on lines of their own and are never added to the
runs' figures above.

`eddies` in `--json` is `{ "status": "not recorded" }` when the hook wrote neither, and otherwise `status`
`recorded` with `measured` (`transcripts` and `tokens`, or `null` when no state could be read), `unreadStates`,
`sessions` (`session`, `spent`, `limit`, `at`) and `malformed` (each with its line and reason).

### A forecast by task class

`pnpm ghosts:expect-sample [<class>] --effort <low|medium|high> [--sketch <yes|no>]` prints the `expect:` line a brief
carries, ready to paste as its line 3. The sample is the one the brief and the launcher read: the done
runs of the asked effort in the run ledgers (`--runs`, repeatable, by default `.construct/runs.jsonl`
here). It writes no file. A Ghost's ladder writes its ledger in the Ghost's own worktree, and
`pnpm ghosts:cleanup` carries those lines into the main tree's ledger before it removes the worktree,
so the main ledger is enough once a tree is gone; pass `--runs` for a worktree still running.

A row counts when `parseLedgerLine` accepts it, its `status` is `done`, its `tokens` is a number and
its `effort` matches; a run named twice counts once. A class is optional: with one, the Ghost journal
(`--journal`, by default `ghosts.jsonl` in `$CONSTRUCT_HANDOFF_DIR` or `~/.construct/handoff`) is read
too, and only rows whose `run` a journal line with `event: task` and that `class` names count.

Every figure comes from the last 20 counted rows by `at`, not the whole history. The line is
`expect: tokens ≈ <median>, minutes ≈ <median> — effort <e>, n=<n>, median, p25–p75 <p25>–<p75>` from five or
more counted rows, `expect: none — n=<n> for <selection>; <5 − n> more done run(s) at <selection> raise(s) it`
from fewer, and
`expect: none — the sample for <selection> mixes efforts …; pass --effort` without `--effort` when the
rows span more than one. After it, separated by `; `, come the sources read (`ledger <path>`, and
`journal <path>` with a class) and every reason a row was left out:
`<N> rows the ledger parser rejects not counted in <ledger> (<reasons>)` and
`class not recorded on <N> lines in <journal>`. A source that is not there or a class no line carries
is the reason itself — `runs not recorded in <ledger>`, `task lines not recorded in <journal>`,
`class not recorded on <N> lines in <journal>` — never a bare `n=0`. Each counted row follows as
`<run>  tokens <n>  minutes <m>`; a journal line that is not JSON is named on stderr.

With `--effort`, a `step <step> …` line follows per ladder step, from the last 20 runs that have it, and
`--sketch yes` or `--sketch no` takes the `implement` step only from runs whose ledger row carries a `sketch`
field (a sha is a sketch, `null` is none) and, for a row without the field, whose Ghost-journal `task` line
carries a sketch or `sketch: null`; the ledger row's field wins when the two disagree. Runs neither names are counted on neither side and named
as `<N> runs without a sketch record in <journal> not counted for implement`. A `role <brief|scan|review> …`
line per role reads the `subagent` lines of `.construct/turns.jsonl`, one run per `agent`, in the same unit
(input, cache writes and output), with `minutes not recorded`. Then
`contour tokens ≈ <sum>, p25–p75 <sum>–<sum> (sum of step bands) — covers …; not covered: <step> (<reason>)`
adds the medians and the band edges of every step and role with a sample; it is a sum of bands, not a
quantile of past contours, because a role run is not tied to a task. Any figure from fewer than five
runs is `none — <reason>`, never the overall median.

## construct board

Shows where each task stands in this repository, from what the repository holds: the ladder runs in
`.construct/runs.jsonl` and the pull request list that `gh pr list` wrote. The CLI runs no `gh` and
writes no file, `--every` included; you fetch the list and hand it over. When the bus database of the `--dir`
repository (`~/.construct/<owner>--<repo>/bus.db`, `<owner>/<repo>` read from its git remote, `origin` first) is there, the board reads it read-only and shows one screen with no scroll, under a
header with the construct version and the mode (`HIJACK` when `CONSTRUCT_MODE=hijack`, nothing
otherwise): Flow (planned, in work, in review, ready to merge; a card with no body in the bus or closed through a
shared pull request is not shown), Backlog (live cards only, grouped by lane; dropped, merged and closed
cards older than 12 hours only under `--all`) and Services (the window and its subagents, each running
session and node with the step its task is at, the check matrix of each pull request, and the bus pulse
with the slots in use; the bus records no slot capacity), and a footer naming the agents at work, the last
failure (a card that fell or lost its session) and the review queue. A worker is alive when the bus
recorded an event for it in the last 2 minutes, so the board needs no `ps` and runs in the window's
sandbox. A window subagent is recorded with `pnpm exec tsx scripts/window/window-subagents.ts --session <id>
--role <role> --task <#card> --phase <started|ended>`, and drops out after 12 hours with no end.
`--geek`, `--prs` and a `--stale` other than `4` show the raw sections of the earlier board in place of
the screen, so none of them is silently dropped.

| Option | Default | What it does |
|---|---|---|
| `--prs <file>` | not read | The JSON written by `gh pr list`; `-` reads it from stdin. |
| `--all` | `false` | Also show the cards that ended more than 12 hours ago, and what is older than 12 hours, superseded or closed. |
| `--stale <hours>` | `4` | The hours after which an open row is stale. |
| `--every <seconds>` | | Redraw every `<seconds>`, re-reading each source; refused with `--json` and with `--prs -`. |
| `--geek` | `false` | The raw sections of the earlier board in place of the screen. |
| `--json` | `false` | The raw board as a JSON object (`user-board/1`); it does not read the bus. |

With no flag at all, outside a window or card session, `construct board` draws nothing in the terminal: it
serves the live board and its owner terminal (see [The live board](#the-live-board)). Any flag above, or a
run inside a window or card session, draws the board as described here.

```bash
gh pr list --state all --limit 100 --json number,title,state,createdAt,closedAt,mergedAt,statusCheckRollup | npx mikoshi-construct board --prs -
```

The first line counts the open rows (`running`, `waiting`, `blocked`), how many of them are stale, and
the pull requests merged in the last 12 hours. The table has the columns `TASK`, `PATH`, `STAGE`, `AGE`,
`NEXT`, `EXPECT` and `ACTUAL`, ordered blocked, stale, waiting, running, the oldest first within each. A ladder run is a
row with the path `ladder`: `ladder done` waits for a review and a pull request, any other status
waits for a decision. An open pull request is a row with the path `pr`: ready when its checks are
green, open and blocked when one failed, open and running while they are pending. Nothing is joined: a
ladder run and a pull request are two rows. `EXPECT` on a ladder row reads
`expect not recorded in .construct/runs.jsonl`, because the ledger holds none, and `ACTUAL` reads the run's
`tokens <n>, seconds <s>`; on a pull request row both read `—`. `--json` carries neither. An open row older than 4 hours is stale, and its `NEXT` starts with `stale` and its age. A row that waits for you is red on `STAGE` and `NEXT`
and nowhere else, and a plain run (`--plain`, `NO_COLOR`, a pipe) carries no colour at all. A pull
request merged in the last 12 hours is named on the `merged:` line, never as a row.

A run the ladder finished more than 12 hours ago, a run followed by a later run of the same task, and
a closed pull request are hidden and shown by `--all`; when any row is hidden the `merged:` line ends with `   (older: --all)`, and with no merged
pull request it reads `merged: —   (older: --all)`.

Where the mutations are off, the board prints one more line above all this, `mutations are off` and what turns them
on: the CI records no test gap in this repository. The setting is `mutations` in `construct.json`, else in
`.construct/attach.json`, and a repository with neither reads as off. For `ci` the board prints no such line.

With nothing open the board prints two lines in place of the table. The first names what was read: the
ladder runs in `.construct/runs.jsonl` when this repository has `/implement`, and the pull requests,
or that they were not read together with the `gh` command to run. The second says how to start one in Claude
Code, or that this repository has no `/implement` and the board lists pull requests only.

`--json` prints one object with `schemaVersion`, `format` (`user-board/1`, the format of this
output), `summary`, `mutations` (`ci` or `off`), `sources`, `rows` (every row, hidden ones included, as `task`, `path`, `stage`,
`state`, `at`, `next`, `tone`, `stale` and `shown`) and `unknown`. `unknown` tallies what could not
be read, as the keys `.construct/runs.jsonl` (counting 1 when absent, and 1 for each malformed line)
and `pull requests` (counting 1 when `--prs` is missing or unreadable), and is empty when everything
was read. The text never prints UNKNOWN. A `--prs` file that cannot be read is named unreadable
with its reason, and the board still exits `0`.

In this repository the bus also keeps an HTML board beside `bus.db`. `board.html` is a shell with no
data inside, rewritten only when its template changes; `board-data.js` carries the data and is rewritten
every 10 seconds by the board timer, which runs outside the bus tick on a read-only connection. The page
carries only live cards — those not merged, dropped or closed — and the cards merged in the last 24
hours. History is not on it: `pnpm board --all` writes `board-history.html` beside `bus.db` on demand,
every card included, and prints its path.

The Backlog table of the page can be sorted, searched and narrowed. A click on a heading sorts by that column,
a second click turns the order, and a third brings back the usual order with its groups; unknown and empty
values stay last both ways. The find field beside the stage chips matches the number, the slug and the contour,
whatever the case. A click on a contour keeps only the cards of that contour, and a second click releases it.
The field, the contour and the stage chip narrow together, and a folded group shows its matching cards while the
field or the contour is on. A column that reads the same for all shown cards, two or more, moves into a line under
the table and comes back when the cards differ. The browser keeps the view through updates and reloads.

The contour of a card is the module that owns most of the files the card touches or creates, by the module
declarations of the repository the board runs in (`declarations/modules/`). Tests, generated files and changesets
are not counted, and `+2` beside it counts the other modules, named when you hover over the cell. Where no
module is declared or none owns a file of the card, the contour is the folder with the most files, and a card
with no file left to count shows `unknown`. The card window shows the milestone in place of this contour.

Beside the stage chips stands the tab Blind Spots, the name the board gives to test gaps: code that can break
with no red test. While it is chosen, the panel shows the mutations the CI recorded in place of the cards. One row
stands for one contour, the module of the changed file or `unknown`, with the most open first: `open` counts the
mutations that survived the tests, `in pack` names the open card that works them off, `unchecked` counts the
mutations no run has judged yet, and `closed` counts those a test now catches together with those whose code is
gone. An unchecked mutation is in no other count. A click on a contour opens its records: the file and line, the
code and its replacement, the card it came from, and the pack or, for an unchecked one, the reason it was not
judged. The headings sort this table and its own find field searches the contour, the pack and the records you have
opened. A test gap is not a card, so no count of the Backlog includes it. With nothing recorded the tab says
only that: it does not mean that the tests cover everything.

Where the mutations are off, the tab starts with the line `mutations are off` instead: the CI looks for no gap
in this repository, so an empty tab says nothing about the tests. The line names what turns them on:
`construct init --mutations ci`, which records the key `mutations` in `construct.json`, or in an attached
repository `construct detach`, then `construct attach --mutations ci`. Records from an earlier time stay under it.

The tab QUEUE beside it shows the launch lanes in place of the cards. The line over the lanes names each open
release, how many of its cards are left, and the used launch slots. A lane shows the cards of the open releases and
the cards that run now, in the order they start: `●` runs, `○` waits, `✕` stopped. A waiting card carries its
reason: the card and the file it waits for, as the launch node recorded them, or the cards it depends on; hover over
a reason to read it in full. `next after #<card>` is only its place in the lane, for a card with no recorded reason,
and the card it names may stand among the old tails. A click on a card opens its window. The lanes with no such card
stand in one line, `free: <lanes>`. All other cards of the lanes are folded at the bottom under
`old tails, not in a release · N`, grouped by lane. With no open release the line over the lanes counts the cards
they hold, every card is shown, and neither the free lanes nor the old tails have a line. What you fold or open
yourself stays that way. The cards at the state `queue` have no chip of their own: they stand under `all`, and the
find field reaches them there.

### The live board

`construct board` with no flag serves the live board — the `board.html` beside `bus.db` and its
`board-*.js` files — and the owner terminal from one local server on `127.0.0.1`, on a port the system
chooses, prints the address and opens it in your browser (`open` on macOS, `xdg-open` on Linux; on another
system open it yourself): `http://127.0.0.1:<port>/board.html?token=<token>`. The address
carries the token, so keep it to yourself; the page reads it once and takes it out of the address bar. When
a live board already answers to your token on the port recorded in
`~/.construct-owner/board-terminal.port`, it asks that server for its version. A server of the same or a newer
version stays, and its board is opened; an older one is stopped, its terminals end with it, and this version
starts in its place on its own port. A server too old to name its version cannot be stopped this way: the new
one takes its place in the port file, and the old one runs until you stop it. The server runs until you stop
it with Ctrl-C or until a newer version takes over, which ends it with exit 0. The factory's keep-alive runs the same server from the installed
package, with the way to the bus that a drop needs (`dist/scripts/cli/board-server-root.js`), as a daemon, shown as `BOARD_SERVER` under DAEMONS on the board, and starts it again within 20 seconds of a failed
exit, and a minute after an exit 0, which means a live board already answers, so it takes over once that board stops; the daemon never opens a browser, and its output goes nowhere, so its address and token are written to no log.

The server refuses with `403` any request that carries a window or card session's marks (the headers
`construct-card`, `miko-window`, `miko-loop-pid` and `miko-exit-request`), and does not start in a window
or card session at all. It admits a request only with `Authorization: Bearer <token>`, the token in
`~/.construct-owner/board-terminal.token`, which the first start writes for you alone (mode `0600`) and
every later start reads, setting a looser file back to `0600` (the directory `~/.construct-owner` keeps the
mode it had); an empty token file admits nobody, and any other request is answered `401`. The page, its
`board-*.js` files and the xterm assets (the xterm script and stylesheet, its fit addon and the two Martian Mono
fonts of the terminal) are served only same-origin (`Host` exactly `127.0.0.1:<port>`) and
only with the token in the address or the cookie that address sets.

`board.html` on disk never carries the token, so a window or card session that reads it learns nothing it
could use. Opened from disk, its terminal shows **open the live board** in place of `«+»`, and a click on it
names `construct board`. On the live page `«+»` opens a terminal tab: an admitted `POST /shell` opens your
default shell in the folder the server was started in, through `node-pty`; without `node-pty` the request
is answered `501` and the page names the install line. On macOS and Linux it is a login shell (`-l`), so it reads
your profile files; unless `NO_COLOR` is set, it gets `CLICOLOR=1` and `COLORTERM=truecolor`, each only where you
have not set it. The terminal wears the colours of the board and the Martian Mono font, which the server itself
serves; when the font does not load, the terminal opens in the monospace font of the board.

The dialog of a card that has not ended carries a drop control with a required reason, shown only on a live page
that holds the token. It names the open cards that depend on this one; they do not stop the drop. The control
posts to `POST /drop`, behind the same checks as `POST /shell`, which writes the same word and request as
`construct-answer '#<card>' drop "<reason>"` to the bus the page shows and waits up to 15 seconds for the bus.
The dialog then shows the answer: dropped, not answered yet, or refused with the reason. Only the board the
factory keeps up can drop a card: a server you start with `construct board` answers `501`, writes nothing, and
the dialog says so.

With more than one live bus on the machine the header line shows `[v]`. A click turns it into `[^]` and opens a
tree of the buses under it: `●` marks the one this tab shows, `○` the others, each with its open owner waits,
grey at 0 and red above it. A click on a row, or the arrows and Enter, switches the tab to that bus; Esc
folds the tree.

## construct graph

Draws `construct.model.json` — every claim, every hypothesis and the files each one stands on — as a
Mermaid flowchart on **stdout**, so it pipes:

```bash
npx mikoshi-construct graph > model.mmd
```

The Mermaid on stdout is the machine-readable artifact and is the default, so there is no `--json`:
a diagram a program reads is already the JSON of this command.

The page that can be opened rather than piped is the Atlas, which [`construct atlas`](#construct-atlas)
builds; `graph` has no `--out` and writes no file.

The states in the labels are the ones `doctor` reports, derived on read by the same code and stored
nowhere, with one named exception: a fact of kind `report-covers` or `report-misses`, and every
claim or hypothesis that names one, is drawn as `runtime-report` and never evaluated, because a
report is written per run and never committed. `doctor` reads it at run time. A claim carries its declared enforcement level and the state of each stage, a hypothesis
carries its state, and a fact carries whether it holds where it was read. A fact several entries
stand on is drawn once, with one edge from each of them. `held` is not proof that the level is right,
`unsupported` says the named evidence no longer matches and nothing more, and `unknown` says nothing
was read.

Four readings, and only the first draws anything:

| Reading | Where it goes | Exit |
|---|---|---|
| The model carries entries | the diagram, on stdout | `0` |
| `construct.model.json` is here and names no fact, claim or hypothesis | a line on stderr, nothing on stdout | `0` |
| There is no `construct.model.json` here | a line on stderr, nothing on stdout | `0` |
| `construct.model.json` declares a `modelVersion` this binary does not understand | the state named on stderr, nothing on stdout | `1` |

The first three exit `0` because absence is not obstruction; the fourth is obstruction — the file is
there and could not be read — and exits `1` like every other reading of a record from a later build.
The messages go to stderr rather than into
the diagram: `construct graph > picture.mmd` on a repository with no model leaves an empty file and
says why on the terminal, never prose inside the file.

The picture renders the model and does not interpret it. Opening the file is not reading it, and a
file on disk is no evidence that anyone looked at it — which is the condition
[decision 0017](https://github.com/E1i/mikoshi-construct/blob/main/architecture/decisions/0017-v5-adds-no-new-way-of-knowing.md)
puts on anything interactive being built on top.

This repository renders its own picture into
[architecture/model.md](https://github.com/E1i/mikoshi-construct/blob/main/architecture/model.md)
through the same function the command calls, so the committed block and the command agree by
construction.

## construct atlas

Builds the Atlas of the repository in one call: discovery reads the code, writes what it found into
the Engram, and the page is rendered from that Engram. Where `graph` prints the claims and the
evidence under them as Mermaid text and writes nothing, `atlas` writes the Engram's `mechanics` and
one self-contained HTML page: a map of the repository's contours and the arrows between them, then the
stages the repository names for itself as columns, with a panel per part holding its evidence, its
links and its source.

```bash
npx mikoshi-construct atlas
```

| Option | Default | What it does |
|---|---|---|
| `--out <path>` | `.construct/atlas.html` | Write the page here instead. |

Discovery reads only what git holds: `git rev-parse HEAD`, `git ls-files -z`, and the tracked files.
Every tracked file becomes a component of the Engram and a node of the Atlas. A file whose type an
import reader recognises is read, and its imports and the calls of what it imports become relations,
each at its own line. Two readers exist:

| Reader | Files | What it reads |
|---|---|---|
| TypeScript/JavaScript | `.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs`, `.cjs` | the whole file |
| `sfc-script` | `.vue`, `.svelte`, `.astro` | each `<script>` block, and an Astro-style leading `---` fence |

A file no reader recognises keeps its place with its relations `unknown` and the reason
`type-not-scanned`; a file a reader recognises but discovery could not read gets `unreadable`. Each
part on the page shows its status word and its reason beside its colour, so an unread file is not
mistaken for a file with no links.

A relative import resolves against the importing file. A non-relative one resolves through the
repository's own configuration: the `paths` of the nearest `tsconfig.json` or `jsconfig.json` (with
`baseUrl` and relative `extends`), then the workspace packages `pnpm-workspace.yaml` or the
`workspaces` of `package.json` list, through their `exports`, `module`, `main`, then the package
directory. A specifier no configuration names, such as an npm dependency, is left out. An import
that resolves to no tracked file is an `unknown` relation; an import of a tracked file of a type
discovery does not read resolves to that file.

The map's top level is the repository's contours: the parts separated by a boundary the repository
declares itself — the root `package.json`, each workspace package, each directory a `tsconfig*.json`
names in its `references`, and each directory holding a document that declares its own format (an
OpenAPI, AsyncAPI or Swagger document, or a JSON Schema whose `$schema` names one of the published JSON Schema dialects). No
directory name makes a contour. A click unfolds a contour into its components, a component into its
files, and a file into the relations it leaves and receives, each with its `path:line`; at first sight
the map shows at most 30 nodes. The components are the ones discovery named in the Engram's
`interpretation`, each with a name and a one-line purpose; files no component names are grouped by
directory until it does. An arrow aggregates the found relations between two nodes: its count, up to
three `path:line` examples on hover, and its crossing — `inside` one contour, `through` the target
contour's declared entry or contract, `bypass` past that entry, which is drawn as a finding, or
`direct` into a contour that declares no entry. Every node carries the count of its files that are
held, unknown and absent.

Two layers sit beside the arrows of imports and calls, each drawn and listed apart from them. Entry
points come from the repository's own declarations — the `scripts` of each `package.json`, the `run`
lines of the steps in `.github/workflows/*.yml`, and the hook commands in `.claude/settings.json`: each
declaring file is a node that unfolds into its scripts, steps or hooks, and each of those has a `runs`
arrow to every tracked file its command names, so a module reached only from an entry point no longer
reads as unused. File channels are candidates: a module that calls a `node:fs` write and names a
file name is joined to a module that calls a `node:fs` read and names the same last path segment, as a
`file` arrow whose hover gives the name and the `path:line` of both sides. The join is by name only —
discovery does not trace which call receives the name — so a channel says the two modules may share a
file, not that one writes what the other reads. A file's panel lists the entry points that run it and its candidate channels, on the write side and on the read side. Drag pans, the wheel zooms, a search by file name finds a file, and
`atlas.html#<path>` opens the page on that file.

Where the Engram and the page go depends on what the repository already is, and the command never
writes a tracked file of a repository it was not asked to own:

| Repository | Engram | Page |
|---|---|---|
| made by `init` (`construct.json` is here) and not attached | `mechanics` in `.construct/mechanics.json`, which the construct's `.gitignore` ignores; the tracked `construct.model.json` keeps every fact, claim, hypothesis, node and `interpretation`, and carries no `mechanics` | `.construct/atlas.html`, which the construct's `.gitignore` ignores |
| attached by `attach`, with or without its own `construct.json` | `~/.construct/engram/<repo>-<hash>/construct.model.json` | `.construct/atlas.html`, the directory `attach` excludes in `.git/info/exclude` |

A repository with neither a `construct.json` from `init` nor an attach record is refused: `atlas`
writes nothing, names `construct attach` as the way in, and exits `1`.

`<repo>` is the repository directory's name and `<hash>` the first 12 hex digits of the sha256 of the
real path of its root, so `work/api` and `oss/api` keep an Engram each. `construct detach` removes
`.construct/atlas.html` with the other files the construct wrote into `.construct/`.

In a repository `init` made, `atlas` also writes `atlas-docs.html` beside the page (`<name>-docs.html`
beside `--out <name>.html`): the same Engram read in order, stage by stage, with a Map / Docs switch on both pages. An attached repository gets
the map alone, since the Atlas writes no documentation into a tree it does not own.

After `atlas` in an attached repository `git status` is as clean as before. Running it again on the
same commit writes the same Engram and the same page, byte for byte. Every "Open the source" link is
relative to the file the page was written to, so it opens the repository path from the default place
and from `--out` alike. Nothing is fetched when the page is opened: the page runs only the one script
written into it, whose hash its content security policy names, and loads nothing else.

| Reading | Where it goes | Exit |
|---|---|---|
| The Engram and the page were written | the path of the page, on stdout | `0` |
| The Engram here was written by a later build, or a write failed | the reason, on stdout, and the page not written | `1` |

## construct intake

Turns a draft of sliced cards into parking cards. The slicing — how many cards a person's retelling
holds, what each one touches, what it left unclear — is done by the `intake` skill, which hands the
result over as JSON; the command assigns the numbers, writes each card in the parking format and
parses every file back with the parser `task:start` and the shift read before anything is written.
It runs no model and no `gh`.

| Option | Default | What it does |
|---|---|---|
| `--draft <file\|->` | — | The sliced cards and the choices they rest on, `{ "choices": [ … ], "choicesChecked": "…", "cards": [ … ] }`, from a file or stdin. Required. |
| `--taken <file\|->` | — | The pull request and issue numbers already taken, separated by whitespace, from a file or stdin. Required. |
| `--parking <dir>` | `~/.construct/parking` | Where the cards are written, outside the repository. |
| `--dir <dir>` | `.` | The repository the `touches`, `creates` and witness checks read. Never written. |
| `--dry-run` | `false` | Print the cards, write nothing. |
| `--confirm <token>` | — | Park cards whose corrections a person has seen: the token the run that held them printed. |
| `--auto-confirm` | `false` | Accept corrections in advance: park at once, and record each card with its corrections in the bus a caller wires in. |

```bash
{ gh pr list --state all --limit 1000 --json number -q '.[].number'
  gh issue list --state all --limit 1000 --json number -q '.[].number'; } \
  | npx mikoshi-construct intake --draft draft.json --taken -
```

Each card of the draft takes `name`, `kind`, `milestone`, `size`, `touches`, `task` and `witnesses`,
none of which has a default, and optionally `contour`, `decision`, `branch`, `who`, `continue`,
`depends`, `blocks`, `creates` (the `touches` entries the change makes, so they are not expected to
exist; an entry is `<path>` or `<path> (<kind>)`, the kind `ghosts` or `plain`, which the shift reads
for a new file under `scripts/ladder/` in place of a row in `architecture/ghosts-files.md`; an entry
of any other form is refused, and `--admit` marks it `unclear:`), `number` and `unclear` (a list of `{ "field", "reason" }`). `depends` and `blocks` name
another card of the draft by its `name` or an existing card as `#<id>`; a card another one depends on
gets the matching `blocks` entry. A card of size `L` also needs `whole`, the reason it cannot be cut,
written into the card as its `whole:` line; without it the draft is refused, and so are an `--admit` of an
`L` card whose text has no `whole:` line and an `--amend` of one that edits more than its priority. An
amend of the priority alone changes neither size nor text and is not checked for it.

**Choices are declared.** A draft carries `choices`, the list of every choice it makes, each
`{ "question", "options", "answer", "by" }`: the question, at least two options, the answer and who gave
it. `answer` and `by` come together, and both are left out while the choice is open. The field is
required, and an empty list needs `choicesChecked`, a sentence saying what was checked, such as
`"read the module boundaries; no new import between modules"`. A draft with no `choices`, or with an
empty list and no such sentence, is refused. The limit: intake cannot prove that a declared empty list is
true. It holds what the draft names as open, and a choice the draft states as a fact passes.

**An open choice is asked once.** A choice with no `answer`, and any `unclear` field of any card, holds
the whole draft: nothing is admitted, no file is written, and the exit is `3`. The command prints every
open choice with its options, and a bus-wired run opens one owner wait that lists them all; the same
draft run again names the same wait. Write each answer into the draft — `answer` and `by` on the choice,
the settled value in place of the unclear field — and run the command again. `--dry-run` prints the open
choices with the same exit and opens no wait.

**Witness fields and runs.** Beside text, `witnesses` takes a list of fields, and a draft holds either
fields or text in one card, never both. The card then carries each list as one line of JSON, with no
`Witnesses:` heading: `runs: ["tests/card/**"]` and
`witnesses: [{"id":"W1","run":"pnpm exec vitest run tests/a.test.ts","test":"the thing","head":"pass","base":"fail","proves":"the thing is done"}]`.
A card that keeps a `Witnesses:` list beside the fields is read by its fields, and a card with no field
line works as before. A field takes these keys and no other:

| Key | What it holds |
|---|---|
| `id` | `W1`, `W2`, …; no two fields of a card share one. |
| `run` | The command, on one line with no backtick; `$(…)` is the way to a substitution. A field with no `run` is refused. |
| `test` | The test name, given to the run as `-t '<test>'`, on one line with no single quote and no backtick; `null` or left out when there is none. It needs a `vitest` run that names no test of its own. |
| `head` | What the run does on the head: `pass`, `fail` or `exit:N`, with `N` from 1 to 255. A run that starts with `!` takes no `exit:N`. |
| `base` | What the run does on the base, in the same form. A `head` that differs from `base` makes an acceptance witness, and the same value makes an invariant. |
| `proves` | What the witness proves, in words. |

`runs`, optional, lists what the card runs: test paths, trailing `/**` globs, and `layer:<id>` entries,
each naming a layer of `scripts/core/quality/layer-map.json` and standing for the tests of that layer. A card
with no `runs` field runs the tests of the layers of its touches. The older `Runs: <path>, <path>` line
is read the same way. A `touches` entry that `runs` also names does not count towards launch overlap
between two cards, and a changed test that `runs` covers is not outside the card. An entry that is no
test, tree of tests or layer is marked `unclear:`, and a `runs:` line in a card that is not a JSON list
of paths, globs and layers, or that names an id the layer map does not hold, is refused, like a
malformed field.

`imports`, optional, lists the imports the card's placement requires, each `{ "from": <path>, "to": <path> }`
with both paths from the repository root: the importing file and the file it imports. It is a draft
field only and is not written into the parking card. Intake maps each import to its boundary row with the
module ownership of `contract/factory.json` that the ratchet's boundary report uses, and every row whose
count after the added imports exceeds its count in `contract/ratchet.json` becomes an unclear field
on `touches` naming the row, its count now and after, and the from and to files, so the draft is held
until a person re-places the change. A row a new pair of modules opens counts from zero. A
repository with no `contract/ratchet.json` or `contract/factory.json` measures nothing; an entry that is
not `{ from, to }` refuses the draft.

A later admission or `--amend` admits a changed field with no decision in four cases: `test` narrows to
a name the old `test` matches or gains a name where it had none, a named test moves to another file, the
run gains or loses a `!` with the opposite expectation, or `base` goes from `pass` to `fail`. Any other
change that leaves no field stating the old result is held as an owner wait: a changed `head`, a `base`
that goes from `fail` to `pass`, a `test` the old one does not match, a removed field. Each weakened witness is a wait of its own, `W<event>` or `W<event>.<n>`
when several are asked, answered by the number of an option: allow the weaker witness or keep the old one. Words allow nothing, and intake asks no witness again while its answer is in force.
A decision that says `разрешить понижение свидетеля #N W1` lifts it too; `#N W11` or another card's `W1` lifts nothing. On a card with fields, `--witness` takes
`<id>=<the witness field as JSON>`.

**Red on the base is run.** Before a bus-wired run such as `pnpm intake` records a card, every witness
field whose `base` is `fail` or `exit:N` runs on a throwaway tree of `origin/main` of the repository
`--dir` names, in the environment of the witness node: `CI=true`, no colour, and no mark of the window or agent session that started the
intake. A draft, `--admit` and an `--amend` that changes the command or the `base` of a witness go the
same way; a witness the card was already admitted with is not run again. A witness that exits `0` there
refuses the admission, and the refusal names the witness and the fix: declare it `base: pass`, or name
another test. A witness whose test file or test name is not on the base is red by absence and does not
run; in a test file that computes titles, such as one with `it.each`, a name not written there is run, as is a
`-t` pattern with regular expression operators in the witness's own `run`, and is red by absence once its filter selects no test. A missing `origin/main`, a failed install, a missing command, a filter that matches no test the
base holds, or a run past 20 minutes is no verdict: the refusal says so. Every refusal admits nothing. `--dry-run`, a card
held for confirmation, and a text `Witnesses:` list run nothing.

**A path closed to sessions is refused.** At the same place a bus-wired run refuses a card with
`who: shift` whose `touches` or `creates` reach a path the client lets no card session write, such as
`.claude/skills/**` or `node_modules/**`; a glob that covers such a path reaches it too. A draft, `--admit`, `--amend` and
the window's `bus:request amend` go the same way, and nothing is admitted. The refusal names the paths and
the fix: take them out, or give the card to the window with `who: window`. A card with `who: window` is not
refused, and neither is a path under `.claude/hooks`, which the owner patch flow carries.

**Numbers.** Card numbers are shared with pull requests and issues, so the cards take the next numbers
after every number taken in the parking directory and in `--taken`. Without `--taken` the command
refuses: a card that reuses a pull request's number is worse than no card.

**Corrected is written down.** Each card is checked against the repository under `--dir` and the
bus a caller wires in, and every correction is written into the card and printed as
`corrected: <field> — <was> → <now> — <reason>`: a `touches` path that does not exist becomes the one
path named like it, a named `number` becomes the assigned one, a `contour` or `decision` outside the
card grammar becomes the grammar's default, a `depends` or `blocks` on a card the bus a caller wires in holds `merged` or `closed` is removed
(one the bus holds in any other state is kept), and a `creates` entry that already exists is noted as not new. A path of a kind every change of
which carries a companion gets each companion it lacks added to `touches`, from one table,
`COMPANION_TABLE` in `src/commands/intake/check.ts`: `package.json` carries `CONTRIBUTING.md` and
`tests/harness-membership.test.ts`, `src/program.ts` carries `README.md`, `docs/cli.md` and
`docs/guide/**`, a path under `src/` or `templates/` carries `.changeset/**`, and a path under `src/`
carries its test — `tests/<module>.test.ts` when that file exists, else `tests/**` — unless the card
already touches a test. A row applies only in a repository that keeps the file the row names
(`tests/harness-membership.test.ts`, `tests/readme-commands.test.ts`, `.changeset/config.json`,
`tests/`), and a companion is added only where it exists. These corrections need no confirmation. A path with no single
candidate, a `#<id>` that is neither parked, done nor merged, and a witness with no backticked command, a
command that is not on `PATH`, or a command `bash -n -c` rejects (the line names the witness and the
shell's message) are unclear fields, and they hold the draft as an open choice does. A kind outside the grammar is still
refused.

**Corrected is confirmed.** When any card carries a correction, nothing is parked by default: the
command prints each held card with its `corrected:` lines and a token, and exits `2`. A person reads
the list and runs the same command again with `--confirm <token>`; the token is the hash of the cards
as printed, so a run whose cards differ — a new number taken, a path changed — holds them again and
says the confirmation was for another list. `--auto-confirm`, off by default, is a person accepting
corrections in advance: the cards are parked at once. When a caller wires a bus in, as this repository's
`pnpm intake` does, every parked card gets its `card.admitted` in the bus, carrying `confirmation`
`person`, `auto` or `none` (no correction to confirm) — so an auto-confirmed run is recorded with the
corrections it accepted — and `bodySha`, the digest of the card's `touches` line and its text below its
header, the task and its witnesses. The bus is the record: closed and merged cards, numbers,
admissions and amendments are read from it alone, and intake reads no journal file. The published CLI
has no bus and records nothing beyond the parked file. A bus-wired run writes no parking file and lays no lane directory: the card's text travels in its `card.admitted` alone, the bus lays its lane, and `pnpm intake --export` below is how that text reaches a file. A confirmed card keeps the `who` of the draft, unless it is held for the window by the split signal below.

**Too big to take whole.** Before a card is parked, intake counts four signals of complexity from its
`touches` and its `unclear:` lines: more than 6 `touches` entries or more than 2 areas (mechanism,
agent prompts, templates and attach carriers, documents, generated files; `tests/**` and
`.changeset/**` belong to none); a path of the mechanism the task itself runs on (a file of the
former ghosts or shift folder, `FACTORY_FORMER_FOLDERS`, `implement.workflow`, `check-acceptance.mjs`, the `harness` agent); a generated file
(`contract/surface.json`, `templates/attach/earlier-carriers.json`) together with one of its sources;
more than 2 `unclear:` lines. Two signals or more split the card: it gets a
`seam: complexity — <every signal that fired> — <the slicing principle>` line, one
`slice: <n> <area> — <touches>` line per proposed sub-card (disjoint `touches`, generated files last),
and `who: window`, so the shift does not take it until a person slices it or keeps it whole with the
reason written. The signal only proposes; it changes no field of the card line. `--admit` does not
count it.

**Risk.** Every card also gets a `risk: R<n> — <meaning> — <why>` line, read from its `touches`: `R1`
critical (the ladder mechanism, anything `init`, `attach`, `sync` or `detach` write into another
repository including the attach carriers, the security invariants), `R2` high (a contract or a recorded
shape others read), `R3` moderate (everything else), `R4` low (documentation, logs, tests, the
changeset, scripts outside the gate). The highest level a touch reaches decides. When a card mixes
`R1` with `R3`–`R4` work and the split signal proposed no slices, the card gets a
`seam: risk — … — <principle>` line, two `slice: <n> R<k> — <touches>` lines (the R1 side and the
rest; a generated file stays with its sources and a template with its twin; `tests/**` and
`.changeset/**` go with the rest), and `who: window`. When the R1 side is only carrier delivery and
the rest is code, the seam reads `seam: risk (capability / delivery)` and the slices are named
`delivery` and `capability`. Like the split signal, it only proposes and changes no field of the card
line.

**A card parked before the door.** `construct intake --admit <parking>/<id>.md` admits a card parked
before intake confirmed cards: no `--draft`, no `--taken` (with either it refuses), and no new number.
The card is checked like a sliced one under its own number; with a correction it is held behind a
token (exit `2`) until `--confirm <token>` or `--auto-confirm`. Admitting rewrites only the card line
and the `touches` line a correction changed, appends the `corrected:` and `unclear:` lines, leaves
`who` as it is, and records the card with `"source":"admit"`. A bus-wired run writes
none of that back to the file: the file stays as the person wrote it, the corrected text is the one its
`card.admitted` carries, and a card with no file is admitted from the text the bus holds. The command prints
whether a bus was wired to the run: only a bus-wired run, such as this repository's `pnpm intake`,
appends `card.admitted`, the event this repository's `task:start` and shift read; the published CLI has
no bus and records nothing beyond the file. When a bus database exists for the repository (`~/.construct/<owner>--<repo>/bus.db`, or the
file `CONSTRUCT_BUS_DB` names) and the run has no bus wired, `--admit` refuses with exit `1`, writes nothing and
names `pnpm intake --admit`, so a card is never admitted beside a bus that does not hear of it. A card the bus already admitted is amended when its card line, task text or
witnesses or its `touches` line differ from the latest `card.admitted` the bus holds for its number — or that line
recorded no `bodySha`, so the text it admitted is unknown: the card is checked with the parking grammar and held behind a token
exactly as on admission, and its new `intake` line carries `"source":"amend"`. An admitted card that
did not change is reported and nothing is written: no bus is wired to `construct intake`. An `intake` line written before `bodySha` covered
the `touches` line records no touches, so a card whose latest line is one of those is amended only once
its card line, task text or witnesses change; a change to its `touches` line alone is not seen until
then. `--dry-run` prints the card it would admit. A first admission whose `depends` still name a card that
is parked, done or known to the bus, and is not merged, is not admitted: before any confirmation is
asked, the file stays as it is, a bus-wired run appends a `card.waiting` naming those
cards, and the exit is `3`; `--dry-run` reports the same wait with the same exit and writes nothing; run
`--admit` again once they merge. A first admission of a card with an `unclear:` line, or with a field the
check cannot settle, such as a `depends` on a card that is neither parked, known to the bus, done nor
merged, is not admitted either: the open points are printed, a bus-wired run opens one owner wait for all
of them, and the exit is `3`, also under `--dry-run`, which opens no wait. An amend of an admitted card
waits for neither.

**Moving a parked card.** `construct intake --move <#N> --to <dir>` moves a parked card between the
parking root and its direct subdirectories (`--parking` names the root; `--to` is a subdirectory of it,
created when missing, or `.` for the root itself). The card is found by number in the root and its
subdirectories; a number found in more than one place is refused naming every path. The card must pass
the parking grammar. A move is held only by the bus: a run with no bus wired refuses with exit `1`, moves
nothing and names `pnpm intake --move`, so the published CLI, which has no bus, always refuses a move. With
a bus, the bus gets one event with no journal line. Lanes live only in the bus: `--to lane-<n>` writes
`card.moved` carrying `{ lane: "lane-<n>" }` and nothing else, touches no file and creates no folder, and the
lane assigner keeps the card in that lane across reflow and rechain until a later `card.admitted` or
`card.deferred` of the card, so the card launches from its new lane on the next tick. A card the bus holds no
`card.admitted` for is refused. Any other lane-folder name (`lane-bus-1`, `night-2`, `lane-window`) is
refused, and no command lists, creates, renames into or deletes a `parking/lane-*` folder. A move to `later`
writes `card.deferred`: the card keeps its number and its depends, takes no lane position, does not start, and
a card that depends on it keeps waiting; a later move to a lane returns it to the queue with no new intake.
For the targets below the file is moved unchanged, so it is the same record with no new number. A move into
any other directory is a drop: `archive`, `dropped`,
`superseded`, a plain subdirectory such as `notes`, a dated directory with a word suffix such as
`2026-10-30-folded`, and the root `.` all write `card.dropped` instead, which takes the card off the queue
and ends it as `dropped` unless it is already merged, closed or dropped, and it is taken for a card the bus
never admitted too. A move to the directory the card already sits in leaves the file where it is
and writes the same event all the same. A card with no file under the root that the bus holds admitted
text for is moved in the bus alone: the event is written and no file appears. A move admits nothing: the card
keeps the body the bus holds. `--dry-run` prints the move and its event, exits `0`, and writes nothing to the bus or the parking. The printed line names the event the bus holds. With `--draft`, `--taken` or `--admit` the move refuses.

**A card that names its release.** A card header may carry `release: <id>` beside `who` and `priority`.
A bus-wired `--admit` or `--amend` reads the line and puts the card in that release, with no `--release` flag and no
plan request. An id that names no open release, or a `--release` flag naming a different one, is refused with exit `1`
and nothing is admitted; a card already in the release it names is left there, so amending it is not refused after the
release closes. An empty `release:` line is refused by the parking grammar. A draft has no `release` field: the line
goes in through the parked file or the exported text. The published CLI has no bus, so it keeps the line and acts on nothing.

**A card that needs more tools.** A card header may carry `tools: <words>` beside `who` and `priority`, any of `web`,
`skills` and `agents`, separated by commas or spaces. A launch or answer session of that card then also gets those
tools, and `skills` also leaves its slash commands on. With no such line a card session has only the file and shell
tools. An empty line or another word is refused by the parking grammar. The published CLI keeps the line and acts on nothing.

**Exporting an admitted card.** `pnpm intake --export <#N>`, this repository's bus-wired entry, prints
the text of the latest `card.admitted` for card `N` that the bus holds, byte for byte, and writes
nothing; redirect it to get a parking file. A card the bus holds no admitted text for, or a value that is
not a card number, is refused with exit `1`. The published CLI has no bus and so no `--export`.

**Amending an admitted card.** `construct-intake --amend <#N>` edits the card in the bus with no file:
it takes the body `--export` would print, applies the edits, and admits the result through the same
checks as `--admit`, as a new `card.admitted` with source `amend`. `--touches` and `--creates` take
`+<path>` to add and `-<path>` to remove, several as `+a,+b`, as `+a +b` or by repeating the flag; a
removal that starts an argument is written `--touches=-<path>`, because a bare `-<path>` reads as a flag
and is refused; `--note <line>` appends a line to the body; `--witness <old>=<new>` replaces one witness, and a weaker one
is held as an owner wait exactly as under `--admit`; `--who shift|window` sets who takes the card;
`--priority p0|p1|p2` sets the owner order of the card and `--priority none` clears it. An edit that
names no `--priority`, and an `--admit` of a card the bus already admitted whose text has no `priority:`
line, keep the priority of the card's latest admission; a priority-only edit leaves the card body as it
was, so a live session on the card goes on. An edit
recomputes the body's `risk:` line when it has one, and a change of touches recomputes its `runs:` line.
`--dry-run` prints the amended body and writes no event. The card number is the one `--amend` names; a
card the bus never admitted, a removal of a path the card does not name, a witness the card does not hold,
or an `--amend` with no edit is refused with exit `1`.

**Amending by request.** `pnpm bus:request amend --card <N>` makes the same edit in the bus, this
repository's bus-wired entry: `--touches`, `--add-witness <witness>` and `--remove-witness <witness>` (the
witness JSON and its id on a card with witness fields, the text or `W<n>` on a card with a list; each
repeatable), `--owner-words <text>`, appended verbatim as `Owner, verbatim: "<text>"`, and
`--depends +#<N>,-#<N>`. The bus runs the checks of `--admit`, recomputes `risk:` and `runs:`, keeps the
card in its lane and then runs the lane check; no file is written, and `--export` stays a read. A
correction the checks would make waits for `--auto-confirm`; a refused edit or a witness downgrade
admits nothing and is answered with `request.refused` and its reason. A changed witness that is red on the
base runs there first, as in `pnpm intake`, for at most 2 minutes; past that the refusal names
`pnpm intake --amend`, which has 20.

**Unclear is not admitted.** A missing `contour` becomes `ladder` and a missing `decision` of an
`implement` card becomes `owner`, and each default is an unclear field beside every entry of the draft's
own `unclear` list. Any of them holds the draft as an open choice does, until the field is written in the
draft. A missing field with no default refuses the draft.

**Read back at the start.** `pnpm task:start <branch> --card "<card>" [--parking <dir>]` reads the
card's `touches` from `<dir>/<id>.md`, `~/.construct/parking` by default, into the `CONTRACT` of the
entry line it writes to `ghosts.jsonl`, under `--without-intake` too. A missing file is named in that
value as `touches not recorded on the card: no parking file for #<id>`; a file whose card line is not
the `--card` given is refused with nothing written, and so is a file whose body is not the `bodySha`
of the latest `card.admitted` that carries one, with or without its `touches` line, unless
`--without-intake` is given. A move to a launch lane admits without a `bodySha`, so the body admitted before
the move still holds; a card none of whose admissions carries a `bodySha` is not checked. The entry line `task:start` writes carries
`"schema":2`; the one `ghosts:launch` writes carries no `schema` and stays version 1.

One refused card refuses the whole draft and nothing is written. Exit `0` when the cards were written
or printed, `1` when the draft was refused, `2` when corrections wait for a person's confirmation, `3`
when open choices wait for an answer.

### A visual-only card

A repository that declares a `visual` adapter in `construct.json`, or in `.construct/attach.json` when it is attached,
says which of its changes change only how it looks:

```json
{
  "manifestVersion": 6,
  "visual": {
    "name": "my-site",
    "styles": ["styles/**"],
    "markup": ["templates/**/*.html"],
    "logic": ["\\{\\{", "\\bif=", "\\bon[a-z]+="]
  }
}
```

When every path a drafted card touches or creates is inside the adapter, tests, the changeset and generated files
aside, and one of its witnesses runs `geometry-witness.mjs`, intake adds one derived line to its body, starting with
`visual:`. The line names the local gate, the repository's style lint and the affected tests, and the geometry witness.
The full quality stays in CI, and the contour stays `cheap` or `ladder`. A card without that witness gets no
line. `--admit` writes no such line into a body that lacks it.

No code reads the line back, so one written by hand changes nothing. The review node judges the recorded diff again, with the adapter the base
declares, so a change cannot widen its own. The review reads the before and after shots and the diff, and runs nothing,
only when all of these hold; otherwise it is the ordinary one:

- every changed path is inside the adapter, and no changed line of markup matches a `logic` pattern;
- the changed lines of every such path can be read: a binary file, a symlink or a mode change cannot;
- the witness node recorded green on that head for a card with a geometry witness;
- the newest run under `.construct/browser` in the card's tree holds whole before and after pairs, taken at that head
  after the last edit of the changed files.

So run the geometry witness after the last edit, in the card's tree, with its default folder for shots. The shots never
enter the diff: the pull request names their folder, and the review records the folder it read in `depth_why`. The
verdict, required CI and the merge are those of any other card.

A pattern is matched against one line at a time, so list a pattern for each way an expression can begin, continue or end.

## construct-intake

A bin of its own beside `construct`: `construct intake` with its card events wired to the repository's
bus, `dist/scripts/cli/intake-root.js`. It takes the same flags, writes the same parking cards, and records
every admit, slice and move on the bus `construct-factory` runs over (`~/.construct/<repo-id>/`, or
the one `CONSTRUCT_BUS_DB` names), so the factory can launch the card.

```bash
construct-intake --draft cards.json --taken taken.txt
construct-intake --admit ~/.construct/parking/12.md
```

Once that bus exists, `construct intake` writes nothing beside it: it cannot record the card there, and
the factory would refuse a card it holds no `card.admitted` for. It names `construct-intake` and
exits `1`. `--dry-run` is refused the same way, for `--draft` and for `--admit`: the dry run is the
preview of the write and numbers against the same cards, which it cannot read without the bus. From the checkout of mikoshi-construct itself the same command is
`pnpm intake`.

## construct-mutations

A bin of its own beside `construct`, `dist/scripts/cli/mutations-root.js`, for the CI of your
repository. It changes your code one small mutation at a time, runs the tests that load the changed
file, and records each mutation no test noticed.

```bash
construct-mutations pr --out <directory> [--minutes <n>]
construct-mutations night --out <directory> [--range <first-last>]
```

The project is the root of the git repository the command is started in. Vitest and TypeScript are
loaded from that project, so both must be installed there.

- **`pr`** judges the lines a pull request changes. It compares the checked-out merge commit with its
  first parent, so check out the merge commit GitHub makes for the pull request with a depth of at least
  2. It writes `mutation-survivors.json`; upload it as the artifact `mutation-survivors`.
- **`night`** runs on the default branch and finishes what the pull requests left unchecked. It reads the
  `mutation-survivors` artifacts of the merged pull requests and the `mutations-night` artifact of the
  night before with `gh`, which needs a token that reads actions and pull requests, and the full git
  history for `--range`. It writes `mutations-night.json`; upload it as the artifact `mutations-night`.

| Flag | Meaning |
|---|---|
| `--out <directory>` | Where the file is written. Required; made when it does not exist. |
| `--minutes <n>` | `pr` only: how long the run may take, a whole number from 1 up, 15 by default. A mutation that did not fit is recorded as unchecked. |
| `--range <first-last>` | `night` only: merged pull requests whose mutations are generated again and judged, such as `12-40`. |

The process that runs your tests does not get the token `gh` reads: `GH_TOKEN`, `GITHUB_TOKEN` and their
enterprise forms are removed from its environment.

Exit `0` when the run ended and wrote its file, also when mutations survived; `1` when it could not
finish, such as a checkout that is no merge commit or a `gh` that did not answer, and then no file is
written; `2` when an argument is not one of the forms above, the directory is in no git repository, or
Vitest or TypeScript is missing in the project, with one line that names it. From the checkout of
mikoshi-construct itself the same command is `pnpm mutations`.

## construct-factory

A bin of its own beside `construct`, not a subcommand: the CLI starts no process, and this command
is the factory's entry, `dist/scripts/supervisor/start-root.js`. Run it in the root of your repository.

```bash
construct-factory
```

It starts the factory in the background over the repository's own bus, `~/.construct/<repo-id>/`
(or the one `CONSTRUCT_BUS_DB` names), even where that bus does not exist yet and another
factory runs over `~/.construct/bus.db`: `bus:run` and the workers switched on in `bus/workers.json`
beside it, each as `node` on its built file in the installed package, and the supervisor that keeps
them running, each detached so it survives closing the terminal. A process already running over the
same bus is left alone, so a second run starts nothing twice; a process of another bus does not
count, and neither does its start lock or pid file, which live in the `bus/` directory of its bus.
Logs go to that `bus/` directory. The command exits non-zero when it started nothing for its bus and
found nothing running over it, which includes a running process whose bus it could not read: that
one is left alone, and named.

Then it installs the keep-alive. On macOS that is a launchd agent,
`dev.mikoshi.factory.<repository>-<hash>.plist` in the `Library/LaunchAgents` of your home, loaded into your login
session with `launchctl bootstrap`: it runs the factory starter in your repository with the `PATH`
of the shell you ran the command from and `CONSTRUCT_BUS_DB` set to the bus it started on, at login and within 20 s of the starter exiting. An agent
already installed with the same content and loaded is left as it is; otherwise the command enables the
agent, also one you disabled with `launchctl disable`, unloads a loaded one, loads it, and prints in one
line which of these it did. Elsewhere no agent is installed,
and after a restart of the machine you run `construct-factory` again. In the checkout of
mikoshi-construct itself no agent is installed: its keep-alive is the agent
`scripts/supervisor/launchd/dev.mikoshi.bus.plist`, which its owner installs by hand. From that checkout
the same command is `pnpm factory:start`, and it starts each process as `pnpm --silent <script>`.

To remove the agent: `launchctl bootout gui/$(id -u)/<label>` and delete its file.

### The GitHub account

By default the factory writes to GitHub under the active `gh` account, and follows `gh auth switch`.
Choose an account to keep it on one, whichever is active:

```bash
construct-factory --gh-account <login>
construct-factory --gh-account none
```

The choice is recorded as `CONSTRUCT_GH_ACCOUNT` in the keep-alive agent of the repository you run it
in, and the agent is reloaded, so a running factory restarts on it; a factory that was not started
stays stopped. In the checkout of mikoshi-construct the agent is the one its owner installs: install it
before choosing an account, and `pnpm bus:agent --apply` keeps the choice. `none` clears it. An account
an earlier version recorded by itself counts as chosen until you clear it. Where no launchd exists
nothing is recorded: start the factory with `CONSTRUCT_GH_ACCOUNT` in its environment.

Every `gh` call the factory makes itself then carries the token `gh` holds for that account, and so do
the launch, answer, review and ladder sessions it starts. Resumed card sessions and the `git` pushes of
the nodes do not: they still follow the active account. When `gh` holds no token of the chosen account,
the call fails with `gh holds no token of <login>; gh auth login as <login>` and is not made under
another account. A write GitHub answers with 404 names the account it ran under and this flag.

### Modes

The factory runs in one of two modes, and the same command switches between them by writing
`bus/workers.json`; the supervisor starts what is switched on and stops what is switched off on its
next tick.

```bash
construct-factory --mode window
construct-factory --mode ghost-protocol [--hours <n>] [--scope merge|merge+decisions]
construct-factory --live <worker>
construct-factory --shadow <worker>
```

- **WINDOW**, the default. A factory whose `bus/workers.json` does not exist yet starts in it:
  `review`, `launch`, `answer` and `witness` are switched on, `merge` is off, and a human merges.
  Switching back to it needs no owner word, and it revokes the window shard GHOST PROTOCOL issued.
- **GHOST PROTOCOL**. Every worker is switched on, and the merge worker merges under the owner's
  window shard. The switch needs an unused owner word carrying the shard's term,
  `ghost-protocol <n>h` (`6h` without `--hours`), written with [`construct say`](#construct-say). It
  uses that word, records a window shard of scope `merge+decisions` until the term ends, and switches; when
  `bus/workers.json` cannot be written it revokes that shard and leaves the word unused. Without
  the word it switches nothing, exits `1` and prints the ready command,
  `construct say "ghost-protocol 6h" && construct-factory --mode ghost-protocol`. At the end of
  the term the supervisor switches the factory back to WINDOW on its next tick, with no command.

  With `--scope merge` the shard covers merges only, and the owner word names that scope:
  `construct say "ghost-protocol 6h merge" && construct-factory --mode ghost-protocol --scope merge`.
  Neither word opens the other's shard: the one said for the other scope is refused and stays unused.
  `--scope merge+decisions` is the same as no `--scope`.

The mode is read from the workers switched on, not stored beside them: a set that matches neither
mode, after switching one worker on or off by hand, is no mode. In both modes the launch worker
lays the lanes `construct.json` names; the modes differ in which workers run, not in the lane count.

A worker's queue goes live the same way: `--live <worker>` needs an unused owner word
`allow-live <worker>` from `construct say`, and `--shadow <worker>` returns it to shadow without one.

Exit `0` when the factory was started or was already running and the keep-alive is in place or does
not apply, or when the mode or queue was switched or the GitHub account recorded; `1` when a process
did not start, `launchctl` refused the agent, there was no keep-alive to record the account in, a switch found no unused owner word, or `bus/workers.json` could not be read or
written, naming which; `2` when an argument is not
one of the forms above.

## Exit codes

| Code | Meaning |
|---|---|
| `0` | The command did what it said. `detach` with nothing attached, `graph` with no model to draw, `atlas` once its page is written and every `soulkill` exit `0`. |
| `1` | `init` was declined, had no terminal without `--yes`, refused a preset that contradicts the detected stack, or failed; `attach` refused for any reason but an unresolvable required check, was cancelled or had no terminal (`attach --entry` exits `0`); `detach` refused; `doctor` found a missing baseline file or a broken harness, found no `construct.json`, or found one written by a later build; `sync` found no `construct.json` or failed to write; `cost` could not match the directory to the recorded project key (`mismatch` or `unknown`); `mutate apply` or `mutate judge` refused; `intake` refused a draft; `say` ran in a window or card session, or could not write to the owner channel; `atlas` found neither a `construct.json` nor an attach record, met an Engram from a later build, or failed to write. |
| `2` | `attach` was given `--harness` without `--required-check` and no CI job with a fixed check name runs that command; `sync` classified at least one path as `add` or `update`; under `--apply`, one of them was refused because it is a `merge-json` target; `mutate judge` found an outcome that does not match the prediction, or no witness; `intake` holds corrected cards, or a corrected card under `--admit`, until a person confirms them; `run-record` refused a record that does not parse or names an undeclared field, or found a bus wired outside `construct-intake run-record`; `mcp` ran outside `construct-intake mcp`; `say` was given no words. |
| `3` | `cost` ran under a runtime that does not expose per-run token usage (`unsupported`); `mutate judge` met a hard failure; `intake --admit` left a card parked because a card it depends on is not merged. |

### The recorded surface

The commands and their aliases, the flags, the exit code per command and state, the key paths each
`--json` prints in each state, the format versions, the paths `init` and `attach` write and the block
markers are recorded in `contract/surface.json`
([decision 0030](https://github.com/E1i/mikoshi-construct/blob/main/architecture/decisions/0030-public-contract.md)).
A test compares the file with what the code produces and never writes it; `pnpm contract:update`
is the only command that does, and its diff goes into the pull request that changes the surface.

`pnpm contract:bump`, a CI job, compares `contract/surface.json` at the latest release tag
reachable from `HEAD` with the file at `HEAD` and fails when the pull request declares a weaker bump
than the change requires. Before 1.0 an addition requires at least a patch and a removal, rename or
changed value at least a minor; from 1.0, minor and major. Satisfy it with a changeset of that level
for `mikoshi-construct`; the version pull request declares the difference between its two versions.

## After init

`init` writes the files and stops. The rest of the lifecycle belongs to the agent and to the harness:

```bash
pnpm install && pnpm run quality   # the gate, green from the first run
claude                             # then /construct-discover
```

`/construct-discover` fills the ten markers in `AGENTS.md` and `architecture/` by reading the code.
`/plan` turns a feature into tasks with acceptance criteria, each shown failing before the
implementation exists. `/implement` runs the reasoning-budget
ladder and lets the harness decide when more effort is warranted. Cursor users ask the agent to run
construct discovery instead, and it follows the same protocol.

When a later release arrives, the repository moves onto it through
[the upgrade loop](/guide/upgrading), never through a second `init`.
