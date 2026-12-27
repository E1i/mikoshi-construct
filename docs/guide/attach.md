# Working in a repository the construct did not write

`init` is for a repository that will carry a construct: it writes architecture policy, a harness,
lint and CI configuration, and appends to `CLAUDE.md` and `AGENTS.md`. A repository that already has
its own agent configuration, its own package manager and a team that did not ask for any of that
needs something smaller. `attach` (alias `jack-in`) brings only the discipline, for as long as you
need it, and `detach` (alias `jack-out`) takes it away again.

## When to use it

Use `attach` when you want `/plan` and `/implement` in a repository, and no file the team tracks may
change. Typical cases: a client's repository, a repository whose agent instructions belong to someone
else, or a first trial before anyone decides to adopt the construct.

Use `init` instead when the repository should keep the construct: a harness, a manifest, discovery
markers and a model that `doctor` can read.

```bash
cd your-repository
npx mikoshi-construct attach --harness "npm test"
# … work: claude → /plan <feature>, then /implement <task>
npx mikoshi-construct detach
```

## What attach creates, and what it leaves alone

It creates fourteen files: the `/plan` command, the `/implement` skill, the `intake` skill, the three agents, the ladder
script, the acceptance check the skill runs before the ladder, the browser witness, the baseline
runner, the `browser-lab` skill and its script, the commit guard
`.construct/commit-guard.mjs` and the shell parser it reads the command line through,
`.construct/shell-parser.mjs`. It hides them, and `.construct/`, through a block in
`.git/info/exclude`, so `git status` stays empty, with one exception: the answer `ci` to the question
about [the mutations](#mutations-in-the-ci). It records what it created, with a hash per file, in
`.construct/attach.json`, beside how many parallel lanes the bus runs here: asked in a terminal,
`--lanes <count>` otherwise, 3 by default.

It also adds one entry to `.claude/settings.local.json`, the untracked per-user settings file, that runs
the guard before every Bash call: in this repository the agent is refused `git commit`, `git push`,
`git merge`, `git rebase` and `git tag`, and leaves the change uncommitted for you to read and commit
yourself. A bare `git tag`, `git tag --list`, `git merge --abort` and `git rebase --abort` still work.
It is a guard against the direct form, not a sandbox, and it has no bypass for the agent; `detach`
removes it. attach refuses instead of editing that file when it is tracked, unreadable or already
carries a guard entry. The details are in the [CLI reference](/cli#the-commit-guard).

The same file gets one `sandbox.excludedCommands` entry, `node ~/.construct/browser-lab/bin/browser-lab.mjs *`
with your home directory written out absolute, so the browser organ can start inside the Claude Code sandbox;
everything else stays sandboxed, a copy of the script in the repository included. Call the lab the same way: the
absolute path, with no `~` or `$HOME`, because the entry matches the text of the call. `detach` removes the entry
attach added and keeps one you already had.

It leaves alone every tracked file, `CLAUDE.md` and `AGENTS.md`, your lint, test and workspace
configuration, and CI, unless you answer `ci` to the question about the mutations. It writes no
`construct.json`, no model and no discovery markers. Without that answer, `.git/info/`
and the entry in `.claude/settings.local.json` are the only places outside the fourteen files and
`.construct/` that it touches, and nothing there is committed.

## Mutations in the CI

In a terminal attach asks one question, whether the CI of this repository runs the mutations: `off`,
chosen first, or `ci`. `--mutations <ci|off>` answers it, and under `--yes` without the flag the answer is
`off`, which changes nothing git sees. `--mutation-minutes <n>` sets how long the mutations of a pull
request may take, 15 by default.

For `ci` attach writes one file, `.github/workflows/mutations.yml`. A workflow git does not see never runs,
so this file is not hidden: `git status` shows it, and it runs only after a person commits it. attach
commits nothing. The workflow installs with pnpm and reads the Node version from `.nvmrc`; read it before
you commit it, and change those steps when your repository installs another way. No merge waits for it.

A file of that name that is already there, or that git tracks, is left as it is, and the answer is recorded
as `off`. On a remote that is not GitHub attach does not ask and writes no workflow. `detach`
removes the workflow only while it is as attach wrote it and git does not track it; otherwise it stays, and
detach names it. `attach --upgrade` keeps the answer and renews the file, committed or not, only while it
is as attach wrote it; commit the renewed file for the CI to run it.

**The harness command is never guessed.** Pass the command your repository already uses to check a
change, whatever its package manager: `npm test`, `yarn check`, `bun run ci`. Under `--yes`
without `--harness`, attach records the harness as `none`. `/implement` reads it back from the record.
With `--harness`, attach also takes the CI job whose step runs the same command as the check the bus
waits for; when no job runs it, pass `--required-check "<job name>"` or attach refuses with exit 2.

**The server is declared, not guessed.** A browser witness on a URL needs the repository's server. Pass
both `--serve "<command>"` and `--serve-url <url>`, and attach records them in `.construct/attach.json`,
still writing no `construct.json`. The witness node starts that command and waits up to 30 seconds for
the URL to answer. One flag without the other fails before anything is written.

**Authorship is not hidden.** Nothing attach writes is committed, so the report ends with a trailer to
copy into commits made during the work, `Attached-Construct: mikoshi-construct@<version>`, and one
sentence for the pull request.

## When attach refuses

Every refusal happens before anything is written. The full list with the exact output is in the
[CLI reference](/cli#the-eleven-refusals).

| Refusal | What to do |
|---|---|
| not a git repository | Run it at the root of a git repository. |
| `.git` is a file | You are in a worktree or a submodule. Run it in the main checkout; worktrees are not supported yet. |
| `construct.json` is here | The repository already carries a construct. Use `sync` and `doctor`, not `attach`. |
| `.construct/attach.json` is here | The repository is already attached, even if its carriers are gone. Run `construct attach --upgrade` to rewrite its carriers, or `construct detach` first. |
| nothing to attach to | The directory holds only `.git` and files such as a README or a LICENSE. attach works on any stack; it needs something to attach to and a harness command. |
| paths already exist | A file attach would create is already there, and it is yours. Move it aside or keep working without attach; attach never writes over it. |
| `.claude/settings.local.json` is tracked, unreadable, or already carries a guard entry | attach will not edit it. Stop tracking it, fix it or move it aside, then attach again. |
| `--ai cursor` or `both` | Not supported: a Cursor rule would apply to the whole tree. Use Claude Code. |

## Upgrading

An attached repository stays on the version that attached it until you upgrade it. `construct doctor`
prints the attached version and the installed one and says when the carriers are stale; a record from
before the attached version was recorded reads as unknown.

`construct attach --upgrade` rewrites the carriers and, when it is missing, adds the browser lab exclusion to
`.claude/settings.local.json`, which `detach` removes again. Your `.construct` data, the handoff, the bus and
everything else in that file stay, which `detach` followed by `attach` would not keep. It refuses a
carrier you edited, and never writes over a file it did not record. See the
[CLI reference](/cli#upgrading-the-carriers).

## Detaching

`detach` removes what the record lists, and nothing else. It reads everything before it removes
anything, so a refusal leaves the tree exactly as it was.

**Three states.** With no record and no exclude block, nothing is attached and detach says so. With a
record, it proceeds. With an exclude block but no record, it refuses: without the record it cannot
tell what the block hides from what is yours, so it prints each path in the block, marked on disk or
not, for you to remove by hand.

**Each recorded file is sorted before anything is removed.**

| Class | Meaning | What happens |
|---|---|---|
| adopted | you committed it (`git add -f`) | it is yours now; it stays, with its directory |
| already absent | you deleted it | nothing to do; it is named |
| changed | you edited it | detach refuses and removes nothing |
| edited workflow | you edited `.github/workflows/mutations.yml` | it is yours; it stays and is named, and detach goes on |
| to remove | untouched since attach | removed |

**When detach says a file changed**, the edit is yours and detach will not throw it away. Restore the
file if you did not mean to keep the change, or commit it if you did; a committed carrier is adopted
and stays. There is no `--force`.

**The guard entry is taken out of `.claude/settings.local.json`.** detach removes the one element attach
appended, and the file itself only when attach created it and nothing else is left in it; grants and
hooks you added stay. An entry you edited is refused as changed, one you deleted is named as already
absent, and a settings file you committed is left as it is. Run detach with a CLI at least as new as the
one that attached: an older detach refuses a `recordVersion` 2 record and removes nothing, so upgrade
the CLI (`npx mikoshi-construct@latest`) first.

**Files attach did not write stay.** `/implement` writes its run ledger to `.construct/runs.jsonl`, and
a settings file that holds more than the guard entry stays. detach names them, and once the exclude
block is gone they show in `git status` as untracked files, for you to keep or delete.

The remaining refusals, about the git index and the record, are listed with their exact output in the
[CLI reference](/cli#construct-detach), each with how to get an index detach can read.

## Limits

- **Any stack.** attach does not read the stack: a repository with something in it is attached
  whatever it is written in, and the harness command you name is the only stack-specific input.
  Nothing checks yet whether that harness covers the code: `doctor` does not read an attached
  repository
  ([decision 0034](https://github.com/E1i/mikoshi-construct/blob/main/architecture/decisions/0034-stack-detection-is-not-an-attach-gate.md)).
- **Claude Code only.** Cursor is refused.
- **No worktrees or submodules.** A `.git` that is a file is refused.
- **One attach at a time.** A second attach is refused; upgrade it or detach first.
