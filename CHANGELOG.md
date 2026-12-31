# mikoshi-construct

## 0.54.0

### Minor Changes

- [#2995](https://github.com/E1i/mikoshi-construct/pull/2995) [`be5f7a6`](https://github.com/E1i/mikoshi-construct/commit/be5f7a66ca2a3fd9831989767ec04b4a79eb6909) Thanks [@E1i](https://github.com/E1i)! - `construct-intake mcp` serves an MCP client over stdio with five tools: take a card, read its rules, run the check, hand in the evidence, ask a question. Each tool is a call the factory already had. It works in any repository that `init` or `attach` set up: the check is the harness command recorded there, and with none recorded the check is refused. The published `construct mcp` holds no port to a bus, so it refuses with exit `2` and names `construct-intake mcp`.

- [#3018](https://github.com/E1i/mikoshi-construct/pull/3018) [`cb7904c`](https://github.com/E1i/mikoshi-construct/commit/cb7904c34bdcf986b4d2dd2b1657d71cfdebbd8f) Thanks [@E1i](https://github.com/E1i)! - `construct init --mcp` and `construct attach --mcp` register the MCP server `construct-intake mcp`; without the flag nothing is written. `init` adds the server `construct` to `.mcp.json` for Claude Code and to `.cursor/mcp.json` for Cursor, and records the choice in `construct.json`. `attach` adds it to an untracked `.mcp.json`, and `detach` takes it out again. Your own servers stay, and a server you already named `construct` is never replaced. A file that is not strict JSON is left as it is, with the reason.

- [#3056](https://github.com/E1i/mikoshi-construct/pull/3056) [`97427b7`](https://github.com/E1i/mikoshi-construct/commit/97427b7dda2d0736ecbcf26504406c69e8e445a2) Thanks [@E1i](https://github.com/E1i)! - `construct client` keeps the client, provider and model of a checkout in `clients.json` of this machine and no longer in the repository, so two checkouts of one repository can run on different clients. It shows what is in force, where each value comes from and what is missing here, with the next step. `init` and `attach` take `--client <id>`. The `client` branch of `construct.json` is still read; `construct client --carry-over` copies it over once. `construct doctor` names the source of the client.

- [#3061](https://github.com/E1i/mikoshi-construct/pull/3061) [`f2aa548`](https://github.com/E1i/mikoshi-construct/commit/f2aa54889fc4b0df3cdba98f4e8fa729f4e2e1ff) Thanks [@E1i](https://github.com/E1i)! - cli: `construct-intake verify-client <id>` proves a client you described on this machine: it runs real sessions inside the fence and judges nine rows by the tree, the processes and the log of the proxy, never by what the client says. The factory now starts a described client that passed, and refuses one that was not verified, did not pass, or changed its version or description since, naming the command to run. It costs tokens of your own account and says so first.

- [#3055](https://github.com/E1i/mikoshi-construct/pull/3055) [`d9e5a4b`](https://github.com/E1i/mikoshi-construct/commit/d9e5a4bf8a51e836a2b3604d39a19b7c9d78d012) Thanks [@E1i](https://github.com/E1i)! - cli: the factory ends everything a session started, children in sessions of their own included, and its keep-alive on macOS hands HOME and CODEX_HOME to the clients it starts

### Patch Changes

- [#2992](https://github.com/E1i/mikoshi-construct/pull/2992) [`b4cc349`](https://github.com/E1i/mikoshi-construct/commit/b4cc349723382cb28e7bbfe41e6c81101837f9b3) Thanks [@E1i](https://github.com/E1i)! - CI also runs the tests of a module that reads a changed file as text, and always the architecture checks. When main is red, a pull request that fails only on the same tests gets no answer round, and one owner wait names the first red commit and its pull request.

- [#3049](https://github.com/E1i/mikoshi-construct/pull/3049) [`7f5b6aa`](https://github.com/E1i/mikoshi-construct/commit/7f5b6aa758697ffdf1e8028a76a750ba3e28e914) Thanks [@E1i](https://github.com/E1i)! - A client can join by a description instead of code: a JSON file in `construct.clients/`, named by the id of the client, read by one generic adapter that always runs inside our fence. No session starts on a described client yet: each start is refused as not verified on this machine. A lost connection the client calls retryable, and a client that prints nothing for 30 minutes, make the card wait and count no failure. `construct doctor` no longer names a client as unknown when a description of it stands beside `construct.json`.

- [#3003](https://github.com/E1i/mikoshi-construct/pull/3003) [`9672cbf`](https://github.com/E1i/mikoshi-construct/commit/9672cbf099ccb329e26b7876289b8653ef95afc6) Thanks [@E1i](https://github.com/E1i)! - The names a client puts into an environment come from its adapter. A session gets only the variables of the client it runs on, so a Codex session keeps `CODEX_HOME` and carries nothing of Claude, and a witness drops the variables of both. `owner:say`, `owner:answer`, `decisions:add` and `decisions:drop` now refuse inside a session of either client, so an agent running on Codex no longer passes as the owner.

- [#3045](https://github.com/E1i/mikoshi-construct/pull/3045) [`d3dc039`](https://github.com/E1i/mikoshi-construct/commit/d3dc03937e5b750e8c8b99d840bc2ecbc94347e5) Thanks [@E1i](https://github.com/E1i)! - The Codex adapter now runs launch, answer and review. A session that writes runs only inside our fence, resumes the thread its own log recorded and never starts anew in silence. A usage limit makes the card wait for the reset and counts no failure. The window, the ladder, narrowed tools and MCP off with a config that names a server stay refused by name. The home folder of Codex comes from `CODEX_HOME`, then from `clients.json` in the machine directory, then from its default.

- [#2970](https://github.com/E1i/mikoshi-construct/pull/2970) [`1c9917a`](https://github.com/E1i/mikoshi-construct/commit/1c9917ade92b69360f42a79148e18d02413a5348) Thanks [@E1i](https://github.com/E1i)! - A merged pack of surviving mutations closes the mutations it killed: CI judges each pack test on its own mutation, and the bus reads that verdict after the merge. A mutation that a merged pack left open raises an alarm and is not packed again by itself.

- [#3025](https://github.com/E1i/mikoshi-construct/pull/3025) [`73404f4`](https://github.com/E1i/mikoshi-construct/commit/73404f47d60c66329f9eceeb47da616f08938de5) Thanks [@E1i](https://github.com/E1i)! - The factory reaches the Claude client in one place, where clients are registered. The commands `intake`, `limit`, `mcp`, `task:start` and `task:close` and the launch node take it from there instead of importing the adapter, with no change in what they do. The ladder, the window and the release scripts still run on Claude.

- [#3011](https://github.com/E1i/mikoshi-construct/pull/3011) [`76a7bf8`](https://github.com/E1i/mikoshi-construct/commit/76a7bf8324ae2b37340171531418b84861d34763) Thanks [@E1i](https://github.com/E1i)! - A client with no write confinement of its own starts only inside the fence of the factory: launch, answer and review wrap it, and refuse it with `no_isolation` where the fence cannot stand, counting no failure. **Change of behaviour:** the answer node now reads the isolation of every client, Claude included, so a machine with no sandbox no longer answers; the task goes back to the queue. The fence opens localhost: whatever runs inside it can also reach any service running on this machine.

- [#3021](https://github.com/E1i/mikoshi-construct/pull/3021) [`9e28eca`](https://github.com/E1i/mikoshi-construct/commit/9e28ecabd18e9095231d9a2c5aa159375378e355) Thanks [@E1i](https://github.com/E1i)! - One table now says which model strength and effort each factory role asks for, and the client's adapter turns that into a model or refuses. With nothing configured, every role gets the model it got before. The `model` of the `client` record in `construct.json` now takes effect for every role: launch, answer, review, the ladder, its Ghosts and the window; for review, `CONSTRUCT_REVIEW_MODEL` and `reviewModel` of `limit.json` still come first. A recorded model the client does not offer, or an effort it cannot carry, is refused instead of silently dropped. The bus events of a session's start, continuation, heartbeat and review carry `asked_model` and `asked_effort`, with `client-default` when none was asked.

- [#3007](https://github.com/E1i/mikoshi-construct/pull/3007) [`4a5ef41`](https://github.com/E1i/mikoshi-construct/commit/4a5ef4165a4e764a9e83fddad1411aca1a7818d3) Thanks [@E1i](https://github.com/E1i)! - The heartbeats, the answer and launch nodes and `miko:exit` read what a session used through its client, and all find the transcript the same way, under `CLAUDE_CONFIG_DIR` when it is set, so a card session kept there is resumed instead of started again. A value the client did not report is recorded as not measured, with the reason, and no longer as zero or an empty list. The board and `construct cost` keep their own readers and are not changed.

- [#2991](https://github.com/E1i/mikoshi-construct/pull/2991) [`523651b`](https://github.com/E1i/mikoshi-construct/commit/523651b9dbae034d7c3b991f1b592b7fe29a03f4) Thanks [@E1i](https://github.com/E1i)! - The factory has a fence of its own for a client it does not trust: one neutral policy gives both the session settings of today and a macOS sandbox profile, and a starter holds the proxy, the time limit and the exit code. No session uses it yet. A witness whose tests were all skipped is no longer green.

- [#2990](https://github.com/E1i/mikoshi-construct/pull/2990) [`30059ea`](https://github.com/E1i/mikoshi-construct/commit/30059eac99dbf3bee804e2c0b1dbb746b6931b3f) Thanks [@E1i](https://github.com/E1i)! - A pack of surviving mutations carries its edits in a file beside its test, so CI also judges a mutation that came from a review and that its generator never makes. A mutation whose text left its file is closed as gone, and a merged pack without such a file no longer keeps its mutations out of later packs.

- [#2999](https://github.com/E1i/mikoshi-construct/pull/2999) [`1660819`](https://github.com/E1i/mikoshi-construct/commit/1660819d6426bc1c8ee95db7e98b8f11ef863144) Thanks [@E1i](https://github.com/E1i)! - The prompts of a probe launch, a review and the ladder no longer write the path of a role text themselves: they ask the client adapter with `roleText`, and a client that refuses one stops the start with its reason. Claude and Codex both name the same files of the repository, so the prompts keep their text.

- [#3046](https://github.com/E1i/mikoshi-construct/pull/3046) [`c9ee68b`](https://github.com/E1i/mikoshi-construct/commit/c9ee68bd79da92a0e5bbbdec4f9324645581cec8) Thanks [@E1i](https://github.com/E1i)! - A node that is about to ask the owner first looks for a standing decision that already answers the question. The test file of a mutation pack joins the adapter-contract suite with no owner wait when every file it mutates belongs to the bus module and the bus fake does not run it; when one part of that check does not hold, the question names the part.

- [#3071](https://github.com/E1i/mikoshi-construct/pull/3071) [`0b0e16b`](https://github.com/E1i/mikoshi-construct/commit/0b0e16ba824f0d587b5796f546462bda3d4c3d91) Thanks [@E1i](https://github.com/E1i)! - The window can run on Codex. `miko` starts each turn itself, inside our fence: a bus event that wakes the window, or a line typed in the terminal of the loop, starts the next turn, and the session is resumed until its context reaches the line. The logins of `gh` and `git` stay closed inside that fence. On Claude nothing changes: the same interactive session, commands and wake. `miko --tab` stays on Claude.

- [#2989](https://github.com/E1i/mikoshi-construct/pull/2989) [`25073d1`](https://github.com/E1i/mikoshi-construct/commit/25073d1a6babbdff2cf8e63ec3e54e38fd8bf5c3) Thanks [@E1i](https://github.com/E1i)! - The `client` record in `construct.json` now switches the client of the factory's sessions: launch, answer, review, the return of a card to its session and the heartbeat take the client the record of the repository checkout names for their role, and close and the bus tick look for the sessions of every client it names. No record still means Claude. An unknown client id, a record that cannot be read or a malformed `client` branch is refused with `client_refused` and starts no session.

- [#3090](https://github.com/E1i/mikoshi-construct/pull/3090) [`e70db63`](https://github.com/E1i/mikoshi-construct/commit/e70db6323b473245f54502bfad63fa1e0993db1d) Thanks [@E1i](https://github.com/E1i)! - The window keeps its laws on a client without hooks. `construct mcp` offers `bus_request`, `write_handoff` and `read_board` to a session the `miko` loop started, and a guest still sees the five tools it had. The loop asks for a handoff before it leaves a session at its context line, refuses a typed prompt addressed to the window of another repository, starts a new session when a role text changed, and records the usage of each turn. The fence of a window turn closes the instructions of the checkout and the logins of the user.

- [#3016](https://github.com/E1i/mikoshi-construct/pull/3016) [`32e11aa`](https://github.com/E1i/mikoshi-construct/commit/32e11aa7acc1e6ce247b93698f0cbdaa87de8bfc) Thanks [@E1i](https://github.com/E1i)! - The window commands and hooks (turn watch, compaction start and insurance, `miko:watch`, `bus:request`, `miko:exit`, `handoff:write`) take their client from the `client` record in `construct.json` for the role `window` instead of building Claude themselves. The window still runs on Claude: a record that names a client with no window is refused, and the refusal names the cure, `roles.window: claude`. A hook prints that line and ends with exit 0.

## 0.53.0

### Minor Changes

- [#2911](https://github.com/E1i/mikoshi-construct/pull/2911) [`224038c`](https://github.com/E1i/mikoshi-construct/commit/224038c4017f28f29c223aa8dde57e7732622e8a) Thanks [@E1i](https://github.com/E1i)! - Factory: a repository can list extra network hosts for its card sessions in `construct.hosts.json` at its root, `{"hosts": ["example.com"]}`. The factory reads the file only from main, never from a card's tree, the live board shows the hosts in force or why the file is unread, and a pull request that changes the file always stays with the owner.

- [#2926](https://github.com/E1i/mikoshi-construct/pull/2926) [`510462d`](https://github.com/E1i/mikoshi-construct/commit/510462df3edf3cabaf86b08d562474249f5c1d09) Thanks [@E1i](https://github.com/E1i)! - The last step of a daemon run reports its cost. Each object under `daemon` in `construct cost --json` gets `steps`: the seconds, tokens per model and dollars of each of its agents. `daemon-run.mjs report <run>` writes these rows to `cost.json` in the directory of the run and prints the sums of each verdict, and the workflow puts them under `cost` in its result. The dollars are an estimate at the list prices the provider's public price page showed on 2026-12-28. A model without a price gives `dollars: null` and is named. When `construct` is missing or fails, the result says why the cost was not read and the run stays done. `detach` removes `cost.json` together with its run.

- [#2907](https://github.com/E1i/mikoshi-construct/pull/2907) [`e7f69a1`](https://github.com/E1i/mikoshi-construct/commit/e7f69a13d833cbbd296342fd16797cda33f178f1) Thanks [@E1i](https://github.com/E1i)! - The success command of a daemon adapter may exit 3 for an object that was seen and needs a person: its verdict is `triage`, one agent reads the evidence and returns a line for whoever decides, and the workflow lists these objects under `triage`. An adapter may name that agent's model in `models.triage`. Every other exit but 0 and 1 stays `unobserved`. A second pass can start from the browser state of the first: `args.keepPreparation` keeps a profile per object, and `args.preparationOf` with that run's id works on the kept profile and removes it after the verdict. An object with no kept profile is prepared as usual and its `evidence.json` says `preparation: fresh`. A kept profile holds the login of the base profile and stays in the temporary directory, readable by its owner only, until a later pass uses it.

- [#2876](https://github.com/E1i/mikoshi-construct/pull/2876) [`7f11af7`](https://github.com/E1i/mikoshi-construct/commit/7f11af7b3888ca18a79e82c08d9dbabd463e3a83) Thanks [@E1i](https://github.com/E1i)! - cli: `construct-factory --mode ghost-protocol --scope merge` issues a shard for merges only. It needs the owner word `ghost-protocol <n>h merge`, and neither word opens the other's shard. Without `--scope` the shard stays `merge+decisions`, as before.

- [#2550](https://github.com/E1i/mikoshi-construct/pull/2550) [`a80c6ca`](https://github.com/E1i/mikoshi-construct/commit/a80c6ca62b1ae0bebf067999b4df684b147d1835) Thanks [@E1i](https://github.com/E1i)! - Factory: a question and its answer have one versioned contract. `scripts/core/question.ts` parses both records and names every reason it refuses one, and `contract/contours/question.schema.json` and `contract/contours/answer.schema.json` state the same shapes for a reader outside TypeScript. The kind of a question says whether the owner or the window decides it, and the answer is the number of an option: a comment never changes what was chosen. No node, command or board reads the contract yet.

- [#2566](https://github.com/E1i/mikoshi-construct/pull/2566) [`0c1f524`](https://github.com/E1i/mikoshi-construct/commit/0c1f5247aace154576125ebe9e52d23d13669742) Thanks [@E1i](https://github.com/E1i)! - Factory: the gate before a push makes mutations on the lines the card changed and runs them in memory, first on the card's witnesses and then on the whole test files, so the session sees a mutation no test kills before the review does. A survivor is named and does not hold the push. It uses what the budget of the card's size leaves after the tests; a mutation it did not reach is listed under `mutations unchecked: <N>` and is never counted as checked. What survives goes from the body of the pull request to the tail card of the review.

- [#2559](https://github.com/E1i/mikoshi-construct/pull/2559) [`ed4b0de`](https://github.com/E1i/mikoshi-construct/commit/ed4b0de472d3711915a1f1e5f98400426f71f13e) Thanks [@E1i](https://github.com/E1i)! - templates: a session of an M card stops at 300000 tokens of context instead of 150000.

- [#2596](https://github.com/E1i/mikoshi-construct/pull/2596) [`a0e5816`](https://github.com/E1i/mikoshi-construct/commit/a0e5816e61b9304c94225764f8e9d0fe22d923b4) Thanks [@E1i](https://github.com/E1i)! - The answer node reads its session's question as one JSON question record, the form the launch node already reads. Who decides follows from the record's kind and its paths, only a question of kind `outside-touches` is settled by widening, and a growth of the ratchet is refused by the rows the record names. A free line or a refused record stops the card with its raw text and every reason; nothing is guessed from words.

- [#2747](https://github.com/E1i/mikoshi-construct/pull/2747) [`78c331f`](https://github.com/E1i/mikoshi-construct/commit/78c331f489ce75812aa893fc6407468aac13c0df) Thanks [@E1i](https://github.com/E1i)! - `construct attach` asks whether the CI of the repository runs the mutations, `ci` or `off`, with `off` chosen first; `--mutations <ci|off>` and `--mutation-minutes <n>` answer it, and under `--yes` without the flag the answer is `off`. The answer is recorded as `mutations` in `.construct/attach.json`. For `ci` attach writes `.github/workflows/mutations.yml`, the one file it leaves visible to git, for a person to commit; a file of that name already there is left as it is. `construct detach` removes the workflow only while it is as written and git does not track it, and `construct attach --upgrade` renews it only while it is as written.

- [#2619](https://github.com/E1i/mikoshi-construct/pull/2619) [`9ebdae4`](https://github.com/E1i/mikoshi-construct/commit/9ebdae4c91d751bb5ce4be6116dce6c2680597ca) Thanks [@E1i](https://github.com/E1i)! - Factory: the board shows the question an owner wait carries. `pnpm board` and the page print its text, each option with its number, label, effect and the command that gives it, the recommended option with its reason, and who decides. `pnpm board --json` carries the stored question record in the added field `question`. A wait without a question is shown as before.

- [#2698](https://github.com/E1i/mikoshi-construct/pull/2698) [`f0bb70f`](https://github.com/E1i/mikoshi-construct/commit/f0bb70f778cd7d751bc0afa3dd961f07744b2cfa) Thanks [@E1i](https://github.com/E1i)! - The terminal of the live board wears the colours of the board and the Martian Mono font, which the board server serves itself. On macOS and Linux it opens a login shell, so your profile files are read, and unless `NO_COLOR` is set it gets `CLICOLOR=1` and `COLORTERM=truecolor`, each only where you have not set it.

- [#2927](https://github.com/E1i/mikoshi-construct/pull/2927) [`8f43ae6`](https://github.com/E1i/mikoshi-construct/commit/8f43ae628af05c495b4cd87000d519827dee1e2b) Thanks [@E1i](https://github.com/E1i)! - `construct cost` reads what the eddies hook writes, `.construct/eddies.jsonl` and `.construct/eddies.d/`, so a repository with no `.construct/runs.jsonl` sees its spend. The report shows the token total over the measured transcripts and each session past the spend warning at its latest line; `--json` carries them as `eddies`. The hook counts no output tokens, so these figures are never added to the run totals.

- [#2560](https://github.com/E1i/mikoshi-construct/pull/2560) [`89f3170`](https://github.com/E1i/mikoshi-construct/commit/89f317080e4526b3c18a08c2a35ec4b3a4da3980) Thanks [@E1i](https://github.com/E1i)! - Factory: every command the factory starts from `node_modules/.bin` goes through the one repair of a launcher the host kills with 137. The version rehearsal, the mutation matrix, the ladder's pnpm runner, the quality lock, the slot runner and the test wrapper now recreate the killed launcher and repeat the step once; an aborted run is not repeated, and of several wrappers around one launcher only the one that starts it repeats it. A test reads every start of a program in the factory scripts and is red when one neither goes through the repair nor stands in its table with a reason.

- [#2564](https://github.com/E1i/mikoshi-construct/pull/2564) [`4b691d5`](https://github.com/E1i/mikoshi-construct/commit/4b691d5d2f3e3cd4bcf396f25a8eea1c0a781720) Thanks [@E1i](https://github.com/E1i)! - Factory: every client role has one versioned contract. `scripts/policy/role-contract.ts` states for launch, answer, review, ladder, ghost and window the rights the session is started with, the records it accepts and returns, the question kinds it decides and the source files of its instruction, and `contract/contours/role.schema.json` states the same form for a reader outside TypeScript. `instructionShaOf` gives one hash of an instruction, so a changed one can be told from an unchanged one. No node, adapter or window reads the contract yet.

- [#2622](https://github.com/E1i/mikoshi-construct/pull/2622) [`5d58c8a`](https://github.com/E1i/mikoshi-construct/commit/5d58c8a12470659233f2893baae2a8648b1e8b4f) Thanks [@E1i](https://github.com/E1i)! - cli: every wait on the owner now carries a question with numbered options, a recommended one and the reason: owner merges, ratchet growth, dead ends, red release runs, bus repairs, intake choices, stopped cards and commands to run. `owner:answer Q<N> <option> [comment]` answers them, and words in place of the number are refused with the options printed. A wait with no question the contract accepts is not opened. The question of an owner merge offers no merge action: the owner merges on GitHub. The option that allows a ratchet growth records the rows and values asked as allowed for the card. `bus:request owner.wait` takes `--option "<label>: <effect>"` more than once and `--recommended <N>`; with none given it offers go on and do not go on. The waits on the review round limit and on a weaker witness stay as they were.

- [#2704](https://github.com/E1i/mikoshi-construct/pull/2704) [`53453a7`](https://github.com/E1i/mikoshi-construct/commit/53453a7aed0b78601e8f31ea6de574324bd0cce3) Thanks [@E1i](https://github.com/E1i)! - `construct init` turns the mutations on in the CI of a new project: it records `mutations` in `construct.json` as `{ "run": "ci", "minutes": 15 }` and writes `.github/workflows/mutations.yml`, which runs `construct-mutations` on each pull request and at night. No merge waits for it. `--mutations off` leaves the workflow out, and `--mutation-minutes <n>` changes the time of a pull request. A repository whose `construct.json` has no `mutations` stays off until the flag is given, and `construct sync` offers the workflow only to a repository that records `ci`.

- [#2554](https://github.com/E1i/mikoshi-construct/pull/2554) [`da9b5dd`](https://github.com/E1i/mikoshi-construct/commit/da9b5ddbd239d3b04825bd6cb800c958efbb3d42) Thanks [@E1i](https://github.com/E1i)! - Factory: a card session asks its questions as records, and the launch node reads them. The session writes each question into its shift report as a fenced `question` block with one JSON record of the question contract, in place of the `question:` and `window-question:` lines. The kind of the question and the risk of its paths say whether the owner or the window decides it, and the asked paths come from `paths`; the words of the question decide nothing. Only an `outside-touches` question is settled by widening its paths. A record the contract refuses, or an old question line, still stops the card, and its wait carries the raw text and every reason. A question may name a decision in force in the new optional field `decision`, `card.stopped` carries the records in `questions`, and `owner.wait.opened` carries its one record in `question`.

- [#2638](https://github.com/E1i/mikoshi-construct/pull/2638) [`f7d2783`](https://github.com/E1i/mikoshi-construct/commit/f7d2783d5966a1155afd311e56a32d62fc5f10f0) Thanks [@E1i](https://github.com/E1i)! - cli: no owner wait is answered by words any more. `owner:answer Q<N> <option> [comment]` is the one form: a wait stored without a question offers two options, one that closes it and hands it to the window with a board alarm and one that keeps it open, and neither allows, merges, widens or launches anything. A card moves by one exact action, `owner:answer '#<card>' launch|takeover|stop|drop [comment]`, where a drop needs its reason; a sentence, `stop: <reason>` among them, is refused with the list of actions. `owner:answer decide ['#<card>'] "<words>"` still records a decision and moves nothing. `bus:request owner.wait.close` takes `--answer <option>` from the window under a decisions shard and refuses words and `--from answer`: the kind of the question and its paths say who decides, and its text says nothing about that.

- [#2613](https://github.com/E1i/mikoshi-construct/pull/2613) [`2f089c9`](https://github.com/E1i/mikoshi-construct/commit/2f089c9106c524b3ff0a2045c973a6f5aafe61b4) Thanks [@E1i](https://github.com/E1i)! - `owner:answer Q<N> <option> [comment]` answers a wait that asks a question by the number of an option. An option may name an action (merge, review, answer, launch, widen, allow-downgrade, keep-open, window-takes), and the bus makes that move; a chosen `widen` adds every path of the question, files of the repository root included. Words in place of the number, or a number that is not there, are refused with the question and its options. The comment is kept with the answer and in the decision, and no code reads it. A session cannot offer `merge` or `allow-downgrade`. A wait with no question still takes words, and its widen now also takes a path of the card's stop that stands word for word in the answer.

- [#2636](https://github.com/E1i/mikoshi-construct/pull/2636) [`bfb1077`](https://github.com/E1i/mikoshi-construct/commit/bfb1077eaddf6487d0a3232ce838abe88bc81083) Thanks [@E1i](https://github.com/E1i)! - cli: a pull request past its review rounds asks the owner by options: accept it, one more round of fixes, cut the rest into a new card where the findings allow a cut, or close it. The question names the pull request and its head, and recommends an option by what the review found. `owner:answer Q<N> <option> [comment]` writes the same `allow-merge` or `continue-fixes` decision as before, for that head only: when the head has moved, the answer is refused, the new head is named and no decision is written. A cut that was lost or needs a decision asks by options too. The first word of an answer no longer decides past the round limit: words on an older wait with no question are refused with the two `pnpm decisions:add` commands to run instead, and words said to a card with no open wait are kept as a decision and open nothing.

- [#2709](https://github.com/E1i/mikoshi-construct/pull/2709) [`afd9e12`](https://github.com/E1i/mikoshi-construct/commit/afd9e12a42a5747a37f6fe799766ef53e275f41a) Thanks [@E1i](https://github.com/E1i)! - Factory: the dialog of a card that has not ended carries a drop control with a required reason. It names the open cards that depend on the card and shows the answer of the bus. It writes the same owner word and `owner.drop` request as `construct-answer '#<card>' drop "<reason>"`, through `POST /drop` of the live board, behind the same checks as `/shell`. The factory's keep-alive now starts the board from its own root, `scripts/cli/board-server-root.ts`, which holds the way to the bus. A server started by hand with `construct board` answers `501` and writes nothing.

- [#2557](https://github.com/E1i/mikoshi-construct/pull/2557) [`7e609fc`](https://github.com/E1i/mikoshi-construct/commit/7e609fcd05739d4b3c8e38a4a8dd013f8c3a1cdb) Thanks [@E1i](https://github.com/E1i)! - Factory: the factory build and the `pnpm pack` of the consumer smoke repair a launcher the host kills with 137. A package script that is itself one pnpm command is followed to the launcher it ends in, and `pnpm pack` is followed through `prepack`. The launcher is recreated with the same content and the step is repeated once. When it ends with 137 again, the error names the launcher file, whether it was recreated, and the command that checks it.

- [#2556](https://github.com/E1i/mikoshi-construct/pull/2556) [`75e2be1`](https://github.com/E1i/mikoshi-construct/commit/75e2be1586a01e46a75e98a2b71e3ff131c4510b) Thanks [@E1i](https://github.com/E1i)! - Factory: the gate before a push runs `pnpm contract:bump` after lint and before the tests, so a contract change without its changeset or its section version is red in the session and not first in CI. A red prints what the command said. When the tree reaches no release tag, or the tag carries no surface record this build can read, the step prints `contract:bump unchecked: <why>, CI judges` and the gate goes on: `contract:bump --recorded-base` exits 3 there. The CI job stays as it was.

- [#2880](https://github.com/E1i/mikoshi-construct/pull/2880) [`01fa7d2`](https://github.com/E1i/mikoshi-construct/commit/01fa7d24b4e21d2426470eed2a77f46502fb1d05) Thanks [@E1i](https://github.com/E1i)! - A daemon adapter may name the model of each role in an optional `models` object: `command` for the steps that run one command, `object` for the agent of an object. The workflow takes the model from the adapter, then from `args.models`, and passes none when neither names one, so an adapter without `models` runs as before. The agent of an object now asks the browser lab for a digest and opens a raw output file only when the digest does not answer. `evidence.json` names `network.json` under `network` when the lab wrote it.

- [#2551](https://github.com/E1i/mikoshi-construct/pull/2551) [`71ce2e0`](https://github.com/E1i/mikoshi-construct/commit/71ce2e0fa832452c740444e52df4c20fa1342ee7) Thanks [@E1i](https://github.com/E1i)! - templates: the intake skill declares every choice of a draft and asks all its open points at once.

- [#2917](https://github.com/E1i/mikoshi-construct/pull/2917) [`f5d18f3`](https://github.com/E1i/mikoshi-construct/commit/f5d18f34c9abe7dd98d7844bb7e6adce8a887869) Thanks [@E1i](https://github.com/E1i)! - The `browser-lab` skill now names `hands --digest <selector>`, the network journal that `--evidence` keeps, and `--test-data`. The `daemon` skill tells the session to pass `models` for the `command` and `object` roles, which an adapter's own `models` overrides role by role, and shows the `network` field of an evidence line.

- [#2869](https://github.com/E1i/mikoshi-construct/pull/2869) [`4e42177`](https://github.com/E1i/mikoshi-construct/commit/4e421777806e5d2262f5bc236daca635573bcf94) Thanks [@E1i](https://github.com/E1i)! - Browser lab: `hands --digest <selector>` saves the raw output in the evidence directory and prints a short digest in its place: the node count and value of each selector, the console lines with a count of repeats, the dialogs, and the requests to the host of the opened page. With `--evidence` the lab also keeps a network journal that survives a navigation, and `hands close` writes it to `network.json`. The journal holds no headers and no cookies, and each value in a query or a body is replaced by its length unless `--test-data <text>` names it.

- [#2873](https://github.com/E1i/mikoshi-construct/pull/2873) [`fa91e1a`](https://github.com/E1i/mikoshi-construct/commit/fa91e1a94b40ef1ab9000cfe832c18793a2ab9f5) Thanks [@E1i](https://github.com/E1i)! - templates: step 4 of the implement skill records a ladder run with one command, `construct-intake run-record -`, and no longer appends to the run ledger by hand. The command keeps the record in the ledger file where no bus is wired and on the bus where one is.

- [#2549](https://github.com/E1i/mikoshi-construct/pull/2549) [`0230646`](https://github.com/E1i/mikoshi-construct/commit/0230646f01f499a7aadabfdb8fb3a030e7845bb9) Thanks [@E1i](https://github.com/E1i)! - Factory: the gate before a push never trims the repository-wide seals. `SEAL_TESTS` names 30 test files, and every card gate and the window gate run each of them for every card size and gate width. The time budget by size, the sandbox list and the slow list drop none of them. Their seconds are not charged to the budget, and the budget line prints them beside it.

- [#2634](https://github.com/E1i/mikoshi-construct/pull/2634) [`e74103e`](https://github.com/E1i/mikoshi-construct/commit/e74103e2fc4e66f8f94dbeb40e91fbe97f68ef51) Thanks [@E1i](https://github.com/E1i)! - The `window-recipes` skill that `init` writes names `construct-answer Q<N> <option>` in its rows for a question that does not close and for a conflict: every wait is answered by the owner with the number of an option. A question the window may decide is closed there by option too, with `miko request owner.wait.close --id Q<N> --answer <option>` under a decisions shard; the close with the owner's word is gone.

- [#2629](https://github.com/E1i/mikoshi-construct/pull/2629) [`e0c03c2`](https://github.com/E1i/mikoshi-construct/commit/e0c03c26854b78a38e3dc6cfd541036d5542de4c) Thanks [@E1i](https://github.com/E1i)! - When a new body of an admitted card weakens a witness, intake asks the owner one question for each weakened witness, with the old and the new witness in it and two options: allow the weaker one, or keep the old one. Each question is a wait of its own, `W<event>` when one witness is asked and `W<event>.<n>` when several are, and the answer is the number of an option. Consent is no longer read from the words of an answer: a comment beside the option changes nothing. A wait opened before this change carries no question, so its answer allows nothing, and the next `construct intake --admit` or `--amend` asks again with options.

### Patch Changes

- [#2692](https://github.com/E1i/mikoshi-construct/pull/2692) [`7def04e`](https://github.com/E1i/mikoshi-construct/commit/7def04e38e9e836c785e49eaffb9d1e9088b16ef) Thanks [@E1i](https://github.com/E1i)! - Factory: code that runs from a linked git worktree, such as the tree of a card, no longer changes the schema of a live bus. It opens the bus as it is and names the missing tables and columns in one line on stderr; the bus of main adds them once the card has merged. The main checkout and an installed package upgrade their bus as before.

- [#2648](https://github.com/E1i/mikoshi-construct/pull/2648) [`1d6365c`](https://github.com/E1i/mikoshi-construct/commit/1d6365c2a3cce421b068e1d25d8848f8a3695770) Thanks [@E1i](https://github.com/E1i)! - Factory: a card whose session has a recorded end stops counting as live at once. Until now its last heartbeat kept it live for 20 more minutes, so a pull request that waits for the owner went on holding the start of the cards that overlap it. A session that went silent with no recorded end still counts as live for the full 20 minutes, and the end of one session does not put out another session of the same card.

- [#2682](https://github.com/E1i/mikoshi-construct/pull/2682) [`54b5f2d`](https://github.com/E1i/mikoshi-construct/commit/54b5f2d45de276c39d6aceaf70cea13e1cfb066a) Thanks [@E1i](https://github.com/E1i)! - Board: the state of BOARD_SERVER is read by the open page. While the server answers the page shows it LOADED, when it stops answering SLEEPING, and a page opened from disk says NOT READ. Before, the board looked for it among the skills of the window and always showed it SLEEPING. The chip that says no daemon is loaded follows the same reading, and a process shows no mutation line.

- [#2715](https://github.com/E1i/mikoshi-construct/pull/2715) [`a3fde86`](https://github.com/E1i/mikoshi-construct/commit/a3fde86b53c476dddf6f6ec7214014d84b37b759) Thanks [@E1i](https://github.com/E1i)! - Factory: an owner decision lives as long as its card or its release. When every card it is bound to has ended, the plan of its release is closed, or its term has passed, the bus writes `decision.expired` with the reason and deletes the row on its next tick; a superseding decision deletes the rows it supersedes. The archive of decisions is no longer written or read: rows an earlier version archived leave once, when the bus is opened, and a number already given is never given again. `pnpm decisions:add --release <plan id>` binds a decision to an open release. A decision with no card, release or term is refused, with the ready command, unless `--standing` marks it as a standing rule; `construct-answer decide` follows the same rule, and an answer to a wait that names no card closes the wait and records no decision. `owner-decisions.md` holds exactly the rows in force, its numbers only have to rise, and a rebuild it refuses is named in the log. `task:close --shared-by` takes a decision in force.

- [#2695](https://github.com/E1i/mikoshi-construct/pull/2695) [`682c9cc`](https://github.com/E1i/mikoshi-construct/commit/682c9cc450c3fb956847907312857c7a58156453) Thanks [@E1i](https://github.com/E1i)! - Internal: the ratchet counts a file of the domain that imports the disk. A file under `scripts/policy/`, `src/card/`, `src/model/` or `src/presets/` that imports `node:fs`, `fs`, `node:fs/promises` or `fs/promises` owes `debt:fs`. The count is zero, so the first such import is refused and named by its file.

- [#2574](https://github.com/E1i/mikoshi-construct/pull/2574) [`71e47bf`](https://github.com/E1i/mikoshi-construct/commit/71e47bf2cdaff64e008eadf8da2b530e408f9533) Thanks [@E1i](https://github.com/E1i)! - Factory: a file outside the touches of a card that nothing reserves to the owner is a note of the review and takes no round of changes. The review node widens the card to it, as the launch and answer nodes do, so the merge does not stop on it. A path reserved to the owner, an R1 path and a registered derived file still make the verdict changes.

- [#2600](https://github.com/E1i/mikoshi-construct/pull/2600) [`ba9b33e`](https://github.com/E1i/mikoshi-construct/commit/ba9b33ef513db58969edf1b214e57ae2faf6f5d6) Thanks [@E1i](https://github.com/E1i)! - Factory: the `ghost.line` of a task names the role contract its Ghost session was started with: `role`, `role_version` and `instruction_sha`, or `instruction_unread` with the reason when the instruction could not be read. The stamp is taken before the session starts and is the one the session beats under. A task that started no session writes null in `role`, `role_version` and `instruction_sha`.

- [#2728](https://github.com/E1i/mikoshi-construct/pull/2728) [`342c4a1`](https://github.com/E1i/mikoshi-construct/commit/342c4a1301ac172956a709c507ea863735651201) Thanks [@E1i](https://github.com/E1i)! - A test that judges the whole repository now runs before every push, found from its own text instead of a list, and the tests that start the CLI run in a card session.

- [#2703](https://github.com/E1i/mikoshi-construct/pull/2703) [`d83db90`](https://github.com/E1i/mikoshi-construct/commit/d83db903b21888095c796c50df8e9e0ca0b4d61b) Thanks [@E1i](https://github.com/E1i)! - Factory: a node heartbeat now means that the node completes its passes. Each beat carries the time of the last completed pass, and a pass of the launch node includes the stops the owner asked for. When a node keeps beating but has completed no pass for longer than one minute, the supervisor raises one alarm and restarts it. One long pass is not judged, and a beat without the new field is judged by its age alone, as before.

- [#2746](https://github.com/E1i/mikoshi-construct/pull/2746) [`f0a5454`](https://github.com/E1i/mikoshi-construct/commit/f0a545409770756b69e5fa4ddd7792d5b5c8b473) Thanks [@E1i](https://github.com/E1i)! - A test that judges the repository now runs before a push only when the change meets the paths it reads, and it counts against the time budget of the card.

- [#2696](https://github.com/E1i/mikoshi-construct/pull/2696) [`6db6e91`](https://github.com/E1i/mikoshi-construct/commit/6db6e912083ce9bdcac3581da67973026e261323) Thanks [@E1i](https://github.com/E1i)! - Factory: `construct-factory --mode ghost-protocol` reuses an allow-live decision that is already in force. It no longer tries to write a second one and prints no refusal; one line names the decisions it reuses, such as `allow-live already in force: D-1, D-3`. A queue with no decision in force still gets one that ends with the shard.

- [#2672](https://github.com/E1i/mikoshi-construct/pull/2672) [`93a42bc`](https://github.com/E1i/mikoshi-construct/commit/93a42bc4e18ff7342a1bd576ef6bbe1726252531) Thanks [@E1i](https://github.com/E1i)! - Factory: a board build that takes long no longer wakes the window as a stale board. The board timer now also records when a build starts, and the watch stays silent while that build has run for 2 minutes at most. Past that it wakes and says when the build began and for how long it has not ended. A build that fails again and again keeps the time of the first start, so it still wakes the window. A timer that goes silent between builds wakes it after 3 ticks, as before.

- [#2674](https://github.com/E1i/mikoshi-construct/pull/2674) [`2494f0e`](https://github.com/E1i/mikoshi-construct/commit/2494f0e9a185153bd74d2a6576fc8547dba7ec87) Thanks [@E1i](https://github.com/E1i)! - Factory: a module of the factory graph may use only the modules it uses. The table in `scripts/contract/factory/modules.ts` names them for each module, 236 permissions in place of 437, and the layers stay the outer bound. A new dependency between modules now adds a name to that table, and a permission no import uses fails the check with its module and its name.

- [#2662](https://github.com/E1i/mikoshi-construct/pull/2662) [`f97185f`](https://github.com/E1i/mikoshi-construct/commit/f97185fd4979779264551b5c062300dc490bc383) Thanks [@E1i](https://github.com/E1i)! - Factory: a mutated file that no test imports directly is now judged by the tests of the nearest module that loads it, found one step of imports at a time. Until now its mutations were left unchecked with the reason that no test loads the file. A file with direct tests keeps exactly those, and a file no test reaches keeps the reason. A run now takes the conditions and the calls first, then the numbers and the booleans, then the regular expressions.

- [#2618](https://github.com/E1i/mikoshi-construct/pull/2618) [`a90b903`](https://github.com/E1i/mikoshi-construct/commit/a90b90344d9132b90e2cf426798f3932dddc3554) Thanks [@E1i](https://github.com/E1i)! - Factory: an open pull request whose card waits for the owner, on a question or on a merge, no longer holds the start of the cards that overlap it. Its files and its lane are free while the wait is open and no session of the card is live, and the hold is back once the answer is recorded. The `lane.held` reason and the board name that pull request and the wait.

- [#2592](https://github.com/E1i/mikoshi-construct/pull/2592) [`a261956`](https://github.com/E1i/mikoshi-construct/commit/a2619562f7ac4d2db33c04da7fffe02b1fa64ba0) Thanks [@E1i](https://github.com/E1i)! - Factory: a program that has no port of its own is started through one port, `scripts/ports/child-process.ts`. It runs a program to its end, runs it in the terminal of the caller, or starts it and goes on, and a program that cannot be started is an answer and not a thrown error. The contract commands are the first to use it; their arguments, exit codes and lines do not change.

- [#2658](https://github.com/E1i/mikoshi-construct/pull/2658) [`939a0ae`](https://github.com/E1i/mikoshi-construct/commit/939a0aef7ba7bf555c4d261194bdc9790108494c) Thanks [@E1i](https://github.com/E1i)! - Factory: a quality run counts as alive only when its process number and its start time both match, and a run with workers fixed by the machine also removes the session files of ended runs.

- [#2616](https://github.com/E1i/mikoshi-construct/pull/2616) [`8eff8b5`](https://github.com/E1i/mikoshi-construct/commit/8eff8b5b1fcdcbca43feb72b0e19a045732a4407) Thanks [@E1i](https://github.com/E1i)! - Factory: a rebuild of the bus projections no longer brings ended cards back. The archive now says which cards have ended, so an archived card does not return to the queue, a decision on it does not return to force, and a wait closed before the card was archived, or before the card of its pull request was dropped, does not open again. A bus that an earlier rebuild damaged repairs itself: the first start of this version rebuilds the projections once, later starts do not, and no command is run by hand.

- [#2568](https://github.com/E1i/mikoshi-construct/pull/2568) [`be0d137`](https://github.com/E1i/mikoshi-construct/commit/be0d13782ff3c4c0cb9112a1ba07b2a703275356) Thanks [@E1i](https://github.com/E1i)! - launch: when the handoff of a session is refused, the next session gets the text the session wrote whole; the bus fills only the fields that are missing or refused.

- [#2587](https://github.com/E1i/mikoshi-construct/pull/2587) [`82e57ef`](https://github.com/E1i/mikoshi-construct/commit/82e57ef3563f5f1c79981ed5f9224cf0eced35d0) Thanks [@E1i](https://github.com/E1i)! - Factory: the verdict file of a review by the bus has a schema, `contract/contours/bus-review.schema.json`, and the contract of the review role names it. The review node checks the file with that schema and names the field that does not fit, and the prompt line that asks for the file is built from the same schema.

- [#2602](https://github.com/E1i/mikoshi-construct/pull/2602) [`bd2c7bd`](https://github.com/E1i/mikoshi-construct/commit/bd2c7bd977c6c6d9b3bb30ba1acce37b34bb016b) Thanks [@E1i](https://github.com/E1i)! - Factory: the bus reads a question of a session by the contract of the role that asks it. A question whose kind the role decides itself is refused, and the reason names the kind and the role; a question about a path of risk R1 stays the owner's. No session role decides a kind today, so no question is refused yet. A test holds that every question kind is decided by the owner or by exactly one role.

- [#2676](https://github.com/E1i/mikoshi-construct/pull/2676) [`e9f0120`](https://github.com/E1i/mikoshi-construct/commit/e9f0120cc6d7fc7062de9c768ffa11239df81f76) Thanks [@E1i](https://github.com/E1i)! - Factory: `scripts/policy/role-contract.ts` opens no file. `roleStampOf` and `startedSubagentStampOf` count a stamp from the texts of the reader the caller gives; `scripts/ports/repository-text.ts` holds that reader, for any root and for the root of the factory. The stamps do not change.

- [#2594](https://github.com/E1i/mikoshi-construct/pull/2594) [`d2dc891`](https://github.com/E1i/mikoshi-construct/commit/d2dc891ed9b642961ca97103b43ddc507b8278b9) Thanks [@E1i](https://github.com/E1i)! - Factory: `session.heartbeat` names the role that ran: `role`, `role_version` and `instruction_sha`, or `instruction_unread` with the reason. A card session carries the stamp it was started with in `CONSTRUCT_ROLE_STAMP`, and an answer or a review session has one stamp, taken when it starts and written into its first record, every beat of the bus and, for an answer, every beat of its own hook, so a session that falls before it writes its own event is still known by the version of its role. A beat from an environment with no stamp, and every beat written before this change, carries none of the four keys.

- [#2569](https://github.com/E1i/mikoshi-construct/pull/2569) [`6b6e549`](https://github.com/E1i/mikoshi-construct/commit/6b6e54977c19ca42c6e175309817c0ce3e9cda41) Thanks [@E1i](https://github.com/E1i)! - launch: a session opens first the code it changes, and its handoff carries an edit map; the next session opens only the places the map names. A session that edited no code hands over no handoff without the map.

- [#2589](https://github.com/E1i/mikoshi-construct/pull/2589) [`83f59d9`](https://github.com/E1i/mikoshi-construct/commit/83f59d97f29582c82d509bf989eb3f773cdbde66) Thanks [@E1i](https://github.com/E1i)! - Factory: `card.started`, `card.continued`, `card.answered` and `review.recorded` name the role that ran: `role`, `role_version` and `instruction_sha`, the hash of the files its instruction is built from. When a file of the instruction cannot be read, the event carries `instruction_unread` with the reason in place of the hash, and the session starts all the same. Events written before this change carry none of the four keys, and a reader takes them as unknown.

- [#2677](https://github.com/E1i/mikoshi-construct/pull/2677) [`e2e5850`](https://github.com/E1i/mikoshi-construct/commit/e2e58504e408ae3e7ce5dfb6d0e9a846f540c466) Thanks [@E1i](https://github.com/E1i)! - Factory: the rule that reads the question of a session opens no file. `scripts/policy/session-question.ts` imports no `node:fs`: `readSessionQuestion` takes the real spelling of a path and the text of a file of the card tree as two functions, and `scripts/ports/worktree.ts` holds both as `realSpelling` and `treeText`. The answer node and the launch node pass them. Which question is refused, with which words, and how a path written through a link is spelled are the same.

- [#2584](https://github.com/E1i/mikoshi-construct/pull/2584) [`bd0441e`](https://github.com/E1i/mikoshi-construct/commit/bd0441eb1df7747679a378f2ee689d0415a73607) Thanks [@E1i](https://github.com/E1i)! - Factory: every session starts with the rights its role contract states. Launch, the resumed launch, answer, review, the ladder, the Ghost and the consumer smoke build their policy with `policyOf`, and no other file states the rights of a role. The command line of every role stays the same.

- [#2610](https://github.com/E1i/mikoshi-construct/pull/2610) [`00cda42`](https://github.com/E1i/mikoshi-construct/commit/00cda423be36ab7fa9aafe95c59a8d1eb2a4967c) Thanks [@E1i](https://github.com/E1i)! - Factory: the merge rule `unsandboxed_command` sees a program started through `scripts/ports/child-process.ts`. A new start through the port goes to the owner, and the refusal names the file and the line. Starts that replace direct `node:child_process` calls removed from the same file are covered one for one and are not new commands.

- [#2656](https://github.com/E1i/mikoshi-construct/pull/2656) [`becc07d`](https://github.com/E1i/mikoshi-construct/commit/becc07dc52bdaf0e888f531c4a585c8994a9086c) Thanks [@E1i](https://github.com/E1i)! - Factory: a stopped card can be continued at once. A merge of main that the bus began in a round of the card and left unfinished no longer stops the next launch with `held_tree_changed`: the files that merge brought are recognised by their content, a foreign edit beside them still stops the card, and the continued session is told to conclude the merge. A card whose latest turn is a `fault` stop, with no session of it live after that stop and no task leased, is taken over by the window without the 30 minutes.

- [#2597](https://github.com/E1i/mikoshi-construct/pull/2597) [`9e9d6f5`](https://github.com/E1i/mikoshi-construct/commit/9e9d6f573b774e33cff6fa88772efbc9d9d263c4) Thanks [@E1i](https://github.com/E1i)! - Factory: each agent of `.claude/agents` has a versioned contract, `SUBAGENT_CONTRACTS` in `scripts/policy/role-contract.ts`, apart from the roles of the client, and `contract/contours/role.schema.json` accepts its rights (`role/1.1`). `window.subagent` names that contract: a start and an end carry `role_version`, and a start also carries `instruction_sha`, the hash of the agent file when the start is recorded, or `instruction_unread` with the reason when the file could not be read. A subagent with no contract is recorded by its name only.

- [#2595](https://github.com/E1i/mikoshi-construct/pull/2595) [`8a5609c`](https://github.com/E1i/mikoshi-construct/commit/8a5609cf96839678c41161a049f264f295d7337e) Thanks [@E1i](https://github.com/E1i)! - The bus keeps a surviving mutation as a record of its own: it opens when a mutation survives, closes when the mutation is killed or gone, and opens again when it comes back. The record outlives its card.

- [#2583](https://github.com/E1i/mikoshi-construct/pull/2583) [`546dceb`](https://github.com/E1i/mikoshi-construct/commit/546dcebae46a3410a6d34aaebf698d9b4d7aaf56) Thanks [@E1i](https://github.com/E1i)! - ports: before a launch, review or answer session starts, the bus gives the tree fresh copies of its launchers in `node_modules/.bin` and proves that vitest, tsc and eslint start; a tree it cannot repair starts no session.

- [#2573](https://github.com/E1i/mikoshi-construct/pull/2573) [`83109df`](https://github.com/E1i/mikoshi-construct/commit/83109df29630f35a4c2eb5161b5cfde40bc06e22) Thanks [@E1i](https://github.com/E1i)! - ports: a card tree holds its own copies of its native files, and the bus proves that each one loads before a launch, review or answer session starts; a tree it cannot repair starts no session and is retried without a question to the owner.

- [#2593](https://github.com/E1i/mikoshi-construct/pull/2593) [`54675c2`](https://github.com/E1i/mikoshi-construct/commit/54675c2bb097e435dc577d30ec2556726a0a220e) Thanks [@E1i](https://github.com/E1i)! - Factory: `window.heartbeat` names the role contract its window was started with: `role`, `role_version` and `instruction_sha`, or `instruction_unread` with the reason when the instruction could not be read. The loop takes the stamp before it starts the window, so an instruction changed later does not change the beats of a live window. A window started without the loop beats without these keys.

- [#2654](https://github.com/E1i/mikoshi-construct/pull/2654) [`81b7f32`](https://github.com/E1i/mikoshi-construct/commit/81b7f32f910c1e384ab581ffc4d4089cc02a49e1) Thanks [@E1i](https://github.com/E1i)! - Factory: an owner wait stores only the command its event asked for, and the answer command is built when the wait is shown, so a change of its words changes no stored row. A divergence on tables the review node does not read raises one alarm for each cause, a table and the kind of its difference, with the number of rows and the first of them, instead of one alarm for each row. The first reduce after the update builds the projections again.

- [#2798](https://github.com/E1i/mikoshi-construct/pull/2798) [`7332da6`](https://github.com/E1i/mikoshi-construct/commit/7332da668c4fa92a7846b985332c1851402d3bc4) Thanks [@E1i](https://github.com/E1i)! - Factory: an answer task whose cause is older than the push that already answered it is superseded before a session opens. The cause is the stop of the task, dated by its first setting when the same question was set again, or the head its changes verdict judges, compared with the last `card.answered` that carries a new head by event id. No owner wait is opened and no failure is counted; the denial `answered_cause` names the cause, the push and its head. An amend of the card or a decision of the owner on it after that push still starts the session.

- [#2647](https://github.com/E1i/mikoshi-construct/pull/2647) [`fb316ae`](https://github.com/E1i/mikoshi-construct/commit/fb316aeb358a71bb45a4c8ced5645501c28ee62b) Thanks [@E1i](https://github.com/E1i)! - Factory: the merge rule `unsandboxed_command` no longer takes an edited line for a new start. A start through `scripts/ports/child-process.ts` is the same start when its file, method, program and arguments are the same, so an edit of its environment or another option does not send the merge to the owner. The program and the arguments are read over all lines of the call, so a change below the opening line now goes to the owner too.

- [#2655](https://github.com/E1i/mikoshi-construct/pull/2655) [`0e6e1c4`](https://github.com/E1i/mikoshi-construct/commit/0e6e1c492071e39bf17f17d85a68215088ada422) Thanks [@E1i](https://github.com/E1i)! - Factory: a pull request that waits only for the owner's merge is updated only when it conflicts with main, so a merge to main no longer costs it a new head, a CI run and a review. A window shard issued after the bus was refused its merge makes it due for an update as before.

- [#2657](https://github.com/E1i/mikoshi-construct/pull/2657) [`ba91153`](https://github.com/E1i/mikoshi-construct/commit/ba911538cc7d028047091d3788734c105910c48d) Thanks [@E1i](https://github.com/E1i)! - Factory: a mutation the CI run of a pull request had no time or no test to judge is now a record on the bus, in the state unchecked and with its reason. Until now the artifact carried only the number of them, so nobody came back to them. A later run turns the record into a survivor, a killed or a gone one, and the result of an older run never undoes a newer one. Unchecked records are read apart from the survivors and enter no pack of them. An artifact made before this change is still read.

- [#2699](https://github.com/E1i/mikoshi-construct/pull/2699) [`5a2cc4a`](https://github.com/E1i/mikoshi-construct/commit/5a2cc4a06548c27b7c46386927d9d03ba0921312) Thanks [@E1i](https://github.com/E1i)! - A CI job that did not finish by itself opens no answer round. When a check is cancelled while its run still goes on, the update node of the factory waits for the end of the run and asks for the one re-run then, and other pull requests get their updates meanwhile. `ci.rerun` of the window also takes a job that is queued or in progress for more than 30 minutes: it cancels its run and runs it again, once, even when GitHub calls the run completed.

- [#2609](https://github.com/E1i/mikoshi-construct/pull/2609) [`77bbc75`](https://github.com/E1i/mikoshi-construct/commit/77bbc75b54c908f0190e4a36cd8699cbfa724e7d) Thanks [@E1i](https://github.com/E1i)! - Factory: the executor of the answer node, its worker and its duties are given a repository instead of a database connection. `AnswerRounds` in `scripts/core/repositories/answer-repository.ts` names the reads and writes of an answer round, among them one method that commits what a duty writes together with the end of its task; `answer-root.ts` binds it once and is the only file of the node that reads the environment. `scripts/ports/card-tree.ts` takes the reading of the recorded tree as a bound function. The rows `debt:db:scripts/nodes/answer` and `debt:env:scripts/nodes/answer` leave `contract/ratchet.json`, and `debt:db:scripts/ports` falls to 2. The sessions, their environment and prompts, the published answers, the waits, the events and their dedupe keys are the same.

- [#2620](https://github.com/E1i/mikoshi-construct/pull/2620) [`6112563`](https://github.com/E1i/mikoshi-construct/commit/61125630fc39a76e21ef8814dfc0ea1b7de85be5) Thanks [@E1i](https://github.com/E1i)! - Factory: the executor of the answer node is split by duty. The tree of a card with its generated twins, and the stop an amend lifts, each have a file of their own beside `scripts/nodes/answer/answer-executor.ts`, which keeps the round of the session and the lines of a stop. Nothing changes in the rounds, the stops, the events or what is pushed.

- [#2603](https://github.com/E1i/mikoshi-construct/pull/2603) [`9eb007a`](https://github.com/E1i/mikoshi-construct/commit/9eb007aa6dee90ba6f69f0ed17636b1a3ed6a0af) Thanks [@E1i](https://github.com/E1i)! - Internal: the readings that find a question to answer are given a repository instead of a database connection. `AnswerRepository` in `scripts/core/repositories/answer-repository.ts` names what the candidates, the source of an answer and its duties ask of the bus, and it owns the one SQL statement `answer-candidates.ts` ran itself; the composition, the node and the other callers bind it where they hold the connection. None of the three files imports `node:sqlite`, so `debt:db:scripts/nodes/answer` in `contract/ratchet.json` falls from 9 to 6. The candidates and their order, the waits, the events and the dedupe keys are the same.

- [#2788](https://github.com/E1i/mikoshi-construct/pull/2788) [`8592826`](https://github.com/E1i/mikoshi-construct/commit/8592826e9aa587081c38dc441da59ba5a9f2909e) Thanks [@E1i](https://github.com/E1i)! - answer: the contract, the round timer, the finding proofs, the prompts, the publication, the tree scope, the thresholds and the real tools of an answer each have a file of their own beside `answerer.ts`, which keeps the round itself; the instruction hash of the answer role follows its prompts to their new files, and what an answer is told, runs and returns stays the same.

- [#2689](https://github.com/E1i/mikoshi-construct/pull/2689) [`ff88430`](https://github.com/E1i/mikoshi-construct/commit/ff88430c11aef77afd6b552e52a93a40ce2c6369) Thanks [@E1i](https://github.com/E1i)! - Board: the Backlog table can be sorted by any column, searched by number, slug or contour, and narrowed to one contour. The column contour names the module that owns most of the files of the card; the milestone stays in the card window. A column that reads the same for all shown cards moves into a line under the table, and the view survives updates and reloads.

- [#2769](https://github.com/E1i/mikoshi-construct/pull/2769) [`5b45b30`](https://github.com/E1i/mikoshi-construct/commit/5b45b30ddfc4514be8d862f0d2f3b505a4a9961b) Thanks [@E1i](https://github.com/E1i)! - Board: the backlog panel has the tab Blind Spots, the code that can break with no red test. It shows the mutations the CI recorded, one row per contour, with the open, the packed, the unchecked and the closed ones. A click on a contour opens its records. They are not cards and change no count of the backlog.

- [#2628](https://github.com/E1i/mikoshi-construct/pull/2628) [`dd3d833`](https://github.com/E1i/mikoshi-construct/commit/dd3d8334b53b2b788ae317ba7038e1c802e01137) Thanks [@E1i](https://github.com/E1i)! - The board's reader of the bus is split by duty. The windows and sessions with their beats, and the cards with their lanes and slots, each have a file of their own beside `src/commands/board/bus.ts`, which keeps the shapes, the open tasks and the facts of the board. Nothing changes in what the board shows, in its text or in `--json`.

- [#2957](https://github.com/E1i/mikoshi-construct/pull/2957) [`bd38978`](https://github.com/E1i/mikoshi-construct/commit/bd389789a199bd3c146a1738f2d9faf07671d56d) Thanks [@E1i](https://github.com/E1i)! - board: the board page is split by duty — the facts of a page, the panels, and the page that wires them — and it renders the same page.

- [#2579](https://github.com/E1i/mikoshi-construct/pull/2579) [`ea3c4cc`](https://github.com/E1i/mikoshi-construct/commit/ea3c4cc0803b752adaf209af0067d6d8360723d2) Thanks [@E1i](https://github.com/E1i)! - board: the script of the page is three files by duty — the patching, the view and the round clock — and the page shows and does the same.

- [#2643](https://github.com/E1i/mikoshi-construct/pull/2643) [`19d6f2c`](https://github.com/E1i/mikoshi-construct/commit/19d6f2ce232d6f6e018ff15c804d8916bc9e65d0) Thanks [@E1i](https://github.com/E1i)! - Internal: the board is given a repository instead of a database connection. `scripts/core/repositories/board-repository.ts` answers what the page and its warnings read from the bus, and `scripts/cli/board-page/board-bus.ts` opens the bus and binds it once for the command, the timer and the bench; the six files of the board in `scripts/cli` no longer import `node:sqlite`. The page, its text and its JSON, the warnings and what the bench measures are the same.

- [#2567](https://github.com/E1i/mikoshi-construct/pull/2567) [`de22850`](https://github.com/E1i/mikoshi-construct/commit/de22850a1fe400749c02375e82d1e8212b29e5cf) Thanks [@E1i](https://github.com/E1i)! - Factory: the conformance cases of the bus fake have one file per node under `scripts/tests/bus/conformance/`, and the repositories of the nodes have a folder, `scripts/core/repositories/`, that the module `session` declares once. The cards of two nodes no longer change the same file. Behaviour does not change.

- [#2563](https://github.com/E1i/mikoshi-construct/pull/2563) [`2999b36`](https://github.com/E1i/mikoshi-construct/commit/2999b3651d1b090f2cf2cd7c8a0c028e9e475335) Thanks [@E1i](https://github.com/E1i)! - Factory: the bus fake of the tests has one file per node under `scripts/tests/bus/fake/`, and `bus-fake.ts` only re-exports them. The cards of two nodes no longer change the same file.

- [#2646](https://github.com/E1i/mikoshi-construct/pull/2646) [`790ddf0`](https://github.com/E1i/mikoshi-construct/commit/790ddf0d9b6030f3eb3f72ec4d115307ee32ba7a) Thanks [@E1i](https://github.com/E1i)! - Factory: the run of the bus and its composition name no database connection. `scripts/core/repositories/bus-run-repository.ts` answers the standings of the cards, closes the waits of ended cards, records a board thread that went down, gives the slots of the scheduler and takes the runs of the gate from the spool. The tick, the reducer pass, the scheduler and the spool are given it, or the one part they need, already bound; the roots bind where the bus is opened and infer the type of the connection. No file of `scripts/supervisor` imports `node:sqlite`, so the row `debt:db:scripts/supervisor` leaves `contract/ratchet.json`. The steps of the tick, their order and periods, the reducer on its own connection in its own thread, the lock of the run and the printed lines are the same.

- [#2637](https://github.com/E1i/mikoshi-construct/pull/2637) [`e805b75`](https://github.com/E1i/mikoshi-construct/commit/e805b75f7dbdfa9a900b6c8066b16babe5c4db30) Thanks [@E1i](https://github.com/E1i)! - Internal: the readers of the body of a card are given a repository instead of a database connection. `scripts/core/repositories/card-body-repository.ts` answers the current body of a card, the bodies of all cards, what the parked cards depend on, the witnesses recorded on a head and the backfill of the witness fields; `card-contract.ts`, `parking-reads.ts`, `witness-fields-backfill.ts` and `card.ts` import no `node:sqlite`, and neither does `plan-export.ts`. The backfill and the update node read an event through its parsed data, so both leave the list of hand-written event readers in `eslint.config.mjs`. Which admission is the current body, the fields of a card, the backfill event and the output of `pnpm card` are the same.

- [#2818](https://github.com/E1i/mikoshi-construct/pull/2818) [`cf785de`](https://github.com/E1i/mikoshi-construct/commit/cf785de2057755ff17b2218b3ee76dfc40b8082f) Thanks [@E1i](https://github.com/E1i)! - Factory: `card-tree.ts` moves from `scripts/ports` to `scripts/nodes/answer`, the module that declares it, so no port imports the answer node through it. The composition roots of the answer and update nodes read the environment and pass it to `realCardTrees`. The trees, the sessions and the events are the same.

- [#2776](https://github.com/E1i/mikoshi-construct/pull/2776) [`bfd4b16`](https://github.com/E1i/mikoshi-construct/commit/bfd4b160b028afe1760ea051da53be7ad503cde3) Thanks [@E1i](https://github.com/E1i)! - Factory: three types say what they hold. `CiState` is `RollupState`, `BusReader` of the board is `BoardBusReader`, and `BusReadOnlyPort` is `ReadOnlyBusAccess`. No alias is left for an old name, and a test goes red when one is declared again. Behaviour does not change.

- [#2604](https://github.com/E1i/mikoshi-construct/pull/2604) [`8444d9d`](https://github.com/E1i/mikoshi-construct/commit/8444d9d9b2865952b80e5f722cefca50686abf6c) Thanks [@E1i](https://github.com/E1i)! - The review role a construct writes no longer looks for mutations, and the factory's gate before a push no longer runs them: a CI job, `mutations`, runs them on the changed lines of a pull request, no merge waits for it, a surviving mutation is no finding of a review, and the bus records each survivor after the merge.

- [#2614](https://github.com/E1i/mikoshi-construct/pull/2614) [`5fb2309`](https://github.com/E1i/mikoshi-construct/commit/5fb2309e4bdc94e5b9c43927d3e368f132b274dd) Thanks [@E1i](https://github.com/E1i)! - Factory: the checks before a push start the dependency reader, vitest, eslint and the bump of the contract through the one port, `scripts/ports/child-process.ts`. Their commands, arguments, folders, exit codes and lines do not change. A dependency reader that cannot be started, or that is cut short, now says so instead of failing on an output it never gave. The port can run a program in the terminal without handing it the input of the caller.

- [#2856](https://github.com/E1i/mikoshi-construct/pull/2856) [`7e72192`](https://github.com/E1i/mikoshi-construct/commit/7e7219258f057ff19d9f289071c9740c06cafbaa) Thanks [@E1i](https://github.com/E1i)! - release: Codex is optional in the consumer smoke. The `codex-exec` step still runs in every role, but its failure, whatever the cause, no longer makes the smoke red: the status is `success` and names `codex-exec` as not checked, and the verdict lines carry each role with the real reason, such as the usage limit message. The required steps are judged as before, and a run in which no required step ran is never green.

- [#2565](https://github.com/E1i/mikoshi-construct/pull/2565) [`3e67aa1`](https://github.com/E1i/mikoshi-construct/commit/3e67aa1029d8bba9a09b378351f091590f972dfd) Thanks [@E1i](https://github.com/E1i)! - Factory: the bindings of the update, witness, merge, close, review, launch and answer nodes each have a file of their own, `scripts/supervisor/composition-<node>.ts`, and `composition.ts` only assembles them. The cards of two nodes no longer change the same file. Behaviour does not change.

- [#2661](https://github.com/E1i/mikoshi-construct/pull/2661) [`db4e370`](https://github.com/E1i/mikoshi-construct/commit/db4e3704e70491fa0a71ee600b3696d751c4bbf9) Thanks [@E1i](https://github.com/E1i)! - Factory: an answer that changes the bounds of a card changes the card in the same step. A session's question that names paths must offer an option with the action `widen`; one without it goes back to its session with the reason instead of opening an owner wait. The window's yes under a shard widens the touches before it closes the wait. An answer round that moves the test of a witness to another file asks the bus to change the command of that witness in the card, and the check before the push accepts the move. `window.request` of kind `amend` takes a list of witness changes in the new key `witness`.

- [#2611](https://github.com/E1i/mikoshi-construct/pull/2611) [`4caf0eb`](https://github.com/E1i/mikoshi-construct/commit/4caf0eb84da367ec1d501acdb719972d9bce5d24) Thanks [@E1i](https://github.com/E1i)! - release: the consumer smoke's reading of a session transcript and the client its sessions run under each have a file of their own beside `consumer-smoke.ts`; the steps, the prompt, the rights of a session, the verdict and the status stay the same.

- [#2606](https://github.com/E1i/mikoshi-construct/pull/2606) [`abe04c9`](https://github.com/E1i/mikoshi-construct/commit/abe04c9117372fb4e8e5d9284a7211074bc8e863) Thanks [@E1i](https://github.com/E1i)! - contract: the reading of the `package.json` scripts and the observed refusals of an unknown flag each have a file of their own beside `surface.ts`; what `contract/surface.json` records, the commands that are run and what is refused stay the same.

- [#2910](https://github.com/E1i/mikoshi-construct/pull/2910) [`e6f3918`](https://github.com/E1i/mikoshi-construct/commit/e6f3918489dddf3415ad1cc5af3456fa9a28d7a3) Thanks [@E1i](https://github.com/E1i)! - The published `declarations/generated/event-payloads.json` names `scripts/core/events/events.ts` as the source of the event payloads. The file moved there from `scripts/core/events.ts`, when the modules of `scripts/core` got folders of their own. The payloads themselves are unchanged.

- [#2649](https://github.com/E1i/mikoshi-construct/pull/2649) [`2cab3e7`](https://github.com/E1i/mikoshi-construct/commit/2cab3e71f1df223c08717b445268ba612434b7ff) Thanks [@E1i](https://github.com/E1i)! - Factory: the owner's decisions take a repository instead of a database connection. `scripts/core/decision-tables.ts` holds the SQL of the table of decisions and the interface `DecisionRepository`, and `scripts/core/repositories/decision-repository.ts` makes the repository with `decisionRepositoryOf(db, port)`; the folds, the settler, the adder and the readers under `scripts/policy/decisions/` take the repository, and the composition makes it from the connection the reducer gives. The file of the decisions, their numbers, their terms, the events and what a replay builds are the same.

- [#2691](https://github.com/E1i/mikoshi-construct/pull/2691) [`e9d143d`](https://github.com/E1i/mikoshi-construct/commit/e9d143d486dbb63fd2eb0cb78c47ce1039a86b4b) Thanks [@E1i](https://github.com/E1i)! - Internal: discovery reads the repository through `RepositoryFiles` and writes nothing. `discoverMechanics` takes the reader and the git readings in place of the root, `readEngram` takes the readers of the Engram folder and of the root, and `engramFiles` returns the files of the Engram, each with its path and its checked text; `src/atlas/index.ts` makes the folders and writes them. The place and the bytes of the Engram and of `.construct/mechanics.json` are the same. A mechanics file that is there and cannot be read is still refused, now in words that name the file.

- [#2659](https://github.com/E1i/mikoshi-construct/pull/2659) [`50b85b0`](https://github.com/E1i/mikoshi-construct/commit/50b85b0037d0fb25663739641debe29953d24570) Thanks [@E1i](https://github.com/E1i)! - Factory: every file named `*-root.ts` is a declared composition root of the module graph. The roots that were counted as ordinary files of a module — five commands of `scripts/cli`, the eight nodes, the owner inbox, the backfill of the witness fields, the reduce, report, slot and heartbeat roots of the supervisor, and the run root of `scripts/scratch` — are now in `COMPOSITION_ROOTS`, no module owns them, and `every-root-is-declared.test.ts` fails when a new root is added without being declared. What the roots do does not change.

- [#2745](https://github.com/E1i/mikoshi-construct/pull/2745) [`67c1784`](https://github.com/E1i/mikoshi-construct/commit/67c178439a363f8ae1f0980f346b846bb89f320c) Thanks [@E1i](https://github.com/E1i)! - Four modules no longer keep state for as long as the process lives: the git port, the module declarations, the scratch run root and the package manager detection. The version of pnpm is read again on each detection instead of being remembered.

- [#2635](https://github.com/E1i/mikoshi-construct/pull/2635) [`03e9a06`](https://github.com/E1i/mikoshi-construct/commit/03e9a06b61d93e18295b2da0817c8fa14d27b076) Thanks [@E1i](https://github.com/E1i)! - The admission of a card is split by duty. The judgement of the card's witnesses against the base and the text of the admitted card each have a file of their own beside `src/commands/intake/admit.ts`, which keeps the cycle of waits, the owner's allowances, the admission and its print, and passes no name of another file through. Nothing changes in what is admitted, refused or asked, in the file of an admitted card, in the lines or in the exit codes.

- [#2652](https://github.com/E1i/mikoshi-construct/pull/2652) [`6703f65`](https://github.com/E1i/mikoshi-construct/commit/6703f651db5dcb83a959fa98a0180c3edcbd5485) Thanks [@E1i](https://github.com/E1i)! - Factory: the intake takes a repository instead of a database connection. `scripts/core/repositories/intake-repository.ts` holds the interface `IntakeRepository` and makes the repository with `intakeRepositoryOf(db, port)`; no file under `scripts/intake/` and none of the commands `intake-root.ts`, `import-root.ts` and `mutate.ts` imports `node:sqlite`, and each command makes the repository where it opens the bus. The flags and the output of the intake, its refusals, the numbers it gives, the events it writes with their dedupe keys, and what an import counts are the same.

- [#2608](https://github.com/E1i/mikoshi-construct/pull/2608) [`226809b`](https://github.com/E1i/mikoshi-construct/commit/226809bf9be9bb3671c124d63197561131add3ea) Thanks [@E1i](https://github.com/E1i)! - Factory: the ladder, the lock of the quality gate, the scratch runner and the commands of `scripts/cli` start programs through the one port, `scripts/ports/child-process.ts`. Their commands, arguments, time limits, exit codes and lines do not change. The check that every launcher start is repaired also sees a start through a port that is a default value or is taken apart into its forms.

- [#2633](https://github.com/E1i/mikoshi-construct/pull/2633) [`f324d81`](https://github.com/E1i/mikoshi-construct/commit/f324d817e19f84197a4457beed54a706b593015f) Thanks [@E1i](https://github.com/E1i)! - Factory: the list of cards the launch node may start is split by duty. What the life of a card is and what holds it each have a file of their own, `scripts/nodes/launch/card-lives.ts` and `scripts/nodes/launch/launch-holds.ts`, beside `scripts/nodes/launch/launch-candidates.ts`, which keeps the list itself. Nothing changes in which card starts, in what order, or in the holds and their reasons.

- [#2617](https://github.com/E1i/mikoshi-construct/pull/2617) [`357cdde`](https://github.com/E1i/mikoshi-construct/commit/357cddef3f25f25be9e1248356b4113d12451b79) Thanks [@E1i](https://github.com/E1i)! - Internal: the executor and the worker of the launch node are given a repository instead of a database connection. `LaunchRepository` gets the questions of the worker and the writes of the executor, and `launch-root.ts` binds it once. The root also reads the environment and hands it to the executor and the card starter, so `launchEnv` has no default. In `contract/ratchet.json` `debt:db:scripts/nodes/launch` falls from 4 to 1 and `debt:env:scripts/nodes/launch` from 3 to 1. Which session starts, its environment, the handoff, the events and their dedupe keys are the same.

- [#2920](https://github.com/E1i/mikoshi-construct/pull/2920) [`102eca2`](https://github.com/E1i/mikoshi-construct/commit/102eca2cfc10e927329197c46d0d4a761937fb54) Thanks [@E1i](https://github.com/E1i)! - The board names what holds every queued card, not only the head of its lane. The launch node records the reason of each queued card it does not start, and the standing line and the QUEUE tab print it: a card held by an open PR shows that PR and the path, also behind its lane head. A card that fell twice names the fall limit and asks to be cut into sub-cards, on the board, in the launch log and in the denial of its launch, the owner's included, instead of `no blocker recorded` and `is no longer queued`.

- [#2598](https://github.com/E1i/mikoshi-construct/pull/2598) [`b2459ad`](https://github.com/E1i/mikoshi-construct/commit/b2459ad5c540a5be61f997593594f9776f576f11) Thanks [@E1i](https://github.com/E1i)! - Internal: the readings that choose the next card to launch are given a repository instead of a database connection. `LaunchRepository` in `scripts/core/repositories/launch-repository.ts` names what the candidates, the lanes, the dependency alarms, the release scope, the withdrawals and the host gate ask of the bus; the composition and the callers bind it once each. None of the six files imports `node:sqlite`, so `debt:db:scripts/nodes/launch` in `contract/ratchet.json` falls from 10 to 4. The candidates and their order, the lanes, the alarms, the waits and the dedupe keys are the same.

- [#2621](https://github.com/E1i/mikoshi-construct/pull/2621) [`7408653`](https://github.com/E1i/mikoshi-construct/commit/7408653c197f9345a596f6776751fc2d70398cf5) Thanks [@E1i](https://github.com/E1i)! - Factory: the worker of the launch node is split by duty. What ends a session or a start, and what goes on with a card after a limit or a handoff, each have a file of their own beside `scripts/nodes/launch/launch-worker.ts`, which keeps the order of one tick, the questions, the publishing and the start of a card. Nothing changes in the duties, the events, the leases or the time limits.

- [#2586](https://github.com/E1i/mikoshi-construct/pull/2586) [`ad2b915`](https://github.com/E1i/mikoshi-construct/commit/ad2b9158f624dd11501deee3c566daaaff36e3c3) Thanks [@E1i](https://github.com/E1i)! - Factory: the measures, the shard command, the start and finish of a brief and the evidence of a release are given a repository instead of a database connection. `measure-repository.ts`, `release-evidence-repository.ts` and `brief-repository.ts` under `scripts/core/repositories/` name what each one asks for; the roots open the bus and bind once. The rows `debt:db:scripts/conveyor`, `debt:db:scripts/ladder` and `debt:db:scripts/release` leave `contract/ratchet.json`, and `debt:db:scripts/cli` falls by two. The numbers of the measures, the lines and exit codes of the evidence, the events of a card's start and the shards are the same.

- [#2694](https://github.com/E1i/mikoshi-construct/pull/2694) [`5130eb9`](https://github.com/E1i/mikoshi-construct/commit/5130eb9fbd7d82e9c16bb9c8402e5457ca44ac6f) Thanks [@E1i](https://github.com/E1i)! - Factory: a review round on a head that only merged the base is not a round. When the card's own diff is the same as on the previous reviewed head, a changes verdict spends no round of the review limit and opens no owner wait, and the answer is queued again with the earlier findings. `review.recorded` names the previous head in the new key `merge_only_since`.

- [#2651](https://github.com/E1i/mikoshi-construct/pull/2651) [`b05d937`](https://github.com/E1i/mikoshi-construct/commit/b05d937395165a1cb368c84b5b48a1a73ca7bc3f) Thanks [@E1i](https://github.com/E1i)! - Factory: the policy of a merge is split by duty. Whether the witnesses of a card stand is judged in `scripts/policy/witness-denial.ts`; `scripts/policy/policy.ts` keeps the merge rules, the rules that read a diff, and the policies that close, reopen and find the pull request of a card. Nothing changes in which pull request is merged, closed, opened again or held, in the order of the rules, or in their words.

- [#2577](https://github.com/E1i/mikoshi-construct/pull/2577) [`4a8ed30`](https://github.com/E1i/mikoshi-construct/commit/4a8ed30f0e86f756ec1afeeb35327e0b538126af) Thanks [@E1i](https://github.com/E1i)! - Factory: the merge node and the witness node read `process.env` only in their roots. `versionSmokeOnTheMachine` takes the environment as a required argument, and `WitnessExecutor` takes it as a part. The rows `debt:env:scripts/nodes/merge` and `debt:env:scripts/nodes/witness` leave `contract/ratchet.json`. The smoke, the recorded instance of a child and every event are the same.

- [#2681](https://github.com/E1i/mikoshi-construct/pull/2681) [`4be74c0`](https://github.com/E1i/mikoshi-construct/commit/4be74c0b42ca56a892296b82912e02dd1bd27efe) Thanks [@E1i](https://github.com/E1i)! - Factory: the journal of the MORSE predictions reaches the disk through the port `scripts/ports/prediction-journal.ts`, which gives the real path of a folder and appends one line. The line of a prediction and the refusal of a journal inside a repository, also through a link, stay the same. `readTaskFiles`, `readWindowRows` and `readPolicyRows`, which nobody called, leave `scripts/policy/shredder/reader.ts`, so neither file opens the disk any more.

- [#2706](https://github.com/E1i/mikoshi-construct/pull/2706) [`97a9048`](https://github.com/E1i/mikoshi-construct/commit/97a904853860f3c83629eaf36b9eceb71616c273) Thanks [@E1i](https://github.com/E1i)! - When a slot is free and no release card can start, the launch node takes up to 15 surviving mutations of one module and admits them as one card that changes only tests. One such pack is open at a time. A mutation is closed when its own test turned red, and one whose code is gone is closed as gone. `construct board` prints a `filler` line with the pack in work and the open mutations now and a week ago. A line of `mutate apply` may write its find and replacement in double quotes, read as a JSON string, so an edit of several lines fits one line.

- [#2631](https://github.com/E1i/mikoshi-construct/pull/2631) [`f94cd48`](https://github.com/E1i/mikoshi-construct/commit/f94cd48a36577363a213c1d1b13fdc9e3da89f21) Thanks [@E1i](https://github.com/E1i)! - Factory: the watch of GitHub, the start of a task, the chain of a card and the slot of a heavy run are given a repository instead of a database connection. `scripts/core/repositories/pull-request-observation-repository.ts` answers the open pull requests, the last observation, the last sha of main and the reopening, appends a snapshot in one transaction, and reads the versions and merges of the chain of a card. `scripts/core/repositories/task-start-repository.ts` answers the admissions of a card and whether its launch is leased. The roots bind both where the bus is opened. The row `debt:db:scripts/ports` of `contract/ratchet.json` falls by 2 and `debt:db:scripts/cli` by 2. What is asked of GitHub, the observations and their dedupe keys, the refusals of a start and the slots are the same.

- [#2865](https://github.com/E1i/mikoshi-construct/pull/2865) [`8d72d48`](https://github.com/E1i/mikoshi-construct/commit/8d72d48a59f0569d074302f49bc6991853d12b54) Thanks [@E1i](https://github.com/E1i)! - Factory: no file of the core, policy or ports folder imports a folder that stands above it, and a test over the three folders keeps it so. The watch of GitHub is given the function that records its beat, and the prefix of the intake actor lives in the card module.

- [#2812](https://github.com/E1i/mikoshi-construct/pull/2812) [`edd1431`](https://github.com/E1i/mikoshi-construct/commit/edd1431f57ecddf72df3911afb194104a28a7ab9) Thanks [@E1i](https://github.com/E1i)! - Factory: no module keeps changing state at its top level. What a connection, a decisions object or an import graph remembers now lives on that object, and the launch port owns its folds and its overlap declarations. A test over every source file of `scripts/` and `src/` keeps it so.

- [#2641](https://github.com/E1i/mikoshi-construct/pull/2641) [`c990f35`](https://github.com/E1i/mikoshi-construct/commit/c990f3556cdcd6ff9d72dc28cf9cc95662bcc014) Thanks [@E1i](https://github.com/E1i)! - Factory: the base class of a node takes a repository instead of a database connection. `NodeRepository` names what the class asks for: the next lease, the renewal, the beat, the hold on the queue, the cursor and the events it appends; `scripts/core/repositories/node-repository.ts` binds it to the bus, and its reads of the bus live in `scripts/core/node-readings.ts`. `runNode` opens the bus, binds the repository the composition supplies and hands the root both the repository and the connection the root needs for its own bindings, so no node inherits a connection any more. The order of leasing, the beat, the drain, the idle turn and every event are the same.

- [#2581](https://github.com/E1i/mikoshi-construct/pull/2581) [`757af9c`](https://github.com/E1i/mikoshi-construct/commit/757af9ce71e024f64c36b9872c2da8aeb0e094ea) Thanks [@E1i](https://github.com/E1i)! - Factory: the close node is given a repository instead of a database connection. `scripts/core/repositories/close-repository.ts` names what the node asks for in `CloseRepository`; `close-root.ts` binds it once, together with the card reads that still take a connection, and `task:close` and the release evidence bind it to the bus file they open. No file of the node imports `node:sqlite`, so the row `debt:db:scripts/nodes/close` leaves `contract/ratchet.json`. The candidates, the events, their dedupe keys, the freed trees and probes and the alarms over the budget are the same.

- [#2571](https://github.com/E1i/mikoshi-construct/pull/2571) [`3dddbdf`](https://github.com/E1i/mikoshi-construct/commit/3dddbdfeb918fdb91e5715debb0a06d748c094e8) Thanks [@E1i](https://github.com/E1i)! - Factory: the merge node is given a repository instead of a database connection. `scripts/core/repositories/merge-repository.ts` holds its one SQL statement and names what the node asks for in `MergeRepository`; `merge-root.ts` binds it, the card reads, the shards and the task operations once. No file of the node imports `node:sqlite`, so the row `debt:db:scripts/nodes/merge` leaves `contract/ratchet.json`. The candidates, the denials, the events and their dedupe keys are the same.

- [#2555](https://github.com/E1i/mikoshi-construct/pull/2555) [`285ad00`](https://github.com/E1i/mikoshi-construct/commit/285ad00f6fc5cc53c72f56aaa888006e21f8f8d9) Thanks [@E1i](https://github.com/E1i)! - Factory: the restart node is given repositories instead of a database connection. `scripts/core/roles.ts` owns the table `roles`, its folds and its readings, and `RoleRepository` and `ChainRepository` name what the node asks for; `restart-root.ts` binds them once. No file of the node imports `node:sqlite`, so the row `debt:db:scripts/nodes/restart` leaves `contract/ratchet.json`. The events, their dedupe keys and the rows are the same.

- [#2632](https://github.com/E1i/mikoshi-construct/pull/2632) [`03080f6`](https://github.com/E1i/mikoshi-construct/commit/03080f61bbc31f1c013358c3e3faa28865c56b1c) Thanks [@E1i](https://github.com/E1i)! - Factory: the review node is given a repository instead of a database connection. `scripts/core/repositories/review-repository.ts` names what the node asks the bus for: the verdicts and rounds of a pull request, the paths widened on the latest admission, the green witnesses on a head, the unstarted tail cards, the divergence alarms, the decisions in force, the body of a card by its key, the sessions under live leases and the task operations. `review-root.ts` binds it for the node and is the only file of the node that reads the environment; the planner process, which may not import a node root, binds only its own reader. No file of `scripts/nodes/review` imports `node:sqlite`, so the rows `debt:db:scripts/nodes/review` and `debt:env:scripts/nodes/review` leave `contract/ratchet.json`. The depth chosen, the session started, the verdict, the round limit, the events and their dedupe keys are the same.

- [#2570](https://github.com/E1i/mikoshi-construct/pull/2570) [`f488388`](https://github.com/E1i/mikoshi-construct/commit/f488388e3525e9d8fc737185332019676f4acc39) Thanks [@E1i](https://github.com/E1i)! - Factory: the update node is given a repository instead of a database connection. `scripts/core/repositories/update-repository.ts` holds the SQL of the update candidates and names what the node asks for in `UpdateRepository`; `update-root.ts` binds it once, together with the card reads and the task operations. No file of the node imports `node:sqlite`, so the row `debt:db:scripts/nodes/update` leaves `contract/ratchet.json`. The candidates, their order, the events and their dedupe keys are the same.

- [#2572](https://github.com/E1i/mikoshi-construct/pull/2572) [`a931c53`](https://github.com/E1i/mikoshi-construct/commit/a931c53a79b470636cabee6dc25cfaf45e102454) Thanks [@E1i](https://github.com/E1i)! - Factory: the witness node is given a repository instead of a database connection. `scripts/core/repositories/witness-repository.ts` holds the SQL of its candidates, and `WitnessRepository` names what the node asks for; `witness-root.ts` binds the readings and the task operations of the executor once. No file of the node imports `node:sqlite`, so the row `debt:db:scripts/nodes/witness` leaves `contract/ratchet.json`. The candidates, their order, the events and their dedupe keys are the same.

- [#2612](https://github.com/E1i/mikoshi-construct/pull/2612) [`c77431c`](https://github.com/E1i/mikoshi-construct/commit/c77431cbb7880dd5deb2e2ad0097180e01889589) Thanks [@E1i](https://github.com/E1i)! - Factory: the answer, launch, merge and witness nodes start every program through `scripts/ports/child-process.ts`. The port now also tells when a program exited apart from when its streams closed, and runs a program in the terminal under a time limit. The commands, their arguments, environment, log files and time limits do not change.

- [#2686](https://github.com/E1i/mikoshi-construct/pull/2686) [`bf663d6`](https://github.com/E1i/mikoshi-construct/commit/bf663d60efb208f9ef806700a04b5074f7114085) Thanks [@E1i](https://github.com/E1i)! - Internal: `pnpm bus:tails-to-records` turns the surviving mutations of the old `-tail` cards that never started into mutation records and closes each card whose every finding is a record or whose code is gone. Without `--write` it only prints; a finding it cannot read from the prose is printed and taken from the file given with `--rows`. A row may also quote a survivor stated in a paragraph; the words no row quotes keep the card open.

- [#2645](https://github.com/E1i/mikoshi-construct/pull/2645) [`f9ae330`](https://github.com/E1i/mikoshi-construct/commit/f9ae3309b4c0fb511ae83e241d9de7e676869d7d) Thanks [@E1i](https://github.com/E1i)! - Internal: the answers of the owner are given a repository instead of a database connection. `scripts/core/repositories/owner-answer-repository.ts` answers the open waits, the wait an answer names, the moves asked of the owner and the owner inbox; `answer-process.ts`, `inbox.ts` and `shell-bus.ts` of `scripts/owner` and `decisions-add-root.ts` of `scripts/cli` no longer import `node:sqlite`. The words the owner types, the printed lines and the exit codes are the same.

- [#2580](https://github.com/E1i/mikoshi-construct/pull/2580) [`3892d77`](https://github.com/E1i/mikoshi-construct/commit/3892d776618e301501286ba45f1021bfe21226b5) Thanks [@E1i](https://github.com/E1i)! - Internal: no file of `src/` imports `node:sqlite`. `scripts/core/read-only-bus.ts` opens a bus file for reading only and gives the type of what it opens; the cost command takes both from there and exports them as before. The liveness of the factory asks for the newest event of a type by the path of the bus, with no connection. `registerCardFunctions` lives in `scripts/core/card-functions.ts` and is given the grammar of a card. The rows `debt:db:src/card` and `debt:db:src/commands` leave `contract/ratchet.json`. The output of `cost`, `doctor` and `board` is the same, and the build still carries no writer of the bus.

- [#2627](https://github.com/E1i/mikoshi-construct/pull/2627) [`82bb94b`](https://github.com/E1i/mikoshi-construct/commit/82bb94b653d43bb6b75fbdeca7c7f0502dd05d8e) Thanks [@E1i](https://github.com/E1i)! - Factory: the code that closes, reopens and reruns a pull request, and the code that records a verdict, is given a repository instead of a database connection. `scripts/core/repositories/pull-request-repository.ts` names the open pull requests that have a card, the ones of dropped cards, the admitted text of a card, the sessions that wrote it and what is already recorded for a head, and the review node and the window bind it where they hold the connection. `pr-close.ts`, `pr-reopen.ts`, `pr-rerun.ts` and `record-verdict.ts` import no `node:sqlite`, so the row `debt:db:scripts/nodes/review` of `contract/ratchet.json` falls from 11 to 7. Which pull requests are closed, reopened or rerun, the events, their dedupe keys and the order of the calls to GitHub are the same.

- [#2639](https://github.com/E1i/mikoshi-construct/pull/2639) [`c8d2307`](https://github.com/E1i/mikoshi-construct/commit/c8d2307acad6d3853f70e1a0301938818020a0bb) Thanks [@E1i](https://github.com/E1i)! - Internal: the records of the checks are given a repository instead of a database connection. `scripts/core/repositories/check-catalog-repository.ts` answers whether the check catalog is empty, its layers by test and by module, its recorded mutations and missing columns, the card of a branch, the size of a card and its gate runs, and writes the catalog and appends an event; no file of `scripts/ci` imports `node:sqlite`, and neither do `check-catalog.ts` and `check-matrix.ts`. `selectingNodes` takes the bound selections of the nodes. The tables and their columns, the tests a branch runs, the size gate, the recorded matrix and its key, and the output and exit codes of prepush are the same.

- [#2605](https://github.com/E1i/mikoshi-construct/pull/2605) [`95518bb`](https://github.com/E1i/mikoshi-construct/commit/95518bbcfcb4e9050aad53b8975cd61fce39c26a) Thanks [@E1i](https://github.com/E1i)! - Factory: the consumer smoke, the version rehearsal and the staged publish start their programs through the one port, `scripts/ports/child-process.ts`, and a pack whose launcher the host killed is repaired wherever pnpm wraps the line that says so.

- [#2599](https://github.com/E1i/mikoshi-construct/pull/2599) [`dd4a760`](https://github.com/E1i/mikoshi-construct/commit/dd4a760fd9c9eb73e8815300e3774567c180679c) Thanks [@E1i](https://github.com/E1i)! - review: the prompt, the trees and the session of a review each have a file of their own beside `reviewer.ts`, and the instruction hash of the review role follows the prompt to its new file; what a review reads, runs and returns stays the same.

- [#2640](https://github.com/E1i/mikoshi-construct/pull/2640) [`30ab992`](https://github.com/E1i/mikoshi-construct/commit/30ab9922372cc3ecff646640543d6584075a917f) Thanks [@E1i](https://github.com/E1i)! - Internal: the rounds, the dead ends and the stalled sessions are given a repository instead of a database connection. `scripts/core/repositories/round-repository.ts` answers the samples of the rounds, the running session of a card and the events a dead end is judged by, and appends an alarm and its clearing; `expected-time.ts`, `session-view.ts`, `dead-ends.ts` and `stalled-sessions.ts` of `scripts/supervisor` no longer import `node:sqlite`. The expected minutes, the dead ends and the stalls, the alarms and the waits with their keys, and the printed view of a session are the same.

- [#2591](https://github.com/E1i/mikoshi-construct/pull/2591) [`e555e4c`](https://github.com/E1i/mikoshi-construct/commit/e555e4c955728377cd14fc3a48bc5f59fff97bc8) Thanks [@E1i](https://github.com/E1i)! - ports: two cards that each add rows to one file of `declarations/modules` or `declarations/may-use` no longer wait for each other at launch; the merge of main keeps the rows of both sides, and a field changed differently on both sides stays a conflict.

- [#2650](https://github.com/E1i/mikoshi-construct/pull/2650) [`02fac08`](https://github.com/E1i/mikoshi-construct/commit/02fac08ea9877a6edb3ea030d22b22e0a683a5e6) Thanks [@E1i](https://github.com/E1i)! - Factory: the rules of shards, rounds and witnesses take a repository instead of a database connection. `scripts/core/rule-reads.ts` holds the reads the rules take, and `scripts/core/repositories/rule-repository.ts` holds the interface `RuleRepository` and makes the repository with `ruleRepositoryOf(db, port)`; `policy.ts`, `shards.ts` and `round-limit-decision.ts` under `scripts/policy/` import no `node:sqlite`, and each caller makes the repository where it holds the connection. When a shard is active or spent, how many rounds a pull request has, who may continue past the limit and which witness denies a merge or a close are the same.

- [#2623](https://github.com/E1i/mikoshi-construct/pull/2623) [`08063be`](https://github.com/E1i/mikoshi-construct/commit/08063be007fea78d8ede4a35dde70f3d1ac24699) Thanks [@E1i](https://github.com/E1i)! - Factory: the beats of the sessions and the workers of the supervisor are given repositories instead of a database connection. `scripts/core/repositories/session-beat-repository.ts` records a beat and reads the last beat of a card or a process, `scripts/core/repositories/worker-repository.ts` holds the lease of an executor, the recorded start of a worker and the handover of a generation, and the callers bind them where they hold the connection. The nine files of `scripts/supervisor` that beat, judge silence and hand a generation over import no `node:sqlite`, so the row `debt:db:scripts/supervisor` of `contract/ratchet.json` falls by 9. The beats, the leases, the alarms, the dedupe keys, the order of the handover and the silence limits are the same.

- [#2630](https://github.com/E1i/mikoshi-construct/pull/2630) [`01248ca`](https://github.com/E1i/mikoshi-construct/commit/01248ca65a7ad826d2c6e29f7ebf8902606d1cdb) Thanks [@E1i](https://github.com/E1i)! - Factory: the process of the supervisor, the start of the factory and the healing of the bus are given a repository instead of a database connection. `scripts/core/repositories/supervisor-repository.ts` answers the shadow problems, the advances of main and the generation of the workers, and records a start, a repair and a held repair; a second interface in the same file, bound to the path, opens, checks and copies the file of the bus. The roots of the supervisor, the start and the review worker bind both where the bus is opened. Five files of `scripts/supervisor` import no `node:sqlite`, so the row `debt:db:scripts/supervisor` of `contract/ratchet.json` falls by 5. The order of the start, the lock of the run, the rule by which a broken bus is repaired, the events and the printed lines are the same.

- [#2653](https://github.com/E1i/mikoshi-construct/pull/2653) [`35a039b`](https://github.com/E1i/mikoshi-construct/commit/35a039b0283dc2fe798836f52457d13a66579894) Thanks [@E1i](https://github.com/E1i)! - Factory: `scripts/supervisor` reads `process.env` only in its `*-root.ts` files. `construct-factory`, `pnpm bus:bg`, `pnpm bus:run`, `pnpm bus:review:bg`, `pnpm bus:agent`, the reducer thread and the session heartbeat now start from `start-root`, `supervisor-root`, `run-root`, `review-bg-root`, `install-root`, `reducer-thread-root` and `heartbeat-root`, and everything below takes the environment as an argument. The commands and the installed keep-alive stay the same, and a bus started from the old entry files is still recognised as running. `debt:env:scripts/supervisor` leaves `contract/ratchet.json`.

- [#2675](https://github.com/E1i/mikoshi-construct/pull/2675) [`31d9c39`](https://github.com/E1i/mikoshi-construct/commit/31d9c3974fc24a54314ee9b4189953918bd21f92) Thanks [@E1i](https://github.com/E1i)! - Internal: the test reports and the coverage of the model are judged from data. `src/detect/repository-files.ts` is the one reader of a repository's files for them: the presence, the text and the time of a file, the list without `.git` and `node_modules`, the root with its real spelling, and the text of a regular file that lies inside the real root. `parseTestReport` takes the text of a report, or null when it cannot be read, and `src/model/junit-report.ts`, `src/model/vitest-report.ts` and `src/model/coverage.ts` import `node:fs` no more. Every verdict and every message is the same.

- [#2743](https://github.com/E1i/mikoshi-construct/pull/2743) [`1a43e91`](https://github.com/E1i/mikoshi-construct/commit/1a43e91f575de943d5f9d8ec7b9b99272e9131b9) Thanks [@E1i](https://github.com/E1i)! - The board gets its memory and its process table from its entry point, and a test keeps every file of the board free of state at the level of a module.

- [#2791](https://github.com/E1i/mikoshi-construct/pull/2791) [`d00eab8`](https://github.com/E1i/mikoshi-construct/commit/d00eab828897a1d7ca28c2a470143fc2e3e4ea4b) Thanks [@E1i](https://github.com/E1i)! - Board: where the mutations are off, the tab Blind Spots and `construct board` say `mutations are off` and what turns them on, and the tab no longer says that no gap is recorded. Records from an earlier time stay under that line, and `construct board --json` carries the setting as `mutations`.

- [#2684](https://github.com/E1i/mikoshi-construct/pull/2684) [`c8c21d8`](https://github.com/E1i/mikoshi-construct/commit/c8c21d8c87ff320c9e2de8523eb9264043794a20) Thanks [@E1i](https://github.com/E1i)! - Factory: the Operator role is gone from the bus, and the only role left is miko. Old Operator events stay in the journal and are skipped: they give no row and no rejection. The first start after the update rebuilds the projections once, which removes the Operator's row. On the board, the health of the window is now the health of Miko: alive while the window's last event is at most 10 minutes old, and otherwise what the role record of miko says.

- [#2671](https://github.com/E1i/mikoshi-construct/pull/2671) [`b4c004a`](https://github.com/E1i/mikoshi-construct/commit/b4c004ad8b9e7941dac1d25df3899c08bdc161eb) Thanks [@E1i](https://github.com/E1i)! - Factory: the bus now reads the result of every finished night run of the mutations, the oldest first, and knows after a restart which nights it has read. A mutation that a night killed, let survive or found gone gets that outcome in the bus; one the bus had no record of is recorded first, with the card of its pull request, also when that card is already in the archive. A pull request with no known card is printed and raises the alarm of an unread artifact, and a mutation that stays unchecked for the same reason writes nothing.

- [#2679](https://github.com/E1i/mikoshi-construct/pull/2679) [`ccd67c7`](https://github.com/E1i/mikoshi-construct/commit/ccd67c70a5c3f1d64e7538cfca46cc2161fb82ee) Thanks [@E1i](https://github.com/E1i)! - The grammar of a card checks a `layer:<id>` entry of `runs` against a list of layer names generated into `scripts/core/factory-paths.ts`, and no longer finds and reads `scripts/core/layer-map.json`. One run of `pnpm declarations:update` writes both files from one assembled map. An unknown layer is refused with the same words; the refusal for a build with no layer map is gone, because such a build cannot be made.

- [#2830](https://github.com/E1i/mikoshi-construct/pull/2830) [`b8b32fb`](https://github.com/E1i/mikoshi-construct/commit/b8b32fba68a576c4069b5ed4886948869fbe8b69) Thanks [@E1i](https://github.com/E1i)! - Factory: the CI state is a low module of its own, src/ci-state.ts, which imports nothing but node. The board and the ports read it from there, so the ports no longer import a command or a CI script for it. How a CI state is read does not change.

- [#2585](https://github.com/E1i/mikoshi-construct/pull/2585) [`e7c5671`](https://github.com/E1i/mikoshi-construct/commit/e7c5671349f513520935d4a6a71f7c295c050631) Thanks [@E1i](https://github.com/E1i)! - Factory: the Claude adapter builds a session from its policy and no longer from the name of its role. The rights of a role contract also say the form of the session, whether its tools are narrowed, whether the instructions of the user are read, whether it may be resumed and whether it may probe the second client. The role is read only to pick the model of a review, and the command that opens the window is held to the window contract by a test. The command line of every role stays the same.

- [#2588](https://github.com/E1i/mikoshi-construct/pull/2588) [`c21f461`](https://github.com/E1i/mikoshi-construct/commit/c21f461ec5d9c1d46a3b0266f9219931357c5c0e) Thanks [@E1i](https://github.com/E1i)! - Factory: the adapter of the Claude client is split by duty. `transcript.ts` reads the transcripts of the client, `session-journal.ts` parses the journal a session prints, and `adapter.ts` keeps the settings and the commands and binds the two into the contract of a client. The command line, the settings, the environment and the counters of a session stay the same.

- [#2877](https://github.com/E1i/mikoshi-construct/pull/2877) [`2c226e8`](https://github.com/E1i/mikoshi-construct/commit/2c226e888fe8b532472807cd72ecc9312f65ae13) Thanks [@E1i](https://github.com/E1i)! - The `CLAUDE.md` that `init` writes, and the block it puts into an existing one, say who does the git work: the bus commits, pushes and opens the pull request, and under a shard it merges what the merge policy allows; the coordinating window asks the bus through `miko request <kind>`. Before, the text said that the window commits, pushes and merges itself, which it has no right to do. No permission changes.

- [#2601](https://github.com/E1i/mikoshi-construct/pull/2601) [`83b6cbd`](https://github.com/E1i/mikoshi-construct/commit/83b6cbdeaa40027340c8359aa41f91f0bc6e4c16) Thanks [@E1i](https://github.com/E1i)! - Factory: the Codex adapter refuses a session by what it is asked and not by the name of its role. `SessionPolicy` says whether the session writes its tree (`writesTree`, read from the `writes` of the role contract); a window is refused by the form of its session, a session that writes its tree by that right, and that refusal names both the right and the role. The same roles run and are refused as before.

- [#2822](https://github.com/E1i/mikoshi-construct/pull/2822) [`c10cf4d`](https://github.com/E1i/mikoshi-construct/commit/c10cf4d817abe7bf632cb8c2bcea8385a5a32386) Thanks [@E1i](https://github.com/E1i)! - Internal: the two files that read the command of a witness live in the card module, and the ports that use them import no command. A witness command is read as before.

- [#2802](https://github.com/E1i/mikoshi-construct/pull/2802) [`33c0cdb`](https://github.com/E1i/mikoshi-construct/commit/33c0cdb8a6c0e0c7c9e0d6eee885e767aa83b7c1) Thanks [@E1i](https://github.com/E1i)! - Factory: one scan of the contract generator has one memory. `findSites` and `filesSection` each make a `ScanMemory` and hand it down, so two scans in one process share nothing they read. The generated contract does not change.

- [#2804](https://github.com/E1i/mikoshi-construct/pull/2804) [`fd91e67`](https://github.com/E1i/mikoshi-construct/commit/fd91e6733bd9c1c6527edcd75961e454dbb32310) Thanks [@E1i](https://github.com/E1i)! - Internal: the module that reads the daemon commands from the shipped templates moves from `src/commands/attach/` to `src/materialize/`, beside the templates it reads, so the settings of a card session import no command. The commands a session is allowed, and what `init`, `attach`, `sync` and `doctor` write or print, stay as before.

- [#2553](https://github.com/E1i/mikoshi-construct/pull/2553) [`5473984`](https://github.com/E1i/mikoshi-construct/commit/5473984b4e7c3bb209a215cdd931f4a41aad00d5) Thanks [@E1i](https://github.com/E1i)! - Factory: `contract/ratchet.json` now counts three kinds of debt, one row per directory: `debt:db:*`, files that import `node:sqlite` outside `scripts/core/`; `debt:spawn:*`, files that import `node:child_process` outside `scripts/ports/`; `debt:env:*`, files of the nodes, the supervisor and the window that read `process.env` outside a `*-root.ts`. The rows only fall, and a grown one is refused with the names of the new files. This change pays none of the debt.

- [#2678](https://github.com/E1i/mikoshi-construct/pull/2678) [`f38f954`](https://github.com/E1i/mikoshi-construct/commit/f38f95455e75e884a4991a0349b231fb6d3ead9a) Thanks [@E1i](https://github.com/E1i)! - Factory: the file of the owner's decisions is read, written and locked through `scripts/ports/decisions-disk.ts`. The projection and the writer of the decisions import no `node:fs`; the supervisor passes them the port. The text of the file, its numbers and the wait for the lock stay as they were.

- [#2673](https://github.com/E1i/mikoshi-construct/pull/2673) [`7891641`](https://github.com/E1i/mikoshi-construct/commit/78916414f5393e889bcc0a8934ee52788f4580b8) Thanks [@E1i](https://github.com/E1i)! - Factory: the twelve files that import `node:child_process` outside `scripts/ports/` are named one by one in `scripts/contract/debt-counters.ts`, and the four `debt:spawn:*` rows leave `contract/ratchet.json`. Any other file that starts a program outside the ports is refused as growth from zero, and a named file that is gone or starts no program any more is red, so a dead name has to leave the list.

- [#2590](https://github.com/E1i/mikoshi-construct/pull/2590) [`2089308`](https://github.com/E1i/mikoshi-construct/commit/20893084a56af62c4b7ea6e39f8b4af831e89067) Thanks [@E1i](https://github.com/E1i)! - Factory: the gate before a push knows the store lock the sandbox refuses pnpm. A test that ends with `ERR_PNPM_STORE_DIR_OPEN_OPERATION_LOCK` is left to CI, like a refused network or `git worktree add`, and the two tree cut tests that meet it are on the sandbox list. A failed assertion and every other pnpm error stay a red of the card.

- [#2820](https://github.com/E1i/mikoshi-construct/pull/2820) [`4b2cdc6`](https://github.com/E1i/mikoshi-construct/commit/4b2cdc61e4c429212817d5a65842ca9b57836bf6) Thanks [@E1i](https://github.com/E1i)! - Factory: the repository of the intake stands in the folder of the intake and belongs to its module. The core no longer holds a file that imports the intake for it. The two SQL reads of that file, the file of the bus and the states of the archived cards, stay in the core beside the other card reads.

- [#2859](https://github.com/E1i/mikoshi-construct/pull/2859) [`888ca57`](https://github.com/E1i/mikoshi-construct/commit/888ca5722fdc5475406b29fa672eb9b203b6751b) Thanks [@E1i](https://github.com/E1i)! - Factory: `journal.ts` moves from `scripts/core` to `scripts/ladder`, the module that declares it, so the core no longer imports the ladder through it. The lines, the events and the texts are the same.

- [#2755](https://github.com/E1i/mikoshi-construct/pull/2755) [`ca0a066`](https://github.com/E1i/mikoshi-construct/commit/ca0a0669a03417c2898d1bf467b569ce8aba4d5d) Thanks [@E1i](https://github.com/E1i)! - Factory: the duty of the launch node is split by duty. The watch over running sessions, the verdict on an ended one, its questions and its publication each have a file of their own beside `scripts/nodes/launch/launch-worker.ts`, which keeps the queue and wires the parts. Nothing changes in the events, the order of the stops or the starts.

- [#2767](https://github.com/E1i/mikoshi-construct/pull/2767) [`302eabc`](https://github.com/E1i/mikoshi-construct/commit/302eabc9ca2bdbd5de711a628e674f823bee5116) Thanks [@E1i](https://github.com/E1i)! - Factory: the launch node is given its clock and its process table. The candidates, the holds, the lane waits and the taking of a freed session take the clock as a required parameter, the identity of a started process comes through the ports of the starter, and only the roots make either of them. A seal goes red on a clock or a table made in any other file of the node. The cards that start, their order and the events are the same.

- [#2705](https://github.com/E1i/mikoshi-construct/pull/2705) [`b25888d`](https://github.com/E1i/mikoshi-construct/commit/b25888d3324f0082bd971eb38c4d68211451306a) Thanks [@E1i](https://github.com/E1i)! - Factory: the merge node finds the surviving mutations of a repository whose mutations run in the workflow `Mutations` and not in `CI`. It asks the run of `CI` first, and the run of `Mutations` when `CI` has no job `mutations`. In a repository whose `construct.json` or `.construct/attach.json` does not record `mutations` with `run` set to `ci`, it asks GitHub for no mutations at all.

- [#2685](https://github.com/E1i/mikoshi-construct/pull/2685) [`bcde6f1`](https://github.com/E1i/mikoshi-construct/commit/bcde6f11098d176decd33f7fc57c52dfe4e2f307) Thanks [@E1i](https://github.com/E1i)! - Internal: the model gives and takes the text of `construct.model.json`, and the disk is the caller's. `readModel` takes a `RepositoryFiles` in place of the root, `writeModel` is now `modelRecordText`, which returns the checked text and writes nothing, and `src/model/write.ts` imports `node:fs` no more; `init` and the Engram write the text themselves. The bytes of the record and the refusal of a record from a later build are the same. A record that is there and cannot be read is still refused, now in words that name the file.

- [#2687](https://github.com/E1i/mikoshi-construct/pull/2687) [`a76f180`](https://github.com/E1i/mikoshi-construct/commit/a76f1801b2c0a0fec4950dd90dd0564d6cf6f630) Thanks [@E1i](https://github.com/E1i)! - The factory's mutation run judges any project, not only this repository: the project says which of its files are mutated and which are its tests, its import graph is built from the files git tracks with its own TypeScript, so it needs no dependency-cruiser, a missing table of test weights is no error, and TypeScript and Vitest are loaded from the project itself. One that is missing ends the run with its name.

- [#2668](https://github.com/E1i/mikoshi-construct/pull/2668) [`ee5b010`](https://github.com/E1i/mikoshi-construct/commit/ee5b0103b76076b6be59f0796b5dc0b312491166) Thanks [@E1i](https://github.com/E1i)! - Factory: a night run in GitHub Actions on main finishes the mutations a pull request had no time or no test to judge. It takes them from the artifacts of the merged pull requests, finds each one on main by the text of its lines, and writes killed, survived, gone or still unchecked. What does not fit goes to the next night with its reason and runs before the new ones. Until now nobody came back to them. Run by hand with a range of pull requests, it generates the mutations of their merge commits again. No merge waits for it.

- [#2688](https://github.com/E1i/mikoshi-construct/pull/2688) [`ef22d88`](https://github.com/E1i/mikoshi-construct/commit/ef22d88e88a3b815d7497d407483311370fea64d) Thanks [@E1i](https://github.com/E1i)! - Factory: `bus-nodes.json` now names every bus node whoever started it. A node started by `bus:bg` or `miko`, launch among them, a review worker started by `bus:review:bg` and the supervisor itself are recorded with their pid, as a node the supervisor starts already was. A node whose start first rebuilt the checkout is recorded too: its pid was missed before, because the build lines came ahead of it.

- [#2700](https://github.com/E1i/mikoshi-construct/pull/2700) [`97283bc`](https://github.com/E1i/mikoshi-construct/commit/97283bc11a197158e0c2fd1eaff1ad297e6d5b3f) Thanks [@E1i](https://github.com/E1i)! - The Operator role is gone from the code and the texts. `construct board` with nothing open names the two ways a task runs, in the window or through Ghost Protocol. Factory: `handoff:write` refuses a draft with `role: operator` as it refuses any unknown role, a handoff already written is read as before, and a session that answers a card's question answers it from the card, the decisions in force and the code.

- [#2801](https://github.com/E1i/mikoshi-construct/pull/2801) [`3ffc0d2`](https://github.com/E1i/mikoshi-construct/commit/3ffc0d22785a620650fd26bbf75d0a4430e54346) Thanks [@E1i](https://github.com/E1i)! - Factory: the answer, review, merge and witness nodes are given their clock and their process table. The source of an answer, the tools and the timer of a round, the start of a review, the consumer smoke and the wait for a served page take them as required parameters, and only the roots make either of them. A seal goes red on a clock or a table made in any other file of the nodes outside launch. The events and their texts are the same.

- [#2760](https://github.com/E1i/mikoshi-construct/pull/2760) [`400687e`](https://github.com/E1i/mikoshi-construct/commit/400687e855f0df116adcee72b8f4afe690d9820f) Thanks [@E1i](https://github.com/E1i)! - Factory: `pnpm decisions:drop D-N [D-M ...] [--reason "<why>"] [--yes]` lets the owner end any decision in force, with a card or without. It runs only in the owner's own shell; on its next tick the bus writes `decision.expired` with the reason `dropped` in the owner's name and deletes the row. A number that is not in force is named and does not stop the others. A decision a mechanism uses stays in force without `--yes`, and the command says what would stop.

- [#2701](https://github.com/E1i/mikoshi-construct/pull/2701) [`07eeced`](https://github.com/E1i/mikoshi-construct/commit/07eeced99f5b0b8429cd7773309c8a4b6f171051) Thanks [@E1i](https://github.com/E1i)! - The package has a command that runs the mutations of the project it is started in, `construct-mutations`. `construct-mutations pr --out <directory>` judges a pull request in its CI, and `construct-mutations night --out <directory>` finishes on the default branch what the pull requests left unchecked. Vitest and TypeScript come from the project; one that is missing is named in one line with exit 2. A surviving mutation never makes the exit code red.

- [#2811](https://github.com/E1i/mikoshi-construct/pull/2811) [`e9c133c`](https://github.com/E1i/mikoshi-construct/commit/e9c133ce0135b1f9fd20024ef5e283f763f894be) Thanks [@E1i](https://github.com/E1i)! - Factory: four files of the policy folder import no command and no CI file. The reading of the owner's paths and the prefix of the owner's words live in the card module, and the path of the test weights lives in the core. A new admission records card version 6, and the nodes still read versions 1 to 5.

- [#2800](https://github.com/E1i/mikoshi-construct/pull/2800) [`ab666ad`](https://github.com/E1i/mikoshi-construct/commit/ab666ad36ab54eade27b428c0ff2ae96d9caf427) Thanks [@E1i](https://github.com/E1i)! - Board: the launch lanes are the tab QUEUE of the Backlog panel and no longer a block of their own. The tab shows the cards of the open releases and the cards that run now, names the free lanes in one line, and folds all other cards under `old tails, not in a release`; with no open release it shows every card of the lanes. The cards at the state `queue` have no chip of their own any more and stand under `all`. The CONFIG tree shows the last three changes of the limits and folds the older ones behind a counter.

- [#2558](https://github.com/E1i/mikoshi-construct/pull/2558) [`f624e29`](https://github.com/E1i/mikoshi-construct/commit/f624e298c95f22b48c7c9634164f497f4ddaa880) Thanks [@E1i](https://github.com/E1i)! - `construct intake` sizes a card by a reading budget of its own: 55,000 tokens for XS, S, M and a card of unknown size, 265,000 for L. The budget was computed from `cardContextLineBySize` in `.claude/eddies.json`, so a repository that raised the context line of a session also let its cards grow. A session limit no longer changes how a card is sized or sliced, and the volume seam says the budget is the norm of the size. A repository that had set its own context lines now gets these fixed budgets.

- [#2660](https://github.com/E1i/mikoshi-construct/pull/2660) [`9fb4328`](https://github.com/E1i/mikoshi-construct/commit/9fb4328d1cd2f8026ed6ca958d36b300ff5cc5a2) Thanks [@E1i](https://github.com/E1i)! - Factory: when several window shards are active, the one that ends last is named, whichever was issued first, and the board picks the same one. A shard term is printed with its date, in local time and with the offset, in the handoff status, the owner waits, the shard command, the mode switch and the window panel. A wait that names its term in UTC is still recognised.

- [#2680](https://github.com/E1i/mikoshi-construct/pull/2680) [`abf806b`](https://github.com/E1i/mikoshi-construct/commit/abf806bbddfe2da47aa71851139184a56e28ca38) Thanks [@E1i](https://github.com/E1i)! - Internal: the state of a claim, a hypothesis and a node is derived from what a reader answers. `evaluateFacts` and `deriveModelState` take a `RepositoryFiles` in place of the root, and `src/model/state.ts` imports `node:fs` no more; the doctor, the graph, the atlas and `init` make the reader and pass it. Every state and every message is the same.

- [#2834](https://github.com/E1i/mikoshi-construct/pull/2834) [`d71039e`](https://github.com/E1i/mikoshi-construct/commit/d71039e09b5ad2d9e603b5416de0e072232104a7) Thanks [@E1i](https://github.com/E1i)! - Factory: the supervisor is given its clock. No file of the nodes, the supervisor or the window outside the roots reads the time or makes a process table by itself: the roots hand both on, the vitals of the machine are made when the supervisor starts and not when a module is loaded, and one test in the gate names the file and the line of every such read in the three folders.

- [#2828](https://github.com/E1i/mikoshi-construct/pull/2828) [`8d6bf00`](https://github.com/E1i/mikoshi-construct/commit/8d6bf003f91059e2cc21362ab9534f205a5ea30f) Thanks [@E1i](https://github.com/E1i)! - Factory: the supervisor is given its process table. No parameter in the repository makes one as its default any more, so a caller that forgets the table does not compile instead of reading the real machine, and a test in the gate finds every default that constructs a live or stored table or names one of the builders that make it.

- [#2752](https://github.com/E1i/mikoshi-construct/pull/2752) [`a2c04f4`](https://github.com/E1i/mikoshi-construct/commit/a2c04f4086c21783de1ccaa5a8f901a9c4b8cf6b) Thanks [@E1i](https://github.com/E1i)! - Factory: the composition root of the supervisor only wires. Which task a card gets after a lifted stop and which lift an old wait has are rules of `wait-lifts.ts`, the two queries of the window requests are in their repository, and a test keeps decisions and SQL out of `composition*.ts`. Behaviour does not change.

- [#2607](https://github.com/E1i/mikoshi-construct/pull/2607) [`bbc3fd0`](https://github.com/E1i/mikoshi-construct/commit/bbc3fd0415eac41e25b67879258576c35acf8428) Thanks [@E1i](https://github.com/E1i)! - Factory: the supervisor starts every program through `scripts/ports/child-process.ts`: its background processes, the build of the checkout, the heartbeat root, the sqlite3 shell of the bus snapshot, the board server, `sysctl`, `diff` and `launchctl`. The commands, their arguments, environment, log files and time limits do not change.

- [#2765](https://github.com/E1i/mikoshi-construct/pull/2765) [`22a474d`](https://github.com/E1i/mikoshi-construct/commit/22a474d2540b6c2b475b29406d009ec93dc82486) Thanks [@E1i](https://github.com/E1i)! - Factory: the start of a task moves from `scripts/ports/task-start.ts` to `scripts/ladder/task-start.ts`, the folder of the ladder it belongs to. It stays a composition root, and every importer takes it from the new path. Nothing changes in what it checks, writes or prints.

- [#2761](https://github.com/E1i/mikoshi-construct/pull/2761) [`fdb0dad`](https://github.com/E1i/mikoshi-construct/commit/fdb0dad065429f6b4765fc32ddd5cbc8a732984c) Thanks [@E1i](https://github.com/E1i)! - Factory: the bus core no longer reads or writes `owner_waits`. The two operations over it live in `card-wait-rows.ts` of the card, the names of `card_bodies` and `owner_waits` are declared once each, and a test keeps every table name to one declaration. Behaviour does not change.

- [#2708](https://github.com/E1i/mikoshi-construct/pull/2708) [`5c417c4`](https://github.com/E1i/mikoshi-construct/commit/5c417c4ea0fd1a5cdbd0e5c317e2a69588a8266d) Thanks [@E1i](https://github.com/E1i)! - Factory: only the bus writes the table of test weights. Its recompute card can start while a release plan is open, and the bus also admits one when more than 5% of the measured test files have no weight. The launch and answer nodes put the table back to what main holds in the pull request of any other card, and the red lines of the weight checks say that the bus recomputes the table.

- [#2796](https://github.com/E1i/mikoshi-construct/pull/2796) [`5cd652a`](https://github.com/E1i/mikoshi-construct/commit/5cd652ac4d2061e1a910db112fe24610e1244783) Thanks [@E1i](https://github.com/E1i)! - Factory: the window and the chain of processes are given their clock and their process table. The watch, the loop, the turn watch, the compact hook, the role stop and the request tools take them as required parameters, and only the roots make either of them. An owner stop on a bus with no processes in its tools is refused in words. A seal goes red on a clock or a table made in any other file of the window or in the chain of processes. The window, the watch and the restart behave as before.

- [#2795](https://github.com/E1i/mikoshi-construct/pull/2795) [`67db1c4`](https://github.com/E1i/mikoshi-construct/commit/67db1c4a73d4dd6d0a2fc46488c232195798a930) Thanks [@E1i](https://github.com/E1i)! - attach and doctor take the path of the installed browser lab from `scripts/core/factory-paths.ts`, where the factory's own ports read it too; the path, the settings attach writes and what doctor reports stay the same.

- [#2582](https://github.com/E1i/mikoshi-construct/pull/2582) [`e07b3a5`](https://github.com/E1i/mikoshi-construct/commit/e07b3a5183bc9a997d2172c77078b8baa0008286) Thanks [@E1i](https://github.com/E1i)! - Factory: the making of a pull request from a tree is split by duty. The widening of a card and the gaps of the form each have a file of their own beside `scripts/nodes/launch/tree-pr.ts`, which keeps the refusals, the diff, the commit and the fresh base. Nothing changes in what is refused, widened or published.

- [#2625](https://github.com/E1i/mikoshi-construct/pull/2625) [`d00e6f9`](https://github.com/E1i/mikoshi-construct/commit/d00e6f9a39625e12f6fa01c3ef7a0db590c74882) Thanks [@E1i](https://github.com/E1i)! - Internal: the process that opens the pull request of a tree is given a repository instead of a database connection. `TreePullRequestRepository` has one method for each question and write of that process, and `tree-pr-cli.ts`, the root of that process, binds it together with the environment, which it takes from the composition module. The rows `debt:db:scripts/nodes/launch` and `debt:env:scripts/nodes/launch` leave `contract/ratchet.json`. The text and the branch of the pull request, the check before the push, the refusal codes and the events are the same.

- [#2578](https://github.com/E1i/mikoshi-construct/pull/2578) [`8d075d1`](https://github.com/E1i/mikoshi-construct/commit/8d075d187e938b45558e3e7d5d6dbb6dc714b16b) Thanks [@E1i](https://github.com/E1i)! - Factory: the waits of cards and the queues of the nodes are given repositories instead of a database connection. `scripts/core/card-wait-rows.ts` owns the SQL that writes the table `owner_waits`, `scripts/core/repositories/wait-repository.ts` names what the waits ask for, and `scripts/core/repositories/queue-repository.ts` holds the readings of the queues and of the chains of cards; the composition binds them. `alarm-clears.ts`, `card-waits.ts`, `wait-lifts.ts`, `release-waits.ts` and `derive-queues.ts` import no `node:sqlite`, so the row `debt:db:scripts/supervisor` of `contract/ratchet.json` falls by 5. The candidates, their order, the waits, the alarms and the dedupe keys are the same.

- [#2799](https://github.com/E1i/mikoshi-construct/pull/2799) [`561936b`](https://github.com/E1i/mikoshi-construct/commit/561936b44d8f0794fe55d6a02ac62704c9ad5baf) Thanks [@E1i](https://github.com/E1i)! - Internal: what keeps a card from moving is called an obstacle in the code of `intake`, the board and the event catalog; a wait is only the wait for the owner's answer. No command, flag, record key or printed line changes.

- [#2575](https://github.com/E1i/mikoshi-construct/pull/2575) [`8117ef0`](https://github.com/E1i/mikoshi-construct/commit/8117ef08100838116474e9beef98ed930a8c1764) Thanks [@E1i](https://github.com/E1i)! - window: an amend carries the paths the bus widened on the admission it replaces into the touches of the new body, and its answer lists them; a path the same amend removes stays removed, and a carried new file a later amend removes leaves `creates` too.

- [#2642](https://github.com/E1i/mikoshi-construct/pull/2642) [`7e6fe9f`](https://github.com/E1i/mikoshi-construct/commit/7e6fe9f056eb542b956f3ae00f1cdecb0bfcd539) Thanks [@E1i](https://github.com/E1i)! - Internal: the board of a window, its plan and its counts are given a repository instead of a database connection. `scripts/core/repositories/plan-repository.ts` is the way of the plan fold to the tables of the plan, and `scripts/core/repositories/window-board-repository.ts` answers what the board, the overhead of the cards in flight, the measure of the cards and the counts of the queues read; `board.ts`, `plan-folds.ts`, `card-measure.ts` and `window.ts` of `scripts/window` no longer import `node:sqlite`. The text and the JSON of the board, the exported plan, the counts and the tables a replay builds are the same.

- [#2626](https://github.com/E1i/mikoshi-construct/pull/2626) [`9d2c908`](https://github.com/E1i/mikoshi-construct/commit/9d2c908f6aae7ff8dcb968d04d496f5760699fb3) Thanks [@E1i](https://github.com/E1i)! - Factory: the code that says a window is alive is given a repository instead of a database connection. `scripts/core/repositories/window-presence-repository.ts` answers the live loops, the beats of the windows of a repository, the open cards of the window and the events since a moment, and records the claim and the end of a loop, the beat of a window and of its subagents; the roots of the window and the supervisor bind it where the bus is opened. Six files of `scripts/window` import no `node:sqlite`, so the row `debt:db:scripts/window` of `contract/ratchet.json` falls by 6. The claim of the loop, the other live windows, the beat schedule, the events and their dedupe keys are the same, and a window works on when the bus cannot be read.

- [#2576](https://github.com/E1i/mikoshi-construct/pull/2576) [`9839bc0`](https://github.com/E1i/mikoshi-construct/commit/9839bc0243174d0f1d03b1318d34301929f763d1) Thanks [@E1i](https://github.com/E1i)! - Factory: `scripts/window` reads `process.env` only in its composition roots. The process entries of `tab.ts`, `pre-compact.ts` and `compact-start.ts` are now `tab-root.ts`, `pre-compact-root.ts` and `compact-start-root.ts`; the old files hand the process over to them, so the hooks start what they started before. The loop, the window heartbeat and the list of live agents take the environment from the root that calls them. `debt:env:scripts/window` falls from 6 to 0.

- [#2644](https://github.com/E1i/mikoshi-construct/pull/2644) [`fc104af`](https://github.com/E1i/mikoshi-construct/commit/fc104af6f69e5f7761498f40cc4406e9816a33b5) Thanks [@E1i](https://github.com/E1i)! - Internal: the requests of a window are given a repository instead of a database connection. `scripts/core/repositories/window-request-repository.ts` answers what a request reads and writes, what the sweep of ended window sessions reads and what the tools of a request read; `window-requests.ts`, `window-request-tools.ts`, `window-door.ts`, `takeover-push-release.ts`, `window-session-end.ts` and `requests/context.ts` of `scripts/window` no longer import `node:sqlite`. The words, flags, refusals, events and dedupe keys of the request command are the same.

- [#2615](https://github.com/E1i/mikoshi-construct/pull/2615) [`117a0a9`](https://github.com/E1i/mikoshi-construct/commit/117a0a928e1b4fbf65e3a7a453a5600929841d37) Thanks [@E1i](https://github.com/E1i)! - Factory: the window starts every program through `scripts/ports/child-process.ts`: the client session of the loop and of a tab, the command `miko` routes to, the turn watch, the insurance handoff and the tree cut. The commands, their arguments, environment, terminal, signals and exit codes do not change.

- [#2624](https://github.com/E1i/mikoshi-construct/pull/2624) [`dde2950`](https://github.com/E1i/mikoshi-construct/commit/dde295048aa240fd2d22f5d8cd0858949f16a00e) Thanks [@E1i](https://github.com/E1i)! - Factory: the watch of a window is given a repository instead of a database connection. `scripts/core/repositories/window-watch-repository.ts` reads the open pull requests, the holds of a card, the window's own card without a pull request, its last beat and the last activity of the cards in flight; `scripts/core/repositories/watch-cursor-repository.ts` holds the cursor file with its SQL and its lock. The roots of the watch, the warnings of the board and the start of a task bind them where they hold the connection. Five files of `scripts/window` import no `node:sqlite` any more, so the row `debt:db:scripts/window` of `contract/ratchet.json` falls by 5. What wakes a window, the exit codes, the cursor file and the printed lines are the same.

## 0.52.0

### Minor Changes

- [#2548](https://github.com/E1i/mikoshi-construct/pull/2548) [`d450935`](https://github.com/E1i/mikoshi-construct/commit/d450935e7952e5bc0aea0e868f14ab4dff192a46) Thanks [@E1i](https://github.com/E1i)! - Factory: a technical refusal that does not lift itself raises an alarm at once and wakes the window. A merge refused because the head changes paths outside the touches of its card, or because the pull request targets another base, raises one `ready_unmerged` alarm per head and set of paths. The alarm names the paths, and the recheck every 5 minutes adds no second one. A launch refused with `sandbox_unmet` or `held_tree_changed` raises one alarm beside the stop of its card. An amend of the card clears the alarm of `outside_touches` and of both launch reasons, and a start of the card clears a launch one too.

### Patch Changes

- [#2545](https://github.com/E1i/mikoshi-construct/pull/2545) [`f22afad`](https://github.com/E1i/mikoshi-construct/commit/f22afada7a78f3d007f5d1107da4dd8a5f626809) Thanks [@E1i](https://github.com/E1i)! - Bus: a freed session slot goes first to the continuation of a started card, then to an answer or a review, then to a new launch, across every bus of the machine. A claim is refused while the free slots are not more than the live waiters of a higher rank, and the refusal names what it waits for. A continuation refused a slot is recorded as one `card.waiting` with the reason `session-slot`, and `construct board` shows that card as planned with the wait as its reason, not as in work. A waiter whose card stopped, is held, dropped or closed, or waits for a usage limit keeps no slot, and neither does one whose process is gone.

- [#2547](https://github.com/E1i/mikoshi-construct/pull/2547) [`8ac2c91`](https://github.com/E1i/mikoshi-construct/commit/8ac2c9195ca832210c8ce53b8bf2bb47201e8358) Thanks [@E1i](https://github.com/E1i)! - Intake: a card with an unsettled choice is no longer admitted. A draft now carries `choices`, each with its question, options, answer and who gave it; the field is required, and an empty list needs `choicesChecked`, a sentence saying what was checked. A choice with no answer or an unclear field holds the whole draft with exit `3`, and a bus-wired run opens one owner wait that lists every open choice; a first `--admit` of a card with an unclear field is held the same way. A card of size `L` is refused without `whole`, the reason it cannot be cut. Intake cannot prove that a declared empty list is true.

- [#2541](https://github.com/E1i/mikoshi-construct/pull/2541) [`7a1b33d`](https://github.com/E1i/mikoshi-construct/commit/7a1b33d461d96bf91795736699f94aadcc76bada) Thanks [@E1i](https://github.com/E1i)! - Intake: a bus-wired draft, `--admit`, `--amend` and the window's `bus:request amend` run every new or changed witness field declared red on the base on a throwaway tree of `origin/main` of the repository `--dir` names, in the environment of the witness node, before the card is admitted. A witness that is green there refuses the admission, naming the witness and the fix. A run that could not start, matched no test or ran out of time is no verdict and refuses too. A witness whose test the base does not hold is red by absence and does not run; where the test file computes titles, a name not written there is run to find out, and so is a `-t` pattern with regular expression operators. The witness node now also recognises a test on the base whose title carries regex characters or is written with its `describe` title, and runs it instead of reading it as absent.

- [#2535](https://github.com/E1i/mikoshi-construct/pull/2535) [`f04d62f`](https://github.com/E1i/mikoshi-construct/commit/f04d62fb5adbe4193fc9f288d2a13b94b648527a) Thanks [@E1i](https://github.com/E1i)! - A card session can run vitest in a repository that keeps its cache in `node_modules/.vitest-cache`. The session sandbox denied writes to that directory once it existed, so the pre-push tests could not run. Installed packages, `.bin`, `.pnpm` and `.modules.yaml` stay closed to the session.

- [#2544](https://github.com/E1i/mikoshi-construct/pull/2544) [`2034f7b`](https://github.com/E1i/mikoshi-construct/commit/2034f7b7d039cd7028882a14222ce35656243988) Thanks [@E1i](https://github.com/E1i)! - Intake: a bus-wired draft, `--admit`, `--amend` and the window's `bus:request amend` refuse a card with `who: shift` whose `touches` or `creates` reach a path the client closes to card sessions, such as `.claude/skills/**`. The refusal names the paths and the fix: take them out, or give the card to the window with `who: window`. Nothing is admitted. Such a card used to be admitted and to stop at its launch. A card with `who: window` and a path under `.claude/hooks`, which the owner patch flow carries, are not refused.

- [#2537](https://github.com/E1i/mikoshi-construct/pull/2537) [`e1f57d2`](https://github.com/E1i/mikoshi-construct/commit/e1f57d2ac7f6957527735003829f917d07ec829d) Thanks [@E1i](https://github.com/E1i)! - The board's plan vs fact block has a norm for every card size: 15 minutes for XS, 30 for S and M, 60 for L. It compares the norm with the median time of a size without the owner wait, in place of the mean of the whole time, and shows under each size the medians of the fact, work, owner wait and idle. Owner waits of one card that are open at the same time count their shared minutes once.

- [#2543](https://github.com/E1i/mikoshi-construct/pull/2543) [`f49087a`](https://github.com/E1i/mikoshi-construct/commit/f49087a7e1e38ad37a5ca3d419bcba63043f8c3a) Thanks [@E1i](https://github.com/E1i)! - `init` no longer pins a pnpm open to GHSA-jg5c-8mvg-5wph. A pnpm on the path below 12.10.0, the first patched version, or none, pins 12.10.1; from 12.10.0 up the version on the path is pinned as it is. The doctor's `pnpm-floor` item follows the same rule and offers `corepack use pnpm@12.10.1`. This repository itself moves to pnpm 12.10.1, and es-toolkit is held at 1.53.1 or later (GHSA-mc5p-3gj7-h877).

- [#2538](https://github.com/E1i/mikoshi-construct/pull/2538) [`9722917`](https://github.com/E1i/mikoshi-construct/commit/972291798e6a844ed636faf4b654c80aa29af5fc) Thanks [@E1i](https://github.com/E1i)! - Intake: a draft, an `--admit` and an `--amend` whose witness name filter selects no test are refused at write time, naming the witness, the file and the fix, and nothing is admitted. The filter is judged against the card's head when the card has one, and against the base otherwise, where a witness red on the base may still name a test not written yet. A test file the card creates is not read as missing. The witness run: a positive control or invariant on a test file the card creates, whose filter finds no test because the head does not carry that test yet, is logged as not run instead of refused, and the witness node records it unchecked, not green.

## 0.51.0

### Minor Changes

- [#2513](https://github.com/E1i/mikoshi-construct/pull/2513) [`3729ba6`](https://github.com/E1i/mikoshi-construct/commit/3729ba60f72f12cdf1c6a0809a509e90f6e2d2e5) Thanks [@E1i](https://github.com/E1i)! - The owner drops a card with one command: `construct-answer '#N' "drop: <reason>"`. It works for a card with or without an admitted body, uses the owner's word once and records the reason. A dropped card leaves the lanes, the backlog and the board, stays in the history, and its number is never given out again. A card that has ended is refused, and so is a card with a live session, which is stopped first.

- [#2505](https://github.com/E1i/mikoshi-construct/pull/2505) [`f1452c9`](https://github.com/E1i/mikoshi-construct/commit/f1452c952dd6b3923b1512835a2031ab1231feae) Thanks [@E1i](https://github.com/E1i)! - What a shipped tool writes into your repository no longer shows up as untracked files or turns your lint red. The construct block of `.gitignore` now covers `.playwright-cli/`, `playwright-report/` and `test-results/`, and the shipped ESLint config of every preset ignores those folders together with `coverage/` and `.pnpm-store/`.

- [#2524](https://github.com/E1i/mikoshi-construct/pull/2524) [`50fe635`](https://github.com/E1i/mikoshi-construct/commit/50fe635d86b9037f23d42cfaee8ee2303b8d0abd) Thanks [@E1i](https://github.com/E1i)! - The frontend lint bans follow the packages a repository carries, not the preset it chose. In a monorepo, the `eslint.config.mjs` that `construct init --preset monorepo` writes forbids state classes (`classList.add`, `remove`, `toggle`, `replace`) and inline style writes in the `src/` of every web package, beside the restrictions that package already had. A web package added later gets the bans from the next `construct sync --apply`, as long as the file is still the one the construct wrote; a `construct.json` written before this release needs no edit. Without a web package the config does not change, and an `eslint.config.mjs` you wrote yourself is left alone.

- [#2507](https://github.com/E1i/mikoshi-construct/pull/2507) [`e66ea1f`](https://github.com/E1i/mikoshi-construct/commit/e66ea1f65fbf3ba1ac15b9b567d951257c7bc1e2) Thanks [@E1i](https://github.com/E1i)! - The frontend rules follow the packages a repository carries, not the preset it chose. When the repository root, or a package directly under `apps/`, `packages/`, `libs/` or `services/`, shows a web sign (an `index.html`, or a dependency such as `vite`, `vue`, `react-dom` or `astro`), `construct init` writes the CSS rules whatever the preset, so a monorepo with `apps/web` gets them. In a repository that already has a construct, `construct sync` lists the file and `construct sync --apply` writes it. The file is `.claude/rules/css.md`, or `.cursor/rules/css.mdc` with `--ai cursor`. A package anywhere else is not read. `construct soulkill --json` names the signs of each workspace package it reads in `workspacePackages[].webSigns`.

### Patch Changes

- [#2510](https://github.com/E1i/mikoshi-construct/pull/2510) [`cd61577`](https://github.com/E1i/mikoshi-construct/commit/cd61577894e0e423ae42e072738902b246f7f103) Thanks [@E1i](https://github.com/E1i)! - `intake --draft` no longer gives a second number to a card the bus already holds. A draft card with the same name and the same task text as an admitted card, whatever its state and also after the bus archived it, refuses the whole draft. The refusal names the admitted card, its state and the command that edits it (`pnpm bus:request amend --card N`). A shared name alone is not a match.

- [#2521](https://github.com/E1i/mikoshi-construct/pull/2521) [`1d850fc`](https://github.com/E1i/mikoshi-construct/commit/1d850fc92a7d167038eb628fdd092341e7590005) Thanks [@E1i](https://github.com/E1i)! - `bus:request amend` now makes the last two edits of a written card that had no command. `--clear-unclear <field>` removes the answered `unclear:` line of that field and refuses a field with no such line. `--revive` puts a stopped, closed or dropped card back in the queue under its own number. It refuses a card whose work was merged, a card that has not ended, and a card whose stop still waits for the owner's answer.

- [#2516](https://github.com/E1i/mikoshi-construct/pull/2516) [`6baf6d4`](https://github.com/E1i/mikoshi-construct/commit/6baf6d41cfd6f29cd21659600c6e947ad83bc2ea) Thanks [@E1i](https://github.com/E1i)! - `intake` refuses a card whose `depends` names a card the bus does not hold, and the line names the card and the parent. The refusal covers `--draft`, `--admit` and a parent an amend adds; another card of the same draft and an archived card are still accepted, and intake with no bus keeps marking the field unclear. A card admitted earlier with such a parent now raises one `dependency_absent` board alarm on the next launch pass, with the amend that repairs it.

- [#2496](https://github.com/E1i/mikoshi-construct/pull/2496) [`b7a4e4f`](https://github.com/E1i/mikoshi-construct/commit/b7a4e4fbd950ac54c343380032070c989d92757b) Thanks [@E1i](https://github.com/E1i)! - The board no longer prints `no blocker recorded` for a planned card that stands behind the held head of its own launch lane. The line now names that head and the reason recorded for it (`waits behind [#5](https://github.com/E1i/mikoshi-construct/issues/5): the lane is full`). The card's own hold, owner wait, open depends and head reason still come first.

- [#2515](https://github.com/E1i/mikoshi-construct/pull/2515) [`ce9fa8e`](https://github.com/E1i/mikoshi-construct/commit/ce9fa8e983d70a8648e68d0c2d43d71a8174a936) Thanks [@E1i](https://github.com/E1i)! - An amend that carries new owner words (`--owner-words`) now restarts a pull request stopped at the review round limit. The bus starts one answer session on the new card body, reviews the push that follows, and merges only after a pass on it. An amend without new owner words still reopens nothing.

- [#2528](https://github.com/E1i/mikoshi-construct/pull/2528) [`4d616bc`](https://github.com/E1i/mikoshi-construct/commit/4d616bc7a53fb45d1c3a8654442697cbf5db83fe) Thanks [@E1i](https://github.com/E1i)! - `owner:answer` on a wait past the review round limit reads the first word of the answer. `continue` or `answer` is recorded as continue-fixes on the current head, as before. `merge` or `accept` binds `allow-merge` for the head with the owner's words and queues the merge task; the card body does not change. Any other answer, such as a cut, is bound to the card as the owner's words, with no continue-fixes label and no reopened review round.

- [#2520](https://github.com/E1i/mikoshi-construct/pull/2520) [`e88b78c`](https://github.com/E1i/mikoshi-construct/commit/e88b78c3f064ba1d78bbf4e0c1cae34f773b31ab) Thanks [@E1i](https://github.com/E1i)! - `construct board` now prints `held: <reason>` for a card the owner holds, as the board page and `pnpm board` already did. Before, the terminal board printed another blocker or `no blocker recorded` for that card. The line goes away once the hold is released, and a takeover by the window still prints no such line.

- [#2526](https://github.com/E1i/mikoshi-construct/pull/2526) [`220a2e0`](https://github.com/E1i/mikoshi-construct/commit/220a2e01a0be9587c95029be269016becdda4909) Thanks [@E1i](https://github.com/E1i)! - Intake no longer adds to a card's touches a file beside a touched file that imports it, or a helper that a covering test imports: touches name the files the card changes, and launch widens a real edit of an importer or a test file itself. Each admission or amend of a card that carries a `corrected: touches — (absent) → <path>` line with one of those two retired reasons drops that line and takes the path out of the touches. A line that only quotes or resembles one stays, and so does its path.

## 0.50.0

### Minor Changes

- [#2429](https://github.com/E1i/mikoshi-construct/pull/2429) [`5257c82`](https://github.com/E1i/mikoshi-construct/commit/5257c8213a23aae45e7f3d6f7a1b67e4a4224354) Thanks [@E1i](https://github.com/E1i)! - `construct-factory --gh-account <login>` chooses the GitHub account the `gh` calls of the factory and the sessions it starts run under (resumed card sessions and `git` pushes still follow the active one), in any repository including the factory's own checkout, whichever account is active; `--gh-account none` clears the choice. The choice is kept in the keep-alive agent, and reinstalling the owner's agent with `pnpm bus:agent --apply` keeps it. Without the flag the factory uses the active `gh` account: it no longer picks one by itself from the access to `origin`. An account an earlier version recorded by itself stays until `--gh-account none` clears it. When `gh` holds no token of the chosen account, the call fails with a line that names it, and a write GitHub answers with 404 names the account it ran under and the flag.

- [#2443](https://github.com/E1i/mikoshi-construct/pull/2443) [`b7322c5`](https://github.com/E1i/mikoshi-construct/commit/b7322c555f6d733602dafc3b7aa3956f0f2f73a5) Thanks [@E1i](https://github.com/E1i)! - A repository can declare a `visual` adapter in `construct.json` or `.construct/attach.json`: its style paths, its markup paths and the patterns that mark logic in that markup. `construct intake` then adds a `visual:` line to a drafted card that stays inside those paths and has a geometry witness, and the factory's review of such a change reads the before and after screenshots and the diff. A logic pattern in a changed line, a path outside the adapter, missing or stale screenshots, or a witness that is not green gives the ordinary review. With no adapter declared nothing changes. Required CI and the merge stay the same.

### Patch Changes

- [#2433](https://github.com/E1i/mikoshi-construct/pull/2433) [`cca7bbd`](https://github.com/E1i/mikoshi-construct/commit/cca7bbddcf8b76361db48126594c376ed7fee494) Thanks [@E1i](https://github.com/E1i)! - An amend no longer grows the card body: `intake --admit` removes the "shared with" notes an earlier admission left in the body before it writes its own, and keeps every other line. A shared note about a file under a test root is no longer written to the body; the corrections of the `card.admitted` event still carry it.

- [#2420](https://github.com/E1i/mikoshi-construct/pull/2420) [`00ae160`](https://github.com/E1i/mikoshi-construct/commit/00ae160e2f865927d7926781e071cb441971dbf8) Thanks [@E1i](https://github.com/E1i)! - The answer queue finds the cards stopped on a question from owner reads joined in TypeScript: the stops and turns from the events, the card and its lane from the card reads, the pull request from its own reader. The joined SQL text `latestQuestionStops` is gone, the candidates and their exclusions stay the same, and the ratchet row `overlaps:bus-read` is 0.

- [#2470](https://github.com/E1i/mikoshi-construct/pull/2470) [`c5d6e12`](https://github.com/E1i/mikoshi-construct/commit/c5d6e12558a4dd5e5f68d904669a410a7de85731) Thanks [@E1i](https://github.com/E1i)! - The board's bus binding no longer imports the bus core: `src/commands/board/bus-binding.ts` exports only `boardBusBindingOf(readings)`, which takes the bus readings as a port, and the two composition roots, `src/program.ts` and `scripts/cli/board-root.ts`, each bind `BOARD_BUS` with the real bus readings. `src/program.ts` is the only file under `src/` that imports a bus-owned file, and the published CLI reaches the same bus file it reached before.

- [#2447](https://github.com/E1i/mikoshi-construct/pull/2447) [`0df2ea8`](https://github.com/E1i/mikoshi-construct/commit/0df2ea8cf719d6d8f3d07b8e3b71915f497da57a) Thanks [@E1i](https://github.com/E1i)! - The live board is now the newest version on the machine: `construct board` and the factory's board daemon ask the running server for its version, stop an older one and start in its place, and open one of the same or a newer version. In the board header `[v]` opens a tree of the live buses with each one's open owner waits, worked by mouse or by arrows, Enter and Esc. A click or Enter on a row of the CONFIG and DAEMONS trees no longer opens the handoff dialog as well.

- [#2398](https://github.com/E1i/mikoshi-construct/pull/2398) [`80abf5c`](https://github.com/E1i/mikoshi-construct/commit/80abf5c7787379629b1775263842525e6ec77fda) Thanks [@E1i](https://github.com/E1i)! - The board now gets its bus reads as an injected port and no longer imports a bus-owned file. The bus reads are bound once, in `src/commands/board/bus-binding.ts`; `src/program.ts` takes that port for `construct board`, and `scripts/cli/board-root.ts` takes it for `pnpm board`, which now starts there. The board timer period comes through the page port, as its stale-tick count does. The bus panel and row shapes the board reads (`BusPanelRow`, `BusPanelQuery`, `EventRow`, `TaskRow`, `OwnerWait`) are declared in `src/commands/board/`. `readBoard` now takes the board port as its second argument. No output changes.

- [#2343](https://github.com/E1i/mikoshi-construct/pull/2343) [`dced5a5`](https://github.com/E1i/mikoshi-construct/commit/dced5a5cbaf6cac14665a0aed7120c33d699733d) Thanks [@E1i](https://github.com/E1i)! - The DAEMONS hover card on the board now opens in the page's top layer, so the Miko terminal panel and the services frame no longer cover or clip it. It opens below its bay, or above it when there is no room below, stays inside the window, and follows the bay when the page scrolls. Its colours and fonts are the same as before.

- [#2454](https://github.com/E1i/mikoshi-construct/pull/2454) [`4faa0d9`](https://github.com/E1i/mikoshi-construct/commit/4faa0d9c193a55b2cc5f236454633c7f1d64a4d9) Thanks [@E1i](https://github.com/E1i)! - The live board has a QUEUE panel: the launch lanes as a text tree, in the order their cards start. A waiting card says which card and which file it waits for, or which cards it depends on. A lane with a running card is open; every other lane is folded into one line with its reason. The tree comes from events the board already reads, with no further bus query.

- [#2383](https://github.com/E1i/mikoshi-construct/pull/2383) [`7e829e7`](https://github.com/E1i/mikoshi-construct/commit/7e829e7ed5ea14d5eea1f775c87f50cab0d9d947) Thanks [@E1i](https://github.com/E1i)! - One live board server now serves every bus on the machine. `construct board` run from any repository opens that repository's board (`?repo=<id>`) on the running server, not the board of whichever repository raised it. With more than one live bus the header shows `[v]`, which opens a list of buses with each one's open owner waits. The board terminal opens in the folder of the repository the tab shows, and a reloaded or auto-updated tab keeps its terminal: the page keeps the token in the tab's sessionStorage, which closing the tab forgets.

- [#2391](https://github.com/E1i/mikoshi-construct/pull/2391) [`b1ac44b`](https://github.com/E1i/mikoshi-construct/commit/b1ac44b1f35d59fbc4aa0f1a51dd1e594d0fa609) Thanks [@E1i](https://github.com/E1i)! - The board terminal fits its block like a native terminal: the grid follows the size of its screen through the official xterm fit addon, served beside xterm, and every resize of the screen or the window reaches the shell as its new columns and rows. The block folds under its own `[-] TERMINAL` header, and folding it keeps every shell. A shell now outlives its socket: the server keeps it and a bounded copy of its recent screen, pings every terminal socket and drops one that stops answering, and the page reconnects to the same shell, replays its screen, and shows each tab as live, reconnecting or lost, sending no input while the link is down. A shell is held by one page at a time: a page whose shell another page took shows it lost and does not take it back on its own, and each tab carries a close mark that ends its shell.

- [#2381](https://github.com/E1i/mikoshi-construct/pull/2381) [`74e3405`](https://github.com/E1i/mikoshi-construct/commit/74e34051c2ad37d4524cd9b20f1dbcb935e1eefc) Thanks [@E1i](https://github.com/E1i)! - Intake records the closure of a card's touches at admission (generated twins, following importers, covering tests, changeset, template↔hook parity pairs) and marks R1 and owner paths as an owner plan; the answer node reads that recorded closure instead of recomputing a narrower one, so a path inside the closure opens no touches wait.

- [#2430](https://github.com/E1i/mikoshi-construct/pull/2430) [`0c0a117`](https://github.com/E1i/mikoshi-construct/commit/0c0a1172f3e69956e214aa64d5082759aba9694c) Thanks [@E1i](https://github.com/E1i)! - The decisions readers take the bus as a port: `card-decisions.ts` and `decisions/index.ts`, `read.ts` and `projection.ts` import no bus-owned file, and the composition root and the process roots bind the real one. `pnpm decisions` now starts through `scripts/cli/decisions-root.ts`. The ratchet row `gate:bus` falls from 558 to 530.

- [#2379](https://github.com/E1i/mikoshi-construct/pull/2379) [`653d187`](https://github.com/E1i/mikoshi-construct/commit/653d18786489aebf60dd54a2c04879029447b59c) Thanks [@E1i](https://github.com/E1i)! - The factory certifies and runs in a repository only what the installed package holds: the consumer smoke installs the packed tarball into its own npm prefix, and owner waits print package bins.

- [#2423](https://github.com/E1i/mikoshi-construct/pull/2423) [`a7ad301`](https://github.com/E1i/mikoshi-construct/commit/a7ad301aa8fe7f237d6de0e789ae356e91a64a84) Thanks [@E1i](https://github.com/E1i)! - `contract/factory.json` is now only the index of the files in `contract/factory/`: it names every concept file by section and holds no contract data. The contract is read from the concept files, and the package ships that folder. A package or a ref that still carries the whole file is read from it where the version and ratchet checks compare against an older state.

- [#2407](https://github.com/E1i/mikoshi-construct/pull/2407) [`4c7f2b2`](https://github.com/E1i/mikoshi-construct/commit/4c7f2b2665dd5ce0647c8d6c50d49039546f2076) Thanks [@E1i](https://github.com/E1i)! - The test-run selector reads the list of global files from `contract/factory/globals.json`, the concept file of the factory contract's globals section, instead of opening the whole `contract/factory.json`. The files it lists and the full run each of them takes do not change.

- [#2408](https://github.com/E1i/mikoshi-construct/pull/2408) [`479e17f`](https://github.com/E1i/mikoshi-construct/commit/479e17f82ef13ed97c1fa4aa47734455ca3116ca) Thanks [@E1i](https://github.com/E1i)! - The launch node's tree-pr step tells whether a card tree carries the factory contract from `contract/factory/index.json`, the root concept file of that contract. It falls back to `contract/factory.json` for a tree cut before the concept files. The rebuild it runs and the files it commits do not change.

- [#2416](https://github.com/E1i/mikoshi-construct/pull/2416) [`ca7a33b`](https://github.com/E1i/mikoshi-construct/commit/ca7a33be7fa2fa1aa4bc6ad84cd428d1df273d8a) Thanks [@E1i](https://github.com/E1i)! - The touch-scope policy reads the placement graph — the modules, composition roots, composition imports and exclusions of the module section — from the concept files under `contract/factory/`, one file or bucket per concept, through `placementGraphOfConcepts`. It reads the same graph `placementGraphOf` reads from `contract/factory.json`, and a missing or unreadable section still reads as no graph.

- [#2399](https://github.com/E1i/mikoshi-construct/pull/2399) [`26ddf51`](https://github.com/E1i/mikoshi-construct/commit/26ddf515ded1a3df4a4b959d4404bdfa2cb1be15) Thanks [@E1i](https://github.com/E1i)! - The bus treats every file under `contract/factory/` as part of the factory contract that `pnpm contract:update` rebuilds, as it already treated `contract/factory.json`. When a card tree's changes come out of a merge with a fresh `main`, a conflicting concept file takes main's version, is rebuilt and is added back into the merge commit. A concept file the rebuild writes is now counted with the factory contract it belongs to, not as an edit the session made outside its touches. `scripts/core/generated-files.ts` owns the folder as a rebuilt pathspec, and both `tree-pr.ts` and `main-merge.ts` read it from there.

- [#2410](https://github.com/E1i/mikoshi-construct/pull/2410) [`a555a7f`](https://github.com/E1i/mikoshi-construct/commit/a555a7f15a82f8a8f20826039254211f92a5364e) Thanks [@E1i](https://github.com/E1i)! - A generated file no longer holds a merge. `scripts/core/generated-files.ts` now records, for each generated file, the generator that writes it and that generator's inputs. This covers `scripts/cli/board-page/ui-version.json` (a new `declarations/generated/` row) and the parts under `contract/factory/`. The merge node and the answer node no longer refuse such a file as outside the card's touches when one of its generator's inputs is in the touches, or when its text at the head is the same as on `main`. The answer node lists it as followed, not as a widening. The authority guard no longer reads the text of a generated file whose generator has inputs: it judges the source changes in the same diff. A file that no generator writes is refused as before.

- [#2441](https://github.com/E1i/mikoshi-construct/pull/2441) [`16b3dc3`](https://github.com/E1i/mikoshi-construct/commit/16b3dc30d19b1355fa009ed58d302f3de06ba501) Thanks [@E1i](https://github.com/E1i)! - `scripts/construct/geometry-witness.mjs`, a new carrier beside `browser-witness.mjs`, compares the geometry of a base and a head: the rounded box of every visible element and the scroll width of the document, on every page and width it is given. It exits 0 only when something was compared and no page outside the affected ones differs, 1 when one does, and 127 when a page could not be loaded on either side. It writes a before and an after screenshot of every affected page and of every page that differs.

- [#2436](https://github.com/E1i/mikoshi-construct/pull/2436) [`2eade16`](https://github.com/E1i/mikoshi-construct/commit/2eade16bd6c4a879736bc61e75e24abd7f5c9e09) Thanks [@E1i](https://github.com/E1i)! - `construct-factory` enables its keep-alive agent before it loads it, so an agent disabled in launchd no longer fails with `launchctl bootstrap` exit 5. A reload prints in one line what it did: enabled the agent, unloaded a loaded one, loaded it. When `launchctl` refuses both the enable and the bootstrap, the failure line carries both reasons.

- [#2405](https://github.com/E1i/mikoshi-construct/pull/2405) [`4e61ead`](https://github.com/E1i/mikoshi-construct/commit/4e61ead4876806becb75a3eaded239c5ee77c716) Thanks [@E1i](https://github.com/E1i)! - `scripts/cli/board-page.ts` is cut under 800 lines: its constants move to `scripts/cli/board-page/constants.ts`, the bus-down panel, handoff and snapshot reading to `bus-panel.ts`, and the card, handoff and decisions dialogs with the runs reading to `runs-html.ts`. The `lines:scripts/cli/board-page.ts` row leaves the ratchet. The board renders the same page.

- [#2392](https://github.com/E1i/mikoshi-construct/pull/2392) [`9777e50`](https://github.com/E1i/mikoshi-construct/commit/9777e50b059e2d04aa3a92d98d10738f8eacfd21) Thanks [@E1i](https://github.com/E1i)! - The user-facing strings now live split under `src/ui/lore/`: the `Lore` shape, `LORE`, `PLAIN_LORE`, what both registers share and the forecast lines each in a file of their own, none over 800 lines, with `src/ui/lore/index.ts` the one entry. `src/ui/lore.ts` and `src/ui/expect-lore.ts` are gone, and the `lines:src/ui/lore.ts` row leaves the ratchet. No output changes.

- [#2411](https://github.com/E1i/mikoshi-construct/pull/2411) [`2539020`](https://github.com/E1i/mikoshi-construct/commit/25390204b7b5c471ad82096d5d3608154630945b) Thanks [@E1i](https://github.com/E1i)! - An outside-touches stop that names a directory (`<dir>/`) is now covered when the card's touches hold `<dir>/**` or any path under `<dir>/`, so the launch hold lifts once the card is amended; a file path still needs its exact touch.

- [#2413](https://github.com/E1i/mikoshi-construct/pull/2413) [`ad63f8f`](https://github.com/E1i/mikoshi-construct/commit/ad63f8f62bcbc4bed3766c73d480f00198708618) Thanks [@E1i](https://github.com/E1i)! - The owner decisions have one home: the file name `owner-decisions.md` and the query for a decision naming a card now live in `scripts/policy/decisions/`, and the `overlaps:owner-decisions` row of the ratchet falls to 0.

- [#2409](https://github.com/E1i/mikoshi-construct/pull/2409) [`2936983`](https://github.com/E1i/mikoshi-construct/commit/2936983b006f3f5c129f9ab665a4f24321a834db) Thanks [@E1i](https://github.com/E1i)! - An owner move (`owner.launch`, `owner.requeue`, `owner.stop`, `owner.takeover`) run as a request from the owner's own shell writes the owner's word for that move into the owner channel itself, so `miko request owner.requeue --task …` from the installed package goes through without a separate `construct say` naming a pnpm line the repository does not have. Run from an agent, window or card session, it writes no word and the bus refuses the move as before.

- [#2401](https://github.com/E1i/mikoshi-construct/pull/2401) [`83f9b76`](https://github.com/E1i/mikoshi-construct/commit/83f9b76d30b3db255667c419dd4513a606e0b5e8) Thanks [@E1i](https://github.com/E1i)! - The plan gate on the board now reads `contract/ratchet.json` of the repository the board reads. The plan line lists every violation row above 0 with its value (`ratchet: gate:bus 3, parts-undeclared 2`), or `ratchet: every row 0`; `threshold` and `lines-scope:*` are parameters and are never listed or counted. The gate is due only when no card is left and every violation row is 0. A missing or unreadable `contract/ratchet.json` shows as such on the line and keeps the gate open.

- [#2461](https://github.com/E1i/mikoshi-construct/pull/2461) [`8bd05f7`](https://github.com/E1i/mikoshi-construct/commit/8bd05f7a334f1ac3dd9f61c50f41a441131ebb2f) Thanks [@E1i](https://github.com/E1i)! - The answer node takes the bus as a port: no file under `scripts/nodes/answer/` imports a bus-owned file. The composition root builds `ANSWER_BUS` and hands it over with the card transitions and the answer parts, and the readers of a card's session and tree take the bus as their first argument.

- [#2444](https://github.com/E1i/mikoshi-construct/pull/2444) [`005fc1d`](https://github.com/E1i/mikoshi-construct/commit/005fc1de9149282612b83aecb4e1a9f60098b06a) Thanks [@E1i](https://github.com/E1i)! - The launch node takes the bus as a port: no file of `scripts/nodes/launch/` imports a bus-owned file. The launch root binds `LAUNCH_BUS` from the composition root, the candidates, lanes, executor, host gate, withdrawal and report collection receive it as an argument, and the board, intake and the window's amend hand it to the launch readings they call.

- [#2445](https://github.com/E1i/mikoshi-construct/pull/2445) [`1772354`](https://github.com/E1i/mikoshi-construct/commit/1772354fc249d2195fef858f9c829739f60464e5) Thanks [@E1i](https://github.com/E1i)! - The merge node takes the bus as a port: no file of `scripts/nodes/merge/` imports a bus-owned file. The merge worker binds `MERGE_BUS` from the composition root, and the merge candidates read the bus through the reads that travel inside the rules they are handed.

- [#2457](https://github.com/E1i/mikoshi-construct/pull/2457) [`098f30f`](https://github.com/E1i/mikoshi-construct/commit/098f30fa7a95703fea5d654c46d4cf8f8d905a99) Thanks [@E1i](https://github.com/E1i)! - The restart, update and witness nodes take the bus as a port: no file of `scripts/nodes/restart/`, `scripts/nodes/update/` or `scripts/nodes/witness/` imports a bus-owned file. Each worker reads its bus from the composition root and hands it down as an argument, and the window passes the role writes to the role functions the same way.

- [#2449](https://github.com/E1i/mikoshi-construct/pull/2449) [`785b548`](https://github.com/E1i/mikoshi-construct/commit/785b5486fbaaf129d4335aedd080a36d7e7dc0c8) Thanks [@E1i](https://github.com/E1i)! - The review node takes the bus as a port: no file of `scripts/nodes/review/` imports a bus-owned file. The review worker reads `REVIEW_BUS` from the composition root and hands it to the executor, the reviewer, the depth sources, the tail intake and the pull request writers as an argument.

- [#2462](https://github.com/E1i/mikoshi-construct/pull/2462) [`b2171eb`](https://github.com/E1i/mikoshi-construct/commit/b2171eb05b0d2dd25322fc730b257263c5b9f2be) Thanks [@E1i](https://github.com/E1i)! - The remaining factory seams outside the nodes and the supervisor now take the bus as an injected port and no longer import a bus-owned file. The entries behind `pnpm card`, `mutate`, `task:start`, `intake`, `bus:import`, `conveyor:measures`, `decisions:add` and `release:evidence` each start from a root under `scripts/cli/` that binds the bus, and the `construct-intake` bin starts from `dist/scripts/cli/intake-root.js`. Commands, flags, exit codes and output do not change.

- [#2412](https://github.com/E1i/mikoshi-construct/pull/2412) [`3c1939e`](https://github.com/E1i/mikoshi-construct/commit/3c1939e75adb35e688ef38a3fbc5d26a652fc1f0) Thanks [@E1i](https://github.com/E1i)! - `intake --amend '#N' --priority <p>` with no other flag records the new priority and nothing else: the card's touches, card line, decision and notes stay as admitted, even when files outside the touches now import a touched file. The closure check and its corrections run only on an amend that edits the card itself, such as `--touches`.

- [#2480](https://github.com/E1i/mikoshi-construct/pull/2480) [`c8761b8`](https://github.com/E1i/mikoshi-construct/commit/c8761b8ee27e320e26cc6a0676882085299a0777) Thanks [@E1i](https://github.com/E1i)! - The command definitions move out of `src/program.ts` into `src/command-tree.ts`, which takes the board bus as a parameter and imports no bus-owned file; `src/program.ts` keeps only the binding. The contract generator, `pnpm intake` and `pnpm mutate` build their commands from the new module. The holds reader of the watch and the board, and the board page timer, take their bus reads as a parameter too, and the board thread of `bus:run` starts at `scripts/cli/board-root.ts`. No command, flag, help text or output changes.

- [#2424](https://github.com/E1i/mikoshi-construct/pull/2424) [`89c4137`](https://github.com/E1i/mikoshi-construct/commit/89c413711af0d580b185978d71452323a640bf1b) Thanks [@E1i](https://github.com/E1i)! - The quality readers take the bus as a port: `prepush.ts`, `card-runs.ts`, `check-catalog.ts`, `check-matrix.ts` and `witness-records.ts` import no bus-owned file, and the pre-push entry and the node workers bind the real one. `checks:catalog` and `checks:matrix` now start through the pre-push entry. The ratchet row `gate:bus` falls from 578 to 565.

- [#2435](https://github.com/E1i/mikoshi-construct/pull/2435) [`307ac68`](https://github.com/E1i/mikoshi-construct/commit/307ac680051abe701a1c94317d84ee6ddbdd2102) Thanks [@E1i](https://github.com/E1i)! - The policy rules take their bus reads as a value: `policy.ts`, `shards.ts`, `shard.ts` and `round-limit-decision.ts` import no bus-owned file, and the composition root binds the real reads. The merge, close and round rules do not change. `pnpm shard` now starts through `scripts/cli/shard-root.ts`. The ratchet row `gate:bus` falls from 530 to 516.

- [#2384](https://github.com/E1i/mikoshi-construct/pull/2384) [`3658387`](https://github.com/E1i/mikoshi-construct/commit/3658387ad14687aad37e2366139d181122196e64) Thanks [@E1i](https://github.com/E1i)! - The launch node derives a card session's sandbox from the card contract in one place: write on every path of the touches, created paths and the closure recorded at admission, plus the gate commands. A contract that writes `package.json` or the lockfile adds the install to the gate commands. A `.claude/hooks` path, named or planned at admission, goes to the owner patch flow. A contract that writes a path the client denies every session (`.claude/settings*.json`, `.claude/skills`, `node_modules`), or holds a glob that covers one, is refused at launch with its reason, before any tree is cut or session started.

- [#2427](https://github.com/E1i/mikoshi-construct/pull/2427) [`4d86284`](https://github.com/E1i/mikoshi-construct/commit/4d862847270a6104b2cb50d36240b4712d8a9c5b) Thanks [@E1i](https://github.com/E1i)! - The session entries take the bus as a port: `slot.ts`, `report.ts`, `witness-fields-backfill.ts`, `heartbeat.ts` and `handoff-check.ts` import no bus-owned file and read it through the composition root, which now lists them among its importers. The ratchet row `gate:bus` stays at 558.

- [#2426](https://github.com/E1i/mikoshi-construct/pull/2426) [`6da89f4`](https://github.com/E1i/mikoshi-construct/commit/6da89f49603c1da3c5053a665dc276ba9faa2849) Thanks [@E1i](https://github.com/E1i)! - The session libraries take the bus as a port: `chain.ts`, `window-live.ts`, `tasks.ts` and `eddies-measure.ts` import no bus-owned file, and the restart role, the window files, `task-close.ts` and the ladder journal hand in the real reads. The ratchet row `gate:bus` falls from 565 to 558.

- [#2382](https://github.com/E1i/mikoshi-construct/pull/2382) [`4883cd9`](https://github.com/E1i/mikoshi-construct/commit/4883cd9115a981dfc17a8dda538182622027b1e4) Thanks [@E1i](https://github.com/E1i)! - The bus carries a total route table: every card state and event has a next node, and a test fails on a missing pair. A dead end the table sends to a node raises its alarm without asking the owner, a card that depends on a dropped card raises an alarm for the window, and a fast-lane pull request behind main on a green head is a merge candidate, so an owner card in that state gets its owner merge wait.

- [#2455](https://github.com/E1i/mikoshi-construct/pull/2455) [`a7ac512`](https://github.com/E1i/mikoshi-construct/commit/a7ac512fd657b57dc5a74a791a7f4f949f3d4e11) Thanks [@E1i](https://github.com/E1i)! - A project generated from the `node-frontend` preset now starts from a `vite` without GHSA-p4f5-76q4-ffq7: its range is `^8.3.7` instead of `^8.2.0`, which admitted the vulnerable releases.

- [#2432](https://github.com/E1i/mikoshi-construct/pull/2432) [`f0e77c1`](https://github.com/E1i/mikoshi-construct/commit/f0e77c1646a4dcbfc20cc4a4e987d9c17a5d779d) Thanks [@E1i](https://github.com/E1i)! - The window readers take the bus as a port: `board.ts`, `operator-work.ts`, `plan-export.ts`, `tab.ts`, `window-agents.ts` and `window-prs.ts` import no bus-owned file and receive their reads from the caller, and the entries `card-measure.ts`, `handoff-write.ts` and `window-subagents.ts` take the real bus from the composition root. The ratchet row `gate:bus` stays at 530: the window row frees its test once all three window slices are merged.

- [#2434](https://github.com/E1i/mikoshi-construct/pull/2434) [`a413f42`](https://github.com/E1i/mikoshi-construct/commit/a413f42e9f42976aa9c1461584a0497a09083b7b) Thanks [@E1i](https://github.com/E1i)! - The window request handlers take the bus as a port: the files of `scripts/window/requests/` and `window-request-tools.ts` import no bus-owned file and receive their reads and writes from `windowRequestBus()`, and the entries `window-requests.ts` and `owner-command.ts` take the real bus from the composition root. A request runner composed without the port refuses every read and write by name, not only the holds.

- [#2437](https://github.com/E1i/mikoshi-construct/pull/2437) [`d64dcc7`](https://github.com/E1i/mikoshi-construct/commit/d64dcc77fa976b6418b29cd78b89ed07ed866009) Thanks [@E1i](https://github.com/E1i)! - The window session loop takes the bus as a port: the twelve files of `scripts/window/` behind `watch`, `turn-watch`, `loop`, `exit` and `window` import no bus-owned file. The five entries read `WINDOW_SESSION_BUS` from the composition root, and the cursor store, the window heartbeat, the window session ends and the role records receive their reads and writes as arguments.

## 0.49.0

### Minor Changes

- [#2345](https://github.com/E1i/mikoshi-construct/pull/2345) [`d01adae`](https://github.com/E1i/mikoshi-construct/commit/d01adae23929156440e90fe8a1906ac3a2d54f2c) Thanks [@E1i](https://github.com/E1i)! - `construct board` with no flag, outside a window or card session, now serves the live board and the owner terminal on `127.0.0.1` prints the tokened address and opens it in the browser (`open` on macOS, `xdg-open` on Linux, with the `127.0.0.1` address as the only argument and no shell); when a live board already answers to the owner token it opens that one instead of starting a second server. `--terminal` is gone. The factory's keep-alive runs the server as the `BOARD_SERVER` daemon shown under DAEMONS and starts it again after a failed exit, and a minute after an exit 0 (a live board already answers) so it takes over once that board stops; the daemon never opens a browser, and its output is sent nowhere so the token reaches no log. `board.html` on disk never carries the token and shows "open the live board" in place of `«+»`; on the live page `«+»` opens a shell with no other command. The token and same-origin checks on the page, the `board-*.js` files and the shell are unchanged.

- [#2305](https://github.com/E1i/mikoshi-construct/pull/2305) [`3ee563f`](https://github.com/E1i/mikoshi-construct/commit/3ee563f8dfb2e82bda1d41f90ea78fc08e567670) Thanks [@E1i](https://github.com/E1i)! - The board terminal now opens a real shell. `construct board --terminal` answers an admitted `POST /shell` by opening your default shell — `$SHELL` on macOS and Linux (`/bin/sh` when it is unset), PowerShell or `%ComSpec%` on Windows — in the folder the server was started in, through `node-pty`, and the WebSocket on `/shell/<id>` carries its bytes both ways. `node-pty` is an optional dependency, loaded only when a shell is asked for; without it the request still answers 501 and the board names the install line. The Miko block draws the terminal: a tab strip with `+`, a tab per shell named by its folder, a short HELP of `construct say` examples, and, with no terminal running, a dim NO SHELL plate. `construct board --terminal` now also serves the board page and the xterm assets itself and prints the address to open it at, so the terminal talks to a same-origin endpoint with no CORS; the page carries the token on `POST /shell` and as a WebSocket subprotocol. The page loads the xterm script, from that server, only when a shell opens; `node-pty` stays out of `dist/cli.js` and is loaded from your install.

- [#2295](https://github.com/E1i/mikoshi-construct/pull/2295) [`a7ed614`](https://github.com/E1i/mikoshi-construct/commit/a7ed6148b6b2c9060bb2f71363cc8533673a89a3) Thanks [@E1i](https://github.com/E1i)! - `construct board --terminal <port>` starts the board terminal server: bound to 127.0.0.1 only, it admits a request only with the owner token in `~/.construct-owner/board-terminal.token` (written for the owner alone on the first start), refuses with 403 any request carrying a window or card session's marks, and refuses to start inside such a session. A shell is asked for only by an admitted `POST /shell`; this build carries no terminal yet, so that request answers 501 and starts nothing. A port of 0, or none, lets the system choose. The security invariant on spawns gains its one exception for the owner's shell behind this server, and the lint policy lets only `src/commands/board/pty.ts` import `node:child_process` for it.

- [#2303](https://github.com/E1i/mikoshi-construct/pull/2303) [`aacd2a3`](https://github.com/E1i/mikoshi-construct/commit/aacd2a30e1e0659691da4ccda5dab58d6017e7a3) Thanks [@E1i](https://github.com/E1i)! - The board terminal server takes a WebSocket on `/shell/<id>` beside `POST /shell`, on the same 127.0.0.1 listener. The upgrade passes the same checks in the same order: a window or card session's marks are refused with 403, a request without the owner token with 401, and an id no shell was opened under with 404; only then is the socket accepted and handed to that shell. Opening a shell is now asynchronous, and a shell that fails to open answers 500. This build still carries no terminal, so `POST /shell` answers 501 and no socket is accepted.

- [#2376](https://github.com/E1i/mikoshi-construct/pull/2376) [`a62c0e2`](https://github.com/E1i/mikoshi-construct/commit/a62c0e22f38d348f34e21f81d8b6034febd65e29) Thanks [@E1i](https://github.com/E1i)! - A generated project's window runs the second client only through `node scripts/construct/codex-read-only.mjs <tree> <prompt>`, a new template script that spawns `codex exec --json -s read-only -C <tree> -- <prompt>` with no shell and refuses any other arguments. The project's `.claude/settings.json` allows that one command, runs it outside the sandbox, asks before an edit of the script and denies the sandbox a write to it; no allow rule names a direct `codex exec` call.

- [#2362](https://github.com/E1i/mikoshi-construct/pull/2362) [`e2ee722`](https://github.com/E1i/mikoshi-construct/commit/e2ee722ea86b4609cbde3ef787b9787f6b5d5609) Thanks [@E1i](https://github.com/E1i)! - `construct limit` takes `--sessions`, `--workers`, `--load-per-core` and `--review-model`. The published `construct` names `construct-intake limit` for them, which writes `limit.json` and logs each change on the bus with who made it (`owner` from a terminal, `miko` from a window session). The review model moves from `CONSTRUCT_REVIEW_MODEL` into `limit.json`, and the variable now only overrides it. The board shows the limits as a CONFIG tree under DAEMONS, and a click on a row puts the matching `construct-intake limit` command into the board terminal's prompt.

### Patch Changes

- [#2214](https://github.com/E1i/mikoshi-construct/pull/2214) [`d355175`](https://github.com/E1i/mikoshi-construct/commit/d3551757b3bc3070b3e3074d5388a571dd2bd11c) Thanks [@E1i](https://github.com/E1i)! - A task key now carries the kind of action it stands for, so a key that one action consumed no longer blocks another action on the same head. `keyOf` takes a generic `:act-<name>` segment on answer and update tasks. The node names the action: `scripts/nodes/answer/answer-action.ts` names an answer to a head whose verdict is `changes` `verdict-<id>`, after the `review.recorded` event it answers, and `scripts/nodes/update/update-action.ts` names an update derived while a CI rerun is due on its head `ci-rerun`. Every answer query on a changes head derives one key, and a new changes verdict on an unchanged head and card body gets an answer task of its own (case [#2526](https://github.com/E1i/mikoshi-construct/issues/2526)). The needs-update update the order asks for after a rerun on that head keeps its plain key and is queued (case [#2209](https://github.com/E1i/mikoshi-construct/issues/2209)). A dead-end `board.alarm` names the latest finished task that one of the selecting queues holds on the card's current head (`scripts/supervisor/requeuable-key.ts`). It falls back to the card's latest task key only when no such task exists, so a window requeue reaches the queue that would move the card. The witnesses test the three bus-free leaves; the bus scenarios live in `ci-cancelled-rerun.test.ts` and `red-ci-pr-waits-for-nobody.test.ts`, so gate:bus stays 667.

- [#2225](https://github.com/E1i/mikoshi-construct/pull/2225) [`30021cd`](https://github.com/E1i/mikoshi-construct/commit/30021cd0498f743dcc23a4c604e5c14248dd884c) Thanks [@E1i](https://github.com/E1i)! - `BACKFILL_SOURCE` moves from the bus-owned `scripts/core/identifiers.ts` to `scripts/ports/identifier-shapes.ts`; `scripts/core/queue.ts` and `scripts/core/backfill-source.ts` import it from there, and `backfill-source.ts` keeps re-exporting it, so the card module no longer reaches into the bus for it. gate:bus measures 667, unchanged.

- [#2221](https://github.com/E1i/mikoshi-construct/pull/2221) [`b66b331`](https://github.com/E1i/mikoshi-construct/commit/b66b3319fdd79b4ff6af991cd2e1a5e762a5b338) Thanks [@E1i](https://github.com/E1i)! - The board draws DAEMONS as a tree. The head reads `INSTALLED · N` and adds a dashed `0 LOADED` chip when no daemon is loaded. Each daemon is one row with a small horizontal bay holding its SD card turned on its side: a loaded card sits fully in with its LED lit, a sleeping one sticks out of the slot with its LED off. The row shows the daemon's name, its state and its mutation count, and opens to its mutations only; the hover pane on the card still names the daemon, its state, its description and its mutations.

- [#2236](https://github.com/E1i/mikoshi-construct/pull/2236) [`686ec62`](https://github.com/E1i/mikoshi-construct/commit/686ec6224644b7f46e60f7c2a98ea27a91641be2) Thanks [@E1i](https://github.com/E1i)! - The board's overhead reading carries a `ledger` for today's closed cards: per card its time by part, plan (`planMs`, the size norm) against fact (`factMs`), and its sessions by role; and the day's spend split by `launch`, `answer`, `review` and `window`. A session with no model or spend reads `UNREAD`, never 0. "Today" is the owner's UTC+7 day, for the ledger and for the daily overhead summary alike. The ledger and the day's summary are rebuilt only when a new card end lands on the bus; heartbeats are folded from a watermark, so a board build reads only the heartbeats it has not seen yet. Reading a card's overhead takes fewer bus queries, and no longer scans every owner-wait close since the card started.

- [#2251](https://github.com/E1i/mikoshi-construct/pull/2251) [`f1cfd0b`](https://github.com/E1i/mikoshi-construct/commit/f1cfd0b288a3f6bc521e48ef01642aedf336977e) Thanks [@E1i](https://github.com/E1i)! - The board draws a LEDGER section under BUS in place of the OVERHEAD ICE tiles, on days when cards closed and only for today's closed cards: TIME and EDDIES chips; a donut of where the time went by cost type; a donut of eddies by role (launch, answer, review, window); plan against fact per card size as diverging bars around the size norm; and a drill down of the top cards by eddies, each opening to its sessions by role, folded except the first. What the bus does not record is drawn as "not on the bus yet" or UNREAD, never 0, and the fold state survives a rewrite of the page. The terminal board no longer prints overhead lines on its services screen.

- [#2241](https://github.com/E1i/mikoshi-construct/pull/2241) [`7a09bd9`](https://github.com/E1i/mikoshi-construct/commit/7a09bd9d95b3c690278444516a2de0492de7d348) Thanks [@E1i](https://github.com/E1i)! - The board draws Miko as a tree beside the DAEMONS tree, in two columns. The root names the fixer, its model and the mode chip; under it sit where, window (the version, the status chip and the handoff as `[KB / tok]`, or a dashed `NONE` with no handoff), shard (the scope, when it ends in local time and how much is left, or a dashed `NO SHARD`), the CTX and SPENT gauges, the loaded skills, and a CRAWLERS branch with the live crawlers, which at zero reads `LIVE · 0` with `FLATLINED`. Every node opens and closes with `[-]`/`[+]`, and a closed node stays closed when the board writes the section again. The handoff tokens are counted once per change of the handoff file.

- [#2190](https://github.com/E1i/mikoshi-construct/pull/2190) [`85d6ddf`](https://github.com/E1i/mikoshi-construct/commit/85d6ddfabe5ba7232a30c38992f405ec82a10026) Thanks [@E1i](https://github.com/E1i)! - The module graph has no boundary violation left. Board, release and window imported node and session files that sat outside those modules' contracts. The contracts now name those files: the session's expected-time, launch's candidates and lane assignment, the review and update executors, restart's role and role readings, close's task-close and task-merged, and the answer executor. No `may_use` or layer changed. The ten `boundary:*` rows are gone from `contract/ratchet.json`. One witness now checks that the tree has no boundary violation and the ratchet holds no boundary row, and it includes the law that card imports nothing from intake, plan or quality.

- [#2307](https://github.com/E1i/mikoshi-construct/pull/2307) [`f3749aa`](https://github.com/E1i/mikoshi-construct/commit/f3749aafb0b4475cc62be34c0c9c99e3cf5aff7a) Thanks [@E1i](https://github.com/E1i)! - `BUSY_TIMEOUT_MS`, `DECISION_IN_FORCE`, `DECISION_ARCHIVED` and the `BusEvent` interface move from the bus-owned `scripts/core/db.ts` into a new leaf `scripts/ports/bus-shapes.ts`, and `prOf` from `scripts/core/identifiers.ts` into `scripts/ports/identifier-shapes.ts`. `db.ts` and `identifiers.ts` import them from there and keep re-exporting them, so no importer changes yet; values and types are unchanged.

- [#2270](https://github.com/E1i/mikoshi-construct/pull/2270) [`a17ce77`](https://github.com/E1i/mikoshi-construct/commit/a17ce773f581441aefc69b2b4ea00317cfcc2e08) Thanks [@E1i](https://github.com/E1i)! - A card's dead end that no window recipe names is diagnosed by a scan agent on a copy of the bus, not in the window: `pnpm bus:copy <dir>` copies `bus.snapshot.db` into the agent's directory and never opens the live `bus.db`, and the window gets back only the cause and the move.

- [#2226](https://github.com/E1i/mikoshi-construct/pull/2226) [`7612705`](https://github.com/E1i/mikoshi-construct/commit/7612705c682f53074ef9b618a49233a2d61b1ddf) Thanks [@E1i](https://github.com/E1i)! - The four ladder CLIs (`approve`, `brief-finish-cli`, `hash`, `morse-approve`) no longer read card bodies through `busCardBodies(busPath)`: each binds the read-only bus port `readOnlyBusAt(defaultBusPath(), BUS_CONTRACT.openReadOnly)` at its own root — the binding from `scripts/core/bus-readings.ts`, the opener injected from the bus adapter contract, so the readings the product bundles import no SQLite opener — and passes it to `cardBodyReaderOf` in `scripts/intake/parking-reads.ts`, which also gains `cardBodiesOf` and `parkedDependsOf` over the same port; the card-body SQL stays in parking-reads. The path forms stay, now delegating to the port forms, for the importers whose slices have not moved yet; gate:bus measures 667, unchanged.

- [#2255](https://github.com/E1i/mikoshi-construct/pull/2255) [`8f9cb3a`](https://github.com/E1i/mikoshi-construct/commit/8f9cb3ac22dfe0c175b47859c54ce007c98369e5) Thanks [@E1i](https://github.com/E1i)! - The nodes importers of the card partners pass the bus port bound at a node root instead of a bare database or bus path. `composition.ts` makes `cardTransitions()` carry the hold port (`busOf: cardBusOfTheBus`). It binds the card-body reader to a read-only bus (`cardBodiesAt`) and hands the nobody-holds port to the answer source. `answer-worker.ts` and `merge-worker.ts` pass `{ ...suppliedCards, busOf: cardBusOfTheBus }` to their executors. Those executors read the hold through `cardHoldOn`, `answersWithdrawnByAClosedHoldOn` and `queueAgainOn` on that port. `answer-source.ts` `ownerHoldOf` takes the port, `strandedAnswers` takes the nobody-holds port, and the answer, launch and review roots read card bodies through `cardBodiesAt`.

- [#2242](https://github.com/E1i/mikoshi-construct/pull/2242) [`9b1bf0a`](https://github.com/E1i/mikoshi-construct/commit/9b1bf0ac11601483ae50f9abdf42b73b2c7d26a1) Thanks [@E1i](https://github.com/E1i)! - The supervisor's card partners — `scripts/core/card-hold.ts`, `scripts/core/cards-nobody-holds.ts`, `scripts/core/pr-folds.ts`, `scripts/core/inbox.ts` and `scripts/supervisor/card-waits.ts` — gain, for every export that reads or writes the bus, a form that takes an injected bus port (`CardBus`: the `CardReads` contract grown by the event, task and append operations these partners make, with the SQL kept in `scripts/core/bus-readings.ts`). `scripts/supervisor/composition.ts` binds the port as `cardBusOfTheBus` beside `busCardReads`, and the supervisor importers (`composition.ts`, `dead-ends.ts`, `derive-queues.ts`, `wait-lifts.ts`, `run.ts`) pass it instead of a bare database. The ended-card close of owner waits gets its own narrow port bound only inside the owner-wait folds, so its write stays reachable from the reducer alone. The db forms stay, now delegating to the port forms, for the importers whose slices have not moved yet; gate:bus measured by gateNumbers is 666, equal to `contract/ratchet.json`, unchanged.

- [#2278](https://github.com/E1i/mikoshi-construct/pull/2278) [`804241b`](https://github.com/E1i/mikoshi-construct/commit/804241b6142490c1433858f5fbe4ddc84125b388) Thanks [@E1i](https://github.com/E1i)! - The window, owner and cli importers of `scripts/core/card-hold.ts`, `scripts/core/inbox.ts` and `scripts/intake/parking-reads.ts` call their port-taking forms with a bus port bound at each family's root: `windowRequestBus()` binds the hold port of the window requests, `owner/inbox.ts` passes the card bus to `runInboxOn`, and the handoff check and handoff write read parked depends through a read-only bus port. `window/requests/reach.ts` no longer re-exports the db-taking card-hold forms. `gate:bus` as `gateNumbers` measures it (`scripts/contract/ratchet.ts`) is 666, equal to the value `contract/ratchet.json` records, so the row stays where it is.

- [#2193](https://github.com/E1i/mikoshi-construct/pull/2193) [`01c0f82`](https://github.com/E1i/mikoshi-construct/commit/01c0f82f0665da19545b230d0fbe908b335eb57e) Thanks [@E1i](https://github.com/E1i)! - The board and the card command no longer import `scripts/core/card-readings.ts`. Card reads now go through a module contract: `scripts/core/card-reads.ts` holds the `CardReads` interface and its row types and imports nothing from the bus, and `busCardReads(db)` in `scripts/core/bus-readings.ts` supplies the event and task reads. The board's composition root wires the two together. A witness reads the eight importers as text and fails if any of them imports `card-readings`, type-only imports included.

- [#2203](https://github.com/E1i/mikoshi-construct/pull/2203) [`80270cf`](https://github.com/E1i/mikoshi-construct/commit/80270cfae63fb673558777cfd353caf426b9eed4) Thanks [@E1i](https://github.com/E1i)! - `construct cost` reads ended cards, spend turns, ladder runs and legacy lines through the bus module contract (`busCardReads`, `cardReadsOf`) instead of `card-readings.ts`.

- [#2204](https://github.com/E1i/mikoshi-construct/pull/2204) [`060dd56`](https://github.com/E1i/mikoshi-construct/commit/060dd5611d3e550dcc787301fa54a76f2061ad6a) Thanks [@E1i](https://github.com/E1i)! - The intake readers no longer import `scripts/core/card-readings.ts`. `cardContract` takes a card's last heartbeat through the module contract (`cardReadsOf(db, busCardReads(db))`, types in `scripts/core/card-reads.ts`). `busHeldCards` builds the held-card map from that contract's cards and the bus's card ids in events. A witness reads `scripts/intake/bus-intake.ts` and `scripts/intake/card-contract.ts` as text and fails if either imports `card-readings`, type-only imports included.

- [#2219](https://github.com/E1i/mikoshi-construct/pull/2219) [`a24b61e`](https://github.com/E1i/mikoshi-construct/commit/a24b61ee013dcfd4c38daa59fd1774d6666ab58b) Thanks [@E1i](https://github.com/E1i)! - The twenty-one node sources no longer import `scripts/core/card-readings.ts`: they read cards and owner waits through `cardReadsOf(db, busCardReads(db))` and the pure SQL fragments of `scripts/core/card-reads.ts`, which gains ten reads built on its existing queries; gate:bus measures 667, unchanged.

- [#2208](https://github.com/E1i/mikoshi-construct/pull/2208) [`2ed24ba`](https://github.com/E1i/mikoshi-construct/commit/2ed24ba2890d8a2c61696ab2164c5b7a19db77e5) Thanks [@E1i](https://github.com/E1i)! - The policy decisions readers no longer import `card-readings`. Card states come from the `CardReads` contract. Wait ids come through `DecisionEventReads.waitIdsAmong`, which `DECISION_EVENT_READS` wires in at the composition root.

- [#2209](https://github.com/E1i/mikoshi-construct/pull/2209) [`0337b8e`](https://github.com/E1i/mikoshi-construct/commit/0337b8e2fb08a66915b76747d0f4f44e2ccccca7) Thanks [@E1i](https://github.com/E1i)! - The supervisor no longer imports `scripts/core/card-readings.ts`. `liveness-judge`, `composition`, `heartbeat`, `derive-queues`, `wait-lifts`, `dead-ends` and `run` take their card and owner-wait reads through the module contract (`cardReadsOf(db, busCardReads(db))`, types in `scripts/core/card-reads.ts`). `CardReads` gains `cardsWithAState`, `cardsAmong`, `closedWaitIds`, `waitStatesAmong`, `openWaitEventsByCard` and `openDecisionWaitsOfCard`. The two card reads are derived from `cardsWithTheirLines`. The owner-wait reads add four SQL literals on `owner_waits` to `scripts/core/card-reads.ts` (`CLOSED_WAIT_IDS`, `WAIT_STATES_AMONG`, `OPEN_WAITS_OF_CARDS`, `OPEN_DECISION_WAITS_OF_THE_CARD`), copies of the queries `card-readings.ts` still holds for its other callers until it is deleted. A witness reads the seven supervisor files as text and fails if any of them imports `card-readings`, type-only imports included. gate:bus measures 667, unchanged.

- [#2213](https://github.com/E1i/mikoshi-construct/pull/2213) [`0d59051`](https://github.com/E1i/mikoshi-construct/commit/0d590513ce158b8b615a533dacc406e247b40764) Thanks [@E1i](https://github.com/E1i)! - The window no longer imports `scripts/core/card-readings.ts`. The fourteen window sources (`window-requests`, `watch`, `turn-watch`, `window-request-tools`, `window-session-end`, `window-agents`, `board`, `window-prs` and the request executors `drop`, `owner-wait-close`, `amend`, `tree-cut`, `context`, `owner-answer`) now get their card and owner-wait reads through the module contract (`cardReadsOf(db, busCardReads(db))`, types in `scripts/core/card-reads.ts`). The request executors share one `CardReads` that `RequestContext` holds. `CardReads` gains five members: `ownerWaitOf`, `openWaitsOfCard`, `openCardWaits`, `bodyLineOf` and `cardsOfWho`. `ownerWaitOf` and `waitStatesAmong` use one SQL read of the wait rows. `openCardWaits` and `openWaitEventsByCard` also share one read. `cardsOfWho`, the card states and the priorities are built from `cardsWithTheirLines` and `cardBodyLanes`. A witness reads the fourteen window files as text and fails if any of them imports `card-readings`, including type-only imports. gate:bus measures 667, unchanged.

- [#2191](https://github.com/E1i/mikoshi-construct/pull/2191) [`7047685`](https://github.com/E1i/mikoshi-construct/commit/7047685e62fdf80cbb660952f90897ede3e33007) Thanks [@E1i](https://github.com/E1i)! - A `close-delivered` request for a PR the bus has no record of now names the GitHub read when that read did not answer 200: the refusal gives the status and GitHub's message (or what the read threw), and says to ask again once GitHub answers. "Not recorded by the bus" is kept only for a PR GitHub answered as not found.

- [#2372](https://github.com/E1i/mikoshi-construct/pull/2372) [`25cc953`](https://github.com/E1i/mikoshi-construct/commit/25cc9532665503c421fc7d10f7bfd271f51450be) Thanks [@E1i](https://github.com/E1i)! - The second client's headless command runs outside the sandbox in launch, answer and review, beside browser-lab: the current Codex CLI starts a local app-server the sandbox forbids, so `codex exec` exited 1 in all three. The role policy holds the one exclusion list; the sandboxed session settings and the settings the Claude adapter passes a client-default review session both read it, and no card grant repeats it. The consumer smoke reads what the product passes and no longer grants the second client's hosts to the sandbox, since a command outside it takes no allowed domains.

- [#2268](https://github.com/E1i/mikoshi-construct/pull/2268) [`cf91999`](https://github.com/E1i/mikoshi-construct/commit/cf91999f6cb328b8a255f1861adfdbc1c448a455) Thanks [@E1i](https://github.com/E1i)! - cli: `construct limit --quiet on|off` writes a `quiet` flag into the machine-wide `limit.json`, keeping every other limit in the file; a file without it reads as off. Nothing reads the flag yet: the window's wake filter that does lands with a separate change.

- [#2371](https://github.com/E1i/mikoshi-construct/pull/2371) [`f338931`](https://github.com/E1i/mikoshi-construct/commit/f338931685819f8ee1beb1578645ae6cd19aa3c0) Thanks [@E1i](https://github.com/E1i)! - The consumer smoke no longer stalls a release. Its consumer and role trees live at fixed paths under the smoke directory, cleaned on every run, and are recorded as trusted once in the client's config, so the client applies their permissions. A command that runs outside the sandbox, such as browser-lab, gets no allowed domains, and every role session starts with the account token, so `gh` reads the same repositories in answer and review as in launch. The status goes to the repository named by the checkout's origin remote, and a post that fails leaves the status `failure` with GitHub's answer, never `pending`.

- [#2306](https://github.com/E1i/mikoshi-construct/pull/2306) [`7ce5764`](https://github.com/E1i/mikoshi-construct/commit/7ce5764cd32b1efb8fe1862fa71bbb7d998d46f7) Thanks [@E1i](https://github.com/E1i)! - The factory contract builder no longer imports the bus. It reads the bus table list, the card version, the card version key and the unrecorded version from the source text of the modules that own them, so `contract/factory.json` keeps the same values and the factory contract files gain no edge into the bus core.

- [#2340](https://github.com/E1i/mikoshi-construct/pull/2340) [`d62ba8a`](https://github.com/E1i/mikoshi-construct/commit/d62ba8a8b3449cb8d2a7ea9e01e017190eed96b7) Thanks [@E1i](https://github.com/E1i)! - `construct cost` and `construct doctor --factory` read the bus only through a port the program injects at its root: the cost readers (`readLedger`, `readBusTasks`, `readCheapTasks`, `cheapForecastOf`, `readCheapClasses`, `endedCards`) take a `CostBus`, and `factoryLiveness` and `factoryChecklist` take a `LivenessBus`. The cost, ledger, liveness and factory-checklist files no longer import any file the bus owns, and the liveness query no longer carries SQL of its own. Command output does not change.

- [#2267](https://github.com/E1i/mikoshi-construct/pull/2267) [`1fcc377`](https://github.com/E1i/mikoshi-construct/commit/1fcc377094f2ed4daf4bd8fe39e6f88d761a3700) Thanks [@E1i](https://github.com/E1i)! - A crawler reaches the board within a poll of the window watch instead of up to five minutes late: when the window's subagent journal changes on a SubagentStart or a SubagentStop, the watch writes an extra window.heartbeat at once, with the same fields as the scheduled one. The five-minute schedule is unchanged, and a beat lost to a locked bus is retried on the next poll.

- [#2171](https://github.com/E1i/mikoshi-construct/pull/2171) [`66806a4`](https://github.com/E1i/mikoshi-construct/commit/66806a408907978411b194a29570bd828da404cf) Thanks [@E1i](https://github.com/E1i)! - Cutting a card's tree no longer refuses a local branch that holds no commit off main. When the card's branch already exists and its tip is an ancestor of `origin/main`, the tree is cut on it, reset to `origin/main`, and the cut says so. A branch with commits of its own is still refused, and the refusal names how many.

- [#2195](https://github.com/E1i/mikoshi-construct/pull/2195) [`159b43a`](https://github.com/E1i/mikoshi-construct/commit/159b43a99e9014d9177fe1909915c3baa60d3508) Thanks [@E1i](https://github.com/E1i)! - `layers:check` no longer holds the directory contour rules: the ranked contours `policy`, `nodes`, `supervisor`, `window`, `intake` and `cli`, each `*-imports-nothing-to-its-right` rule, `ladder-imports-no-ranked-contour`, `no-factory-contour-imports-ladder` and `nodes-import-no-other-node` are gone from `.dependency-cruiser.mjs`, and with them all 127 rows of `.dependency-cruiser-known-violations.json`, which stays and is empty. The module-graph boundary check (`scripts/contract/module-graph/boundary.ts`) is the one guard of module boundaries. The rules that are not directory contours stay: `bus-core-imports-no-service`, `src-imports-no-script`, `core-imports-no-factory`, `takes-event-names-from-core`, `no-circular-bus-core` and `composition-module-only-from-its-listed-roots`.

- [#2185](https://github.com/E1i/mikoshi-construct/pull/2185) [`ebb457b`](https://github.com/E1i/mikoshi-construct/commit/ebb457b65186b064392b6819aa4a4ac96ba4c159) Thanks [@E1i](https://github.com/E1i)! - A question whose answer follows from the decisions in force no longer opens an owner wait. An answer round that asks to grow a row of `contract/ratchet.json` (gate:bus included) gets the bus's own refusal under D-1019 (D-1002 for gate:bus), naming the route: cut the edge, move the constant to a leaf, or run the witness on the bus fake. Intake refuses a draft whose declared imports grow a boundary row, import a composition root, or reach the bus core from a witness test, and names the nearest allowed home from the module model.

- [#2228](https://github.com/E1i/mikoshi-construct/pull/2228) [`77fbd97`](https://github.com/E1i/mikoshi-construct/commit/77fbd977fc6d24ad7b63b2ed379fdad3e58662db) Thanks [@E1i](https://github.com/E1i)! - The fast lane now merges: the bus composition wires the fast-lane reading into its candidate rules, so a window edit whose diff reads low risk is no longer a review candidate and the merge executor merges it on green CI with no review pass, publishing the review status as the fast lane. A review that asked for changes, a diff that reaches R1, R2, the bus core, a contract or a registry, or more than ten files keeps the ordinary path.

- [#2110](https://github.com/E1i/mikoshi-construct/pull/2110) [`8c4d88a`](https://github.com/E1i/mikoshi-construct/commit/8c4d88af7c9a4113409616406585ee55f6249ff7) Thanks [@E1i](https://github.com/E1i)! - A window edit whose diff reads low risk can become a merge candidate on green CI with no review: the merge node's candidate pass takes a fast-lane reading that admits a row when its recorded diff touches no R1, R2, bus core, contract or registry path and no more than ten files, and the row still waits for its turn in its group. The bus composition does not wire the reading yet, and the merge executor still asks for a review pass at the lease; both land with a separate change.

- [#2165](https://github.com/E1i/mikoshi-construct/pull/2165) [`b9cb654`](https://github.com/E1i/mikoshi-construct/commit/b9cb654021b7d36bbf1311ff0fed7da0f4ddb4d2) Thanks [@E1i](https://github.com/E1i)! - Intake now admits a witness that adds a new test to a test file the base already holds: when the witness is red on the base, a `-t` that selects no test in the base copy of the file is the lawful red, not a dead filter. A `-t` that is a file path, an invariant witness whose `-t` selects nothing on the base, and a test file neither on the base nor in the card's creates are still refused.

- [#2168](https://github.com/E1i/mikoshi-construct/pull/2168) [`674368f`](https://github.com/E1i/mikoshi-construct/commit/674368fc3f88de86163f8e129b5e2354f734a9ad) Thanks [@E1i](https://github.com/E1i)! - `construct intake` now refuses a draft card whose milestone is not in the repository's milestone list, with the same refusal `intake --admit` and `task:start` give, so a card intake parks is one `task:start` accepts.

- [#2222](https://github.com/E1i/mikoshi-construct/pull/2222) [`d59a306`](https://github.com/E1i/mikoshi-construct/commit/d59a30622a6a800f128dddb6c68fcd7378921f7a) Thanks [@E1i](https://github.com/E1i)! - Intake widens a card's touches at admission with the files its session would otherwise stop on, and names the files it shares with live cards, and refuses a first admission whose own touches cross more than four code areas, naming the cut.

- [#2325](https://github.com/E1i/mikoshi-construct/pull/2325) [`ad56a0a`](https://github.com/E1i/mikoshi-construct/commit/ad56a0a34faab96239a8ec325af4b106e78313df) Thanks [@E1i](https://github.com/E1i)! - A ladder stop is judged a card fall or a host fault from the session's final result and its stderr only, no longer from the whole session stream: a tool output inside the session that merely mentions `EAGAIN`, `EMFILE`, `connection refused` or `HTTP 503` no longer suppresses a real card fall. An unreadable report still records the fall.

- [#2212](https://github.com/E1i/mikoshi-construct/pull/2212) [`95d27e0`](https://github.com/E1i/mikoshi-construct/commit/95d27e023add25d9d5502e08d7ee5251021f4172) Thanks [@E1i](https://github.com/E1i)! - The lane chain no longer serializes the factory. A card in an open release is chained only behind cards whose touches really intersect its own, or that it shares a depends edge with. Each of those cards must be live or planned in an open release, and a queued card in no release never binds a planned one. On every lay, `rechainByRelease` re-checks each entry of a waiting card's `after`. An entry that is ended, no longer intersects or no longer binds is dropped. A chain whose `after` empties sends the card to `chooseLane` again, which gives it the next free lane. When a launch slot is free and a planned card has no unmerged depends and no touch intersection with a live card, but it was laid on an earlier tick and has not started, `layLanes` raises a `board.alarm` with reason `idle_slot` naming the card. The alarm is raised once per card and admission.

- [#2216](https://github.com/E1i/mikoshi-construct/pull/2216) [`ae27666`](https://github.com/E1i/mikoshi-construct/commit/ae2766637810dede6f6d4cde1eed2e390b2f6285) Thanks [@E1i](https://github.com/E1i)! - Lanes live only in the bus. `construct intake --move #N --to lane-<n>` now writes `card.moved` with `{ lane }` alone and touches no file. Nothing lists, creates, renames into or deletes a `parking/lane-*` folder any more: the journal import admits no card from one, and close leaves one alone. The lane assigner keeps a moved card in its lane across reflow and rechain until the card is admitted or deferred again, so it launches from its new lane on the next tick. A lane is never headed by a held card, or by a card of a later release while a card of an earlier release queues in it.

- [#2192](https://github.com/E1i/mikoshi-construct/pull/2192) [`9542fd7`](https://github.com/E1i/mikoshi-construct/commit/9542fd7a89f42432fb43561bf8488c71c23cafa0) Thanks [@E1i](https://github.com/E1i)! - The launch node now has a composition model, `architecture/composition/launch.yaml`, rendered into `architecture/composition/launch.md`, drawn as the code runs it today. Every route starts at the `LaunchNode`: its start of a cheap or ladder card, and in `stopEnded` the continuations at the context line, after an overspend, after a body amend or a boundary handoff and after the usage-limit reset, the waits for the reset and for a ladder approval, the probe close, the card's own pull request, and in `stopWithoutPullRequest` the retry under load, the relaunch on its tree after a prepush timeout and the continuation of a tree that lacks its packages before the stops. `continuation.ts`, `report-collect.ts` and `body-amend.ts` are evidence the node reads, not routers. A continued session reopens the same card in the same tree, and each card keeps its own tree, branch and pull request; the picker of [#2645](https://github.com/E1i/mikoshi-construct/issues/2645) and the resume into the next tree of [#2526](https://github.com/E1i/mikoshi-construct/issues/2526) change the model together with their code.

- [#2197](https://github.com/E1i/mikoshi-construct/pull/2197) [`8a16975`](https://github.com/E1i/mikoshi-construct/commit/8a16975e4ab6e6f46d2ea03e34cf3c4aaa46a321) Thanks [@E1i](https://github.com/E1i)! - When a card's session ends, the launch node can now say whether that session should move on to another card. `LaunchNode.nextCard` picks the first card in start order that has no file collision with the ending card (checked by `overlapPath`), touches the same module or one in the same layer (checked by `modulesOf`, ignoring test and changeset paths), and whose dependencies are met. It names that card as the continuation. The session exits instead when it has reached its context line or when no such card is queued. This adds the decision only: the bus does not act on it yet. Starting the session in the next card's tree is [#2526](https://github.com/E1i/mikoshi-construct/issues/2526), and the composition model changes with it.

- [#2331](https://github.com/E1i/mikoshi-construct/pull/2331) [`3c59795`](https://github.com/E1i/mikoshi-construct/commit/3c597955e346df8a4dd4b70801cc908f1160b19d) Thanks [@E1i](https://github.com/E1i)! - browser lab: `browser-lab.mjs` reads its flags from one table of setters instead of a switch, which brings the file under the 800-line limit. Every flag and its usage error stays as it was.

- [#2293](https://github.com/E1i/mikoshi-construct/pull/2293) [`a3cc3e4`](https://github.com/E1i/mikoshi-construct/commit/a3cc3e4e9b7453dc419999548905a9abe5e3fbae) Thanks [@E1i](https://github.com/E1i)! - board: the LIVE view no longer hides a card held by an owner decision. It lists every card the FLOW columns count, plus the open release cards. A held card's row shows its hold reason, in the text board and on the page. That includes a running card, whose row otherwise shows no standing.

- [#2277](https://github.com/E1i/mikoshi-construct/pull/2277) [`02802cc`](https://github.com/E1i/mikoshi-construct/commit/02802cc8a1dfda18d6ffa8c655f86f8aa2cf862f) Thanks [@E1i](https://github.com/E1i)! - The module graph describes the inner structure of a module: a module may declare its parts in order, and the check holds them to the same laws one level down — no import from a lower part into a higher one, no cycle between parts, a part reached only through its contract, every file of the module in exactly one part. `ladder`, `node-launch`, `window` and `session` declare their parts, the type `ExitReason` moves to `scripts/core/places.ts` to cut the one file cycle between parts, and a composition root now reaches a decided module only through its contract.

- [#2142](https://github.com/E1i/mikoshi-construct/pull/2142) [`78483f7`](https://github.com/E1i/mikoshi-construct/commit/78483f7d7ff558a17ce76370f2d3a90966f65d0e) Thanks [@E1i](https://github.com/E1i)! - The `origin/main` witness refusal moves into the factory core and the window door into the window module as a second composition module, taking two rows off the known layer violations and adding none.

- [#2188](https://github.com/E1i/mikoshi-construct/pull/2188) [`5c7406b`](https://github.com/E1i/mikoshi-construct/commit/5c7406bc7a006440079e20521705ac93d6bcad3c) Thanks [@E1i](https://github.com/E1i)! - The card session's pre-push gate now runs every catalog mutation on the files the change touches, not only those the card's witnesses were predicted to kill, and a survivor fails the gate so the session kills it with a test before the bus pushes. The mutations share the session gate's size budget: what is left after the planned tests is filled with witness-predicted mutations first, then the cheapest by the measured test weights, and the ones that do not fit are named as unchecked and left to review; the budget itself never grows. Review now reports a surviving mutation only when it escaped that run, and its tail card says so.

- [#2312](https://github.com/E1i/mikoshi-construct/pull/2312) [`3be75ed`](https://github.com/E1i/mikoshi-construct/commit/3be75ed20eac332a989fdd5e66d4781d3acb36a8) Thanks [@E1i](https://github.com/E1i)! - A ladder stop caused by the network or the host is no longer a card's fall. When the session's report shows that a fetch or push could not reach GitHub, or that the host itself failed, the supervisor writes no `card.fell` for that stop, so it does not count towards cutting the card. Every other stop that is not `done` or `base moved` still records `ladder-not-done`.

- [#2373](https://github.com/E1i/mikoshi-construct/pull/2373) [`268243c`](https://github.com/E1i/mikoshi-construct/commit/268243c007575ebfbfcdc64d85a3761fa8cc8dfd) Thanks [@E1i](https://github.com/E1i)! - A generated project's `.claude/settings.json` no longer carries `Write(...)` permission rules, allow or ask: Claude Code refused to start a session on them ("only Edit(path) rules are matched by file permission checks"). `Edit(/**)` and the `Edit` ask rules on `.claude/settings*.json` and `.claude/eddies.json` cover the same writes. Card session settings likewise grant only `Edit` on their scratch directory.

- [#2215](https://github.com/E1i/mikoshi-construct/pull/2215) [`44985c1`](https://github.com/E1i/mikoshi-construct/commit/44985c15b8caedaa7e6884e0b91971cfd30df59a) Thanks [@E1i](https://github.com/E1i)! - `overheadOf` now returns each part of a card's time separately: `workMs`, `gatesMs`, `reviewMs`, `answerMs`, `waitMs` and `ciMs`. `workMs`, `pipelineMs` and `totalMs` are unchanged. `shapeDays` sums each part per day and shape, and a `ShapeDay` carries `normMs`, the owner's time norm for the size: 15 min for XS, 30 min for S, and `null` for M and L, which have no norm. The board's `OverheadSplit` and `OverheadReading` carry the same parts and norms. `pnpm board:bench` times the board build for the `full` and `cards` plans on a temporary copy of the bus snapshot, prints p50 and p95 per plan, and with `--against <file>` exits non-zero when a plan's p95 is more than 10% above the earlier run.

- [#2183](https://github.com/E1i/mikoshi-construct/pull/2183) [`38fcadb`](https://github.com/E1i/mikoshi-construct/commit/38fcadb1eccf00528a8040c61879dea9d3e64273) Thanks [@E1i](https://github.com/E1i)! - The board's overhead split now counts pipeline from the card's own bus events instead of taking it as whatever its sessions left over: the seconds of every gate run, the recorded time of every review, the seconds of every answer round, the time CI stood pending on the card's pull request, and every owner wait from its opening to the closing of the same wait. Work is the time the card's sessions ran, minus the gates those sessions ran themselves. The main board shows only the cards whose pipeline is over twice their work and one line per card shape for the day; the per-card split appears only in the expanded board (`--all`). The role on a services tile of the board page now reads apart from the lore word next to it ("overhead ICE", not "overheadICE") and is never cut.

- [#2163](https://github.com/E1i/mikoshi-construct/pull/2163) [`8f480e3`](https://github.com/E1i/mikoshi-construct/commit/8f480e3798090a61ba248422ee01179422ef6f0a) Thanks [@E1i](https://github.com/E1i)! - The board reads each card's overhead from its own bus events: work is the time its sessions ran (launch and continued sessions up to `card.session.ended`, plus the seconds of every answer step), total runs from its first session to `merge.done`, `card.closed` or `card.dropped` (or now), and pipeline is the rest — gates, push, CI, review, merge, repeat rounds and waits. A card in flight whose pipeline is over twice its work gets an amber board warning, and nothing more: no hold, no wait, no question. The services screen of the board page, in its HTML and its text form, shows each in-flight card's split and today's per-shape summary of the cards that finished. A card started again after it closed is measured from its latest start.

- [#2311](https://github.com/E1i/mikoshi-construct/pull/2311) [`a7a987b`](https://github.com/E1i/mikoshi-construct/commit/a7a987b7a684bbe64aea5269b40c1672d8e7ef01) Thanks [@E1i](https://github.com/E1i)! - `construct doctor` reads the window handoff's STATUS line through `statusOf` in `scripts/core/handoff-status.ts` instead of its own copy of the pattern, so the handoff STATUS line has one reader and the `overlaps:handoff-status` ratchet row falls from 2 to 0.

- [#2323](https://github.com/E1i/mikoshi-construct/pull/2323) [`e5a367b`](https://github.com/E1i/mikoshi-construct/commit/e5a367b30745bff027ae355111b35110036f4734) Thanks [@E1i](https://github.com/E1i)! - Whether a client session is alive is judged in one leaf, `scripts/ports/session-liveness.ts`: the machine session gate, the ladder watch, the answer node, task start and close read `sessionLiveness`, `isSessionAlive`, `liveSessionIn` and `liveSessionHolds` from it instead of each keeping a copy. The `overlaps:live-session` ratchet row falls from 4 to 0 and `overlaps:answer-duties` from 1 to 0.

- [#2235](https://github.com/E1i/mikoshi-construct/pull/2235) [`01a2e89`](https://github.com/E1i/mikoshi-construct/commit/01a2e89e3c764ce9b84ca7a9bdee6f0295becdde) Thanks [@E1i](https://github.com/E1i)! - The owner's answer to a witness-downgrade wait now acts. An answer counts as allowing an asked downgrade when it is a plain consent ("да", "go ahead") or when it names both the card and the witness id. The bus then records the allowances the wait asked, and `intake --admit` takes the amend without the literal allowance phrase. Any other answer is recorded as keeping the downgrade, and the outcome line says how the answer was read. While that decision is in force, intake does not open the same question under a new wait id. An answer to a downgrade wait is always the downgrade answer, even when its first word is a node word. Closing a downgrade wait no longer raises a dead-end alarm, and an answer to another wait of the card is never read as a downgrade answer.

- [#2170](https://github.com/E1i/mikoshi-construct/pull/2170) [`56e634f`](https://github.com/E1i/mikoshi-construct/commit/56e634f0420bad9383720d494b979e01f2969284) Thanks [@E1i](https://github.com/E1i)! - The launch queue takes a p0 card before any other task. A queued p0 is leased before older launch tasks, comes first among the launch candidates, and no lane hold keeps it back. It starts on the first free slot. When the owner answers the wait of a card that stopped with no open pull request, the next supervisor tick admits the card again, and it launches on its existing tree without `owner.launch`. Such a card no longer raises a dead end. A stop on an open pull request keeps the answer route.

- [#2180](https://github.com/E1i/mikoshi-construct/pull/2180) [`4847527`](https://github.com/E1i/mikoshi-construct/commit/4847527d7be7adc219034789f559141f8123b7a0) Thanks [@E1i](https://github.com/E1i)! - A `question.agent` stop that stands on a head the card's own answer session pushed no longer opens an owner wait once the round after it leaves nothing. The answer is withdrawn as `nothing_to_answer`, and any empty-round wait already open on the card is closed with that reason. The owner is no longer asked a question nobody holds. A `question.agent` stop on a head no answer session of the card pushed still opens the empty-round decision wait, with the same lifts as before.

- [#2109](https://github.com/E1i/mikoshi-construct/pull/2109) [`b693e2d`](https://github.com/E1i/mikoshi-construct/commit/b693e2dec2e5a9b7c19c9b12cebe2c6ba80966ae) Thanks [@E1i](https://github.com/E1i)! - The session gate of an XS or S card now has a 5-minute budget: the prepush run takes the narrow selection plus the registry tier and trims it by the measured test weights in `scripts/ci/test-weights.json` to fit 300 s. The card's witnesses are always kept, the direct importers of the change come before the rest, and the trimmed test files are named in the prepush output and left to CI, which still runs the full suite. An M or L card keeps today's gate.

- [#2198](https://github.com/E1i/mikoshi-construct/pull/2198) [`fe384a3`](https://github.com/E1i/mikoshi-construct/commit/fe384a36b141e90928062909348fc75a02210915) Thanks [@E1i](https://github.com/E1i)! - A card session that ends with its pull request can now move on to the next card. When the launch node leases a card and `LaunchNode.nextCard` names it as the continuation of a session that ended cleanly in the last 10 minutes, the launch starter cuts that card's own tree, carries the session's transcript into it, and resumes the same client session there with the card's prompt. Each card still gets its own tree, branch and pull request. A session is taken once. A session that failed, a held-tree relaunch, or a transcript that cannot be carried starts the card fresh, as before. The shift header tells a resumed session that the earlier card is no longer its own.

- [#2113](https://github.com/E1i/mikoshi-construct/pull/2113) [`e976a1f`](https://github.com/E1i/mikoshi-construct/commit/e976a1fabda8cd65a940800f8c53d4eda7854bd8) Thanks [@E1i](https://github.com/E1i)! - A card is sized from history. The close node now records a closed card's total time (from its first start to its close) in the calibration record, and sizes its cost from that time and its review rounds. Intake reads those calibration records off the bus. When at least three closed cards carry a cost size, the card body gets a `history:` line if their size differs from the declared one. That line gives the median size of the closest past cards by reading, plus their median time and rounds. It is refined with every new record. The card format moves to version 5 for this line.

- [#2374](https://github.com/E1i/mikoshi-construct/pull/2374) [`a6bd736`](https://github.com/E1i/mikoshi-construct/commit/a6bd7365f2cd2563bd58d28284f4e313481e0ab0) Thanks [@E1i](https://github.com/E1i)! - The consumer smoke on a version pull request materializes the consumer with the build of the checkout it certifies: the version smoke passes `--construct <checkout>/dist/cli.js`, the smoke runs that file under its own node and defaults to the `dist/cli.js` of its checkout, refusing one that is not built, and never runs a `construct` found on `PATH`. A launch session now allows, from its role and whatever its card, the one exact call the smoke claims, `codex exec --json -s read-only -C <its tree> 'Reply with the single word ok.'`, with no wildcard, so a launch with no card grant, as in a smoke tree, runs the second client under `dontAsk`. `codex exec` is excluded from the sandbox, so every launch session can run that one call outside the Claude sandbox without a prompt, confined by Codex's own read-only sandbox; any other flag, before or after the tree, another tree or another prompt is not allowed.

- [#2375](https://github.com/E1i/mikoshi-construct/pull/2375) [`640cfd8`](https://github.com/E1i/mikoshi-construct/commit/640cfd89c602ce785e299c82f43e042344784da0) Thanks [@E1i](https://github.com/E1i)! - Every role session now reads one capability → sandbox rule table: the second client (`codex exec *`) runs outside the sandbox and `gh` verifies TLS through `trustd` in launch, answer, review and the window, and a generated repository's `.claude/settings.json` carries both rules. The consumer smoke reads the transcript of the session it started even when the client named the session itself, and reports a session that worked with no readable call as a reading defect, not as a command that never ran.

- [#2317](https://github.com/E1i/mikoshi-construct/pull/2317) [`9dfe178`](https://github.com/E1i/mikoshi-construct/commit/9dfe1788c1477de0284bbd57e8452b2739f7204f) Thanks [@E1i](https://github.com/E1i)! - The supervisor roots `scripts/supervisor/{bg,start,supervisor,workers}.ts` no longer import `core/db` or `core/node`. `SWITCH_FLAG`, `LIVE_FLAG`, `INSTANCE_VARIABLE`, `GENERATION_VARIABLE` and `UNHANDED` move into the leaf `scripts/ports/bus-process-flags.ts`, which `core/node.ts` and `core/handover.ts` keep re-exporting with unchanged values. `scripts/supervisor/composition.ts` exports `SUPERVISOR_BUS`, the bus port value the supervisor and `start.ts` use. `recordSpawned` and `processBeatsOn` move to `recorded-worker.ts`. `startDetached` records a spawned worker only through an injected `record`, and `recordingStart()` wires it in for every production start, so the recorded identities are the same as before.

- [#2224](https://github.com/E1i/mikoshi-construct/pull/2224) [`65ae881`](https://github.com/E1i/mikoshi-construct/commit/65ae881dc3ac4c508017704a6abc64b8718a3e04) Thanks [@E1i](https://github.com/E1i)! - `task:start` and the launch node now judge a card's depends on one reading: `dependencyReadings` next to `unsatisfiedDependencies` in `scripts/core/card-automaton.ts`, which counts a card archived merged or closed (`SATISFIED_ARCHIVED`) as merged. Each caller passes its bus sources. A card whose depends were merged and then archived no longer loops on `start_failed`. The task:start depends tests move into `scripts/tests/ports/task-start-archived-depends.test.ts`, so gate:bus stays 667.

- [#2271](https://github.com/E1i/mikoshi-construct/pull/2271) [`0a8ac42`](https://github.com/E1i/mikoshi-construct/commit/0a8ac4249328a65668e62e2822eb2ae9140a813e) Thanks [@E1i](https://github.com/E1i)! - A card whose session the bus ends as undriven (no push, no release and no live process in its tree past the round time) no longer stays in work with no session, no PR and no stop. Beside the session end, the bus records a fault stop that names the start event and the dead tree, and readmits the card from its latest admission, so the launch node takes it again. A session end after a push or a release writes no stop, and the stop and the readmission are written once per start.

- [#2299](https://github.com/E1i/mikoshi-construct/pull/2299) [`1d99db3`](https://github.com/E1i/mikoshi-construct/commit/1d99db3066ccd40c8f55a81b819fab394959ca19) Thanks [@E1i](https://github.com/E1i)! - A pull request that changes only `scripts/ci/test-weights.json` now merges under the shard without the owner. GitHub gives no patch for a large weights diff, which used to keep the merge with the owner as a possible command outside the sandbox. The bus and the window now read the table at the head. They lift that veto only when the table is a JSON object of test paths to plain numbers. A string, an extra key, a nested value or any other file in the change still leaves the merge to the owner. Every other merge rule applies unchanged.

- [#2275](https://github.com/E1i/mikoshi-construct/pull/2275) [`f557c1a`](https://github.com/E1i/mikoshi-construct/commit/f557c1af476464e0f78c83e7a34a39944c7c5c7b) Thanks [@E1i](https://github.com/E1i)! - window: with `quiet` on in the machine-wide `limit.json`, `miko:watch` wakes the window only on an owner wait, a board alarm, or a merge or a stop of a card the window holds (started by it or taken over); a review, a pull request observed or closed, and the events of other cards no longer wake it. A factory-down or stale-board signal still wakes it. With `quiet` off nothing changes. Every wake is written to the bus as a `window.woken` event, so wakes per bus move can be counted from a copy of the bus.

- [#2341](https://github.com/E1i/mikoshi-construct/pull/2341) [`b026920`](https://github.com/E1i/mikoshi-construct/commit/b026920f395c1465156473592599c28776b7867b) Thanks [@E1i](https://github.com/E1i)! - window: the loop window's roll line is the window's start context plus `windowContextLine` as working room, not an absolute context: a window that started at 60k context is not at its line at 150k and is at 160k. The start is the first measured context of the session's transcript. The Eddies hook and `miko:exit` read the same line, and a card session keeps its card line. `scripts/window/window-start-set.ts` names what a window loads before its first action (CLAUDE.md with its imports, the unscoped rules, the window-core hook output, the handoff) and its estimated tokens, and a test holds that set at or under 30k. The window's start reads only the handoff: `architecture/window-core.md` no longer makes `pnpm board --json --live` the start reading, and the board is read on demand.

## 0.48.1

### Patch Changes

- [#2099](https://github.com/E1i/mikoshi-construct/pull/2099) [`1f8f595`](https://github.com/E1i/mikoshi-construct/commit/1f8f5958789e97aae4f731f69be54545e64915be) Thanks [@E1i](https://github.com/E1i)! - An answer round checks its touches at the edit. The answer node reads the session's stream as it runs: when an Edit, MultiEdit, NotebookEdit or Write lands on a path inside the card tree, or a Bash command ends and a new path has appeared in the tree, that path is judged against the card's touches, creates and concept at that moment. A path outside them stops the session at once, before any gate runs on it, and the round ends as an outside-touches stop naming the path; a path that was already pending before the session does not stop it. Every answer round now records its gate decision in the bus as one gate-run event with the source `answer-round`: the gate it ran and its outcome, `undeclared` when the tree declares no gate command, or `skipped` with the reason (the session asked the owner, ended at the context warn, ended before every gate command ran, or ended without a gate decision, such as on an outside-touches stop).

- [#2098](https://github.com/E1i/mikoshi-construct/pull/2098) [`f9c8da2`](https://github.com/E1i/mikoshi-construct/commit/f9c8da2cc8e8e23c726b97d440eeee587905b757) Thanks [@E1i](https://github.com/E1i)! - Merge: the bus raises gate:bus itself when it merges a pull request, by one per new bus-reaching test file measured on the merge commit, and CI excuses exactly that count, so pull requests no longer carry the gate:bus raise and no longer wait for each other on that row; any other ratchet growth stays the owner's.

- [#2121](https://github.com/E1i/mikoshi-construct/pull/2121) [`f95e16f`](https://github.com/E1i/mikoshi-construct/commit/f95e16fb23a71a8c65bd8aca3f41414d271316b1) Thanks [@E1i](https://github.com/E1i)! - The bus updates a pull request from main only when it is the next to merge: the turn of its group, with a review pass on its head or a decision past the round limit. A move of main no longer updates a pull request that is in conflict with main, or whose dependency just merged, while it is not that turn, so it gets no new head and no CI run until its turn comes.

## 0.48.0

### Minor Changes

- [#1935](https://github.com/E1i/mikoshi-construct/pull/1935) [`b38728f`](https://github.com/E1i/mikoshi-construct/commit/b38728f643d220e629f01486ba035a29c43db762) Thanks [@E1i](https://github.com/E1i)! - Intake admit refuses a card that creates a product module none of the stack's entry points can reach: detect now names the entry points of a repository as facts (package bins, main and exports, framework pages and endpoints) and follows their static imports, and a card whose touches reach none of them is refused with the reason, so a witness cannot pass on code no user sees.

### Patch Changes

- [#2048](https://github.com/E1i/mikoshi-construct/pull/2048) [`bf61bda`](https://github.com/E1i/mikoshi-construct/commit/bf61bda8e9fbbb1657edf641a93d07aa753ce811) Thanks [@E1i](https://github.com/E1i)! - Answer: an answer round resumes the card's session only when its spend and its context both read below their warn lines. A spend or a context the node cannot read, such as when the session gauge finds no transcript, now counts as at the warn, so the round starts a fresh session from the card's handoff and tree instead of resuming a session that may be past its warn.

- [#1903](https://github.com/E1i/mikoshi-construct/pull/1903) [`a4286ef`](https://github.com/E1i/mikoshi-construct/commit/a4286ef478ee378abd49b0f38741349618011f20) Thanks [@E1i](https://github.com/E1i)! - The board timer worker records its own beat on a connection of its own to the bus, right after each page write, so a busy `bus:run` thread no longer makes `miko watch` read a freshly written board as stale.

- [#1873](https://github.com/E1i/mikoshi-construct/pull/1873) [`84429d4`](https://github.com/E1i/mikoshi-construct/commit/84429d43b561354e7b15716ec9ab0543f96940ed) Thanks [@E1i](https://github.com/E1i)! - The board page lights exactly one filter chip after a load, a reload or a refresh, instead of keeping ALL lit beside the chosen tab, and it carries an inline enso favicon that inverts while a board alarm is open.

- [#2052](https://github.com/E1i/mikoshi-construct/pull/2052) [`6d5f046`](https://github.com/E1i/mikoshi-construct/commit/6d5f046527db4169eabe48e26efcd0797483402b) Thanks [@E1i](https://github.com/E1i)! - Board UI v12. `board-data.js` and the section files no longer carry the drill-down dialogs. Each card, the handoff and the decisions get their own `board-dialog-<name>.js`, which sets `window.BOARD_DIALOGS[<name>]`. It is rewritten only when that dialog's mark (the hash of its content) moves, and removed when the card leaves the board. `board-data.js` and `board-stamp.js` carry only the marks. When you open a drill-down, the page injects that one script with a `<script>` tag and keeps it under its mark, so the board still works from `file://`, where Chrome blocks `fetch()` of sibling files. An open drill-down whose mark moves is read again. A projection after an upgrade removes the `board-section-dialog-*.js` files an older build wrote.

- [#2064](https://github.com/E1i/mikoshi-construct/pull/2064) [`96035e3`](https://github.com/E1i/mikoshi-construct/commit/96035e342368c8098ede719285135b885f879550) Thanks [@E1i](https://github.com/E1i)! - Board header labels. The model reading `model v<N>` reads `ghost protocol v<N>`, from the same `modelVersion`; the UI reading `ui v<N>` reads `board v<N>`, from the same `ui-version.json`; and `refresh <period> · next in <s>s` reads `refresh in <s>s`, the existing countdown and nothing else. The rest of the header is unchanged.

- [#2029](https://github.com/E1i/mikoshi-construct/pull/2029) [`604c4c6`](https://github.com/E1i/mikoshi-construct/commit/604c4c638598476f6beac88c8290b69835a5939d) Thanks [@E1i](https://github.com/E1i)! - Board UI v8. The bus builds only what the events since the last build changed: with no new event it writes only `board-stamp.js`, the time and one hash per section; when the new events name cards, or name neither a card nor a PR, it rebuilds only the named cards' details and dialogs; when an event names a PR but no card, more than 500 events arrived, or a minute has passed, it builds the whole board. Every header, panel and card dialog has its own `board-section-<name>.js`, rewritten only when its content changed and removed when its section leaves the board, and after the first full load the page fetches the stamp and then only the sections whose hash moved. The SNAPSHOT row, the `snapshot <age>` reading and the bus-down page read the age of `board-stamp.js`, so a quiet board between full builds no longer reads as stale. A hidden tab neither polls nor renders, and fetches once when it is shown or focused again.

- [#1986](https://github.com/E1i/mikoshi-construct/pull/1986) [`78a0931`](https://github.com/E1i/mikoshi-construct/commit/78a09313caf232658055563a34b8f39f078328e5) Thanks [@E1i](https://github.com/E1i)! - The board page has a UI version of its own, shown as `ui v4` in the header in place of the package version. Clicking the WARNINGS tag folds the warnings to the tag, which then shows their count inside a slowly glowing red-to-amber border, and the board remembers the choice per viewer. A session card that joins or leaves SERVICES glitches in or out while the grid eases to its new height. Hovering or focusing a daemon slot shows the daemon's purpose from its skill's description, or "no description". The depends and state columns of the card table wrap instead of growing wide.

- [#2001](https://github.com/E1i/mikoshi-construct/pull/2001) [`0b6d7a0`](https://github.com/E1i/mikoshi-construct/commit/0b6d7a09cd83b72baa3559abf14b8b6b059e2217) Thanks [@E1i](https://github.com/E1i)! - Board UI v6. The DAEMONS tile shows only the daemon cards, wrapping to rows, and the installed count; hovering, focusing or tapping a card opens a popover beside it with the daemon's name, its SLEEPING or LOADED chip, its skill description and its mutations, and Escape or moving away closes it. When the bus goes quiet because it is restarting onto a new main, the BUS panel reads `RESTARTING · new main <sha> · <elapsed>` from the last `supervisor.restarted` event instead of FLATLINED; FLATLINED stays for a silence with no restart in the last five minutes. A queued card that is not planned into an open release line now has the stage `queue`: it sits in a collapsed `queue (N)` group of the backlog and no longer counts in the FLOW planned column, which now holds only the open line's queued cards.

- [#1892](https://github.com/E1i/mikoshi-construct/pull/1892) [`1406dde`](https://github.com/E1i/mikoshi-construct/commit/1406ddef5552b21c714b8f720ff37a7035ae22b1) Thanks [@E1i](https://github.com/E1i)! - The board reader takes a read-only `BoardBus` handed in by the board command's root instead of opening a bus file itself; what the board prints does not change.

- [#1896](https://github.com/E1i/mikoshi-construct/pull/1896) [`c03b963`](https://github.com/E1i/mikoshi-construct/commit/c03b963c492ccc60221c0a40a5ed51436a9e116c) Thanks [@E1i](https://github.com/E1i)! - A row of the card grants table now carries `excludedCommands`, and a card session's `--settings` puts its row's exclusions into `sandbox.excludedCommands` beside the installed daemons' commands. Card [#2156](https://github.com/E1i/mikoshi-construct/issues/2156) runs `codex exec *` outside the sandbox by the owner's decision; no other card's settings exclude anything from the table.

- [#2059](https://github.com/E1i/mikoshi-construct/pull/2059) [`9fcc744`](https://github.com/E1i/mikoshi-construct/commit/9fcc7442478120a8d35b72d90de90af5527baffd) Thanks [@E1i](https://github.com/E1i)! - Card is the lowest domain module. `CardEvent` moves from `src/commands/intake/index.ts`, `UNCLEAR_PREFIX`, `WITNESSES_HEADING`, `parentsFromCardLines` and `SliceParent` from `src/commands/intake/slice.ts`, `runsOf`, `layerMasksOf`, `touchesWithoutRuns`, `RUNS_PREFIX` and `COVERING_REASON` from `src/card/covering-tests.ts`, and `SliceSources` from `src/card/slice-depends.ts`, all into `src/card/grammar.ts`. Every importer reads them from there, `src/commands/intake/admit.ts` no longer re-exports `ADMIT_SOURCE`, `pathsNamedOutside` or `parentsFromCardLines`, and the ratchet rows `card->intake`, `card->plan` and `card->quality` fall to none. The card contract names `src/card/grammar.ts` as the reader of the `Runs:`, `Witnesses:` and `unclear:` body lines, so `cardVersion` grows to 4 and every node still understands a card admitted at version 3.

- [#1970](https://github.com/E1i/mikoshi-construct/pull/1970) [`0025ed0`](https://github.com/E1i/mikoshi-construct/commit/0025ed0855b268a8555a18e75d460028ae159359) Thanks [@E1i](https://github.com/E1i)! - `src/commands/ci/state.ts` and `scripts/ci/required.ts` move from the quality module to ports, and `src/commands/intake/command-word.ts` from intake to ports; all three are in the ports contract. The intake contract names its `src/commands/intake/` files one by one instead of the whole folder. The ratchet row `boundary:ports->quality` falls from 5 to 1, `boundary:ports->intake` from 5 to 3, and `boundary:project->intake` from 1 to none; no row grows.

- [#2031](https://github.com/E1i/mikoshi-construct/pull/2031) [`bb9286a`](https://github.com/E1i/mikoshi-construct/commit/bb9286a8d0992d1cc66d857d83cb2357262cc71c) Thanks [@E1i](https://github.com/E1i)! - Internal: `scripts/cli/card.ts`, `scripts/cli/mutate.ts` and `scripts/owner/session.ts` become composition roots in `COMPOSITION_ROOTS`. `scripts/cli/card.ts` leaves the `card-record` declaration and `scripts/cli/mutate.ts` leaves `quality`. The declarations check in `scripts/core/declarations.ts` now reads the composition roots from `contract/factory.json`, and a root that no module declares is no longer reported as unowned; any other unowned file still is. The ratchet rows `boundary:card-record->plan`, `decisions->session` and `quality->composition-root` fall to 0 and are removed. Behaviour is unchanged.

- [#1993](https://github.com/E1i/mikoshi-construct/pull/1993) [`c80bb65`](https://github.com/E1i/mikoshi-construct/commit/c80bb65d7023ab72fcffdaf4fb84a2b092f0e7ec) Thanks [@E1i](https://github.com/E1i)! - Internal: the client port no longer reads the manifest or the shift settings itself. Whoever builds it hands it the default adapter and a reader of the client configuration of a repository, and the default Claude adapter is built once beside the session port. Which client each role runs, and the `construct.json` shape, are unchanged.

- [#2025](https://github.com/E1i/mikoshi-construct/pull/2025) [`0f86651`](https://github.com/E1i/mikoshi-construct/commit/0f866514107aee3cee6f79b03fff2c604eb18341) Thanks [@E1i](https://github.com/E1i)! - Internal: `ClientRecord`, `ClientRole`, `CLIENT_ROLES`, `DEFAULT_CLIENT_MODEL`, `clientIdFor` and `clientModelOf` move from `src/manifest.ts` into a new product module, `src/client-record.ts`, which imports nothing. `src/manifest.ts` and the window loop read them from there. `CLIENT_IDS` stays in `src/manifest.ts` with `clientIdsWithNoAdapter`. The module is declared in the ports layer, and its lint row is generated from `declarations/may-use/client-record.json`. No ratchet row grows. Behaviour is unchanged.

- [#1971](https://github.com/E1i/mikoshi-construct/pull/1971) [`d8957cd`](https://github.com/E1i/mikoshi-construct/commit/d8957cdf00e11e1f00b71bd81c041327b27636df) Thanks [@E1i](https://github.com/E1i)! - A version pull request is red until a consumer smoke has gone green on its head. `scripts/release/consumer-smoke.ts` builds a scratch consumer with `construct init` and runs the launch, answer, review and window sessions there. Each session runs the first step of every capability it claims: `browser-lab page --shot` at its installed absolute path, `codex exec`, a `gh` read and a `git commit` in its card branch. The card session also pushes and opens a pull request. The script records each step's exit code and output, and posts `construct/consumer-smoke` as a commit status of at most 140 characters that names each role and capability that failed. The launch and answer sessions start with the sandboxed policy that the product's own launch paths build. The CI version-pull-request guard reads that status with `GH_TOKEN` and `statuses: read`. A missing, failed or unrecognised state keeps the version pull request red.

- [#2038](https://github.com/E1i/mikoshi-construct/pull/2038) [`8dc32da`](https://github.com/E1i/mikoshi-construct/commit/8dc32dae59ae8ef49e8e725ef4656f5055f5353f) Thanks [@E1i](https://github.com/E1i)! - Internal: the `ladder` module takes the step-accounting files of `src/commands/cost/` (`bus`, `cheap`, `claude-code`, `expect`, `ledger`, `sample`, `source`, `step-cache`, `steps`, `turns`, `usage`) and `src/commands/run-record.ts` from `cost` and `release`. `stepsOfRepository` (with `knownSteps`) has one home, `src/commands/cost/expect.ts`, which the cost barrel re-exports; `scripts/ladder/expect-sample.ts` imports it from there, and `scripts/ladder/expect.ts` reads `scripts/ladder/expect-sample.ts` instead of the cost barrel. `withReadOnlyBus` moves to `scripts/core/bus-readings.ts` (bus) and takes the opener as its first argument; the one read-only `node:sqlite` open stays in `src/commands/cost/bus.ts` as `openReadOnlyBus` (and `readOnlyBus`, the runner over it), so the product boundary does not widen. `factoryLiveness` takes that runner from its caller (`doctor`, the board page), so `src/commands/liveness.ts` imports nothing from `ladder`. `projectKey` and the projects directory under a given home (`claudeProjectsDirUnder`) move to `src/client-record.ts` (ports), which stays free of imports and which `commands` may now use; `claudeProjectsDir()` in `claude-code.ts` passes it `homedir()`. The ratchet rows `boundary:ladder->cost`, `ladder->release`, `node-close->cost`, `release->cost` and `session->cost` are removed, and no row is added. Behaviour is unchanged.

- [#1836](https://github.com/E1i/mikoshi-construct/pull/1836) [`a41c2ed`](https://github.com/E1i/mikoshi-construct/commit/a41c2ede4085b17be976fd52fa0085bdd3f2fbc8) Thanks [@E1i](https://github.com/E1i)! - A daemon skill now declares the exact command it runs in its frontmatter (`daemon-command:`, with `<home>` for the home directory), and installing the daemon grants that command. `construct init`, `construct attach`, `construct attach --upgrade` and `construct sync --apply` write it into both `permissions.allow` and `sandbox.excludedCommands` of the untracked `.claude/settings.local.json`, never into the tracked `.claude/settings.json`, and `construct detach` removes what attach added. The browser lab's command is no longer hard-coded: it comes from the browser-lab skill, so a window in `dontAsk` mode can run `node <home>/.construct/browser-lab/bin/browser-lab.mjs` without a permission prompt.

- [#1898](https://github.com/E1i/mikoshi-construct/pull/1898) [`3bbde4b`](https://github.com/E1i/mikoshi-construct/commit/3bbde4b8db601eae4ba96c2b6eb0ad76a41947de) Thanks [@E1i](https://github.com/E1i)! - When the only change to `.claude/settings.local.json` is dropping the dead relative `node scripts/construct/browser-lab.mjs *` entry, `sync --apply` now reports the browser-lab exclusion as `added` instead of `held`, and `attach --upgrade` records the write. Whether the settings file was written is decided from its bytes before and after, not from the entries added.

- [#2009](https://github.com/E1i/mikoshi-construct/pull/2009) [`aa05d8c`](https://github.com/E1i/mikoshi-construct/commit/aa05d8ca6cd56f3206ee0087cc5ef7f2df5ffe97) Thanks [@E1i](https://github.com/E1i)! - The round limit decision readers move down into `scripts/policy/decisions/read.ts`: `continueFixesDecisionOf`, `namesPrAtHead`, `namesPrAtHeadUnder`, `observedHeadsOf`, `ALLOW_MERGE`, `decisionUnder`, `headsWithTheSameDiff`, `headsOf`, with `CleanUpdate` from the update node and `OWNER_EVEN_UNDER_THE_DECISION` from `scripts/policy/policy.ts`. `cleanUpdatesOf` moves from the update node into `scripts/policy/round-limit-decision.ts`. Every importer reads them from their new owner, and the files they left re-export none of them. The ratchet rows `boundary:decisions->rules`, `boundary:rules->node-update` and `boundary:window->node-update` fall to none; no row grows.

- [#1899](https://github.com/E1i/mikoshi-construct/pull/1899) [`61f36c0`](https://github.com/E1i/mikoshi-construct/commit/61f36c0d72b531d380b5ffa0ec034792574836c0) Thanks [@E1i](https://github.com/E1i)! - `doctor --factory` now models the card session's excluded commands from the same daemon list `attach` writes: every shipped daemon command whose program is installed and which the project or local settings exclude, not the browser lab alone. With a second installed daemon, the environment the doctor checks is the one the card session actually gets.

- [#2036](https://github.com/E1i/mikoshi-construct/pull/2036) [`da1a004`](https://github.com/E1i/mikoshi-construct/commit/da1a0041edb0b45f7a3bb56cd6cb47f177adc156) Thanks [@E1i](https://github.com/E1i)! - Answer: an answer that leaves no new commit, no owner question and a clean tree never counts toward the review round limit and opens no owner wait; it is retried, and only the cap on failures in a row of any kind stops the task, with a fault and a board alarm.

- [#2092](https://github.com/E1i/mikoshi-construct/pull/2092) [`ca4e5a7`](https://github.com/E1i/mikoshi-construct/commit/ca4e5a70b70b3c27749a58f6bf960b4305294fe6) Thanks [@E1i](https://github.com/E1i)! - Internal: the error-text reading that prefers a command's stderr over its message has one home in `scripts/ports/prepare-tree.ts`; the close and review nodes call it instead of keeping their own copies. No command's behaviour or output changes.

- [#2045](https://github.com/E1i/mikoshi-construct/pull/2045) [`304b4c9`](https://github.com/E1i/mikoshi-construct/commit/304b4c9f6ac6f5c607b1fca8b50882d0d9c85eee) Thanks [@E1i](https://github.com/E1i)! - The no-foreign-table-sql rule is closed: it is an unconditional error on every source file under `scripts/` and `src/`, and `scripts/quality/foreign-table-sql-excepted.json` is gone. The one exception left is named in the rule with its reason, `JOURNAL_HISTORY_REPLAYS` in `eslint.config.mjs`: `scripts/core/report.ts`, which replays the journal history into an in-memory copy of the bus and never writes the bus file. `construct card <N> --chain` and the card dialog on the board read the chain through the operations of its owners: the admitted body from `card-bodies.ts`, the events from `events-query.ts`, and the card's pull requests from `pr-readings.ts`, which the callers now pass to `cardChain`. The intake line that keeps an XS card whole is reworded so the rule no longer reads it as SQL. What the chain and the board show does not change.

- [#2013](https://github.com/E1i/mikoshi-construct/pull/2013) [`f6bc7cf`](https://github.com/E1i/mikoshi-construct/commit/f6bc7cff5963d72160cf6c92315b5bc2d3626af0) Thanks [@E1i](https://github.com/E1i)! - Under a shard, the merge policy and the answer node accept a growth of the gate:bus ratchet row by at most one per new test file a witness run of the card names, with no owner wait (D-883). Growth beyond that count, any boundary or overlaps row, any other ratchet row and any new known violation still wait for the owner, as before; without a shard nothing changes.

- [#2047](https://github.com/E1i/mikoshi-construct/pull/2047) [`3f42c36`](https://github.com/E1i/mikoshi-construct/commit/3f42c360c21dfda6b460d460f6260f11c5268ee2) Thanks [@E1i](https://github.com/E1i)! - Host vitals are sampled once, by the supervisor. Its heartbeat, every 30 s, is the only place that runs `notifyutil` for thermal pressure, and it writes the sample to `vitals.json` in the machine directory beside `limit.json`. `ps -U <uid>` runs only when load per core or thermal pressure crossed its line, or at most every 5 minutes. `sysctl -n kern.maxprocperuid` runs once per supervisor start. Node heartbeats sample nothing. The launch HostGate reads thermal pressure from the stored sample and spawns nothing of its own. It still holds launches on heavy pressure and halves free slots on moderate. A sample older than 2 minutes reads as `unknown`, so a silent supervisor never holds launches on an old reading.

- [#1973](https://github.com/E1i/mikoshi-construct/pull/1973) [`6605ea2`](https://github.com/E1i/mikoshi-construct/commit/6605ea2e28d47f11c2833d7b967efbf8df7a00c3) Thanks [@E1i](https://github.com/E1i)! - `scripts/core/identifiers.ts` moves from the card-model module to bus and joins the bus contract. Its identifier shapes — `MAIN_BRANCH`, `isFullSha`, `cardIdOf`, `cardIdOfDescription`, `prBodySha` and `positiveInteger` — move to the new ports file `scripts/ports/identifier-shapes.ts`, in the ports contract, and every importer reads them from there; `identifiers.ts` re-exports none of them. The ratchet row `boundary:bus->card-model` falls from 4 to none and `boundary:ports->card-model` from 4 to 3; no row grows.

- [#2056](https://github.com/E1i/mikoshi-construct/pull/2056) [`a309132`](https://github.com/E1i/mikoshi-construct/commit/a309132222fc299240f0a46844cf38f12743aaab) Thanks [@E1i](https://github.com/E1i)! - Idle bus nodes stop polling: the events stamp moves only past reduced events that are not service events, and the board page fetches only changed sections instead of the whole board data.

- [#2042](https://github.com/E1i/mikoshi-construct/pull/2042) [`d722d46`](https://github.com/E1i/mikoshi-construct/commit/d722d4683f2bf010362676439228fac5b34f83fb) Thanks [@E1i](https://github.com/E1i)! - An idle bus costs no CPU. The reducer thread reads only the event head while nothing new arrives, and when the head moves it writes `bus-events.stamp` beside `bus.db`. An idle node reads that stamp each turn and leaves the bus alone until the stamp moves or its minute tick is due. Without a stamp it reads the bus on every turn, as before. Service events (`session.heartbeat`, `card.pulse`, `window.heartbeat`, `process.heartbeat`, `netwatch.tick`, `netwatch.skipped`, `reducer.reduced`, `node.detected`, `node.equivalence`, `task.renewed`) never cause a board projection. The board is projected only while someone views it: a page that reads `board-stamp.js` or a fresh `board-viewer` marker counts as a viewer. With no viewer, a change the board shows is built in the background at most once a minute. `board-data.js` is rewritten only when a section hash, a filter or an alarm changes.

- [#2015](https://github.com/E1i/mikoshi-construct/pull/2015) [`3412571`](https://github.com/E1i/mikoshi-construct/commit/34125711e04591bf8bc72b5e8280087bcaa3e65c) Thanks [@E1i](https://github.com/E1i)! - The intake grammar symbols `ADMIT_SOURCE`, `LANE_FILE` and `isLaneName` move from `src/commands/intake/admit.ts` to `src/card/grammar.ts`, and `pathsNamedOutside` becomes private to `scripts/core/card-bodies.ts`, its only reader. `busCardStates` moves from `scripts/core/tasks.ts` to `scripts/core/card-readings.ts`, and so do `lastHeartbeat` and `LastHeartbeat` from `scripts/supervisor/heartbeat.ts`. `retirePreviousGeneration` and `pidOfProcess` move to `scripts/core/db.ts`. Where the old file's edge to the new owner points down, it re-exports the moved symbol. The declarations move `scripts/intake/lane-json.ts` and `scripts/intake/parking-reads.ts` into card-record, `src/card/closed.ts` into card-model, and `scripts/intake/witness-fields-backfill.ts` into session. The backfill now reads card bodies through `cardBodyTexts` instead of querying the card-record table itself. The ratchet rows `card-record->rules`, `card-record->session` and `quality->intake` fall to none, and `card-record->intake`, `card-record->quality`, `decisions->session` and `ports->intake` fall. The rows `ports->card-record`, `session->intake`, `session->quality` and `session->rules` take only imports that existed at the base and moved with their files.

- [#1942](https://github.com/E1i/mikoshi-construct/pull/1942) [`051a6d4`](https://github.com/E1i/mikoshi-construct/commit/051a6d4bbbd7cfbe78f747e13dcde43938ec2903) Thanks [@E1i](https://github.com/E1i)! - Intake: replacing an admitted witness that intake's own check flags as unable to be red on the base (a path outside the worktree, nothing the tree under test can change, a whole-tree command to be red on the base) is an amendment, not a downgrade waiting for the owner.

- [#2093](https://github.com/E1i/mikoshi-construct/pull/2093) [`93b104e`](https://github.com/E1i/mikoshi-construct/commit/93b104e1fd395bb7ee9da1b219f57cf682fe869a) Thanks [@E1i](https://github.com/E1i)! - Internal: the known-site ratchet (sort, unrecorded, stale over a key) has one home in `scripts/core/known-sites.ts`; the projection-write and liveness-site checks bind it with their own key instead of keeping their own copies. No command's behaviour or output changes.

- [#2027](https://github.com/E1i/mikoshi-construct/pull/2027) [`8be4829`](https://github.com/E1i/mikoshi-construct/commit/8be482908150e700706a7d62601b23dc0e3dffa4) Thanks [@E1i](https://github.com/E1i)! - Internal: a new module `ladder`, ranked last in the domain layer, takes `scripts/ladder/`, `scripts/done/`, `scripts/core/journal.ts` and `scripts/nodes/update/review-carry.ts` from `cost` and `session`. `cost` keeps `src/commands/cost/`, and `scripts/ladder/ladder-starter.ts` goes to `node-launch`. The bus history (`busHistory`, `ghostLines`, `ghostLinesText`, `GhostLine`, `JournalEvent`) moves into a new bus file, `scripts/core/bus-history.ts`, and `scripts/core/legacy-history.ts` moves from session into the bus contract. The ratchet rows `boundary:cost->node-launch`, `cost->node-update`, `node-launch->cost` and `node-update->cost` are removed, and `session->cost` (6 → 2), `release->cost` (2 → 1), `decisions->session` (2 → 1) and `ports->session` (2 → 1) fall. `scripts/contract/contours.ts` stays in `factory-contract`: that module exists to own it, and moving it would leave `factory-contract` with no source file, which the generated ownership check refuses; what `factory-contract` becomes is a later card's decision. Behaviour is unchanged.

- [#2035](https://github.com/E1i/mikoshi-construct/pull/2035) [`a480319`](https://github.com/E1i/mikoshi-construct/commit/a48031954e2156d2ff05a72482a8439ac39bafc5) Thanks [@E1i](https://github.com/E1i)! - Internal: the end of the journal history, `JOURNAL_HISTORY_ENDS` and `writtenBeforeHistoryEnds`, moves from `src/card/closed.ts` into the events module. `scripts/core/declared-events.ts` writes it into the generated `scripts/core/events.ts`. `scripts/core/legacy-history.ts` now reads it from `./events.js`, so the bus imports nothing from `src/card`, and the ratchet row `boundary:bus->card-model` and its known violation are removed. `src/card/closed.ts` re-exports both names, so every importer and what `legacyHistory` returns stay unchanged. `src/card` may now reach `core/events.js` through `declarations/may-use/card.json`. Behaviour is unchanged.

- [#2090](https://github.com/E1i/mikoshi-construct/pull/2090) [`32225ac`](https://github.com/E1i/mikoshi-construct/commit/32225ac7bf944a71d9254250bf45b0b89bf60340) Thanks [@E1i](https://github.com/E1i)! - The live bus holds work in flight. Every ten minutes the supervisor moves the events of cards that ended (merged, closed or dropped) more than a day ago into `bus.archive.db` beside `bus.db`, together with their rows in `cards`, `card_bodies`, `card_releases`, `tasks` and `prs`, then frees the moved pages with `incremental_vacuum`. A bus created without incremental auto-vacuum (today's `bus.db`) is converted once when `bus:run` starts, before it opens its connection or starts the reducer and board threads: it checks there is at least twice the bus size free beside it, copies `bus.db` to a dated `bus.db.before-incremental-<time>` next to it, then runs `auto_vacuum = INCREMENTAL` and one `VACUUM`. If the disk check or the backup fails, it logs why and starts the bus as it is. On a 480 MB copy of the machine bus the conversion took 2.2 s. The tick never runs a full `VACUUM`. A card with a queued or leased task, an open owner wait or an open pull request stays live. Owner waits, decisions and any event a live projection row still points at stay in the live bus. `bus.archive.db` keeps one row per archived card in `archived_cards`, so a dependency on an archived merged or closed card is still satisfied and one on an archived dropped card still reads as dropped, and the board shows archived cards as merged or dropped rows read from the archive. The legacy journal is not moved. The launch node's card lives are now a cursor fold: each tick reads only the events after its cursor instead of the whole log. `bus.snapshot.db` copies the smaller live bus.

- [#2055](https://github.com/E1i/mikoshi-construct/pull/2055) [`3fb3792`](https://github.com/E1i/mikoshi-construct/commit/3fb3792f931552d4d56dab5f4f1bacd960820322) Thanks [@E1i](https://github.com/E1i)! - The factory module graph merges its wave-3 modules. `ports-adapters` joins `ports`. `card-model` and `card-record` become `card`, and `pr-record` becomes `pr`. `order` joins `plan`, `node-laws` joins the `contract-generator` tool, and `factory-contract` joins `cost`. `scripts/contract/contours.ts` moves into the `ports` contract. The domain layer is ranked card, project, model, plan, decisions, quality, intake, rules, pr, session, ladder. The ratchet rows and the table owners use the merged names.

- [#2023](https://github.com/E1i/mikoshi-construct/pull/2023) [`93fd229`](https://github.com/E1i/mikoshi-construct/commit/93fd2290c8d29c3db00d30a5835eb8a0ee859455) Thanks [@E1i](https://github.com/E1i)! - `scripts/ports/netwatch.ts` becomes a composition root of the module graph and leaves the ports contract. Its importers, `supervisor/netwatch-root.ts` and `supervisor/run.ts`, are roots already, so the edge from `run.ts` is root to root and needs no `COMPOSITION_IMPORTS` row. The ratchet rows `boundary:ports->bus` fall from 5 to 3, `ports->events` from 2 to 1 and `ports->session` from 4 to 2; no row grows.

- [#1988](https://github.com/E1i/mikoshi-construct/pull/1988) [`3df9789`](https://github.com/E1i/mikoshi-construct/commit/3df97890e06e4db15f9ce1079265cf768bbf8e57) Thanks [@E1i](https://github.com/E1i)! - The node vocabulary moves down into `scripts/core/node.ts`: `TREE_LEFT`, `LIVE_REVIEWER`, `DRY_RUN_ACTOR`, `WINDOW_ACTOR`, and the live-verdict pair `firstLiveVerdict` and `NoLiveVerdict`, which the merge and update workers both read. Every importer reads them from there, and the review, merge and window files they left re-export none of them. The ratchet rows `boundary:node-close->node-review`, `boundary:node-merge->node-review`, `boundary:node-restart->node-review` and `boundary:node-update->node-merge` fall to none and `boundary:node-restart->window` from 2 to 1; no row grows, `gate:bus` included.

- [#1974](https://github.com/E1i/mikoshi-construct/pull/1974) [`d18aada`](https://github.com/E1i/mikoshi-construct/commit/d18aada1901efd49fb7069c9da824abac432a9fa) Thanks [@E1i](https://github.com/E1i)! - The launch node reads one overlap verdict per tick. `OverlapVerdict` in `scripts/nodes/launch/overlap.ts` holds what each card overlaps and on which path. The candidate loop, the skip log and the start gate all read that one verdict. Before this, the skip log worked overlaps out again from the bus, so it never saw a card chosen in the same tick. When two queued launches share a file, the one first in start order goes ahead and the other waits on `overlap with the session of #N on <path>` when its lease comes up. Before, both started. A card whose launch is already queued is no longer logged as an overlap with itself.

- [#2043](https://github.com/E1i/mikoshi-construct/pull/2043) [`96166b7`](https://github.com/E1i/mikoshi-construct/commit/96166b78c76fa8e4358582ae13342c294c6c8f8a) Thanks [@E1i](https://github.com/E1i)! - The owner's word comes only from the owner. `owner:say`, `owner:answer` and `decisions:add` refuse to run from a window, card or other agent session, because such a session carries no owner identity. They exit 1 and write nothing to the owner channel or the bus, even when the session is relaying the owner's chat words. Before this change, `decisions:add` from a window session filed a window request. Now only the owner's own invocation, in the owner's own shell, records a decision. `construct say` / `miko say` refuses a window or card session the same way and exits 1; the session mark names live in one light module that the owner channel and the session port both read.

- [#2085](https://github.com/E1i/mikoshi-construct/pull/2085) [`ef85765`](https://github.com/E1i/mikoshi-construct/commit/ef857655d3df9a39913524393378dd0de9477db0) Thanks [@E1i](https://github.com/E1i)! - Owner answer: a yes in the owner's own words to a witness-downgrade wait now lifts the downgrade. `owner:answer` records the allowance the wait asked for, with the owner's words kept verbatim beside it, so the next `intake --admit` of the card goes through and the question is not asked a second time. Only an answer that is a plain yes and nothing else (да, можно, ок, yes, разрешаю, …, with punctuation) lifts the downgrade, and it lifts the allowances of the wait it answers. Any longer answer (нельзя, keep the witness, да, оставим свидетель, да, только W1, …) is recorded as said and lifts nothing, and an answer that names one allowance lifts only that one.

- [#2058](https://github.com/E1i/mikoshi-construct/pull/2058) [`1a274fb`](https://github.com/E1i/mikoshi-construct/commit/1a274fbd7a8fead1d2a35bf2e0a0e02de18a73a1) Thanks [@E1i](https://github.com/E1i)! - Package scripts start through one launcher, `node --disable-warning=ExperimentalWarning scripts/core/built-entry.ts <script>.ts`, which node runs by its own type stripping. On a checkout whose `dist/built-from` names its `HEAD` the launcher runs the script's `dist` twin in the same process, with no `--import tsx`; anywhere else it loads tsx and runs the source, so a card tree keeps tsx's transform cache. The scripts the bus resolves by their command text (`bus:run`, `bus:bg`, the node workers, `task:start`) and `test`, `test:watch`, `composition:check` and `composition:render` keep the `node --import tsx` form. Factory modules find the repository root through one resolver, `repositoryRoot` in `scripts/core/built-entry.ts`: a module run from its `dist` twin in a built checkout gets the checkout, and the installed package keeps its `dist`-relative root.

- [#2088](https://github.com/E1i/mikoshi-construct/pull/2088) [`b5eec18`](https://github.com/E1i/mikoshi-construct/commit/b5eec18c1a7e2618fd580583de8d22817bae273b) Thanks [@E1i](https://github.com/E1i)! - Internal: the JSON-object payload parse has one home in `scripts/core/stored.ts`; the bus status and launch readers call it instead of keeping their own copies, and the window watch keeps accepting array payloads through an explicit option. No command's behaviour or output changes.

- [#1959](https://github.com/E1i/mikoshi-construct/pull/1959) [`197b9b1`](https://github.com/E1i/mikoshi-construct/commit/197b9b1ef8330cf54a75255ee23c1979d123fb58) Thanks [@E1i](https://github.com/E1i)! - The diff shapes `ChangedFile`, `FileStatus`, `TOUCHED` and `MorseRefusal` now live in `scripts/ports/diff.ts`, and `scripts/policy/morse/rules.ts` re-exports them. `reportPath` and `treeReportPath` move from `scripts/core/places.ts` to `scripts/core/factory-paths.ts`, which `places.ts` re-exports, and `scripts/ports/tree-publish.ts` imports them from there. The ratchet row `boundary:ports->rules` goes away (1 → 0) and `boundary:ports->session` falls from 5 to 4.

- [#1967](https://github.com/E1i/mikoshi-construct/pull/1967) [`d44fd65`](https://github.com/E1i/mikoshi-construct/commit/d44fd6519d9b78963c9148fa88272f4966c6a96f) Thanks [@E1i](https://github.com/E1i)! - `scripts/core/bus-path.ts` and `scripts/core/errors.ts` move from the bus module to layout. `scripts/ports/bus-read.ts` and `scripts/ports/worktree-home.ts` are declared in the bus module and its contract and leave the ports contract. `taskWorktree` moves from `scripts/ports/worktree-home.ts` to `scripts/ports/worktree.ts`. The ratchet row `boundary:ports->bus` falls from 16 to 6, `boundary:ports->events` from 4 to 2, and `gate:bus` from 735 to 644; no row grows.

- [#2074](https://github.com/E1i/mikoshi-construct/pull/2074) [`85bb109`](https://github.com/E1i/mikoshi-construct/commit/85bb109be15b0aef18eadb66ef1a2d8f9f913bf3) Thanks [@E1i](https://github.com/E1i)! - The `probe` skill that `init` writes for Claude Code gains a fourth boundary: a question whose answer is host state — processes, CPU, memory or network — is marked as needing the host before the probe is sliced, and is run by the window or another unsandboxed runner, never as a sandboxed card session.

- [#2072](https://github.com/E1i/mikoshi-construct/pull/2072) [`dddbae4`](https://github.com/E1i/mikoshi-construct/commit/dddbae4af30d8ef5d582890c29b61bc9b318f327) Thanks [@E1i](https://github.com/E1i)! - The process table is read once per tick, by the supervisor. The supervisor is the only bus process that runs `ps -Ao pid=,ppid=,pgid=,lstart=,args=`. Reads within a second of each other share one listing, and each listing is written atomically to `processes.json` in the machine directory, beside `vitals.json`. Every node now reads liveness and identity from that snapshot through the process-table port: the per-tick identities every node gets, the answer and review child records, the launch session and group checks, the restart chain checks, and the stalled-session sweep. None of them spawns `ps`. A snapshot older than two ticks (120 s), missing or malformed reads as unreadable, so no holder is judged dead from it. A launch session or restart chain that no snapshot lists yet reads as unknown, not gone; it reads as gone only when a snapshot taken after the first miss still lacks it. The supervisor samples the table on every tick before it pauses. The per-user count `ps -U` stays where [#2419](https://github.com/E1i/mikoshi-construct/issues/2419) put it: the supervisor's vitals sampler runs it at most once every five minutes and nodes read it from `vitals.json`. The stored rows carry no owner uid, so that count cannot come from `processes.json` without changing the sandbox-excluded listing command. A child spawned after the last snapshot is identified from its spawn: a detached launch session leads its own group, and an answer or review session joins its spawner's group, with the spawn time as its start.

- [#1907](https://github.com/E1i/mikoshi-construct/pull/1907) [`bd9bf00`](https://github.com/E1i/mikoshi-construct/commit/bd9bf00509eb472a41c9ed9313a41c0314a1bffa) Thanks [@E1i](https://github.com/E1i)! - `construct attach`, `init`, `sync --apply` and `attach --upgrade` now write the exact process-table line `ps -Ao pid=,ppid=,pgid=,lstart=,args=` into `sandbox.excludedCommands` of `.claude/settings.local.json`, beside the browser-lab entry, and `construct detach` removes it with the rest. Every card session's `--settings` layer carries the same line. `construct doctor --factory` treats that exact line as allowed, and any other `ps` form (`ps *`, a bare `ps`, the line with a wildcard) as widening card sessions.

- [#1980](https://github.com/E1i/mikoshi-construct/pull/1980) [`918ffe5`](https://github.com/E1i/mikoshi-construct/commit/918ffe5fc99b4f88da69edf61e9e97443c89c520) Thanks [@E1i](https://github.com/E1i)! - `construct board` reads the tables of other owners through their operations instead of its own SQL. The cards with their lines, the open tasks, the events, the node slots, the bus panel, the drains and the last heal come through `scripts/core/card-readings.ts`, which takes the events and tasks from `events-query.ts` and `tasks-query.ts`. The stale-pass and stall warnings read the pull requests through `pr-readings.ts`, and the board takes the window roles and a review's verdict from `role.ts` and `pr-readings.ts` through `BoardBus`. `bus.ts`, `bus-panel.ts`, `drain.ts`, `heal.ts` and `scripts/cli/board-warnings.ts` have left the no-foreign-table-sql exceptions. What the board shows does not change.

- [#1871](https://github.com/E1i/mikoshi-construct/pull/1871) [`6b7c112`](https://github.com/E1i/mikoshi-construct/commit/6b7c1127e0849461663e50183ad32eea1de0f696) Thanks [@E1i](https://github.com/E1i)! - The bus no longer reads the tables of the owners above it. `lease.ts`, `observations.ts`, `dependency-wait.ts`, `db.ts` and `bus-readings.ts` take the pull requests, the merged cards and the closed owner waits as values their callers pass in, read through `pr-readings.ts` and the new `card-readings.ts`. The open owner waits are now read by card-record (`openOwnerWaits`, `lastReducedOwnerWaits` and `closedWaitIds` in `scripts/core/card-readings.ts`), and the five bus files have left the no-foreign-table-sql exceptions.

- [#1940](https://github.com/E1i/mikoshi-construct/pull/1940) [`8b6085e`](https://github.com/E1i/mikoshi-construct/commit/8b6085eccae2c1ee1ce753c7855508930914270b) Thanks [@E1i](https://github.com/E1i)! - `construct cost` and the ladder ledger now read the bus through the owners' readings instead of their own SQL over `events`, `cards`, `card_bodies` and `prs`: cards and their bodies through the card-record readings, PRs through the pr-record readings, events through `events-query`. A card still ends on the last merged `pr.closed` of any PR the `prs` table links to it, or of its own card id, and otherwise on its last `card.closed`. `tests/cost/cheap-from-bus.test.ts` holds the replaced SQL and checks that each reading returns the same rows on one bus. The four files leave the foreign-table exception list.

- [#1934](https://github.com/E1i/mikoshi-construct/pull/1934) [`9d0f6cb`](https://github.com/E1i/mikoshi-construct/commit/9d0f6cb72fadc13cb459c9853a191f3f538c3128) Thanks [@E1i](https://github.com/E1i)! - The supervisor, heartbeat, stalled-session, heal, snapshot, reducer-loop, window-heartbeat, Eddies and liveness readers now read the bus through `events-query` and the card and task owners instead of their own SQL, and leave the foreign-table exception list.

- [#1996](https://github.com/E1i/mikoshi-construct/pull/1996) [`f30e654`](https://github.com/E1i/mikoshi-construct/commit/f30e654530df9f8e1014a678f6bc68666f0c08fb) Thanks [@E1i](https://github.com/E1i)! - The window's own files read the tables of other owners through their operations instead of their own SQL. `miko:watch`, the window session sweep, the turn-watch hook, the window pull requests, `bus:window`, the card measure, the operator work cursor, the window agents and `handoff:write` take the events from `events-query.ts`, the cards and their bodies from `card-readings.ts` and the pull requests from `pr-readings.ts`; the release plan of `construct board` reads the plans and their cards from `plan-readings.ts`, which now ships with the product. The ten files have left the no-foreign-table-sql exceptions. What they show and decide does not change.

- [#2061](https://github.com/E1i/mikoshi-construct/pull/2061) [`048728c`](https://github.com/E1i/mikoshi-construct/commit/048728ce66ccc12a2b0e595046e7c368d7b797e2) Thanks [@E1i](https://github.com/E1i)! - A change to `contract/module-files.json` or to a `declarations/modules/<module>.json` file no longer selects the reverse closure of the registry. The test selector reads the changed modules from the diff against the base the change is measured from (`HEAD^1` in CI, or `--base <rev>`; the gate's base in the session) and selects the tests that import a file of those modules, the generator's own tests and the tests every change runs. The CI selection, the window gate and the session gate's reach share it. When the base registry cannot be read, the old selection stands.

- [#2039](https://github.com/E1i/mikoshi-construct/pull/2039) [`745d055`](https://github.com/E1i/mikoshi-construct/commit/745d055d206fced26df1d1c47fa0828507b8ce54) Thanks [@E1i](https://github.com/E1i)! - Launch: a relaunch continues a cheap card on its old tree only while the card still names the branch that tree was cut on; a card re-cut to a new branch starts on a fresh tree of that branch instead of resuming the tree of the old one.

- [#2046](https://github.com/E1i/mikoshi-construct/pull/2046) [`dd60417`](https://github.com/E1i/mikoshi-construct/commit/dd6041736bea34b53f7a9cc8c349d3569659e6e3) Thanks [@E1i](https://github.com/E1i)! - A bus restart leaves exactly one process per node. Every supervisor tick, the generation handover reads each node's processes by their recorded identity (pid and start time), not by command-line markers. A live process that a newer process of the same node replaced is handed over. If it holds no lease, it is stopped and its exit is confirmed. A process whose exit is not confirmed is reported and stopped again on the next tick. If it still holds leases, it is retired once: it takes no new lease, finishes what it holds, and is stopped once it holds nothing. The new process of an inline queue (`update`, `merge`, `close`) takes nothing from that queue while a retiring process of the same node is still alive, so the queue opens only after that process's exit is confirmed, not when its lease ends. Before filling an inline queue, the node reads a process's identity only for a retiring process whose generation has not ended, and only once for each process. With no retiring process, it reads none. The round queues (`launch`, `review`, `answer`, `witness`) keep the drain the conveyor already has: the new process takes no task a live executor of the old one holds, and it may take other tasks at once. A node refuses to start while another live process that is not retiring holds its queue. A recorded pid that now belongs to a process with a different start time, or a process whose generation has ended, holds nothing. The refusal is a `board.alarm` with reason `queue_held` that names the holder. When the refused start carries the generation the supervisor hands and the holder is of another generation, the handover stops the holder, so the next start goes through. The supervisor must pass the handed generation to the handover: the constructor no longer has a default for it.

- [#1941](https://github.com/E1i/mikoshi-construct/pull/1941) [`1e6777b`](https://github.com/E1i/mikoshi-construct/commit/1e6777bc613950661a9c3a8171b5298a7585ba63) Thanks [@E1i](https://github.com/E1i)! - Review: the bus walks the relative imports from every entry point of a pull request's head before the review session and records `changes`, with the reason, when a new product module is reached by no entry point of its package. The reviewer reads that finding in its prompt and cannot clear it. Detect and review share one entry-point walker, and template payloads, scripts under a dot-directory and root `*.config.*` files no longer count as product source, at review or at intake.

- [#2060](https://github.com/E1i/mikoshi-construct/pull/2060) [`9cc2434`](https://github.com/E1i/mikoshi-construct/commit/9cc24348a858ccda8708a209cb0e78a43d6127f1) Thanks [@E1i](https://github.com/E1i)! - Review: a note on the pull request body joins surviving mutations as a finding that passes with a tail. The reviewer marks such notes in `prBodyNotes`, beside `survivingMutations`; a review whose findings are only those two kinds records pass and files them as one p1 tail card, and any behaviour finding still records changes and files nothing.

- [#1872](https://github.com/E1i/mikoshi-construct/pull/1872) [`0e6f99e`](https://github.com/E1i/mikoshi-construct/commit/0e6f99e331c31998a51a716c1ce11fddb9e6520f) Thanks [@E1i](https://github.com/E1i)! - The environment every role runs in now comes from the product, not from the owner's user settings. `init` and `sync --apply` write into `.claude/settings.json` a sandbox (`~/.construct/<repo>`, the repository's `.git` and the package-manager stores writable; the owner channel, `.git/hooks` and `.git/config` not; the GitHub hosts and `registry.npmjs.org` reachable) and a read rule for the factory home, so a consumer window started with `--setting-sources project,local` reads its handoff, runs `miko watch --once` and commits in a branch without `~/.claude/settings.json`. A card session gets, through its `--settings`, the git data of its own tree (`<repo>/.git/worktrees/<id>` and the shared `objects`, `refs` and `logs`), so it commits in a tree whose git data lives in the main checkout. `sync --apply` takes the dead relative `node scripts/construct/browser-lab.mjs *` entry out of the excluded commands, the daemon skill calls the lab only at its installed absolute path, and `doctor --factory` gains `role-environment` and `browser-lab-roles`, which name the role whose first step, or whose browser lab, its environment refuses.

- [#2063](https://github.com/E1i/mikoshi-construct/pull/2063) [`69054cb`](https://github.com/E1i/mikoshi-construct/commit/69054cb8ee86b804a1a0ce79f0fb00dc4ce8c734) Thanks [@E1i](https://github.com/E1i)! - The session gate (`prepush`) selects tests as CI does: it takes the closure `selectRun` computes for the changed files — the tests that reach a changed file through its callers, not only its direct importers — and adds the card's runs and witnesses to it. Its summary line names the layers the change reaches instead of the narrow selection and its reach, and the gate-run event it records carries `LAYERS_WHY` (“the layers the change reaches”) instead of `NARROW_WHY`.

- [#2018](https://github.com/E1i/mikoshi-construct/pull/2018) [`3acc24b`](https://github.com/E1i/mikoshi-construct/commit/3acc24b4fd47435b7a99769198782b81a8dc6b6a) Thanks [@E1i](https://github.com/E1i)! - Internal: the session module now owns the six window, launch, restart, port and quality files it runs on (`eddies-measure`, `handoff-check`, `continuation`, `chain-process`, `ports/result`, `quality/lock`) and exposes them in its contract. Four boundary rows of the ratchet are gone, and `window->node-restart` falls from 5 to 4. Behaviour is unchanged.

- [#2022](https://github.com/E1i/mikoshi-construct/pull/2022) [`233dd47`](https://github.com/E1i/mikoshi-construct/commit/233dd47a8b8f8003f92b822101149b61dd5a7590) Thanks [@E1i](https://github.com/E1i)! - Internal: `THRESHOLDS` and `StopReason` are declared in the session's `eddies-measure`. `exit` re-exports `StopReason`; `role` neither declares nor re-exports `THRESHOLDS`, because a nodes file importing from the window contour breaks the layer rule `nodes-imports-nothing-to-its-right`. Instead `roleToOwner` takes the thresholds as a parameter, and the composition root binds them in `roleToOwnerAtTheThresholds`, which the restart worker calls. The six review and close queue readers (`reviewCandidates`, `closeCandidates`, `reviewsOfAnOldInput`, `reviewsOfTheCurrentInputAgain` and their two key readers) move from the bus queue to the session's `derive-queues`, and the review and close nodes take them already bound to their rules from the composition root. The ratchet row `boundary:session->window`, which was at 1, is removed; no row grows. Behaviour is unchanged.

- [#1923](https://github.com/E1i/mikoshi-construct/pull/1923) [`a65a316`](https://github.com/E1i/mikoshi-construct/commit/a65a3161c58af6fd74f539fc6ff2fbbf1a619d49) Thanks [@E1i](https://github.com/E1i)! - Internal: the card-tree git writes a card session's `--settings` layer grants now come from the same leaf module as the daemon commands, so the shift settings no longer depend on the attach settings writer. The granted paths are unchanged.

- [#2041](https://github.com/E1i/mikoshi-construct/pull/2041) [`73626c7`](https://github.com/E1i/mikoshi-construct/commit/73626c7ee82cad0d5ae6b5f9cd39fbf474db9e5b) Thanks [@E1i](https://github.com/E1i)! - Intake sizes the work a card names, not the files it touches. A generated file adds no reading unless the card touches its generator. A registry counts one entry. A large file counts only the symbols and sections the task names, plus their direct neighbours. A mechanical migration counts one example of its pattern. A large file in which the task names nothing gets a short probe and a re-estimate, not a larger size. The card-session header tells a session never to read a generated file unless the task concerns its generator. A new calibration record keeps a merged card's estimate beside each actual: read_before_edit, diff lines and files, work type and rounds.

- [#2011](https://github.com/E1i/mikoshi-construct/pull/2011) [`57b173e`](https://github.com/E1i/mikoshi-construct/commit/57b173e06e16ce2309cc2b30b42cedb82170e10e) Thanks [@E1i](https://github.com/E1i)! - The supervisor processes `scripts/supervisor/run.ts`, `review-bg.ts`, `supervisor.ts`, `reducer-thread.ts` and `launchd/install.ts` become composition roots of the module graph, and `supervisor.ts` leaves the session contract. `signal` moves from `supervisor.ts` to `signal-sent.ts`, and `stillSilent` (with `Judged`) to `heartbeat.ts`, so `stalled-sessions.ts` and `window/board.ts` import a session file rather than a root. `LivenessJudge`, the owner of the concepts `pid-liveness` and `live-session`, moves with `expectedRunning`, `judgeSilent`, `currentLifeBeats` and `recordJudged` into the session file `liveness-judge.ts`, with the card transitions injected by `supervisor.ts`. The ratchet rows `boundary:session->board`, `session->composition-root`, `session->node-review` and `session->pr-record` fall to none, `boundary:session->window` from 5 to 2, and `lines:scripts/supervisor/supervisor.ts` from 1135 to 1013; no row grows.

- [#1918](https://github.com/E1i/mikoshi-construct/pull/1918) [`04bf11b`](https://github.com/E1i/mikoshi-construct/commit/04bf11be906d7641de983d808fb327d688224f24) Thanks [@E1i](https://github.com/E1i)! - `task:start` now has its own composition root, `scripts/cli/task-start.ts`, which injects the bus contract into `runTaskStart`. `scripts/ports/task-start.ts` no longer imports `scripts/core/bus-adapter.ts`, so the temporary `boundary:ports->bus` allowance is removed (17 → 16) and `boundary:ports->card-record` falls from 3 to 2. The installed package now runs `task:start` from `dist/scripts/cli/task-start.js`.

- [#2050](https://github.com/E1i/mikoshi-construct/pull/2050) [`4b66677`](https://github.com/E1i/mikoshi-construct/commit/4b66677ad05df34594f927efee3ca56cd99c684f) Thanks [@E1i](https://github.com/E1i)! - `scripts/ports/task-start.ts` is now a composition root and leaves the ports module and its contract. The types `TaskStartDeps`, `TaskStartContract` and `TaskStartFlags` move to `scripts/ladder/brief-finish.ts`, the ladder module that uses them. Every `boundary:ports->*` row that `task-start.ts` was holding is gone from `contract/ratchet.json`, including `ports->bus` (4) and `ports->project` (1). `task:start` behaves the same.

- [#2068](https://github.com/E1i/mikoshi-construct/pull/2068) [`2f6c1f3`](https://github.com/E1i/mikoshi-construct/commit/2f6c1f388703187a31b5e8e5065036bbe7b9847c) Thanks [@E1i](https://github.com/E1i)! - Internal: attach and detach now read where the Engram lives from the shared layout file rather than from model discovery. The Engram path they compute, and what they write or remove, are unchanged.

- [#1960](https://github.com/E1i/mikoshi-construct/pull/1960) [`7af833e`](https://github.com/E1i/mikoshi-construct/commit/7af833e9f7dc31b1615499f919302504c375b79c) Thanks [@E1i](https://github.com/E1i)! - Internal: the touch scope, placement growth and derived-files rules of a card now belong to the card model module instead of the rules module. No behaviour changes; five boundary ratchet rows into rules drop to zero and one more falls by one.

- [#2078](https://github.com/E1i/mikoshi-construct/pull/2078) [`bb20ecf`](https://github.com/E1i/mikoshi-construct/commit/bb20ecf9bbf4f043eb4418250a864c8d6a73e249) Thanks [@E1i](https://github.com/E1i)! - Internal: eighteen exports that nothing imported or used are removed, with the helpers and imports only they needed. No command's behaviour or output changes.

- [#1925](https://github.com/E1i/mikoshi-construct/pull/1925) [`fdd181d`](https://github.com/E1i/mikoshi-construct/commit/fdd181da1abc21d20d0c2bc5984964077cadc7a2) Thanks [@E1i](https://github.com/E1i)! - The window's `amend` request now takes the bus contract from `RequestContext` instead of importing it. `WindowRequests` gets the contract from the composition root (`scripts/supervisor/composition.ts`, through `scripts/supervisor/run.ts`), so `scripts/window` no longer imports `scripts/core/bus-adapter.ts`. The measured window → bus edge falls from 39 to 38 imports. A request runner built without the contract refuses `amend` and says why.

- [#1962](https://github.com/E1i/mikoshi-construct/pull/1962) [`9889e6c`](https://github.com/E1i/mikoshi-construct/commit/9889e6c57e321786768df73688c2dc934f462372) Thanks [@E1i](https://github.com/E1i)! - Intake: a vitest witness whose `-t` filter matches no test name its file declares, or whose file is neither on the base nor in the card's creates, selects nothing and is dead. Intake refuses it and names the describe and test names the file declares, and replacing it is an amendment with no owner wait; a live witness that weakens still waits for the owner.

- [#1984](https://github.com/E1i/mikoshi-construct/pull/1984) [`5196aa5`](https://github.com/E1i/mikoshi-construct/commit/5196aa57ebc72427de1647dc86d4828f681c32c3) Thanks [@E1i](https://github.com/E1i)! - `scripts/ports/witnesses.ts` moves from the ports module to quality and leaves the ports contract. The `Witness` shape and the witness symbols `isChangeWitness`, `unjudgedCommand`, `admittedReachOf` and `FACTORY_TWIN` move from `src/commands/intake/check.ts` to `src/card/witness-fields.ts`, where `Witness` replaces the identical `JudgedWitness`; `check.ts` and `witnesses.ts` re-export them, so their importers do not change. `admittedReachOf` in card takes the runs reader as an argument, so card does not import the covering tests of quality, and `admittedTouchesOf` gives the touches alone. The ratchet row `boundary:ports->quality` falls from 1 to none and `boundary:ports->intake` from 3 to 2; no row grows.

## 0.47.1

### Patch Changes

- [#1842](https://github.com/E1i/mikoshi-construct/pull/1842) [`d2b9c07`](https://github.com/E1i/mikoshi-construct/commit/d2b9c07021ca727890d558f4a53ef910a585fb52) Thanks [@E1i](https://github.com/E1i)! - An amend of a card that already ended — closed or dropped — changes its record and no longer puts it back in the launch queue: the launch node keeps the card ended until a fresh admission restarts it. An amend of a live card that has not started still queues it as before.

- [#1849](https://github.com/E1i/mikoshi-construct/pull/1849) [`5efecbd`](https://github.com/E1i/mikoshi-construct/commit/5efecbdb211d0272ec20b1223a2c0fc8ddb42c3c) Thanks [@E1i](https://github.com/E1i)! - A card that stopped before its pull request and is answered with a new commit is now published: the answer node runs tree-pr for it, links the pull request it opens and the card goes to review. Before, only an answer that left no new head was published, and a card answered with a new commit stood with its branch pushed, no pull request and no task.

- [#1860](https://github.com/E1i/mikoshi-construct/pull/1860) [`acf8425`](https://github.com/E1i/mikoshi-construct/commit/acf842537d0ad784a25b29eaac9bec923a28005a) Thanks [@E1i](https://github.com/E1i)! - A card already answered with a pushed head and no pull request is now published by the bus: the answer node finds it, runs tree-pr for it once, links the pull request it opens and the card goes to review. Before, such a card stood with no route and the window opened its pull request by hand. A card with a pull request, a dirty tree, a live task or an open owner wait is left as it is; a publish that opens no pull request stops the card for the owner instead of trying again.

- [#1839](https://github.com/E1i/mikoshi-construct/pull/1839) [`b44871f`](https://github.com/E1i/mikoshi-construct/commit/b44871f896443477c3967d33a2c25464e0af5f66) Thanks [@E1i](https://github.com/E1i)! - A card session can be granted extra Bash rules, outbound hosts and writes under the home directory by an owner decision, through one grants table in `scripts/ports/card-grants.ts`. The session settings add exactly the row of their own card and nothing to any other card. The one row is card [#2156](https://github.com/E1i/mikoshi-construct/issues/2156) by D-705: `codex`, `git init` and `mkdir` under `$TMPDIR`, the hosts of the Codex API and of its ChatGPT sign-in, and a write to Codex's home directory.

- [#1869](https://github.com/E1i/mikoshi-construct/pull/1869) [`0b971a3`](https://github.com/E1i/mikoshi-construct/commit/0b971a3895e37016c57ae1d8983a52325f655340) Thanks [@E1i](https://github.com/E1i)! - In a consumer repository the merge node no longer runs git inside the installed package to rebuild the check catalog, which failed there with `catalog_rebuild_failed` («not a git repository»). It now rebuilds in the checkout of the repository it merges for, and when that directory is not a git checkout, or the repository carries no catalog script, it skips the rebuild and logs the reason instead of failing.

- [#1850](https://github.com/E1i/mikoshi-construct/pull/1850) [`e5e962b`](https://github.com/E1i/mikoshi-construct/commit/e5e962b3590f0fae46cc98c06a0f57f2d9129dc3) Thanks [@E1i](https://github.com/E1i)! - The card grammar owns its SQL function: `registerCardFunctions(db, name)` in `src/card/grammar.ts` registers `card_blocks` on a database the bus opened, and the bus no longer imports the card grammar. The composition root registers it (`composeBus`, `openComposedBus`) for every process root that reaches the owner inbox, and `pnpm bus:inbox` now runs from `scripts/owner/inbox.ts`, which opens the bus through the composition.

- [#1830](https://github.com/E1i/mikoshi-construct/pull/1830) [`450e18d`](https://github.com/E1i/mikoshi-construct/commit/450e18d4beb8211d5ca8ffee0a030ad7715d956d) Thanks [@E1i](https://github.com/E1i)! - Replacing a witness the bus recorded dead is an amendment, not a downgrade for the owner. A witness is dead when the witness node recorded it unfit on the base, or recorded it contradicting its declared base (green on a base it declared red, red on a base it declared green). `intake --admit`, `intake --amend` and `bus:request amend` now admit such a replacement without opening a `witness.downgrade` wait; weakening a live witness still waits for the owner. A later green record makes the witness live again.

- [#1823](https://github.com/E1i/mikoshi-construct/pull/1823) [`65b387d`](https://github.com/E1i/mikoshi-construct/commit/65b387d94c11d886fd42226c1f20659e53dbb1af) Thanks [@E1i](https://github.com/E1i)! - The factory starts only through Miko. `miko start` runs `construct-factory --miko`, which writes `factory.started` in the bus directory and then starts the bus. Running `construct-factory` with no arguments no longer starts anything. Neither launchd agent the factory renders (`dev.mikoshi.bus` and `dev.mikoshi.factory.<clone>`) has `RunAtLoad` now. Both keep the starter alive only while that mark exists (`KeepAlive` → `PathState`), so an agent restarts a factory that Miko started and never starts one on its own. The keep-alive starter (`--hold`) does nothing until Miko has written the mark.

- [#1864](https://github.com/E1i/mikoshi-construct/pull/1864) [`afe5185`](https://github.com/E1i/mikoshi-construct/commit/afe5185671d9f04b722a6947e53603451f95ae9a) Thanks [@E1i](https://github.com/E1i)! - The installed package now carries every runtime file and worker it opens — `contract/factory.json` and the review-planner worker among them — so review and card repair run in a consumer repository instead of stopping on `ENOENT dist/contract/factory.json`.

- [#1851](https://github.com/E1i/mikoshi-construct/pull/1851) [`4b838bb`](https://github.com/E1i/mikoshi-construct/commit/4b838bb4ba25cd84c6fa05647b5348d269093ae9) Thanks [@E1i](https://github.com/E1i)! - `construct intake` takes an optional per-card draft field `imports`, a list of `{ "from", "to" }` repository paths: the imports the card's placement requires. Intake maps each to its boundary row with the module ownership the ratchet's boundary report uses and marks `touches` unclear for every row whose count would exceed its count in `contract/ratchet.json`, naming the row, its count now and after, and both files, so the card stays `who: window` until a person re-places it. The field is not written into the parking card.

- [#1821](https://github.com/E1i/mikoshi-construct/pull/1821) [`6a5f2b2`](https://github.com/E1i/mikoshi-construct/commit/6a5f2b2fa258f9a791ff9a22118bda0fb2d9ddbe) Thanks [@E1i](https://github.com/E1i)! - Intake takes a probe card's report under `~/.construct/probes/**` as a declared artifact outside the repository: the card parks with no unclear field and goes to whoever the draft names, instead of being held for the window. Any other path under the home directory, and any home path on a card that is not a probe, stays unclear and holds the card for the window.

- [#1835](https://github.com/E1i/mikoshi-construct/pull/1835) [`5654898`](https://github.com/E1i/mikoshi-construct/commit/5654898f059a1e8e8b3ee26d68ace3984896d922) Thanks [@E1i](https://github.com/E1i)! - The GitHub release of a version is created from a summary within a fixed budget, not from the whole CHANGELOG section. The release workflow stops changesets/action from creating the release and creates it after the publish from `scripts/release-notes/release-body.ts`: the first sentence of every changeset with its pull request, under 100000 characters, linking the full CHANGELOG entry at the tag. The version pull request renders the same body in CI and is red when it is over the budget, before the merge publishes anything.

## 0.47.0

### Minor Changes

- [#1506](https://github.com/E1i/mikoshi-construct/pull/1506) [`7dc9bd7`](https://github.com/E1i/mikoshi-construct/commit/7dc9bd7b0a17ba33b8d5f66e1fb392419efc2844) Thanks [@E1i](https://github.com/E1i)! - The witness node now records a witness that cannot fail on the base as `unfit`, not green: a witness whose run on the base finds no test, or that names a file absent on the base and outside the card's touches, creates and diff. The card stops with a proposed replacement — the test files from the card's diff, red on main. `construct intake` takes replacing an unfit witness with a red-on-main one as a refinement, not a downgrade, and reads the owner's standing general decisions in force: under one that says a witness checking paths the card itself creates is a witness of the change, such a witness is replaced without an owner wait.

- [#1526](https://github.com/E1i/mikoshi-construct/pull/1526) [`e404d78`](https://github.com/E1i/mikoshi-construct/commit/e404d78a0468c89b9f077e51795bc7eba191e03e) Thanks [@E1i](https://github.com/E1i)! - `construct run-record` records one `/implement` ladder run: where no bus is wired for the directory it appends one line to `.construct/runs.jsonl`; where one is, the published CLI writes nothing to the bus and refuses, and `construct-intake run-record` appends one ladder-run event, deduplicated by the record. A record that does not parse or names a field the ledger does not declare is refused with exit `2` and nothing is written. The ladder's supervisor, watch and handoff read the run from the same source, so no reader stays on a file nobody writes.

- [#1622](https://github.com/E1i/mikoshi-construct/pull/1622) [`490ab35`](https://github.com/E1i/mikoshi-construct/commit/490ab35431cac3bf956e2e5d36aa59eb51ffc03a) Thanks [@E1i](https://github.com/E1i)! - cli: the board tells a slice apart from a whole card. When intake cuts a card into slices, each slice's `card.admitted` carries `parent` (the parent's number and its share, k of n), and the board marks every slice `◧ k/n · из #N` in text, `--json` (`parent`, `mark`) and on the page, while a whole card carries no mark. The flow, the page header and `--json` (`tally`) count live cards apart from tasks, `14 карт = 6 задач`, where a task is a parent with all its slices or a whole card.

- [#1612](https://github.com/E1i/mikoshi-construct/pull/1612) [`068a4ec`](https://github.com/E1i/mikoshi-construct/commit/068a4ec0e622733de69c5ef79be916791c85c5e6) Thanks [@E1i](https://github.com/E1i)! - A project `construct init` generates with the node-backend or monorepo preset installs again. Since 2026-11-12, `pnpm install` in such a project refused `encodeurl@2.0.2`, which express pulls in, as a high-risk trust downgrade under the template's `trustPolicy: no-downgrade`. The generated `pnpm-workspace.yaml` now pins `encodeurl` to 2.0.0, the last release before that downgrade, and keeps `no-downgrade` for it rather than excluding the package from the trust policy. A project generated earlier that hits the refusal can add `encodeurl: 2.0.0` under `overrides` in its own `pnpm-workspace.yaml`.

### Patch Changes

- [#1402](https://github.com/E1i/mikoshi-construct/pull/1402) [`6d9ce3d`](https://github.com/E1i/mikoshi-construct/commit/6d9ce3d2dbed1ed522bb727c310d5ab74c9d232b) Thanks [@E1i](https://github.com/E1i)! - A card that touches `src/` or `scripts/` now runs `tests/contract/accepted.test.ts`, the test that no module writes `contract/accepted.json`, among its covering tests.

- [#1595](https://github.com/E1i/mikoshi-construct/pull/1595) [`1eac77d`](https://github.com/E1i/mikoshi-construct/commit/1eac77d085381dde937c63e5b357ff72639642d6) Thanks [@E1i](https://github.com/E1i)! - cli: an answer on a card that an amend re-admitted while its pull request is still open is no longer rejected: the card goes back to review, so the review reads the head the answer pushed instead of the bus starting another answer round on the old head. A queued card with no open pull request still rejects an answer.

- [#1489](https://github.com/E1i/mikoshi-construct/pull/1489) [`01b0006`](https://github.com/E1i/mikoshi-construct/commit/01b0006c32a811310ba499b6d7dfd2b732e1d05f) Thanks [@E1i](https://github.com/E1i)! - The answer node keeps each of its duties in its own file under `scripts/nodes/answer/duties/`: choosing the source (`source.ts`), publishing a tree with no pull request and the empty or dirty round (`publishing.ts`), the owner's or the stale question and the window's shard decision (`stale-question.ts`), the outcomes it records (`outcomes.ts`), the prompt with its CI log (`prompt.ts`), reading the card tree (`tree.ts`) and running the client (`client.ts`). `answer-executor.ts` now composes those four executor duties and runs the round; `answerer.ts` runs the session and owns the window gate rule it hands to the prompt. Behaviour, events and prompts are unchanged. The `answer-duties` concept's owner exists now: a folder owner is read at its `index.ts`, and the factory's `answer-duties` overlaps fall from 42 to 1 — `liveSessionIn` stays in `answerer.ts`, where `liveness-sites.known.json` records it for the `live-session` concept.

- [#1672](https://github.com/E1i/mikoshi-construct/pull/1672) [`04ebea2`](https://github.com/E1i/mikoshi-construct/commit/04ebea2fb7bab293931ce6976289f38404f6afa7) Thanks [@E1i](https://github.com/E1i)! - An answer round no longer resumes a card session that has reached the spend warn of its Eddies limit: beside the per-size context line, the answerer reads the session's spend through the same gauges the session's own Eddies warn uses, and at or past the warn the round starts a fresh session. A round that starts fresh at either warn keeps `.construct/answer-handoff.md` and puts it into its prompt, as the in-task restart does; a resumed round still removes it.

- [#1750](https://github.com/E1i/mikoshi-construct/pull/1750) [`7888b97`](https://github.com/E1i/mikoshi-construct/commit/7888b97141957bdc11764c3688092feaf4aba48a) Thanks [@E1i](https://github.com/E1i)! - The answer node now recognises a gate command inside any shell line, not only in its declared form. A line that starts with `cd <path>;`, `cd <path> &&` or `set -o pipefail;`, that spells the gate with `pnpm --dir <tree>` or `run`, or that merges stderr and pipes into `tail` is a gate run, and the round reaches a gate decision instead of `answer_failed`. A pipe's exit is not the gate's exit, so a piped gate run is recorded as red when its output shows the gate failing (`ELIFECYCLE`, `ERR_PNPM_`, `Command failed with exit code N`), and otherwise as a gate that could not run. The exception is a line that sets `pipefail`, which carries the gate's own exit. A gate chained to another command (`pnpm typecheck && pnpm lint`) is still a gate run, as before. A gate run in the background and a line that only mentions the gate are still not recorded as gate runs.

- [#1448](https://github.com/E1i/mikoshi-construct/pull/1448) [`6a7f79a`](https://github.com/E1i/mikoshi-construct/commit/6a7f79a0bcc076f1272b9c03c6d300ccc490b889) Thanks [@E1i](https://github.com/E1i)! - The answer round of the pre-push gate (`scripts/ci/prepush.ts --round <head>`) no longer runs the full suite under the shared quality lock when its change would select one: it runs only the tests of the layers the change reaches, none when the change belongs to no layer, and its green line says the full suite is CI's. A card session's pre-push run without `--round` is unchanged.

- [#1679](https://github.com/E1i/mikoshi-construct/pull/1679) [`2025e72`](https://github.com/E1i/mikoshi-construct/commit/2025e72a5da39a7ae094d0fc67b6e8e7ac761286) Thanks [@E1i](https://github.com/E1i)! - An answer session is told to run each gate command exactly as declared, from the tree as cwd, with no cd prefix, no pipe and no background run, because the bus records a gate command only by its declared form. A gate command started in the background records no outcome from its start line, so it is never taken as green. When a round ends with no gate decision, the `answer_failed` denial names every command the session ran that contains a declared gate command but not in its declared form, so the cause reads from the answer log without the transcript.

- [#1555](https://github.com/E1i/mikoshi-construct/pull/1555) [`e1e536f`](https://github.com/E1i/mikoshi-construct/commit/e1e536fbb68e511f6711e83f91bf0c6e8a7aa3f3) Thanks [@E1i](https://github.com/E1i)! - An answer round no longer repeats on a card whose open question already had an empty round. Once a round on a `question.agent` or `question.owner` stop leaves nothing, the next answer lease is refused before any session and spends no review round, until the owner records a decision on the card, closes its wait, amends the card, or a new commit lands on its head; then the round starts on its own (law Z8). A card held this way opens one owner wait for a decision, so it shows in the inbox, and a decision on the card closes it.

- [#1454](https://github.com/E1i/mikoshi-construct/pull/1454) [`193a898`](https://github.com/E1i/mikoshi-construct/commit/193a898c057ba02accb8abfd4182021f9ba88cb1) Thanks [@E1i](https://github.com/E1i)! - Under an active window shard, the answer node no longer stops an answer whose changes outside the card's touches all stay within the card's concept: a direct importer of a touched or created file, a file under a test root, or a test-keyed record such as `scripts/ci/sandbox-failing.jsonl`. The bus commits and pushes the answer and records `scope.widened` with those paths in the same transaction as `card.answered`. A path under `.claude/`, an owner path, an R1 path, or any other file still stops the answer as before, and without a window shard nothing changes.

- [#1453](https://github.com/E1i/mikoshi-construct/pull/1453) [`d2a5e22`](https://github.com/E1i/mikoshi-construct/commit/d2a5e22f12ce6c7a9516ae2c4529dd200be72538) Thanks [@E1i](https://github.com/E1i)! - The answer node no longer dies with `EBADF` when a client run is aborted while the client is still writing. It closed its log files on the abort, and the next output the client sent was written to a closed descriptor. Output that arrives after the abort is now dropped, and the worker keeps running.

- [#1537](https://github.com/E1i/mikoshi-construct/pull/1537) [`5295338`](https://github.com/E1i/mikoshi-construct/commit/5295338b700740aec70b523902d3fa37bc6374ae) Thanks [@E1i](https://github.com/E1i)! - The window can now write a round-limit decision "at head" and leave the sha to the bus. When a decision such as `continue-fixes PR #N at head` comes in, the bus replaces `head` with the PR's observed head sha. `allow-merge --head head` works the same way. If the bus has not observed a head for the PR, the decision is refused and the owner's word stays unused. An answer to a review's findings that reports a proof for each finding is now checked against the findings it was given. If any of them is left unproved, the answer is refused and goes again.

- [#1588](https://github.com/E1i/mikoshi-construct/pull/1588) [`6a1f06c`](https://github.com/E1i/mikoshi-construct/commit/6a1f06c4ffaf6a0d00a76efede98975db5e231e4) Thanks [@E1i](https://github.com/E1i)! - Who decides a stop under a window shard now comes from one table, `STOP_KINDS` in `scripts/policy/shards.ts`: each stop kind carries a risk level, and only an R1 kind (the version pull request, the npm stage, security-invariants, `.claude/` config, owner-merges, workflows, a dropped witness) waits for the owner; every other kind, among them an outside-touches stop and a plain agent question, is the window's to close. A witness moved to another card or into the node-contract-suite is no longer read as a dropped witness, so the window closes that stop under a shard instead of refusing it as the owner's.

- [#1716](https://github.com/E1i/mikoshi-construct/pull/1716) [`5a4f144`](https://github.com/E1i/mikoshi-construct/commit/5a4f144239e476e2a3652721f7f46e9a1e119768) Thanks [@E1i](https://github.com/E1i)! - The board's bus panel moves. EVENT FLOW is a strip that slides left by the minutes passed since the last refresh, with the newest bar entering highlighted on the right, and fills its cell's height. TOP EVENTS rows carry a share bar, sit at their rank and slide to a new one; a share that rose flashes green, and a family entering or leaving the top four fades. The five bus cells share one height, with TOP EVENTS and RECENT ACTIVITY centred. Every live status dot (bus pulse, node health, session state, crawler state) pulses; red and down states hold still, and all motion stops under `prefers-reduced-motion`. The workers row reads BUS WORKERS and names the workers whose heartbeat went silent, and the runner terminal uses a thin scrollbar.

- [#1704](https://github.com/E1i/mikoshi-construct/pull/1704) [`385ab2e`](https://github.com/E1i/mikoshi-construct/commit/385ab2edd25e4b6fad2d858b9b682685caaba555) Thanks [@E1i](https://github.com/E1i)! - Board bus panel: the bus moves out of the Miko panel into its own full-width panel under it. The header shows the bus version the database carries (`BUS LIVE V<n>`), the age of the last `netwatch.tick` pulse, the last event id and the age of the last published board snapshot. EVENT FLOW shows events per minute now and 30 one-minute bars. TOP EVENTS · 30 MIN shows the share of the four busiest event-type families. NODE HEALTH has one green, yellow or red row each for REDUCER (lag in events behind the in-order watermark), SNAPSHOT (red past two publish intervals), NETWATCH (GitHub `rate_remaining`), WORKERS (alive out of the processes that heartbeat), WAITS (open owner waits) and ALARMS (the newest uncleared `board.alarm` and its card). SLOTS has one segmented bar per queue, yellow when the queue is full. On refresh the page compares the old and new slot readings: a newly taken segment fades in with a slow flicker, and a freed one blinks a few times before it goes dark. RECENT ACTIVITY lists the last four events that are not heartbeats or ticks. If no pulse arrives within two pulse intervals, the panel turns red, reads `BUS DOWN`, and replaces its body with a FLATLINED stamp, the last event and the command that starts the bus. Every figure comes from the bus database.

- [#1723](https://github.com/E1i/mikoshi-construct/pull/1723) [`6efc0e9`](https://github.com/E1i/mikoshi-construct/commit/6efc0e97270fc9e2b6edb454104375edb0498597) Thanks [@E1i](https://github.com/E1i)! - The board's bus panel title reads `BUS LIVE V<n>` (or `BUS DOWN V<n>`) from the bus version the factory build declares, not from the version stamp of the bus database, which an older bus left at 2 while the build is at 5.

- [#1817](https://github.com/E1i/mikoshi-construct/pull/1817) [`397acde`](https://github.com/E1i/mikoshi-construct/commit/397acdead5164bab0b20e416726320d14d43a764) Thanks [@E1i](https://github.com/E1i)! - Board Miko block: the columns now read Miko, CRAWLERS, DAEMONS. DAEMONS is its own bevelled cell, with the DAEMONS label on the left of its header and an `INSTALLED · N` chip on the right. A sleeping SD card now fills its slot, rides 20 px out of it and is dimmed, and only a LOADED card sits fully in. The card name is sized so the longest installed name fits inside the card, so `BROWSER_LAB` is no longer clipped. The hex-iris sketch now draws the angular eye outline and the four corner scan brackets. The status line shows the repository path with `~` for the home directory.

- [#1444](https://github.com/E1i/mikoshi-construct/pull/1444) [`ea53498`](https://github.com/E1i/mikoshi-construct/commit/ea5349883ad078b7efe75686274c22ef738304fa) Thanks [@E1i](https://github.com/E1i)! - `pnpm board` with no flag prints a short text reading of the bus — the release progress, the owner's waits, the cards by stage, the live backlog by lane and the services — instead of the HTML page, which on the stored bus was 8.7 MB against 8 KB for the text; a stopped bus prints its stop line, the snapshot age and the waits as text. The page now prints only under `--html`; `--json` and `--plan` print what they did.

- [#1673](https://github.com/E1i/mikoshi-construct/pull/1673) [`172b108`](https://github.com/E1i/mikoshi-construct/commit/172b1088d10dbb9e85eb284ffccbab38c8c9f67f) Thanks [@E1i](https://github.com/E1i)! - cli: the board groups the slices of one task under a single task line, `task #N · slices merged m of n`, in `construct board` and on the page. It gathers slices from different lanes. On the page each task is a group that starts collapsed and remembers whether it is open across reloads. An owner wait on the task or on any of its slices appears on the task line, so collapsing the group never hides it. The board's own text is all English and counts read `1 card` / `N cards` and `1 task` / `N tasks`; the slice mark reads `◧ k/n · of #N`. On the page the refresh shows a countdown that survives a reload, the load figure counts up, the lag item in "waits for you" is a button that re-reads the board at once, and the header shows the interface version, the package version plus the short build sha stamped at build time.

- [#1713](https://github.com/E1i/mikoshi-construct/pull/1713) [`a85875d`](https://github.com/E1i/mikoshi-construct/commit/a85875d39a2bfdaf46049f08f6c7d1f9dffc5209) Thanks [@E1i](https://github.com/E1i)! - The board no longer drops a card session from SERVICES while it runs a long command. A session that started and has not ended stays on the board whatever the age of its last heartbeat; when nothing has beaten for ten minutes its line reads `WAITING · NO PULSE <n> min` instead of disappearing. The launch node's `card.pulse`, written every five minutes while the session's process is alive, now counts as that session's beat, so a session inside a 29-minute test run reads live.

- [#1774](https://github.com/E1i/mikoshi-construct/pull/1774) [`b2afbc8`](https://github.com/E1i/mikoshi-construct/commit/b2afbc8a71995cc55aecfc29643ef0efbe68b26d) Thanks [@E1i](https://github.com/E1i)! - cli: the board's LIVE filter now holds after a reload. The page sets the filter named by the anchor (`#show-live`) or the last stored view before its first render, so the highlighted tab and the list always agree. LIVE shows only running work and cards of the open release, so a backlog card held by an owner decision is left out of it. Every card that is not running shows its release and its blocker or hold reason in the HTML and text boards. The Miko panel shows its mode: HIJACK has a red chip and reads `breached <path>`, an own repository reads `own repo <path>`. It also has a DAEMONS cell that reads the daemons from the `daemon:` frontmatter of the skill manifests: one SD card per installed daemon, LOADED or asleep as observed in the window heartbeat's skills, and a status pane that follows the hovered card.

- [#1707](https://github.com/E1i/mikoshi-construct/pull/1707) [`750a276`](https://github.com/E1i/mikoshi-construct/commit/750a27670f41922c49e6b135b70cb0f9ee18470a) Thanks [@E1i](https://github.com/E1i)! - The bus's HTML board carries only live cards and the cards merged in the last 24 hours: `board-data.js` drops from about 13.5 MB to about 13 KB. `board.html` is a data-free shell written only when its template changes, and `board-data.js` is rewritten every 10 seconds by a board timer that runs outside the bus tick on a read-only connection, so the board neither waits for a slow tick nor slows it. History leaves the page: `pnpm board --all` writes `board-history.html` beside `bus.db` on demand.

- [#1481](https://github.com/E1i/mikoshi-construct/pull/1481) [`73693e3`](https://github.com/E1i/mikoshi-construct/commit/73693e36929b01cab7b6384d9ae8ebe116aa8769) Thanks [@E1i](https://github.com/E1i)! - The board page reads its style and its script from static files beside it, `scripts/cli/board-page/style.css` and `scripts/cli/board-page/script.js`, which ship with the factory build; the script gets the page's names as data when the page renders, and `board-page.ts` drops from 1940 lines to 1280.

- [#1697](https://github.com/E1i/mikoshi-construct/pull/1697) [`5a90367`](https://github.com/E1i/mikoshi-construct/commit/5a90367065cb2750a73a9faf61db96baaa4f4c15) Thanks [@E1i](https://github.com/E1i)! - Board session cards: the grid's minimum column width is now 20rem, and no card overflows its column. The terminal block is six lines tall and scrolls inside itself. The header slot counter counts live sessions, so three live launch runners read `launch 3/3`. A runner card shows its model, e.g. `(SONNET 5.5)`, taken from the session heartbeat. The Miko panel shows the window model, the window-core version the loop loaded, the handoff STATUS and size, and the skills the window session loaded. Its crawlers cell reads the window's live background subagents. `miko:watch` now writes them into `window.heartbeat` as `crawlers` (id, kind, description, started_at, state, ctx, spent), next to `skills` and `core`. The cell shows `LIVE · N`, one row per crawler marked CRAWLING or IDLE with its CTX and SPENT, and a FLATLINED stamp when none is live.

- [#1670](https://github.com/E1i/mikoshi-construct/pull/1670) [`dd0d831`](https://github.com/E1i/mikoshi-construct/commit/dd0d83198de41d557189aeedda1b3af24fa606d8) Thanks [@E1i](https://github.com/E1i)! - cli: the board's session cards show a round countdown coloured by the share of the expected round spent (OVER TIME past it), the current command in full in a terminal block, and the round's steps; Miko, her crawlers and the bus pulse and slots now share one full-width strip in place of the separate BUS card.

- [#1726](https://github.com/E1i/mikoshi-construct/pull/1726) [`b90f7d9`](https://github.com/E1i/mikoshi-construct/commit/b90f7d9b64ef7482579b5111bef9667e38da9d41) Thanks [@E1i](https://github.com/E1i)! - The board names what holds the head of each lane, from the `lane.held` event the launch node records.

- [#1619](https://github.com/E1i/mikoshi-construct/pull/1619) [`3277d7b`](https://github.com/E1i/mikoshi-construct/commit/3277d7b301f4aba9fdfb2387393516c3125f82ca) Thanks [@E1i](https://github.com/E1i)! - When the owner-waits or cards projection is behind its events, the board no longer hides the section. In text, `--json` and the page it shows the last reduced waits and cards, with a mark saying how many events and seconds the list is behind. A current reading shows no mark.

- [#1547](https://github.com/E1i/mikoshi-construct/pull/1547) [`1623d8f`](https://github.com/E1i/mikoshi-construct/commit/1623d8f6b41801252d36a80387dd610a40f82147) Thanks [@E1i](https://github.com/E1i)! - `construct intake --amend`, `--export` and the launch node take a card's body from its latest `card.admitted`, not from the `card_bodies` fold, which can lag behind it. An amend made right after an admit builds on the admitted text instead of reverting it, `--export` shows an admission minutes old, and a session continued after an amend starts its handoff from the amended body. A fresh launch waits for the fold of the latest admission that carries a body, so a later admission without a text no longer hides an unfolded amend.

- [#1475](https://github.com/E1i/mikoshi-construct/pull/1475) [`1e919fe`](https://github.com/E1i/mikoshi-construct/commit/1e919fe38c595d58e992be37eaf50bda417c7069) Thanks [@E1i](https://github.com/E1i)! - Bus event payloads are declared in one catalogue, `EVENT_PAYLOADS` in `scripts/core/events.ts`; `contract/factory.json` measures its writers against it and reads all 112 event types complete, `card.admitted` with the keys `appendCardEvent` adds. A lifted launch stop re-admits the card from its last admission, keeping only the keys the catalogue declares, so an admission written before the catalogue (with `textVerified` or `bodyMatchesAdmission`) is read instead of throwing.

- [#1543](https://github.com/E1i/mikoshi-construct/pull/1543) [`fc39d4c`](https://github.com/E1i/mikoshi-construct/commit/fc39d4cc0627e854b516da9582fe453811bd2f65) Thanks [@E1i](https://github.com/E1i)! - The bus is read through one port, `scripts/ports/bus-read.ts`. A reader asks it for a slice of one event type with the payload fields it needs, and a field the event's contract does not declare is refused. A projection that is behind its events reads stale, through the watermark in `scripts/core/bus-readings.ts`, instead of answering with old rows. The port writes nothing. The board page's gauges and shard decisions, and the window's equivalence ticks, now read through it. A new concept, `bus-read`, counts every other SQL read of a bus table, and the ratchet only lets that count fall. Each moved reader returns what it returned before: the shard decisions are the newest twenty with a stop, the newest first; a card whose newest heartbeat is not JSON is left off the gauges; legacy equivalence ticks still count. Two readers the card named are not moved yet. `src/commands/board/bus.ts` may import only `scripts/core/bus-readings.ts`, and core may not re-export a port. `src/commands/doctor/factory.ts` runs no SQL of its own: it reaches the bus through `factoryLiveness`, which stays outside the port (§10a), and through the decisions file. Where the port should live so that `src/` can read through it is a question for the owner.

- [#1701](https://github.com/E1i/mikoshi-construct/pull/1701) [`935b45f`](https://github.com/E1i/mikoshi-construct/commit/935b45f840f65907dec6cc59d0e966c3e0069865) Thanks [@E1i](https://github.com/E1i)! - Every bus tick now writes one line with the duration of each of its steps: NetWatch.poll, intake, reduce, WindowRequests, second reduce, deriveQueues, setStepStatuses, StalledSessions and board. The bus database gains an index on events by pull request and head, so the merge and update candidates and the last status set on a head no longer walk every event of their type; on a copy of the bus snapshot, deriveQueues drops from about a minute to about a second and derives the same queues. The decisions in force are read once per queue derivation instead of once per lookup.

- [#1513](https://github.com/E1i/mikoshi-construct/pull/1513) [`f46732d`](https://github.com/E1i/mikoshi-construct/commit/f46732d16468ddb98351fe0f6c826a35d7005020) Thanks [@E1i](https://github.com/E1i)! - `construct intake --admit` no longer reads a card whose header changed — `who:`, `priority:`, `release:` or any other header line beyond the card line and `touches:` — as already admitted: the change is recorded as an amend. `construct intake --move` records in `card.moved` the body sha of the latest `card.admitted` in the bus, not of the parking file, so a move right after an amend carries the amended body.

- [#1572](https://github.com/E1i/mikoshi-construct/pull/1572) [`3f34abd`](https://github.com/E1i/mikoshi-construct/commit/3f34abddda4af297e3ae0308f575fc3f7df6848a) Thanks [@E1i](https://github.com/E1i)! - An amend that widens the touches over the paths the answer node refused now lifts that stop without the owner: the next answer closes the owner wait the stop opened, so the merge node no longer parks the pull request on it. A card session that exits at the context line or a boundary while its card is held now records a `card.waiting` with reason `held` instead of standing silent. The merge node refuses a head that changes files outside the card's touches and creates (tests, generated twins and the card's changeset follow them, as at intake), waits on it and merges once an amend covers them; the Z3 × merge cell of `scripts/nodes/laws.ts` is witnessed and its gap leaves `contract/ratchet.json`.

- [#1517](https://github.com/E1i/mikoshi-construct/pull/1517) [`4525792`](https://github.com/E1i/mikoshi-construct/commit/4525792c91525b6c27fc5d24e9eb070668a1e26c) Thanks [@E1i](https://github.com/E1i)! - `task:start` reads a card's body from the latest `card.admitted` in the bus that carries it, not from the `card_bodies` projection, so a card amended moments before its start is no longer refused as edited past intake while the reducer has not folded the amend yet. A parking file that differs from the admitted body is not read.

- [#1561](https://github.com/E1i/mikoshi-construct/pull/1561) [`6ea4c7d`](https://github.com/E1i/mikoshi-construct/commit/6ea4c7d2a1909223a315d9ae405c4130ddd9f7df) Thanks [@E1i](https://github.com/E1i)! - One owner word on a card is now one act. A decision recorded with `--card #N` queues an answer task for card N after a `question.agent` stop on its pull request, as it already did after a `question.owner` stop. Before, an answer task that the stop had already spent kept the decision's continuation from being queued. Closing a card's wait with the owner's channel word `Q<N>: …` records that word as a decision bound to the card, so the same answer task is queued. A later `decisions:add --card #N` with the same words writes no second decision and queues no second task. When a card stopped on paths outside its touches gets a decision bound to it, or its wait is closed with the owner's word that no widening is needed, the launch hold is lifted and the next launch cuts the card's tree from main.

- [#1474](https://github.com/E1i/mikoshi-construct/pull/1474) [`a3f893e`](https://github.com/E1i/mikoshi-construct/commit/a3f893efd93b50abb6c6916af52b4d5b4c291f82) Thanks [@E1i](https://github.com/E1i)! - A card session now stops at the line of its card's size: `cardContextLineBySize` in `.claude/eddies.json` gives XS, S and M 150k and L 500k, and `cardContextLine` stays as the line of a session whose size is unknown. The session carries the size in `CONSTRUCT_CARD_SIZE`, an L session compacts above its line, and the board reads each card under its own line.

- [#1431](https://github.com/E1i/mikoshi-construct/pull/1431) [`9e3aaad`](https://github.com/E1i/mikoshi-construct/commit/9e3aaad957781896b473c22fc22df942acd9f4f8) Thanks [@E1i](https://github.com/E1i)! - `pnpm card:measure --before <ts> --after <ts>` reads the bus and prints, per merged card and by size, the sessions and tokens, the verdict reasons by category, the tokens by role and the mechanism noise among the changes rounds; it writes nothing. `--list <category>` prints the texts of one category.

- [#1651](https://github.com/E1i/mikoshi-construct/pull/1651) [`69975bb`](https://github.com/E1i/mikoshi-construct/commit/69975bb6a4e35d1101b4a84f003bf10357147b31) Thanks [@E1i](https://github.com/E1i)! - The card path reason pattern now lives with the card model, so the card contract no longer reaches into the launch node.

- [#1584](https://github.com/E1i/mikoshi-construct/pull/1584) [`340a454`](https://github.com/E1i/mikoshi-construct/commit/340a4543f0c7c55834be4a460a9c72d1821c3a13) Thanks [@E1i](https://github.com/E1i)! - Every card that stands in the queue now carries a wait record built from the card section of `contract/factory.json`. The section's new `waits` table gives each kind of wait (`launch`, `depends`, `lane`, `stopped`, `owner`) the one who lifts it (bus, window or owner) and a deadline in minutes. Each record also names the event that opened the wait. A card behind another card's open pull request in its lane gets a `lane` wait. The board's ready, waiting and blocked columns and the handoff's `blocked:` line print only that record. A projection reading that is not stale names the event it was read at. The board's waits and the handoff's `blocked:` line name the event their copy was read at, or, when it is stale, the event it was reduced through.

- [#1790](https://github.com/E1i/mikoshi-construct/pull/1790) [`3b2e5f3`](https://github.com/E1i/mikoshi-construct/commit/3b2e5f3c63a839548088e432fbbf2f3465607b6d) Thanks [@E1i](https://github.com/E1i)! - The `cards` table of the bus now has one writer module: linking a card to its pull request is card's own operation in `scripts/core/card-automaton.ts`, taken by the link-observed and pr-opened transitions, and the pr folds only compute the refusal and hand it over as a value. The `one-writer-per-table` contract test now holds `cards` to that one writer.

- [#1432](https://github.com/E1i/mikoshi-construct/pull/1432) [`95ca74b`](https://github.com/E1i/mikoshi-construct/commit/95ca74b5dcad04f9fbaf1b01da72719e3eb5a055) Thanks [@E1i](https://github.com/E1i)! - CI on a commit or a pull request is read through one pure module, `src/commands/ci/state.ts`, with no `gh` import and no spawn. The board and the port `scripts/ports/ci-reading.ts`, which holds a GitHub and an in-memory adapter, both import it, and a test fails on a read outside it. A long failed-job log now keeps its later failure block when earlier error lines would have filled the prompt, and a `gh` output over a mebibyte reads whole instead of failing.

- [#1657](https://github.com/E1i/mikoshi-construct/pull/1657) [`9c54a53`](https://github.com/E1i/mikoshi-construct/commit/9c54a53c22e71f8ddf11095282eca96c61f87517) Thanks [@E1i](https://github.com/E1i)! - A vitest shard weight is now a test file's whole wall time in its shard: environment, prepare, setup, import and collect, and its tests. Before, it was the JSON report's test span, which leaves out everything before the first test, so files heavy in imports or setup were underweighted and piled into one shard. CI's report-merge step runs `scripts/ci/file-weights-reporter.ts`, which writes `file-weights.json` beside `vitest.json` in the `vitest-report` artifact. `pnpm test:weights --from main` and `--check` read only that file. They skip a main run whose artifact predates it, and when no run carries it they leave the table as it is and print a line saying so.

- [#1462](https://github.com/E1i/mikoshi-construct/pull/1462) [`4256160`](https://github.com/E1i/mikoshi-construct/commit/42561605d15d118e4eacbd289634efde3dd27918) Thanks [@E1i](https://github.com/E1i)! - `construct.json` gains an optional `client` branch beside `sync`: `{ id, model, roles: { launch, answer, review, window } }`, every key optional, each role naming a client id. With no branch nothing changes: the default client and `auto`, and `manifestVersion` stays 6. `sync` never writes the branch and keeps it as it read it, and a repeated `init` keeps it from the previous record. The client port looks an adapter up by id (`clientAdapterById`) and by role (`clientForRole`); an id with no adapter is a refusal that names the id and the known ones, and `clientAdapter()` with no argument still returns the default adapter for every present caller. No caller selects a client from the record yet. A branch with no usable key reads as no branch. `doctor` names, in `unknownClients` and in one line, each id the branch names that no adapter carries, beside the known ones; it does not move `ok`. An older build that reads a record with the branch reads it: run against `main`'s `src/manifest.ts`, `readManifest` returned the record at `manifestVersion` 6 with `client` carried through unchanged, because `upgradeManifest` spreads the raw record; that build's `sync` keeps the branch, and only its repeated `init` drops it.

- [#1567](https://github.com/E1i/mikoshi-construct/pull/1567) [`4564296`](https://github.com/E1i/mikoshi-construct/commit/456429604e65a226ababdb07326dd866cf3192ad) Thanks [@E1i](https://github.com/E1i)! - The module boundary check now reads the status of each side of an edge. An undecided module may import the contract of a decided module it names in `may_use`; without that entry, into an undecided module, or from a decided module into an undecided one, the edge stays a violation, and `may_use` never makes an import into another module's internals lawful. The modules that show the owner's commands — `atlas`, `board`, `project`, `intake` and `ui` — name `command-registry` in `may_use` and stay undecided. Two ledger rows, `boundary:board->command-registry` and `boundary:project->command-registry`, vanish and leave `contract/ratchet.json`; no row is added.

- [#1654](https://github.com/E1i/mikoshi-construct/pull/1654) [`499ab82`](https://github.com/E1i/mikoshi-construct/commit/499ab82082c642b199588be22650c24711c0884d) Thanks [@E1i](https://github.com/E1i)! - Registration happens only in `scripts/supervisor/composition.ts`, and lint holds it. `eslint.config.mjs` adds two rules. `composition/registers-only-in-composition` refuses, under `scripts/` outside the tests, any registration list the composition holds (today the projection lists `folds` and `incremental`), and everywhere refuses a registration at import time: such a list outside a function, a `register*` call, or a `push`, `unshift`, `splice`, `set` or `add` on a binding that is imported or exported. A script filling its own collection is not a registration. `composition/no-side-effects-on-import` keeps `composition.ts` to imports, types, functions and constant values. On current main neither rule reports anything, so no registration moves.

- [#1471](https://github.com/E1i/mikoshi-construct/pull/1471) [`a843506`](https://github.com/E1i/mikoshi-construct/commit/a8435065e93d9f56d87da002e4c807b9ba135c54) Thanks [@E1i](https://github.com/E1i)! - Each concept in `contract/factory.json` now names its owner's export in an `ownerExport` column, beside `owner`. Generation fails when a concept marked `ownerExists` has an owner file that does not export that name, so renaming the owning function no longer goes unnoticed. A concept whose owner is not built yet keeps `ownerExists: false` and `ownerExport: null`. The check stops at the export: it does not check that anything uses that export. It reads only the owner file's own statements, so a name the owner exposes only through `export * from` is not seen and reads as a mismatch.

- [#1470](https://github.com/E1i/mikoshi-construct/pull/1470) [`b4bfb0a`](https://github.com/E1i/mikoshi-construct/commit/b4bfb0a31168aebef8162ac27a9f0bd130e1ef09) Thanks [@E1i](https://github.com/E1i)! - Each concept in `contract/factory.json` now carries a `lore` column, the in-universe name it holds, or `null`. Generation fails when two concepts hold the same lore name, so one lore name can no longer cover two different things.

- [#1640](https://github.com/E1i/mikoshi-construct/pull/1640) [`5e841a6`](https://github.com/E1i/mikoshi-construct/commit/5e841a60d4269744730ef1c381ce6d51e1939f7f) Thanks [@E1i](https://github.com/E1i)! - cli: `construct-answer <Q|#card> "words"` is a bin of its own: `pnpm owner:answer` from the installed package, as `construct-intake` is to `construct intake`. It finds the bus of the repository it runs in and its owner channel, says the word and writes one `owner.answer` request. The published `construct` stays without an answer command and writes nothing into a bus.

- [#1482](https://github.com/E1i/mikoshi-construct/pull/1482) [`cd2e935`](https://github.com/E1i/mikoshi-construct/commit/cd2e935221b3a1a4ca8f72d7c2b65f4e3b42dbec) Thanks [@E1i](https://github.com/E1i)! - `pnpm decisions:add` refuses an `allow-merge` or `continue-fixes` record whose sha is not a full observed head of its pull request and names the full head, and `pnpm handoff:write` accepts `STATUS: OWNER — boundary: round-limit` under a decisions shard.

- [#1591](https://github.com/E1i/mikoshi-construct/pull/1591) [`dc6c248`](https://github.com/E1i/mikoshi-construct/commit/dc6c248f304c4f603cd3fc605ef3782656379205) Thanks [@E1i](https://github.com/E1i)! - The event catalogue, its read and write helpers, and the card waits in `scripts/core/events.ts` are now the text the recorded factory contract generates, and a test proves every versioned contract section carries a version that the compatibility gate holds.

- [#1480](https://github.com/E1i/mikoshi-construct/pull/1480) [`89e98da`](https://github.com/E1i/mikoshi-construct/commit/89e98da96fa3a93ec8e11927a6318bb369fd9d2e) Thanks [@E1i](https://github.com/E1i)! - After the six `src/program.ts` commands the contract-surface change covered, the scripts section of `contract/surface.json` now covers the 39 `package.json` scripts that take flags, and every other script in the registry. `scripts/contract/surface.ts` writes it from a static reading of each script's entry: its flags (`parseArgs` options and `--flag` literals), whether it prints a `--json` form, the exit codes it sets, and whether a strict `parseArgs` refuses an unknown flag. `tests/contract/surface-scripts.test.ts` fails on a flag, a json form, an exit code or a refusal that a script reads as and the section does not declare.

- [#1477](https://github.com/E1i/mikoshi-construct/pull/1477) [`7caa1bb`](https://github.com/E1i/mikoshi-construct/commit/7caa1bb4ef2389f78a193ac72e7501e19c2f3f04) Thanks [@E1i](https://github.com/E1i)! - `contract/surface.json` declares every command's `--json` forms, exit codes (now `atlas` and `say` too) and unknown-flag refusal, and `tests/contract/contract-surface.test.ts` fails on one it does not declare. `contract:bump` diffs the two new sections, and `cost --expect --json` now carries a top-level `schemaVersion` like every other contracted `--json` output.

- [#1637](https://github.com/E1i/mikoshi-construct/pull/1637) [`c839088`](https://github.com/E1i/mikoshi-construct/commit/c839088705456ce2fb02e9203c526ac6c8542daf) Thanks [@E1i](https://github.com/E1i)! - Adds the overlap model and the `pr_order` order of pull requests, and runs it in the bus. `scripts/core/order/overlap.ts` decides when two path sets overlap: they share a path once derived registries are removed, or they meet the same declared contention area. `group.ts` turns that into groups of open pull requests. `turn.ts` folds the new `pr.ordered` event into the `pr_order` projection, derives `turnOf` for a group, and counts `needsUpdate` and `needsVerification` in shadow. The turn skips a member parked on a `changes` verdict, red CI, a queued or leased answer, a card hold or an open owner question, and goes to a member holding a leased update or merge; a pull request not observed yet is grouped by its card's declared touches. `needsUpdate` holds on GitHub `dirty`, on a path overlap with what main changed since the head, on a truncated main, and on CI red on the pull request while green on main; the bus records no CI of main yet, so that last condition counts nothing in the running bus until O3 ([#1916](https://github.com/E1i/mikoshi-construct/issues/1916)), the slice that first acts on `needsUpdate`, records it. The supervisor runs this fold on every tick: it writes `pr.ordered` once per life of a pull request, when it first reaches pass + green, prints the shadow counts, which nothing acts on yet, and records each change of the groups, their turns and the shadow counts as a `pr.groups` event. The board's services screen reads the latest `pr.groups` and shows each group with its modules and its turn, and the shadow counts, so the product build carries no bus code. The window request `order.move --pr <N> [--before <N>]` writes `pr.ordered {before, by: window}`, which moves the pull request ahead of the one it names, or to the tail. `importClosure` moved from the supervisor to `scripts/core/import-closure.ts`. `scripts/core/order/` is the new module `order`, `import-closure.ts` belongs to `session`, and session and window may use `order`.

- [#1699](https://github.com/E1i/mikoshi-construct/pull/1699) [`5fe6187`](https://github.com/E1i/mikoshi-construct/commit/5fe618736eadd83ba8fe5c63a077930327fbefef) Thanks [@E1i](https://github.com/E1i)! - The bus event catalog and the event lists of the bus readings come from declarations: `declarations/events/` (one file per event type, with its `constant` and its `payload` keys, or `null` for a name with no catalogued payload) and `declarations/readings/` (one file per projection, with the event types it reads, whether it is reduced in order, and the types folded on append). `pnpm declarations:update` validates them and assembles, sorted by file name, `scripts/core/events.ts` (the constants and `EVENT_PAYLOADS`) and `scripts/core/projection-types.ts` (`PROJECTION_TYPES`, `REDUCED_IN_ORDER` and the types folded on append, which `scripts/core/bus-readings.ts` reads); both are generated rows rebuilt on update, so two cards that each add an event file no longer overlap on the catalog. A new event is one new file.

- [#1635](https://github.com/E1i/mikoshi-construct/pull/1635) [`883a663`](https://github.com/E1i/mikoshi-construct/commit/883a663a248ec7d5e38cfae07142518d420e522c) Thanks [@E1i](https://github.com/E1i)! - The edge lists of the `src/` dependency policy come from `declarations/may-use/`, one file per module of `internal-modules.json`, listing `may_use` (the modules it may import), `may_use_factory` (the files under `scripts/` it may import) and `may_use_factory_within` (more of them for a sub-folder). `pnpm declarations:update` validates the entries and assembles them, sorted by file name, into `contract/eslint-edges.json`. `eslint.config.mjs` reads `ALLOWED_INTERNAL_IMPORTS`, `CORE_FILES_SRC_MAY_IMPORT` and `ALLOWED_FACTORY_IMPORTS` from that file and keeps all of its own rules. To add an edge, add or edit a declaration; `eslint.config.mjs` stays as it is.

- [#1653](https://github.com/E1i/mikoshi-construct/pull/1653) [`8089850`](https://github.com/E1i/mikoshi-construct/commit/80898503550396165a665f216f6714950cd01a71) Thanks [@E1i](https://github.com/E1i)! - The factory path registry and the layer map come from declarations: `declarations/workers/` (one file per worker and its entry file) and `declarations/entries/` (one file per named path, with its `group`, the `layer` that places it and the `lists` it belongs to). `pnpm declarations:update` validates them and assembles, sorted by file name, `scripts/core/factory-paths.ts` (`FACTORY_RUNTIME`, `FACTORY_WORKERS`, `FACTORY_NAMED`, the folder lists and `FACTORY_LISTS`) and `scripts/core/layer-map.json` (`bus:<node>` rows from the worker files, the rest from the entries); both are generated rows rebuilt on update. The shared bus code is one list now: the selector's `BUS_SHARED` and the supervisor's `SHARED_BUS_CODE` are both `FACTORY_LISTS.busShared`, and the law nodes and the composition's worker entries read `FACTORY_WORKERS`.

- [#1633](https://github.com/E1i/mikoshi-construct/pull/1633) [`5adb15d`](https://github.com/E1i/mikoshi-construct/commit/5adb15d44e5ba44a5386d70e665282df2b67bafa) Thanks [@E1i](https://github.com/E1i)! - Modules declare what they own in `declarations/`, one JSON file per entry grouped by kind: `modules` (`layer`, `paths`, `exclude`, `shared`), `contention` (the `bus-restart` area until P-restart) and `generated`, which now holds the generated-file rows that `scripts/core/generated-files.ts` used to list. The package ships `declarations/generated`. `pnpm declarations:update` checks that every tracked file has exactly one owner and rebuilds `contract/module-files.json`.

- [#1527](https://github.com/E1i/mikoshi-construct/pull/1527) [`44f23c8`](https://github.com/E1i/mikoshi-construct/commit/44f23c890bfcecf28c8e63e6361b35930c705655) Thanks [@E1i](https://github.com/E1i)! - `scripts/core` runs no git and imports no `child_process`: each node's composition reads the code sha through `scripts/ports/git.ts` and hands it to `runNode`, and the callers of the push policy hand `pushPolicyOf` the port's reader.

- [#1773](https://github.com/E1i/mikoshi-construct/pull/1773) [`802bbc3`](https://github.com/E1i/mikoshi-construct/commit/802bbc350c8786b40fd500ab868e4ba08de36f4c) Thanks [@E1i](https://github.com/E1i)! - Finding the tests that cover a card's touches reads each file at most once: `TestCoverage` keeps every text it has read, and a test is read once and checked against every touched name. On a large pull request the review plan step no longer spends minutes re-reading the same tests. The covering tests found are unchanged.

- [#1787](https://github.com/E1i/mikoshi-construct/pull/1787) [`5fdf421`](https://github.com/E1i/mikoshi-construct/commit/5fdf421de0d0fd7a0abd0815ca608d0530dbc3b5) Thanks [@E1i](https://github.com/E1i)! - templates: the browser-lab skill now declares `daemon: BROWSER_LAB` and `daemon-sketch: hex-iris` in its frontmatter, so the board's DAEMONS cell lists it as installed. The daemon's mutations come from the adapters that are actually present: each `.construct/daemon/<name>/` directory holding an `adapter.json` is mutation `ver_<name>` of BROWSER_LAB. The `daemon-mutations` frontmatter field is no longer read.

- [#1413](https://github.com/E1i/mikoshi-construct/pull/1413) [`218d695`](https://github.com/E1i/mikoshi-construct/commit/218d695a59c103074f929df404071c18c97295b5) Thanks [@E1i](https://github.com/E1i)! - The history of owner decisions reads `decision.recorded` events, so every recorded decision keeps its own event and date whatever the `decisions` table holds, and a decision number stays given after its row has left the table.

- [#1501](https://github.com/E1i/mikoshi-construct/pull/1501) [`a9741f9`](https://github.com/E1i/mikoshi-construct/commit/a9741f9a16cba31796a233a3f86b318efc863a2c) Thanks [@E1i](https://github.com/E1i)! - A decision imported from `owner-decisions.md` whose words end it «до <YYYY-MM-DDTHH:MMZ>» now expires at that term. Before, the import read a term only from an `· until` tail, so it left the bus's `until` column empty and the decision stayed in force after its date. The import now takes a single calendar term after «до» as the decision's term: it writes `· until <term>` into the bound text, which fills the column, it leaves out a decision whose term has passed, and `pnpm decisions` no longer prints such a decision to a session. A bare date or two different terms in one decision are left as they were.

- [#1497](https://github.com/E1i/mikoshi-construct/pull/1497) [`aa81c7b`](https://github.com/E1i/mikoshi-construct/commit/aa81c7bd5c450f2a7dfc3bc04655d35ff31089a7) Thanks [@E1i](https://github.com/E1i)! - `decisions:add` no longer gives one number to two decisions or leaves the decisions files in a state that blocks every later decision. It holds an exclusive lock file, `owner-decisions.md.lock`, while it reads both files, picks the next number, writes, and records the decision in the bus. A second `decisions:add` waits up to five seconds for that lock, then stops and writes nothing. The refusal names the process holding the lock and says to remove the lock file if no `decisions:add` is running. A failed add restores only a file that still holds what it wrote, so it never erases what another writer put there. When older decisions move to the archive, every record of a number moves together, or none of them do, so one number never ends up in both the working file and the archive. `--supersedes D-N` now retires every record of D-N. A number that appears twice is refused with the command that resolves it: `pnpm decisions:add --supersedes D-N "[owner] …"`. Rebuilding the decisions file from the bus keeps both files unchanged if the rebuilt files would fail the check.

- [#1717](https://github.com/E1i/mikoshi-construct/pull/1717) [`f8103dd`](https://github.com/E1i/mikoshi-construct/commit/f8103dd538d5e63003aa77070e00aa662207e50f) Thanks [@E1i](https://github.com/E1i)! - A derived contract file a card changes outside its touches now follows only when its registered generator or measure, rerun on the card's tree, reproduces it exactly. A hand edit the rerun does not reproduce is refused, and growth of a measured file (a new known violation, a ratchet row that grows) waits for the owner under a numbered wait. Launch, answer and update share the one check.

- [#1574](https://github.com/E1i/mikoshi-construct/pull/1574) [`5fb714b`](https://github.com/E1i/mikoshi-construct/commit/5fb714b97684509a8c53e1d7a9d7ebbd2e5e5e91) Thanks [@E1i](https://github.com/E1i)! - The owner wait a card opens after an empty answer round now closes when one of the exits its own text names has happened: a new head on the card's pull request, an amend of the card, or a decision bound to it. Before, a new head only let the next answer round start and left the wait open, so the merge of that head was denied `owner_question_open` on a question its own text called lifted. A decision wait of the card opened by any other path is left open.

- [#1487](https://github.com/E1i/mikoshi-construct/pull/1487) [`5412b36`](https://github.com/E1i/mikoshi-construct/commit/5412b363d40f643401ec09de7d242a75edf27e06) Thanks [@E1i](https://github.com/E1i)! - One supervision for card and answer sessions. A window start ends with its window session, so a later takeover is no longer refused by a start that never ends. `bus:run` sweeps the leased launch and answer tasks: a session with no push and no context change past 30 minutes is closed and queued again when its process is gone, and raises one `session.stalled` event with its reason while it lives. The pid check of a recorded worker moved from `review-bg.ts` to `recorded-worker.ts`, and the launch node reads a card session whose recorded pid is gone as ended. An answer round merges main into the card tree before its session through the update node's merge, and a conflicting merge leaves the tree as it was and goes the update node's conflict path. A pull request the update node brought up to date with main is queued for merge without a window step.

- [#1472](https://github.com/E1i/mikoshi-construct/pull/1472) [`b4dd424`](https://github.com/E1i/mikoshi-construct/commit/b4dd424d282350edcde3f605b6ddf2b7b4bceb7a) Thanks [@E1i](https://github.com/E1i)! - `pnpm decisions:add --card #N --creates <path>` adds a file the owner's decision requires to the card's touches before the decision is requested, so the card does not stop on a touch outside its declaration. A refused witness downgrade at intake prints the ready `pnpm decisions:add` command with the exact phrase intake accepts, and intake now accepts a card-bound decision that names the card, the witness ids and the word «понижение» in any order. `scripts/ci/sandbox-failing.jsonl` is a shared append file, so cards that append to it no longer wait for each other.

- [#1533](https://github.com/E1i/mikoshi-construct/pull/1533) [`8d205dd`](https://github.com/E1i/mikoshi-construct/commit/8d205dd11acac31c842176c03a4a7b34e34fa325) Thanks [@E1i](https://github.com/E1i)! - Intake no longer admits `contract/factory.json` in a card's touches: it removes the entry and prints a correction, `touches — contract/factory.json → (removed) — …`, naming `scripts/contract/factory/*.ts` as the contract's source and the bus as the file's writer. After a card session ends, the shift runs `pnpm contract:update` in the card tree, when the tree carries `contract/factory.json`, and commits the rebuilt contract in the same commit as the sources that changed it, before the pull request opens. A session's own edit of the file is overwritten by that rebuild. When the bus merges a fresh `origin/main`, a conflict on the rebuilt files takes main's side and the contract is rebuilt again. A rebuild that fails opens no pull request and returns the card to its session once, with `twin-unbuilt`, to fix the sources.

- [#1445](https://github.com/E1i/mikoshi-construct/pull/1445) [`1c02d8a`](https://github.com/E1i/mikoshi-construct/commit/1c02d8a7d88a372a3714c8599e0347d215376e0a) Thanks [@E1i](https://github.com/E1i)! - Every port in `contract/factory.json` now records which language it speaks: `factory` when its exported surface names only the factory's own words, `technology` when it names a technology such as `git`, `gh`, `lsof` or `stdout`, with those words listed in `technologyWords` so a reader can check the mark. The generator keeps no list of technology words: each technology port declares its own in an exported `TECHNOLOGY_WORDS`, the client adapter contributes its id, and the generator only collects them, so a new word is added in its adapter alone.

- [#1439](https://github.com/E1i/mikoshi-construct/pull/1439) [`fd3c263`](https://github.com/E1i/mikoshi-construct/commit/fd3c2634a8d62c626fd066444e0755a34a5a6696) Thanks [@E1i](https://github.com/E1i)! - `contract/factory.json` versions its bus, card, ports and nodes sections, and `pnpm contract:bump` is red when a section changes without its version growing.

- [#1426](https://github.com/E1i/mikoshi-construct/pull/1426) [`8998460`](https://github.com/E1i/mikoshi-construct/commit/8998460e9da9d441f101ee3c7446b0a9180dcca4) Thanks [@E1i](https://github.com/E1i)! - The generated files are listed once, in `scripts/core/generated-files.ts`: two cards sharing only such a file no longer overlap, an update rebuilds them after a merge of main, and the contract records get a layer of their own.

- [#1648](https://github.com/E1i/mikoshi-construct/pull/1648) [`97d7def`](https://github.com/E1i/mikoshi-construct/commit/97d7def14a0ca827f52cb8830f11971cf1022d96) Thanks [@E1i](https://github.com/E1i)! - A generated file that the update rebuilds no longer counts as an overlap, and a generated file it does not rebuild still does. The rows `moduleFiles` (`contract/module-files.json`), `eslint-edges` (`contract/eslint-edges.json`) and `model` (`architecture/model.md`) in `declarations/generated/` are now `rebuiltOnUpdate: true`, so the update rebuilds them after a merge of main. Before, a conflict on one of them stopped the card. `scripts/core/order/overlap.ts` now treats as derived only the generated rows with `rebuiltOnUpdate: true`, so `knownViolations`, `composition` and the rows with no rebuild overlap again. When the launch lays out lanes, `scripts/nodes/launch/lane-assign.ts` removes derived paths from a card's touches with the same `effectivePaths` function before it compares two cards, and keeps no exception list of its own. `node-launch` may now use `order`.

- [#1463](https://github.com/E1i/mikoshi-construct/pull/1463) [`1c34dbe`](https://github.com/E1i/mikoshi-construct/commit/1c34dbee30b586bbdc711707367dd31794f35e8b) Thanks [@E1i](https://github.com/E1i)! - The ladder (`scripts/ladder/`) runs git only through the port `scripts/ports/git.ts`, which now holds a process adapter and an in-memory one, and a test fails on a git call in the ladder outside it. The git overlaps the factory counts drop from 72 to 53. A git error inside the ladder supervisor now carries git's stderr in its message instead of printing it to the supervisor log.

- [#1505](https://github.com/E1i/mikoshi-construct/pull/1505) [`f8b1bb4`](https://github.com/E1i/mikoshi-construct/commit/f8b1bb4080bfeadccf9638ad31efb4b7a3710e3e) Thanks [@E1i](https://github.com/E1i)! - The answer, close, launch and review nodes now run git only through `scripts/ports/git.ts`: `answerer.ts`, `answer/duties/tree.ts`, `close-executor.ts`, `ended-card-trees.ts`, `lane-assign.ts`, `launch-root.ts`, `launch-starter.ts`, `tree-pr-cli.ts`, `depth-sources.ts` and `reviewer.ts` call `processGit` instead of spawning git themselves. Each call keeps its arguments and its error. A seal test, `scripts/tests/ports/git-seal-nodes.test.ts`, fails when a node calls git outside the port. The ratchet's `overlaps:git` goes down from 53 to 38.

- [#1507](https://github.com/E1i/mikoshi-construct/pull/1507) [`e88391a`](https://github.com/E1i/mikoshi-construct/commit/e88391a96e224c02fea8972f59ed0be01b9dd94d) Thanks [@E1i](https://github.com/E1i)! - The release and contract scripts now run git only through `scripts/ports/git.ts`: `contract/bump.ts`, `contract/declared.ts`, `contract/json-samples.ts`, `contract/surface.ts`, `release/changesets.ts`, `release/evidence.ts` and `release/security-diff.ts` call `processGit` instead of spawning git themselves. Each call keeps its arguments and its outcome. A seal test, `scripts/tests/ports/git-seal-release-contract.test.ts`, fails when a release or contract script calls git outside the port. The ratchet's `overlaps:git` goes down from 38 to 27.

- [#1512](https://github.com/E1i/mikoshi-construct/pull/1512) [`93b1e6e`](https://github.com/E1i/mikoshi-construct/commit/93b1e6e76094635c6cc002ee2e9be2707f302745) Thanks [@E1i](https://github.com/E1i)! - The window, ci, supervisor, tree and remaining scripts run git only through `scripts/ports/git.ts`, with a seal test and `overlaps:git` down to 0.

- [#1459](https://github.com/E1i/mikoshi-construct/pull/1459) [`485904c`](https://github.com/E1i/mikoshi-construct/commit/485904cd33f568d0ab63ea64dedaf0a48bc7e141) Thanks [@E1i](https://github.com/E1i)! - The STATUS line of a handoff is now read in one place, `scripts/core/handoff-status.ts`, and the last STATUS line is the status everywhere. The board used to show the first STATUS line while the loop, the tab window and `miko exit` acted on the last, so a handoff that moved from OWNER to CONTINUE could still show as waiting for the owner. A test fails when a STATUS parse appears outside that module. `handoff:write` under a decisions shard now accepts `STATUS: OWNER` when the handoff's `owner waits` names an open question, since the window cannot decide an item the owner already holds.

- [#1789](https://github.com/E1i/mikoshi-construct/pull/1789) [`aaa84dc`](https://github.com/E1i/mikoshi-construct/commit/aaa84dcba1d9c5c44378041c9b8c41cd58fe6444) Thanks [@E1i](https://github.com/E1i)! - The `heartbeats` table of the bus now has one writer module: retiring the heartbeat rows of a previous generation is a bus operation in `scripts/core/db.ts`, beside the beat it records, and the supervisor only judges which processes are gone. The `one-writer-per-table` contract test now holds `heartbeats` to that one writer.

- [#1718](https://github.com/E1i/mikoshi-construct/pull/1718) [`80a5a26`](https://github.com/E1i/mikoshi-construct/commit/80a5a263cbc1049335562e49b65708097a6fd2c9) Thanks [@E1i](https://github.com/E1i)! - A session stop that names `contract/factory.json` outside a card's touches no longer holds the card's launch. That file is a generated twin, which intake already removes from touches, so it now counts as covered. Before, launch kept releasing the card until the owner closed the wait by hand.

- [#1420](https://github.com/E1i/mikoshi-construct/pull/1420) [`cb22004`](https://github.com/E1i/mikoshi-construct/commit/cb22004ff4dc94786de3fb523b27e35f3fa34592) Thanks [@E1i](https://github.com/E1i)! - A ready card with no live depends no longer waits behind a long chain when every lane is occupied: lane layout moves it to the least loaded lane it has no touches overlap with, when that lane holds fewer waiting cards than its own by more than the size of the moving part. A card with real depends, a card the owner moved, a parent with a dependant in its lane and a card overlapping a started card stay where they are.

- [#1589](https://github.com/E1i/mikoshi-construct/pull/1589) [`8c45420`](https://github.com/E1i/mikoshi-construct/commit/8c4542012bf0e81bcdc9a107c2e84099c66a1fc5) Thanks [@E1i](https://github.com/E1i)! - `intake --admit` and `--amend` now read the owner's standing decision that moving a witness to another card is not a downgrade. They read it through the decisions port. A removed witness no longer opens an owner wait when another admitted card that has not ended holds the same `run` and `test`. A witness that no card holds still waits for the owner. Every wait intake leaves now writes a `card.waiting` with a wait record. The record uses the kinds and terms of the card section's `waits` table: what the card waits for, who lifts the wait and the deadline. Intake leaves four such waits: unmerged depends (the bus lifts it), a witness downgrade (the owner), a card held until its corrections are confirmed (the owner, or the window under a shard) and a card given to the window (the window). The law registry now has witnesses for Z3 × intake and Z4 × intake in place of their gap rows, and `contract/ratchet.json` drops both rows.

- [#1784](https://github.com/E1i/mikoshi-construct/pull/1784) [`68c4d47`](https://github.com/E1i/mikoshi-construct/commit/68c4d47dda51a0e8ae2935379e64061fecc31b7c) Thanks [@E1i](https://github.com/E1i)! - `construct intake --draft` admits a draft into the bus all or nothing: every `card.admitted` and window wait of the draft is written in one transaction, after the creates-owner check has passed for every card of it. A refusal that ends "Nothing was admitted." — a later card creating a file its touches do not reach the owner of, or naming a release the bus has not opened — now leaves no card of that draft admitted, where before the cards ahead of it stayed in the bus.

- [#1492](https://github.com/E1i/mikoshi-construct/pull/1492) [`7e95095`](https://github.com/E1i/mikoshi-construct/commit/7e950953be72370a85144751d99eac90e65db167) Thanks [@E1i](https://github.com/E1i)! - Intake no longer proposes slices for a card whose draft states `whole:`: the complexity, volume and risk seams write no `slice:` lines for it, and its risk seam alone no longer holds it for confirmation. When other cards of the run wait for confirmation, a whole card is not listed under Held: it prints one line, `Whole: <card> (whole: <reason>)`, with no `seam:`, `slice:` or `risk:` lines under it. A lock file (`pnpm-lock.yaml`, `package-lock.json`, `yarn.lock` and the like) is grouped with the `package.json` or `pnpm-workspace.yaml` in its directory or below it, and a lock file with no manifest among the touches rides with another touch, so no slice is ever just the lock file.

- [#1478](https://github.com/E1i/mikoshi-construct/pull/1478) [`aa3a637`](https://github.com/E1i/mikoshi-construct/commit/aa3a637134a605a62511b50cd98cac081afabd9d) Thanks [@E1i](https://github.com/E1i)! - `construct board` and `construct cost` read ladder runs from the bus (ladder-run events, bus version 3), falling back to `.construct/runs.jsonl` only while the bus holds none; `pnpm bus:import` moves the frozen file in once and is the only writer, since nothing appends ladder-run events going forward.

- [#1491](https://github.com/E1i/mikoshi-construct/pull/1491) [`90eb6c0`](https://github.com/E1i/mikoshi-construct/commit/90eb6c0e32494c39b50aeeb7ca774b46d2b450f7) Thanks [@E1i](https://github.com/E1i)! - The factory keep-alive no longer restarts `construct-factory` every 20 seconds while the factory is running. The launchd agent ran the starter, the starter found the bus processes running, left them alone and exited 0, and launchd started it again: thousands of launches a day, enough to raise the machine's load. The agent now runs `construct-factory --hold`, which starts what is missing and then stays up while the supervisor of its bus runs, checking every 20 seconds; once the supervisor is gone it exits non-zero and launchd starts the factory again. Run by hand, `construct-factory` still starts the factory and returns. An agent installed by an older version is rewritten the next time `construct-factory` runs in its repository.

- [#1684](https://github.com/E1i/mikoshi-construct/pull/1684) [`8971d55`](https://github.com/E1i/mikoshi-construct/commit/8971d551b1cd2c441ac8b22ddd701c4335a16ca9) Thanks [@E1i](https://github.com/E1i)! - The bus no longer kills a live session for being silent or over time. A launch session with no heartbeat for 20 minutes, or one running past its time limit, now gets `board.alarm` and `session.stalled` once per stall and keeps running. The same applies to a review session that stalls once or twice on a head, and to one that reaches its 20-minute ceiling. The review client is no longer spawned with a SIGKILL timeout, and a review session that has written its verdict is no longer SIGKILLed: the worker waits for it to end on its own. The owner's stop (`pnpm bus:request owner.stop --card <N>`) still ends a launch session. A review session that stalls twice keeps its task, which is no longer withdrawn under it. Card sessions start with `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1`, so a command that hits its Bash timeout is stopped instead of moving to the background and holding the run open.

- [#1587](https://github.com/E1i/mikoshi-construct/pull/1587) [`7a73d23`](https://github.com/E1i/mikoshi-construct/commit/7a73d238179f242bdbe9df1dc598dd103033c7bd) Thanks [@E1i](https://github.com/E1i)! - A card that drops an import may now delete the entry of `.dependency-cruiser-known-violations.json` that the import made stale, without that file in its touches (D-514). The answer round, the review and the merge let the file follow the touches only when the change removes entries and adds or alters none; the merge reads that from the pull request's patch and the file at its head. A grown or altered list stays outside the touches: the answer node still drops it and sends the answer back, and the merge still refuses it.

- [#1676](https://github.com/E1i/mikoshi-construct/pull/1676) [`2f58803`](https://github.com/E1i/mikoshi-construct/commit/2f588030b12ecc8697210e00585bbfe660f4d772) Thanks [@E1i](https://github.com/E1i)! - A lane chain orders a card only after cards that can still launch: a dropped card, and a card whose depends reach a dropped card through any chain of depends, leave every chain, and a queued card already chained behind one of them is laid out again on the next lane layout. A queued card whose depends name a dropped card opens one owner wait (`need: decision`) naming both cards, once per card and dependency; the card itself is neither dropped nor amended.

- [#1683](https://github.com/E1i/mikoshi-construct/pull/1683) [`03221e3`](https://github.com/E1i/mikoshi-construct/commit/03221e31ada2eafdd83146a015c23484b706fb25) Thanks [@E1i](https://github.com/E1i)! - Lane order on a shared file follows release priority, never admission time. A card is never chained behind a card that depends on it, directly or through its depends, and a card of better priority (its own, or the best of the cards it blocks) is never chained behind a waiting card of worse priority; a readmitted card takes its place in that order. A queued card already in the lane is chained again behind a card that now comes before it. A started card keeps its place, and cards of one priority keep the chain they were given.

- [#1769](https://github.com/E1i/mikoshi-construct/pull/1769) [`631cda0`](https://github.com/E1i/mikoshi-construct/commit/631cda04e2e2c46e41576d7a1ea308655cbf9fb6) Thanks [@E1i](https://github.com/E1i)! - `construct board` no longer prints lanes: the Backlog lists whole cards by their stage, then in the order the bus hands them, with no lane heading, and the Flow tab has no lane head line. The empty-flow hint admits a card as `pnpm intake --admit <parking>/<N>.md`.

- [#1770](https://github.com/E1i/mikoshi-construct/pull/1770) [`fdbe05d`](https://github.com/E1i/mikoshi-construct/commit/fdbe05db6c444e1ff2716a404a0483d0f93ec0a3) Thanks [@E1i](https://github.com/E1i)! - Intake takes and writes no lane. An admission, an amendment and a move record no lane in their events, intake lays no `lane.assigned` and no lane directory in the parking, and an admitted card body carries no lane; the launch node lays lanes on its own pass, as before.

- [#1768](https://github.com/E1i/mikoshi-construct/pull/1768) [`0e821f9`](https://github.com/E1i/mikoshi-construct/commit/0e821f926754f860ac7704a39fccfb3b81775475) Thanks [@E1i](https://github.com/E1i)! - Launch no longer needs a lane. An admitted card with no lane is launchable: the launch node selects it by its start order and its depends, holds it only on a touches overlap, an unmerged dependency or a full machine, and starts it. A card that still carries a lane launches as before.

- [#1485](https://github.com/E1i/mikoshi-construct/pull/1485) [`1ce99de`](https://github.com/E1i/mikoshi-construct/commit/1ce99de5f47c06c9e464ca399917b0aa1e628196) Thanks [@E1i](https://github.com/E1i)! - The launch worker is now split into its composition root and its node. `scripts/nodes/launch/launch-root.ts` is the entry `bus:launch` starts: it wires the starter ports, the ladder steps and the report readers. `scripts/nodes/launch/launch-worker.ts` keeps only the launch node. Behaviour does not change. The file no longer goes over the line threshold, so its entry leaves `contract/ratchet.json`.

- [#1552](https://github.com/E1i/mikoshi-construct/pull/1552) [`5b5c3ef`](https://github.com/E1i/mikoshi-construct/commit/5b5c3efba1800d92c8ec8398c00cc8ad35901e39) Thanks [@E1i](https://github.com/E1i)! - The law registry no longer has a cell that names a merged card. Six cells now have a witness that calls the code of its own node, measured by V8 coverage: Z2 × answer, Z2 × launch, Z2 × update, Z3 × answer, Z4 × answer and Z5 × launch. The answer witnesses run through `AnswerNode` and the update witness through `UpdateNode`, not their executors. The launch witnesses read the handoff and the report through `launch-root.ts`. Their gap rows leave `contract/ratchet.json`. No merged card's witness ([#1672](https://github.com/E1i/mikoshi-construct/issues/1672), [#1754](https://github.com/E1i/mikoshi-construct/issues/1754), [#1764](https://github.com/E1i/mikoshi-construct/issues/1764), [#1767](https://github.com/E1i/mikoshi-construct/issues/1767), [#1789](https://github.com/E1i/mikoshi-construct/issues/1789)) calls its node, so each cell that named one of those cards, and each cell still waiting for a witness, now names the open card [#1823](https://github.com/E1i/mikoshi-construct/issues/1823), law-cells-40-witnesses. The Z4 cells keep [#1740](https://github.com/E1i/mikoshi-construct/issues/1740) beside it, and Z3 × merge names [#1784](https://github.com/E1i/mikoshi-construct/issues/1784). The frozen list of 31 cells that were allowed to name a merged card is gone. A single list of the closed cards judged today, this card included, now decides whether a gap is legal, and the law-sites suite checks that no cell names a card on it. The laws section of the factory contract moves to version 3.

- [#1452](https://github.com/E1i/mikoshi-construct/pull/1452) [`4b1a420`](https://github.com/E1i/mikoshi-construct/commit/4b1a4208b065de1b1e34aaec92304d25274cd2c7) Thanks [@E1i](https://github.com/E1i)! - Which layer a file belongs to has one answer, `scripts/core/layer-map.ts`, and the CI selector, a card's runs and the check catalog read it from there. Architecture and docs pages, skills, commands and `README.md` get a `docs` layer whose tests are the ones that read them, a new test file not yet in the graph runs itself, and a code file in no layer still runs the full suite.

- [#1499](https://github.com/E1i/mikoshi-construct/pull/1499) [`f03561e`](https://github.com/E1i/mikoshi-construct/commit/f03561ead0edbaa50a37813ebe2f5bf9595f1d53) Thanks [@E1i](https://github.com/E1i)! - The board page no longer reads `bus offline` while the launch node is running cards. The header used to look only at the window heartbeat. Now a card session that has beaten within the last few minutes also counts as live, so a stale supervise or window signal next to running card sessions no longer reads as a dead factory.

- [#1423](https://github.com/E1i/mikoshi-construct/pull/1423) [`81b890d`](https://github.com/E1i/mikoshi-construct/commit/81b890d0d1fea4a41d10bb3f19d7b1ca6cc8a9ae) Thanks [@E1i](https://github.com/E1i)! - The machine's session limit now has a default: with no valid `limit.json`, a machine runs a quarter of its cores in sessions, at least one, instead of running without a limit. A session's vitest workers are at most cores divided by that limit, so a lone session on 16 cores with limit 4 gets 4 workers, not 15.

- [#1496](https://github.com/E1i/mikoshi-construct/pull/1496) [`ff3223f`](https://github.com/E1i/mikoshi-construct/commit/ff3223f98c225ae348c7684aad30129d4fb6b07f) Thanks [@E1i](https://github.com/E1i)! - The merge node no longer faults a card that its answer is fixing. Before, a merge task stayed queued after the review verdict on its head turned to changes. Each retry counted as a failure, and the third one stopped the card as a fault while the answer session was still fixing it. Now the merge task is withdrawn without a failure and waits for the new head the answer brings. A head with no verdict yet is still retried as before.

- [#1570](https://github.com/E1i/mikoshi-construct/pull/1570) [`ca5624b`](https://github.com/E1i/mikoshi-construct/commit/ca5624b47e3761311d5c797406ce7ff266a6cced) Thanks [@E1i](https://github.com/E1i)! - `node --import tsx scripts/contract/module-graph/report.ts` prints one machine report of the module graph: the report version and a `sha256` version of the spec, the files and their holder, the modules, the file imports and the module edges, the violations with their reasons, the cycle components with an example chain each, and the `may_use` cycles. Two runs on one commit print the same bytes: every list is in an explicit sorted order, and the report holds no timestamp, absolute path or random id. Its statistics count an import once; the reasons sit in a table of their own, marked that one import may carry several, so their counts do not add up to the violating imports. The spec and `contract/ratchet.json` do not change.

- [#1564](https://github.com/E1i/mikoshi-construct/pull/1564) [`0ea73d6`](https://github.com/E1i/mikoshi-construct/commit/0ea73d69915a69758dc4c97f22ace292b1bb4b5a) Thanks [@E1i](https://github.com/E1i)! - The factory's module graph now has a boundary check. `scripts/contract/module-graph/imports.ts` builds the import graph of `src/` and `scripts/`, counting type-only imports, re-exports, dynamic `import()` and path aliases; `boundary.ts` holds each edge between two modules against the `modules` section: an import is lawful only when its target is in the target module's contract and that module is in the importer's `may_use`, and an undecided module legalises no edge into or out of it. The report — graph, violations and the strongly connected modules — is byte-identical across runs on one commit. The violations that exist today are recorded in `contract/ratchet.json` as `boundary:<from>-><to>` rows: a new row or a higher count is red, and a row that drops must be lowered in the same pull request. No violation is fixed and no file moves.

- [#1565](https://github.com/E1i/mikoshi-construct/pull/1565) [`b5c3a40`](https://github.com/E1i/mikoshi-construct/commit/b5c3a4024469e9ea82538f40215d4f22fe69395b) Thanks [@E1i](https://github.com/E1i)! - The factory's module graph now checks its cycles. `scripts/contract/module-graph/cycles.ts` holds the `may_use` graph of the `modules` section to be a DAG — a cycle in it, a module naming itself included, is red — and reports the cycles that exist in the source apart from it: each strongly connected set of modules with one example chain, every step of which names the import that carries it. The two graphs are never mixed: a source cycle does not make `may_use` red, and a `may_use` cycle is not a source SCC. Run directly, the script prints the number of modules, the boundary violations by kind, the `may_use` cycles and the source SCCs with their chains. No cycle is fixed and no file moves.

- [#1562](https://github.com/E1i/mikoshi-construct/pull/1562) [`b6d65f3`](https://github.com/E1i/mikoshi-construct/commit/b6d65f33b955ac31acead147cc55632843e82e87) Thanks [@E1i](https://github.com/E1i)! - `contract/factory.json` gains a `modules` section: the factory's target modules, each with the files it owns, the subset that is its public contract, the modules it may use and whether its border is decided, plus the composition roots and an explicit list of what stays out of the graph (tests, templates, tooling). The section is built from `scripts/contract/factory/modules.ts` beside the concepts registry and names under each module the concepts whose owner lies in it. A test now fails when a file under `src/` or `scripts/` belongs to no module and no exclusion, or to more than one. No file moves and no import changes.

- [#1568](https://github.com/E1i/mikoshi-construct/pull/1568) [`42d50d1`](https://github.com/E1i/mikoshi-construct/commit/42d50d1d66013605281be943fb9d3f6a308b719f) Thanks [@E1i](https://github.com/E1i)! - The module graph knows a third status, `tool`. A tool sees every module and is not part of the architecture graph: its own imports are never a violation, it is in no cycle component and no `may_use` may name it, and an import into it is a violation with the reason `into-tool`. The contract generator under `scripts/contract/` becomes the tool `contract-generator`; `scripts/contract/contours.ts`, the one file `scripts/ladder/handoff.ts` and `scripts/ladder/verdict.ts` import at runtime, stays in the undecided `factory-contract`. Twenty-two `boundary:factory-contract->*` rows vanish from `contract/ratchet.json`, 56 violating imports in all; no row is added.

- [#1652](https://github.com/E1i/mikoshi-construct/pull/1652) [`9fd88fa`](https://github.com/E1i/mikoshi-construct/commit/9fd88fae19780862e251c4687d03994161ef0db5) Thanks [@E1i](https://github.com/E1i)! - Which files and paths each module owns in the module graph is no longer written by hand. `pnpm declarations:update` now also writes `scripts/contract/factory/module-owns.ts` from `declarations/modules/*.json`: each module's `paths` and `shared` entries under `src/` or `scripts/`, a folder as its path with a trailing `**`, leaving out the composition roots and what the graph's exclusions hold. Contract, `may_use`, status, composition roots and exclusions stay hand-drawn in `scripts/contract/factory/modules.ts`, and the generator never rewrites them. A generated part that no longer matches the declarations, and a module present in only one of the declarations and the drawn graph, fail the check. The ownership the graph reports is unchanged.

- [#1486](https://github.com/E1i/mikoshi-construct/pull/1486) [`3a5ab1f`](https://github.com/E1i/mikoshi-construct/commit/3a5ab1fd5158a85c289c88ed202225c56172555c) Thanks [@E1i](https://github.com/E1i)! - No silent waits in window requests, the owner channel and the merge policy. `owner.wait.close --id Q<N> --from owner-channel` closes a wait on the owner's channel word that starts with the question id (`pnpm owner:say "Q<N>: <answer>"`), so the window no longer needs the verbatim line; a refusal names the word it waits for and how the owner gives it. A card held for the owner can be taken over by the window: the hold and the takeover are two layers, a release lifts the latest one, and a release that leaves the owner's hold standing queues no answer and says who still holds the card. An amend whose touches cover the paths an owner stop asked for queues the stopped answer again, and an amend that does not settle the stop names what the card still waits for. The `unsandboxed_command` rule compares the sets of symbols imported from `child_process` instead of the import lines, so a reordered, reformatted or type-only import stays auto and a newly imported symbol is named.

- [#1429](https://github.com/E1i/mikoshi-construct/pull/1429) [`8622342`](https://github.com/E1i/mikoshi-construct/commit/86223425fdb3913c1f713b7c9b12b768e44ef27c) Thanks [@E1i](https://github.com/E1i)! - cli: `miko:watch` no longer raises a stall for a held card whose pull request was closed; a held card with an open pull request and a card with no hold still raise one.

- [#1548](https://github.com/E1i/mikoshi-construct/pull/1548) [`0a610f1`](https://github.com/E1i/mikoshi-construct/commit/0a610f1d25219d6334e0542f00c6026186d37005) Thanks [@E1i](https://github.com/E1i)! - A session that stops on paths outside its card's touches, or on an open question, no longer spends a continuation. The card stops with the reason recorded in the bus, and it is not launched again until intake widens the touches or the question closes (law Z8).

- [#1694](https://github.com/E1i/mikoshi-construct/pull/1694) [`76d85d2`](https://github.com/E1i/mikoshi-construct/commit/76d85d2229a06e7f1831ad67913fb69b68da00a7) Thanks [@E1i](https://github.com/E1i)! - When the supervisor stops an answer or launch session at its Eddies spend limit, it first saves the session's tree: it commits the uncommitted change on the card's branch (a tree that is mid-merge is left as it is, and so are the gitignored report and answer handoff). The stop is still a stop. The next answer round of that card reads the spend stop from the Eddies journal of the tree and starts a fresh session with the answer handoff and the diff in its prompt; it never resumes the overspent session. A launch session that ended on the spend stop continues in a fresh session from the saved tree with its handoff, built by the bus if the session left none. It is not stopped, and nothing is pushed from it. A question in its report still goes to the owner.

- [#1663](https://github.com/E1i/mikoshi-construct/pull/1663) [`b6e8d65`](https://github.com/E1i/mikoshi-construct/commit/b6e8d65e96d12b2fb07ea4d0ca7822eedbe41754) Thanks [@E1i](https://github.com/E1i)! - `owner:answer #N "words"` now always binds the owner's words to card N as a decision, whatever state the card is in: a leased task, a stop, an open wait or none, or a hold. The bus no longer refuses an answer addressed by card number because the card has no open wait. If the card has an open wait, the same answer closes it and is bound as the decision, whatever the wait needs. A live round sees the decision on its next turn; otherwise the next round takes it. The answer does not release a hold. Answers addressed by `Q<N>` and answers past the round limit behave as before.

- [#1668](https://github.com/E1i/mikoshi-construct/pull/1668) [`796001c`](https://github.com/E1i/mikoshi-construct/commit/796001c5ae3daceb2b75a9fd23aacb5afd4bf155) Thanks [@E1i](https://github.com/E1i)! - `owner:answer <Q<N>|#N> word word ...` no longer needs quotes: every argument after the target is joined into one text with single spaces, and typographic quotes (« » “ ” ‘ ’) at the two ends of that text are stripped, so a phone's smart quotes give the same word as plain or no quotes. The command prints its usage and exits 2 only when the target is missing or is not `Q<N>` or `#N`, or when no word remains.

- [#1627](https://github.com/E1i/mikoshi-construct/pull/1627) [`96e3488`](https://github.com/E1i/mikoshi-construct/commit/96e3488bd8b10b3d170a5abdbd0ab930f7d544d3) Thanks [@E1i](https://github.com/E1i)! - cli: `pnpm owner:answer <Q|#card> "words"` answers one open owner wait in one step. It chooses the request from the kind of the wait and the round count of the pull request, writes continue-fixes for the current head past the round limit, and when nothing closes it says why.

- [#1575](https://github.com/E1i/mikoshi-construct/pull/1575) [`de72c36`](https://github.com/E1i/mikoshi-construct/commit/de72c361f2283bb5528c16336e826d1f2f1040ac) Thanks [@E1i](https://github.com/E1i)! - cli: the atlas page names `construct atlas` through the one owner-commands source, so its hint follows the command if it is renamed.

- [#1466](https://github.com/E1i/mikoshi-construct/pull/1466) [`f5a7d8d`](https://github.com/E1i/mikoshi-construct/commit/f5a7d8daea254eddf0fd9eb12c17b2c6fded852b) Thanks [@E1i](https://github.com/E1i)! - The factory contract's `owner-commands` count no longer counts a command the code runs itself. A pnpm or construct command line is left out when it is an argument of a call that runs a command (a function named `exec…`, `spawn…`, `run…` or `shell…`, or a method named `exec…`, `spawn…` or `shell…`), when a generator yields it to its runner, or when it is a constant the file passes to one of those. A command shown to the owner in a message, a usage line or a bound statement parameter is still counted. `overlaps:owner-commands` goes from 179 to 174: the two `pnpm install --frozen-lockfile` the witness runners run, the eslint command `scripts/ports/witnesses.ts` yields, and the `pnpm run quality` harness argument the surface and JSON-sample scripts pass to the CLI.

- [#1571](https://github.com/E1i/mikoshi-construct/pull/1571) [`5e85b80`](https://github.com/E1i/mikoshi-construct/commit/5e85b80bb96c7b432904234af08906a24453c696) Thanks [@E1i](https://github.com/E1i)! - The lore and plain lines in `src/ui/lore.ts` take the `construct` and `pnpm` command lines they name from `scripts/core/owner-commands.ts`; the row of `src/ui/lore.ts` leaves the pending table, and the ratchet's `overlaps:owner-commands` falls to its new minimum. The text of every line is unchanged.

- [#1535](https://github.com/E1i/mikoshi-construct/pull/1535) [`5a08c9c`](https://github.com/E1i/mikoshi-construct/commit/5a08c9c7ae3accd38e014d43577d43cacb4b2558) Thanks [@E1i](https://github.com/E1i)! - The command lines the owner is told to run have one owner, `scripts/core/owner-commands.ts`, which builds a `pnpm` or `construct` line from its parts; `src/` may import it. A seal test holds every file that still writes such a line itself to the count `scripts/tests/core/owner-commands-pending.json` records, so a new literal outside the owner fails the suite, and the next slices move their layer's lines into the owner and drop their rows.

- [#1569](https://github.com/E1i/mikoshi-construct/pull/1569) [`f85a0ad`](https://github.com/E1i/mikoshi-construct/commit/f85a0ad6af0fe2b49d2c87b22c87f21128e43037) Thanks [@E1i](https://github.com/E1i)! - `src/program.ts` reads the `pnpm mutate judge` command in the `mutate judge --card` help text from its owner, `scripts/core/owner-commands.ts`, instead of spelling it out. The help text is unchanged. `src/program.ts` leaves the owner-commands pending list, and the `owner-commands` overlaps fall from 116 to 115.

- [#1557](https://github.com/E1i/mikoshi-construct/pull/1557) [`d845af0`](https://github.com/E1i/mikoshi-construct/commit/d845af0518ed34fd90e30d2984058bd3274c5ec6) Thanks [@E1i](https://github.com/E1i)! - `init` and `attach` take the command lines they print from `scripts/core/owner-commands.ts`: the default harness command and the `npx mikoshi-construct attach` rerun line come from the owner, and their rows leave the pending table. The text either writes is unchanged.

- [#1600](https://github.com/E1i/mikoshi-construct/pull/1600) [`4472ae0`](https://github.com/E1i/mikoshi-construct/commit/4472ae000f0e5a65ea1a097a15418e8bd2f46bc1) Thanks [@E1i](https://github.com/E1i)! - `board`, `doctor` and `intake` take the command lines they print from `scripts/core/owner-commands.ts`: the board's decision, plan and admit hints, the doctor's `construct sync --apply`, ghost-protocol and handoff lines, its `construct init` hint, and the intake numbering reason come from the owner, and their rows leave the pending table. The text each prints is unchanged.

- [#1556](https://github.com/E1i/mikoshi-construct/pull/1556) [`ec6bd15`](https://github.com/E1i/mikoshi-construct/commit/ec6bd150aeb728f1fd82d2f9b0be37f425d75c8e) Thanks [@E1i](https://github.com/E1i)! - The owner decisions modules live in one folder, `scripts/policy/decisions/`: the bus table and its folds in `index.ts`, the import of the decisions file in `import.ts`, and `decisionsFileOf`, which `doctor` and `intake` use to find a bus's decisions file, beside the parser in `decisions.ts`. No behaviour changes.

- [#1560](https://github.com/E1i/mikoshi-construct/pull/1560) [`aa17ae9`](https://github.com/E1i/mikoshi-construct/commit/aa17ae98ae1c1b515841272e4ef1117e1b28d87f) Thanks [@E1i](https://github.com/E1i)! - Every reader of the owner decisions goes through `scripts/policy/decisions/`. `intake` reads the right to lower a witness from the decisions in force in the bus, through a decisions port (`BusDecisions`, with `InMemoryDecisions` for tests), and only from a decision the owner recorded with `decisions:add`; a line added to `owner-decisions.md` by hand no longer grants it, because that file is only a projection for people to read. A rebuild of the projection no longer leaves a decision both in `owner-decisions.md` and in its archive. A test now fails when code outside the folder reads the decisions.

- [#1720](https://github.com/E1i/mikoshi-construct/pull/1720) [`456c3b0`](https://github.com/E1i/mikoshi-construct/commit/456c3b0b9302710bf7f42159b45a06d9009b0940) Thanks [@E1i](https://github.com/E1i)! - cli: closing a merge wait on the owner's word while its PR is still open is now a refusal of the merge: the answer is bound to the card as a decision and one answer round is queued on the PR head carrying it, so the card no longer sits with no route.

- [#1566](https://github.com/E1i/mikoshi-construct/pull/1566) [`c960702`](https://github.com/E1i/mikoshi-construct/commit/c960702d29b614ca8de23f034e68cc45544f22fe) Thanks [@E1i](https://github.com/E1i)! - The owner's word now moves any card past the bus's timers and automatic conditions. Four owner commands, built in `scripts/core/owner-commands.ts`, are window requests: `owner.stop --card N` ends the card's live session, `owner.launch --card N` starts a standing card on the launch node's next lease even if it is held, stopped on a question, past a usage limit, waiting for its lane or blocked by the machine limit, `owner.takeover --card N` gives the card to the window at once without the 30 minutes, and `owner.requeue --task <key>` queues a task again with no `board.alarm` and no round or requeue limit. Each move runs only after the owner says the exact command line into the owner channel. It is recorded as one `command.executed` event with the owner as actor. It is refused only when it cannot physically happen (no live session, no admitted body, no card, no task, or no open pull request), and the refusal names the cause. The law is registered as Z10 in the laws registry, and the laws version is now 5.

- [#1597](https://github.com/E1i/mikoshi-construct/pull/1597) [`086a1d3`](https://github.com/E1i/mikoshi-construct/commit/086a1d3b653c05dcf42014323d85f5496971e8b0) Thanks [@E1i](https://github.com/E1i)! - A card question asking a `contract/ratchet.json` row to grow now stops for the owner the first time it is asked (`card.stopped` `question.owner` with an open owner wait), not as an agent question the answer node keeps re-running. A reworded ask for the same row reuses the open wait and starts no answer session.

- [#1416](https://github.com/E1i/mikoshi-construct/pull/1416) [`f6daf27`](https://github.com/E1i/mikoshi-construct/commit/f6daf27e77a4795d39bd0ae1b808743d66dfb784) Thanks [@E1i](https://github.com/E1i)! - cli: `owner.wait.close` without `--from answer` is now refused unless it records a decision under a live decisions shard, so a window can no longer close an owner wait without the owner's word.

- [#1650](https://github.com/E1i/mikoshi-construct/pull/1650) [`e0d1951`](https://github.com/E1i/mikoshi-construct/commit/e0d195159dbba83d81f353bd48203e8d5cb06b60) Thanks [@E1i](https://github.com/E1i)! - board: every open owner wait — a decision, a merge, a command, the round limit — hints one command, `pnpm owner:answer Q<N> "…"` (`#<card>` for a witness downgrade), never `decisions:add`, `gh pr merge` or a sha. `intake --admit` names the same command for a witness downgrade, and a recorded decision no longer closes a wait by matching its text against a `decisions:add` line.

- [#1803](https://github.com/E1i/mikoshi-construct/pull/1803) [`5e62c5d`](https://github.com/E1i/mikoshi-construct/commit/5e62c5da2e9012bd0a500822465e105d4b4f7139) Thanks [@E1i](https://github.com/E1i)! - The `owner_waits` table of the bus now has one writer module: the folds that open and close an owner wait, the witness-downgrade wait and the waits a decision answers move from `scripts/core/reducer.ts` into `scripts/supervisor/card-waits.ts`, beside the folds that close the waits of an ended card, and the composition root takes `ownerWaitFolds` from there. The `one-writer-per-table` contract test now holds `owner_waits` to that one writer.

- [#1516](https://github.com/E1i/mikoshi-construct/pull/1516) [`b0815d2`](https://github.com/E1i/mikoshi-construct/commit/b0815d2e0cc3bd2b8118e6a70d4cb0766b1e2255) Thanks [@E1i](https://github.com/E1i)! - The gh, worktree, session and snapshot ports each carry an in-memory adapter — `InMemoryGh`, `InMemoryTrees` with `InMemoryShell`, `InMemorySessions` and `InMemoryPulls` — that answers from a script and records its calls, so a test of a node behind those ports runs without spawning git, ps, gh or a client session.

- [#1524](https://github.com/E1i/mikoshi-construct/pull/1524) [`9310169`](https://github.com/E1i/mikoshi-construct/commit/9310169decf0d9a92b22e9159d28f99ea2a1c0b4) Thanks [@E1i](https://github.com/E1i)! - `construct intake --admit` and `--amend` keep the owner's order: a readmission of an admitted card whose text carries no `priority:` line keeps the priority of the card's latest admission, so the launch node no longer reads it as none. `construct intake --amend` and `pnpm bus:request amend` take `--priority p0|p1|p2|none`; `none` is the only way to clear it. A JSON intake draft takes `priority` and writes it into the parked card. A priority-only amend is not a new card body: the launch node does not restart a live session on it, and answer and merge tasks keyed on the body stay.

- [#1451](https://github.com/E1i/mikoshi-construct/pull/1451) [`78ec33d`](https://github.com/E1i/mikoshi-construct/commit/78ec33d3a2f41cba57b221b2e6e48fea9537196c) Thanks [@E1i](https://github.com/E1i)! - The factory reads the OS process table through one port, `scripts/ports/process-table.ts`: a snapshot of rows (pid, parent, group, start, command), the working directories of our client and a CPU sample, with a live adapter over `ps`, `lsof` and `top` and an in-memory one for tests. The port answers facts only and has no notion of a pid being alive; the nine places that ran `ps` or `lsof` themselves now ask it. The three holders that serve a bus stop probing pids: `bus:review:bg` reads the `bus:review` heartbeat, the bus heal stops a recorded node only when the supervisor's snapshot still shows it serving this bus, and a second `bus:run` facing an unreadable process table exits and starts nothing: with a recent `bus:run` heartbeat on that bus it just exits, and without one it also opens an owner wait naming the pid and the lock, and takes no lock, since nothing proves the holder gone. `liveness-sites` gains the kinds `imported-judge`, so a file that imports `alive` or `isAlive` is recorded by name, and `live-session`, so each place that declares whether a client session is alive (`liveSessionIn`, `liveSessionHolds`, `isSessionAlive`, `sessionLiveness`) is recorded by name too; the factory's live-session count reads four such places. A seal test turns red on a `ps`, `lsof` or kill zero outside the port, and on a caller that judges liveness beside it unless `liveness-sites.known.json` records that file for that kind of judgement.

- [#1483](https://github.com/E1i/mikoshi-construct/pull/1483) [`e582f5c`](https://github.com/E1i/mikoshi-construct/commit/e582f5c8487265c312b6cca5c8dc6ecba5bd7a40) Thanks [@E1i](https://github.com/E1i)! - The owner inbox, the board's waits, cards and decisions, and the turn watch say a projection is stale instead of answering from rows behind their events, and the stall alarm reads only a merge denial of the PR's current head.

- [#1494](https://github.com/E1i/mikoshi-construct/pull/1494) [`178121a`](https://github.com/E1i/mikoshi-construct/commit/178121aed2771f9fd1b0dcf89cfb0ae556014220) Thanks [@E1i](https://github.com/E1i)! - The answer node no longer loops on one question. Before, an answer session could repeat, word for word, the question that stopped the card. Each time the card stopped again for the agent and went back to the answer queue. Now the card stops for the owner with one decision wait. A decision bound to the card after the stop still lets the answer run again with that decision in its prompt.

- [#1428](https://github.com/E1i/mikoshi-construct/pull/1428) [`35d9f11`](https://github.com/E1i/mikoshi-construct/commit/35d9f11eb40ed217586a10ee53db1da2f7d8be52) Thanks [@E1i](https://github.com/E1i)! - A merge or witness task left on a pull request the owner merged no longer stays queued for good: the bus withdraws it unless a live lease is finishing the merge. A close task stays while its card is open, and so does a witness task on the base the card's close was denied on; both are withdrawn once the card is closed.

- [#1592](https://github.com/E1i/mikoshi-construct/pull/1592) [`67021c0`](https://github.com/E1i/mikoshi-construct/commit/67021c0f78bd187303033c46c09a359021283827) Thanks [@E1i](https://github.com/E1i)! - The boundary ratchet now finds the base of a pull request in CI. The vitest job checks out at depth 2, and on a pull request or merge-queue run whose HEAD is a merge commit the ratchet reads that commit's first parent as the commit the branch left from; outside CI it keeps the merge-base with `origin/main` or `main`. When neither is reachable and a boundary row grew, the check fails and names why, instead of reading no ownership move at all.

- [#1419](https://github.com/E1i/mikoshi-construct/pull/1419) [`49d5c78`](https://github.com/E1i/mikoshi-construct/commit/49d5c78cbfbb8426638442e8b23bf18b1507c14b) Thanks [@E1i](https://github.com/E1i)! - The ratchet in `contract/ratchet.json` now counts each concept as one number, the sum of its sites over all files, so moving a site from one file to another without raising the sum is no longer growth.

- [#1585](https://github.com/E1i/mikoshi-construct/pull/1585) [`a30a08d`](https://github.com/E1i/mikoshi-construct/commit/a30a08dd5473df82a65cd8066995caac19bab4d4) Thanks [@E1i](https://github.com/E1i)! - The boundary ratchet now reads an ownership move the way D-510 states it. A grown `boundary:<from>-><to>` row passes without the owner when the card changes file ownership in the module spec, the total of violating imports does not grow, and every violating import in the row existed on the commit the card branched from — whether or not it was a violation there. Until now only imports that were already violations on that commit were held, so an import inside one module that a move turned into a cross-module one, as `ports` → `ports-adapters` on the head of PR [#1578](https://github.com/E1i/mikoshi-construct/issues/1578), read as new. An import is still identified by its source file and what it imports; a new or swapped import stays the owner's decision.

- [#1624](https://github.com/E1i/mikoshi-construct/pull/1624) [`2af9519`](https://github.com/E1i/mikoshi-construct/commit/2af9519c3844411d8ffad7936bd052fa7a680f63) Thanks [@E1i](https://github.com/E1i)! - The boundary ratchet reads the module spec of the commit a card branched from out of that commit's `contract/factory.json`, instead of evaluating its `modules.ts` in a separate node process. `contract/factory.json` now publishes `composition_imports` in its `modules` section, and `.dependency-cruiser.mjs` takes the composition module and its listed importers from there, so loading the config spawns no process. A test now holds the rule that an import naming no symbols — default, namespace or side-effect — never counts as carrying moved symbols.

- [#1691](https://github.com/E1i/mikoshi-construct/pull/1691) [`6cbd908`](https://github.com/E1i/mikoshi-construct/commit/6cbd9080285864d65139b1749b6685d3cd851238) Thanks [@E1i](https://github.com/E1i)! - A pull request whose CI is red on its own head now gets an answer round even while a card it depends on is still unmerged. Before, the dependency hold filtered the red-CI answer out too, so such a pull request waited for nobody: review waits for green CI, and no answer was queued. The unmerged dependency still holds the merge and the update, and the answer round never merges the dependency in.

- [#1754](https://github.com/E1i/mikoshi-construct/pull/1754) [`8bd20f8`](https://github.com/E1i/mikoshi-construct/commit/8bd20f8becc7e085d1b355bacb043fb3a7fac13d) Thanks [@E1i](https://github.com/E1i)! - `bus:run` no longer runs the reducer inside its slow tick. The reducer runs in its own worker thread on its own bus connection every 2 s. Each pass applies only the events past its watermark, answers pending window requests with `window.request.done` or `window.request.refused`, then reduces again, so an owner word or a window request lands within seconds instead of waiting up to a whole tick. Owner-wait closes that depend on the reduced state move with it. The tick keeps its own cadence for NetWatch, deriveQueues, the step statuses, stalled sessions and the gate-run spool, and its step-timing line no longer lists `reduce`, `WindowRequests` and `second reduce`. A locked database in the reducer thread is retried on its next period. Any other error in that thread ends `bus:run` on its next tick, the same as a failed reduce did before. `reducer.reduced` keeps its shape (`through_event_id`, `applied`, `rejected`). It is written after any pass that applied or rejected an event, and otherwise at least once a minute, so the workers that wake on it are not woken every 2 s.

- [#1580](https://github.com/E1i/mikoshi-construct/pull/1580) [`d043772`](https://github.com/E1i/mikoshi-construct/commit/d043772670a63de74ee8c7453ee8ac29d4f496c2) Thanks [@E1i](https://github.com/E1i)! - A `card.started` that the reducer rejected no longer counts as a live session. Before this, `owner.launch` on such a card was refused because the card supposedly "runs the session started at event N", even though no process ran on its tree. An `owner.stop` of a session whose process is gone now has the launch node record `card.session.ended`, so the card can be launched again instead of waiting for a stop that never comes. This also holds when the card has already left the running state. Window-started sessions, which carry no process id, are not affected.

- [#1502](https://github.com/E1i/mikoshi-construct/pull/1502) [`b4aa27a`](https://github.com/E1i/mikoshi-construct/commit/b4aa27a87205f2345980be2e443ffa496e985910) Thanks [@E1i](https://github.com/E1i)! - cli: a release that lands after the answer node read the hold and before it withdrew the answer task no longer strands that task: the answer node queues it again once it finds the hold closed, as the release itself does for a task withdrawn before it.

- [#1433](https://github.com/E1i/mikoshi-construct/pull/1433) [`123f510`](https://github.com/E1i/mikoshi-construct/commit/123f510b08c93bc4616ceadf9b85ea2ef6b9a75c) Thanks [@E1i](https://github.com/E1i)! - A late review round whose findings all repeat an earlier round on another head no longer queues another answer and stops by the route of the round limit, a note is dropped from a round before the test and a round with one new finding or only notes answers as before; measured read-only on the stored bus, reviews up to 2026-11-06, the rule stops 20 of 219 late changes rounds, on 19 pull requests (30 repeat in full, 10 of them follow an owner amend).

- [#1762](https://github.com/E1i/mikoshi-construct/pull/1762) [`973f6c8`](https://github.com/E1i/mikoshi-construct/commit/973f6c824ec320f3131d527ffb5c97d14b440375) Thanks [@E1i](https://github.com/E1i)! - The launch scheduler holds a card only on the files it touches (an open pull request on its recorded diff), names every holder of an unstarted card on the board, and sizes the intake reading budget from the card's context line.

- [#1443](https://github.com/E1i/mikoshi-construct/pull/1443) [`4cc306d`](https://github.com/E1i/mikoshi-construct/commit/4cc306d9d67e41ecb5366bc48cd11f71ae9a6ac3) Thanks [@E1i](https://github.com/E1i)! - The review bar lowers to defects: a test or a generated file outside the touches follows them and is a note to the reviewer, while any other file there, or one on a guarded path, stays a finding; and on a card of risk R3 or R4 a verdict whose findings are all surviving mutations with no behaviour defect is recorded as pass with those findings kept, while R1, R2 and a card whose risk cannot be read keep changes. The review role line states the same bar.

- [#1473](https://github.com/E1i/mikoshi-construct/pull/1473) [`0e1bf78`](https://github.com/E1i/mikoshi-construct/commit/0e1bf78eda56b7a583dd17c052ec053581c8b7a0) Thanks [@E1i](https://github.com/E1i)! - Only a defect of code, tests or the contract makes a review verdict changes: a finding only on the description of the pull request, the changeset or the prose of the card is advice the reviewer repeats in `advice`, and a verdict whose findings are all advice is recorded as pass with them kept. Every review round, the re-review included, diffs the head from the merge-base of main, so a file the head brought in by merging main is no longer read as the card's change.

- [#1596](https://github.com/E1i/mikoshi-construct/pull/1596) [`6a18860`](https://github.com/E1i/mikoshi-construct/commit/6a18860995ce32ad5287ee64b88daba688d6ff6e) Thanks [@E1i](https://github.com/E1i)! - A review session no longer runs out its 20-minute ceiling after it has already decided. The review node reads the verdict file while the session runs, and the moment a valid verdict is written it records it and ends the session and every process under it, background shells included. A session ended at the ceiling with a valid verdict already on disk has that verdict recorded, with no second run. A session ended at the ceiling with no verdict is not leased again on the same key: the task is withdrawn with the reason `review_ceiling`, and one `board.alarm` names the card, the pull request, the head and the window's route (`pnpm bus:review --dry-run <pr>`, then `pnpm bus:request allow-merge` when that run is clean). Any other `review_failed` is still requeued. The review prompt now has the session run the card's witnesses and mutations by the commands the card names, never vitest over a whole test directory, never a run moved to the background, and never a polling loop waiting on one.

- [#1721](https://github.com/E1i/mikoshi-construct/pull/1721) [`a932563`](https://github.com/E1i/mikoshi-construct/commit/a932563c6709c80fcdb0449f7d46112110be2fe3) Thanks [@E1i](https://github.com/E1i)! - The pre-push gate now runs the mutations the check catalog predicts the card's witnesses kill, on the files the change touches only, after the tests are green. A surviving mutation turns the gate red and prints one line per survivor (`survived: <file>:<line> <mutation>`), with no logs; when the mutations do not fit under 120 s, or the catalog cannot be read, the gate prints `mutations unchecked: <reason>` and the push goes ahead, leaving them to review. The review prompt now carries the owner's decisions in force bound to the card, and tells the reviewer that a "the card promises X" finding is not given when such a decision allows otherwise.

- [#1544](https://github.com/E1i/mikoshi-construct/pull/1544) [`228e860`](https://github.com/E1i/mikoshi-construct/commit/228e860d4525912c284efd029e926baf36b1458f) Thanks [@E1i](https://github.com/E1i)! - A review session no longer leaves a process writing into its review tree after the review. While the session runs, the reviewer samples the process table for the session and every process descending from it. When the session ends, the reviewer waits for those processes to exit before it hands the tree back for removal, and a process still alive after the wait gets SIGTERM, then SIGKILL. This closes the `tree_left` case where pnpm wrote `pnpm-lock.yaml` into a review tree a minute after the tree was removed. The Z1 × review cell of the law registry is now a witness, not a gap. Its witness proves both halves of Z1 on the review node: a restart does not signal a live review session, and no descendant of a finished review session is alive when its tree is removed. `contract/factory.json` records the cell and `contract/ratchet.json` drops the `Z1:review` gap row.

- [#1643](https://github.com/E1i/mikoshi-construct/pull/1643) [`dbfeeea`](https://github.com/E1i/mikoshi-construct/commit/dbfeeea6fbb1b73b5a7b2112d8f9720751fdebe4) Thanks [@E1i](https://github.com/E1i)! - A later changes round on a pull request no longer counts a new finding on code the answer did not touch. When a finding is new (it repeats no earlier round), names repository files, and none of them changed since the previous changes round's head, the review marks it as drip: it stays in the recorded review under `drip`, it does not count toward the changes verdict, and a round left with only such findings records pass. A finding that names a changed file, names no file, or is about a changed pull request description counts as before. Each marked finding is also written to the bus as its own `review.drip` event with the card, pull request, head and text, and the board shows those findings as the card's tail, from which the window can file a continuation card.

- [#1656](https://github.com/E1i/mikoshi-construct/pull/1656) [`e8fb9f7`](https://github.com/E1i/mikoshi-construct/commit/e8fb9f711a0ed778b7b41b8eb99ad0e8436f17f5) Thanks [@E1i](https://github.com/E1i)! - The review no longer returns changes because its sandbox cannot read the process table. A card witness whose test name declares `[needs ps]` (read by `declaredCapabilities` in `scripts/ci/sandbox-failing.ts`) is proven by the witness node and CI, outside review. When the bus holds a green `witness.recorded` for the card on the head under review, the review prompt names each such witness. The reviewer does not run it or its mutations and records it as an isolation gap proven by the witness node, as advice that is no reason for changes on its own. Every other witness runs as before. A `[needs ps]` witness with no green record on that head also runs as before, and a sandbox refusal there stays a finding. The review sandbox itself is unchanged. `boundary:node-review->quality` in `contract/ratchet.json` goes from 4 to 5 for the one import of that parser, in `scripts/nodes/review/depth-sources.ts`, by the owner's decision D-591 (Q399), which grants that growth to this card only and adds `contract/ratchet.json` to its touches.

- [#1531](https://github.com/E1i/mikoshi-construct/pull/1531) [`448e53b`](https://github.com/E1i/mikoshi-construct/commit/448e53b8968e869fe5c2f05d68369b393a7d9da6) Thanks [@E1i](https://github.com/E1i)! - The supervisor no longer ends a live review session because only its context reading stood still. It now reads three signals: context growth, transcript growth (the spend and subagent readings the heartbeat takes from the transcript), and the session's process pulse. A review is stopped only when two or more of them have stood still past the no-progress line. With a single stale signal the supervisor raises `session.stalled` with the reason and stops nothing. A review the stall line has already ended once on a head is not queued again the same way: the second time, its task is withdrawn as `review_stalled_twice`, and the window gets the reason with the other way to take, a review by slices of the diff.

- [#1422](https://github.com/E1i/mikoshi-construct/pull/1422) [`bf8ca64`](https://github.com/E1i/mikoshi-construct/commit/bf8ca64ecce34c09551ac31288bb7abc7323b8af) Thanks [@E1i](https://github.com/E1i)! - `package.json` is now the one registry of this repository's scripts: `pnpm contract:update` derives the `CONTRIBUTING.md` table's rows and the `scripts` section of `contract/surface.json` from it, and the published manifest gains the `scriptsOutsideTheHarness` field.

- [#1662](https://github.com/E1i/mikoshi-construct/pull/1662) [`6905dad`](https://github.com/E1i/mikoshi-construct/commit/6905dad27474f6b1b1decbb50443ed5154e2eabc) Thanks [@E1i](https://github.com/E1i)! - A session's pre-push gate (`scripts/ci/prepush.ts`, with or without `--round`) never runs the full suite: a change with a layer runs that layer's tests, and a path with no layer runs the tests that cover it and the tests of its generator. The full run is CI's. Each gate run and each pre-push run writes one gate-run event to the bus (source, layered or full, reason, seconds, round, card, whether the card touches `contract/module-files.json`, test count). The bus version goes from 3 to 4 because the event catalogue grew. `construct board` shows the last 24 hours of these runs: how many there were, the share of full runs, the median time per source, and the check time per round.

- [#1688](https://github.com/E1i/mikoshi-construct/pull/1688) [`f3a2366`](https://github.com/E1i/mikoshi-construct/commit/f3a23663dca242ae77361e7a0ee5feddd806c7a6) Thanks [@E1i](https://github.com/E1i)! - The launch and answer prompts now tell a card session to give a heavy gate step a Bash timeout of 1800000 ms, the 30-minute cap the session is spawned with, instead of 600000. Before, the explicit 10-minute timeout overrode the cap, so a long pre-push run was cut at 10 minutes and the round hung open after its last turn.

- [#1741](https://github.com/E1i/mikoshi-construct/pull/1741) [`545c310`](https://github.com/E1i/mikoshi-construct/commit/545c3104b7cdf41055c0b3d17cc26f5b59217666) Thanks [@E1i](https://github.com/E1i)! - Card sessions no longer hand-run whole test directories. The launch header and the answer prompt both state the rule: run by hand only the witness tests and the tests of the touched files, prepush and CI run the rest, never pass whole test directories to vitest. The settings every card session is spawned with install a PreToolUse guard on Bash (`scripts/ports/wide-vitest-guard.ts`) that refuses a vitest command naming no test file or more than 3 test directories, and names the rule in its refusal; a vitest command over test files runs as before.

- [#1658](https://github.com/E1i/mikoshi-construct/pull/1658) [`5746746`](https://github.com/E1i/mikoshi-construct/commit/5746746fe869dcd959e13c40c912246d338edfa4) Thanks [@E1i](https://github.com/E1i)! - The board now shows how long each live launch, answer and review session has run and what it is doing: the current tool or command and how long it has run. With no reliable source for a wait, the row says the wait has an unknown reason and gives its duration. A queued task shows which cards it stands behind and how long it has waited. The supervisor computes an expected round time from the bus measurements, by size and contour. With too few samples it says not enough data and raises nothing; past the expected time it raises `board.alarm` with reason `over_time` and the current action, and the session runs on. `pnpm owner:answer #N "stop: <reason>"` stops the card's live session through `owner.stop` and records the stop with the reason; the tree is kept. `pnpm owner:session #N` prints what a card's session is doing now, its last actions with their times and its long gaps.

- [#1500](https://github.com/E1i/mikoshi-construct/pull/1500) [`95f3e3f`](https://github.com/E1i/mikoshi-construct/commit/95f3e3fe59e15042e01285cc717ceac997db1d30) Thanks [@E1i](https://github.com/E1i)! - The answer node no longer drops an answer silently. Before, an answer that found a live session in the card tree was withdrawn as held for the owner, and nothing queued it again when that session ended. Now it waits and is checked again every five minutes, with no failure counted, and it runs once the session is gone. An answer leased for a review head that the pull request has since moved past is now superseded before any session runs. It writes no answer and spends no review round.

- [#1490](https://github.com/E1i/mikoshi-construct/pull/1490) [`eb587cb`](https://github.com/E1i/mikoshi-construct/commit/eb587cb81ec5b0c8d946a2ba6f5a8fb46d9428e6) Thanks [@E1i](https://github.com/E1i)! - The supervision of silent sessions now covers spend and review. A card or answer session whose Eddies journal records a session-spend stop is stopped by `bus:run`, with a `session.stalled` event whose reason names the spend and the limit. A review session that records no new step and no context growth for 8 minutes is ended at that point, not at its 20-minute ceiling; a live heartbeat alone does not count as progress. On a code restart a review worker that holds a lease finishes its rounds and exits, while the new worker takes the queued reviews in the free review slots. A test now drives a bus tick built by `composeBusTick` through the silent-session check. A card stopped by fault whose tree holds uncommitted changes now has a way back: `pnpm bus:request requeue --task <task_key> --keep-tree` queues its launch again and the session starts on that tree as it stands; without `--keep-tree` the refusal names this option.

- [#1747](https://github.com/E1i/mikoshi-construct/pull/1747) [`70a5ce6`](https://github.com/E1i/mikoshi-construct/commit/70a5ce6976cf964f1ecb4461391819e82c325eeb) Thanks [@E1i](https://github.com/E1i)! - cli: a slice card gets its `parent` on every admission, not only when intake cuts it. A card named `<base>-slice-<k>`, admitted with `--admit`, amended or moved, carries `parent` (`card`, `part`, `of`) on its `card.admitted`, derived from the card lines the bus holds: a stub card named `<base>`, else the lowest sibling number. A slice name and part that two cards carry gets no parent, and intake says so. The bus runs the slice-parent backfill itself, once: while it holds no `slice.parents.backfilled` event and a slice card without a parent, the tick records that event, and never again after.

- [#1538](https://github.com/E1i/mikoshi-construct/pull/1538) [`3393ca6`](https://github.com/E1i/mikoshi-construct/commit/3393ca67e48cfa788baba0f3a3579d944d0cd48a) Thanks [@E1i](https://github.com/E1i)! - `intake --move` of a sliced stub now re-points the cards that wait on the dropped card: every open admitted card whose depends name it gets a `card.admitted` with source `amend` that depends on the slices naming it in their blocks instead. A dependent that no slice names makes the drop refused, naming each such card, and `--dry-run` prints the re-pointings it would record.

- [#1606](https://github.com/E1i/mikoshi-construct/pull/1606) [`284760c`](https://github.com/E1i/mikoshi-construct/commit/284760c83e4d585dc0d3165707ac696a125d96b5) Thanks [@E1i](https://github.com/E1i)! - `intake --admit` and `--amend` no longer accept an equivalent witness replacement under an owner decision bound to another card. A standing replacement decision now counts only when it is bound to no card or to the card being admitted, as the standing rules for a witness transfer and for created paths already did. Before this, an allowance given for one card let every card replace its witnesses without the owner.

- [#1727](https://github.com/E1i/mikoshi-construct/pull/1727) [`316b93f`](https://github.com/E1i/mikoshi-construct/commit/316b93fba9c68da373411b466e66e4b029e6d49a) Thanks [@E1i](https://github.com/E1i)! - On start, the supervisor retires the heartbeat rows of its previous generation whose processes are gone: a row that last beat before this supervisor started and whose name carries a pid that no longer lives (such as `miko:<pid>` of an earlier window) is marked `retired`, never deleted. The board's BUS WORKERS no longer counts a retired row, and a fresh beat under the same name counts again.

- [#1434](https://github.com/E1i/mikoshi-construct/pull/1434) [`3f08a25`](https://github.com/E1i/mikoshi-construct/commit/3f08a2524c2fe2a55b8d04475fc39112836329db) Thanks [@E1i](https://github.com/E1i)! - `construct sync --apply` and `construct attach --upgrade` now write the installed browser lab exclusion into `.claude/settings.local.json`, as `init` does, even when they have nothing else to write. A tracked or unreadable file is left alone and the command says so, an entry already held is not added twice, and every other byte of the file stays. `attach --upgrade` records what it added, so `construct detach` removes it. A card session in a linked worktree now also takes that one entry from the main checkout's `.claude/settings.local.json`, when the installed script exists.

- [#1435](https://github.com/E1i/mikoshi-construct/pull/1435) [`7256dc3`](https://github.com/E1i/mikoshi-construct/commit/7256dc344e2b53287fa6b3dce1726e1f7aacb596) Thanks [@E1i](https://github.com/E1i)! - `task:start` in a window now refuses before it touches git and names `pnpm bus:request tree.cut --card <N>`, the one way a window gets a tree; the bus's own cuts keep working, even from a bus a window raised. A `git worktree add` that fails removes the branch it created, so a refusal that says nothing was written holds.

- [#1530](https://github.com/E1i/mikoshi-construct/pull/1530) [`5c78cd2`](https://github.com/E1i/mikoshi-construct/commit/5c78cd26abf5fa7f01bcd42a3c3957580a15b85e) Thanks [@E1i](https://github.com/E1i)! - Intake and the witness node now read the paths of a witness command in one place, `src/commands/test-runner.ts`, so they no longer judge the same witness differently. Before, intake read the name after `-t` as a path, so a red-on-main replacement with a slash in its test name went to an owner wait. It also ignored the path in `--dir=foo/bar`. Both now read a `-t` name as no path and a `--flag=path` value as the path it holds, the way the witness node already did.

- [#1665](https://github.com/E1i/mikoshi-construct/pull/1665) [`9e7eadf`](https://github.com/E1i/mikoshi-construct/commit/9e7eadf1de728aa18c0c83c3945a134773729525) Thanks [@E1i](https://github.com/E1i)! - After a merge the bus measures the latest green main run's whole-file test weights against `scripts/ci/test-weights.json`. When the drift passes 30% of the longest shard, it computes the new table itself and admits one S recompute card. The launch writes that table into the card's tree before the session starts, so the card session only commits it and needs no network.

- [#1551](https://github.com/E1i/mikoshi-construct/pull/1551) [`98471a7`](https://github.com/E1i/mikoshi-construct/commit/98471a7687f60e380d59f0c72ba84ce3a1b6f6a9) Thanks [@E1i](https://github.com/E1i)! - The rule that decides which paths a card may change now lives in one factory module that imports nothing from the CLI: which paths a text names, which fall outside the touches, which tests the runs cover, and which files follow the touches. The intake check, the card readers and the bus nodes all read it from there, and the factory manifest list moves with it, so the following table no longer names a manifest file of its own. The card version rises from 1 to 2: every new admission carries `cardVersion` 2, and a node of this build reads a card admitted at version 1 without a new admission.

- [#1540](https://github.com/E1i/mikoshi-construct/pull/1540) [`d6760a4`](https://github.com/E1i/mikoshi-construct/commit/d6760a413a642935daa21e670e858de9fdeee9ce) Thanks [@E1i](https://github.com/E1i)! - A witness that greps a file no longer reads its pattern as a path. Before, `grep -qE '"scripts/(core|intake)/' file` named `scripts/(core|intake)` and a `-e "\"scripts/core/"` pattern named `\"scripts/core`, so intake judged the witness unfit when that "path" was absent and outside the card. A token holding a regex metacharacter, the token after a grep's `-e`, `-E` or `-F` (a `test -e` operand is still a path), and a token that opens with a quote inside a quote are now no path; the file the command reads is still one.

- [#1457](https://github.com/E1i/mikoshi-construct/pull/1457) [`7a57380`](https://github.com/E1i/mikoshi-construct/commit/7a57380d17f292eaa102e68dacbdc205a88bf113) Thanks [@E1i](https://github.com/E1i)! - `review.recorded` carries `rules_version`, the version of the review rules a verdict was given under. The version is `REVIEW_RULES_VERSION` in `scripts/nodes/review/review-executor.ts`, pinned to the rules by `REVIEW_RULES_SHA`, the sha-256 of `.claude/agents/review.md` and the review bar line of the reviewer prompt: a change to either is red until the version is raised and the sha re-recorded. It is not `prompt_sha`, which moves with every card body. A pass carried by a clean update keeps the version of the verdict it carries, and the board shows a counter of open pass verdicts under older rules, a record with no version counting as older. Nothing is withdrawn and no stored event is rewritten.

- [#1812](https://github.com/E1i/mikoshi-construct/pull/1812) [`bc9d1dd`](https://github.com/E1i/mikoshi-construct/commit/bc9d1dd367e6e9176ecf5827ac9cb0cd9939b283) Thanks [@E1i](https://github.com/E1i)! - `intake --admit` and `--amend`, from the CLI and from the window's amend request, now refuse a depends that would close a wait cycle. Before binding card A to wait on card B, intake walks what B waits on right now: B's unmerged depends and the card that holds B's launch (an open pull request or a session on an overlapping path, or the head of its lane). If the walk leads back to A, the admission is refused, and the refusal names both cards and the chain, for example `[#2047](https://github.com/E1i/mikoshi-construct/issues/2047) depends on [#2065](https://github.com/E1i/mikoshi-construct/issues/2065), and [#2065](https://github.com/E1i/mikoshi-construct/issues/2065) waits on [#2047](https://github.com/E1i/mikoshi-construct/issues/2047) (overlap with open PR [#1770](https://github.com/E1i/mikoshi-construct/issues/1770) on <path>), so neither ever moves`. A depends whose target waits on nothing that leads back is admitted as before, and launch starts the same cards as before. The `open-pr` launch hold now also carries the card of the open pull request. Its reason text is unchanged.

- [#1675](https://github.com/E1i/mikoshi-construct/pull/1675) [`de3e7ea`](https://github.com/E1i/mikoshi-construct/commit/de3e7eae3602fa1283d23ca6095acf21920aff3e) Thanks [@E1i](https://github.com/E1i)! - cli: `miko:watch` wakes the window on a stalled session and on a release loop: `session.stalled` now returns `miko:watch --once` with its line, as `board.alarm` already does; and a task released three times in a row with the same reason wakes the watch once with one line naming the card, the queue, the reason, the count and the first release time. Two releases do not wake, a different reason or a completed lease resets the count, and later releases of the same run stay silent.

- [#1599](https://github.com/E1i/mikoshi-construct/pull/1599) [`90757ed`](https://github.com/E1i/mikoshi-construct/commit/90757edc8d97292e76c0af128adaf897ec3a3580) Thanks [@E1i](https://github.com/E1i)! - cli: an answer stop on paths outside a card's touches now asks to widen only to files the card's tree actually changed. A word in the session's question that looks like a path, such as an event name, or a file the card never changed no longer opens a widening wait. That wait used to stop the next answer round before any session ran.

- [#1476](https://github.com/E1i/mikoshi-construct/pull/1476) [`5cb85a7`](https://github.com/E1i/mikoshi-construct/commit/5cb85a791a1ddf2ec9a3abb62222838f52e3a0d1) Thanks [@E1i](https://github.com/E1i)! - The pre-push gate (`scripts/ci/prepush.ts`) and the window gate (`scripts/ci/select.ts --window`) now diff from the last main commit with green CI in the branch's history, read through the CI port. When that cannot be read, they diff from the merge-base with `origin/main` and say why. The pre-push gate no longer runs the full suite locally: a change that would select the full suite runs only the tests each changed path reaches, and the green line says the full run belongs to CI. A failed test whose name declares a capability (`[needs net-listen]`, `[needs ps]`, `[needs miko-session]`) that the sandbox lacks is reported as sandbox norm, separately from real failures. A pre-push run whose only failures are sandbox norm is green and does not ask for another run.

- [#1418](https://github.com/E1i/mikoshi-construct/pull/1418) [`b560a83`](https://github.com/E1i/mikoshi-construct/commit/b560a83af217b6c979aa889efe704fb96bd8765d) Thanks [@E1i](https://github.com/E1i)! - A window is now only a session `miko` started: `miko` for the loop, or the new `miko --tab` for a tab window. A bare `claude` or an IDE tab is no window: it writes no window heartbeat, and `handoff:write` and `miko:watch` refuse it and say how to start one. A prompt whose first line names the handoff of another repository is refused, naming the window it belongs to.

- [#1601](https://github.com/E1i/mikoshi-construct/pull/1601) [`d9857fa`](https://github.com/E1i/mikoshi-construct/commit/d9857fadb03d50e93faac3d11df8c9861b4fbecb) Thanks [@E1i](https://github.com/E1i)! - Each kind of window request now runs from its own file under `scripts/window/requests/`, one file for each `REQUEST_KINDS` member (`tree-cut.ts`, `amend.ts`, `owner-wait-close.ts`, `decisions-add.ts`, `owner-stop.ts`, …). `index.ts` holds the dispatcher, `REQUEST_EXECUTORS` keyed by kind, and `dispatchRequest`. `context.ts` holds what several kinds read: an observed pull request, a card's route, its latest turn, writing a decision. `reach.ts` is the only file in the folder that imports from outside the window, so splitting the file adds no boundary import. `window-requests.ts` keeps the public surface: parsing the command line, writing a request, and `WindowRequests`, which answers pending requests through the dispatcher. Behaviour, events and refusal texts are unchanged. The `window-requests` concept's owner exists now (`dispatchRequest`). Its overlaps fall from 18 to 0, and `window-requests.ts` falls from 1013 lines to under the 800-line threshold. `contract/surface.json` no longer lists `settled` among the `bus:request` flags: that was the flag the bus passes to `decisions:add`, and `bus:request` never accepted it.

- [#1449](https://github.com/E1i/mikoshi-construct/pull/1449) [`3e38f87`](https://github.com/E1i/mikoshi-construct/commit/3e38f87ab6c8ee1df03e73858f5f08cccd09faf3) Thanks [@E1i](https://github.com/E1i)! - `pnpm miko` starts the window on a diet: `--setting-sources project,local`, `--strict-mcp-config` with an empty MCP config of its own and `--disallowedTools` for the five schemas the window never calls (Artifact, Workflow, AskUserQuestion, ScheduleWakeup, ReportFindings); card sessions launch as before. `pnpm board --json --live` prints only the live cards, and is the window's start reading of the board. `window-core` points at the section of `window.md` with its line range.

- [#1590](https://github.com/E1i/mikoshi-construct/pull/1590) [`b82075c`](https://github.com/E1i/mikoshi-construct/commit/b82075cfa835877c4555b329707671999d38c89a) Thanks [@E1i](https://github.com/E1i)! - The window's subagents now reach the board. Each supervisor tick reads `.construct/window-agents.jsonl` and publishes every start and stop as a `window.subagent` event. The event carries the window session and the agent id and is keyed `window.subagent:<session>:<agent id>:<phase>`, so rereading the file or restarting the supervisor writes no duplicate and loses no line. The board removes an agent by its id when that agent stops, and it shows the agent even when the window sends no heartbeat. The subagents line now reads `CRAWLERS <n> · top spend <largest> / <limit> cap` and each pulse reads `pulse <n> min ago`, the same in the lore and plain text. Its arrow comes from the button's `aria-expanded` and rotates when the button toggles, without the rotation animation under `prefers-reduced-motion`. A subagent row turns yellow when its context or spend reaches the warn ratio and red at the limit, using the thresholds and colours of the tile's CTX and SPENT bars. The collapsed line takes the colour of the heaviest subagent.

- [#1667](https://github.com/E1i/mikoshi-construct/pull/1667) [`7a4a7d6`](https://github.com/E1i/mikoshi-construct/commit/7a4a7d66d3b92f2c90aed0db6a808baca4ec3ae5) Thanks [@E1i](https://github.com/E1i)! - cli: `miko:watch` wakes the window when the owner answers a wait it handed over: `owner.wait.closed` and `decision.recorded` on a card with an open owner wait or in `card.waiting` now return `miko:watch --once` with that event, named by the card; the same events on a card with no open wait stay silent.

- [#1441](https://github.com/E1i/mikoshi-construct/pull/1441) [`50d9796`](https://github.com/E1i/mikoshi-construct/commit/50d9796fe5d731ca90f1abcb9dbfc4ab0382b94a) Thanks [@E1i](https://github.com/E1i)! - The witness tells "could not check" from "failed": a browser witness whose declared server never answered now records the verdict `unchecked` instead of red. It queues no answer round, it does not let the pull request merge (the witness denial names it as could not check, not red), the board shows `could not check` apart from red, and the pull request status reads `witness could not check` as pending, not `witness red`, and the window wakes on it as it does on red, and on a green after it; a witness that ran and failed stays red, and events already stored keep their verdict.

- [#1698](https://github.com/E1i/mikoshi-construct/pull/1698) [`4680840`](https://github.com/E1i/mikoshi-construct/commit/46808403ac7f9d3c5e3bac81b3586f839c8e80eb) Thanks [@E1i](https://github.com/E1i)! - A witness's `test` title now reaches `vitest -t` as a literal match: every regex metacharacter in it is escaped, and a single quote in it stays safely quoted. Before, a title such as `[needs ps]` was read as a character class, selected no test, and the witness could never pass. Intake also accepts a witness move now: an amend that removes one witness id and adds another goes through with no downgrade wait when an owner decision for that card names the move (`W2 → W3`, `W2 -> W3`, `move W2 to W3`). Without such a decision, removing an invariant witness still waits for the owner, as before.

- [#1783](https://github.com/E1i/mikoshi-construct/pull/1783) [`e2997b9`](https://github.com/E1i/mikoshi-construct/commit/e2997b91427016f59c658fe19225b3638e0de9a2) Thanks [@E1i](https://github.com/E1i)! - Reading a card's witnesses now lives with the card. `witnessesOf` and `judgedFieldWitnessesOf` move from the intake admit command into `src/card/witness-fields.ts`, so the bus policy no longer imports the admit command to read a card's witnesses. Behaviour is unchanged.

- [#1528](https://github.com/E1i/mikoshi-construct/pull/1528) [`e81ea25`](https://github.com/E1i/mikoshi-construct/commit/e81ea253c45fe0cee7cb5b73dbe24cc1c2a72c8b) Thanks [@E1i](https://github.com/E1i)! - The law registry names the hole where a dropped card that was sliced leaves its dependents waiting: the Z4 × intake cell of `scripts/nodes/laws.ts` is now a gap closed by [#1740](https://github.com/E1i/mikoshi-construct/issues/1740), [#1754](https://github.com/E1i/mikoshi-construct/issues/1754) and [#1789](https://github.com/E1i/mikoshi-construct/issues/1789), the card that re-points those dependents onto the slices. `contract/factory.json` records the new card; the gap count in `contract/ratchet.json` is unchanged, since the cell was already a gap.

- [#1534](https://github.com/E1i/mikoshi-construct/pull/1534) [`61d011e`](https://github.com/E1i/mikoshi-construct/commit/61d011e9729213edcc32e7504673a69070a328f2) Thanks [@E1i](https://github.com/E1i)! - The law registry stops counting a review session as witnessed alive when no witness runs the review node. The registry gains the `supervisor` site, `scripts/supervisor/stalled-sessions.ts`, with a cell for every law; its Z7 cell is witnessed by the case [#1792](https://github.com/E1i/mikoshi-construct/issues/1792) settled: a live review session whose only stale signal is the context reading is not sent SIGTERM. A law cell is now green only when its witness calls a function of the site's own module, measured by V8 coverage during the run. Every cell whose witness never called its site, Z7 × review among them, is a gap of [#1814](https://github.com/E1i/mikoshi-construct/issues/1814), law-registry-tells-the-truth, as are the cells that named the merged [#1777](https://github.com/E1i/mikoshi-construct/issues/1777). `contract/factory.json` records the new site and cells, and `contract/ratchet.json` the new gap rows. A gap now holds only while the card it names is open: the law-sites suite rejects a cell whose gap names a merged or closed card, so no cell names [#1777](https://github.com/E1i/mikoshi-construct/issues/1777) or [#1792](https://github.com/E1i/mikoshi-construct/issues/1792). The 32 Z3–Z6 cells that already named merged cards on main ([#1672](https://github.com/E1i/mikoshi-construct/issues/1672), [#1754](https://github.com/E1i/mikoshi-construct/issues/1754), [#1764](https://github.com/E1i/mikoshi-construct/issues/1764), [#1767](https://github.com/E1i/mikoshi-construct/issues/1767)) stay pinned in a list that can only shrink, until a card that the window opens re-points them.

## 0.46.0

### Minor Changes

- [#1400](https://github.com/E1i/mikoshi-construct/pull/1400) [`4ed296a`](https://github.com/E1i/mikoshi-construct/commit/4ed296a708912c731d09c8bcca31fbe345830deb) Thanks [@E1i](https://github.com/E1i)! - The factory and the window now reach the agent client through a Client Adapter, whose contract is in decision record 0060: spawning a session, its process, its identity and the readings of its stream and transcript go through the adapter, and `construct cost` reads session records through one registry of cost sources. Claude Code is the one adapter there is. What each session runs does not change, except what this release's other entries say.

### Patch Changes

- [#1386](https://github.com/E1i/mikoshi-construct/pull/1386) [`6c22f29`](https://github.com/E1i/mikoshi-construct/commit/6c22f2900357d2370cc66ebf32d9c4367d14f618) Thanks [@E1i](https://github.com/E1i)! - An answer session on a red CI now gets the FAIL and Error blocks and the tail of the failed-job log, without ANSI codes, passing test lines or runner setup, under a ceiling of 20000 characters, with a line naming how many characters were cut and the link of the job, instead of the first 100000 characters of the log.

- [#1396](https://github.com/E1i/mikoshi-construct/pull/1396) [`36b823b`](https://github.com/E1i/mikoshi-construct/commit/36b823b25b58515acc9101e7eb0b916fd5c60572) Thanks [@E1i](https://github.com/E1i)! - The window's tile and the handoff dialog read FIXER MIKO, with window · Miko as their tooltip. The board's blocks share one cut form whose frame line runs along the diagonal; the header, the warnings strip, the waits strip and the opening dialog sweep their frame, and reduced motion stops it.

- [#1398](https://github.com/E1i/mikoshi-construct/pull/1398) [`3caea7d`](https://github.com/E1i/mikoshi-construct/commit/3caea7dab5f300d796d77a2eaad157d97e9bdaf4) Thanks [@E1i](https://github.com/E1i)! - A card's runs in the board's dialog read as lanes: a mask heads a lane with the explicit files it covers inside, a file no mask covers sits in a lane headed by its folder, a lane prints file names alone, and a mask with no explicit file is one line reading вся папка. A layer heads its lanes, and the reason of a full run stays above them.

- [#1391](https://github.com/E1i/mikoshi-construct/pull/1391) [`a81a90d`](https://github.com/E1i/mikoshi-construct/commit/a81a90dbc1aa35dcbbc2c7492bfc7e3c5d42d57d) Thanks [@E1i](https://github.com/E1i)! - The board draws one tile per session: a session that replaced another of the same card and role draws no second tile, each tile reads the gauges of its own session id, and agents at work counts sessions. The card dialog scrolls one area under a fixed head.

- [#1395](https://github.com/E1i/mikoshi-construct/pull/1395) [`af8dbf5`](https://github.com/E1i/mikoshi-construct/commit/af8dbf56f49ed9ccd7f28decb683b7ccd230652b) Thanks [@E1i](https://github.com/E1i)! - A session with subagents gets a line under its tile, with the count and the largest spend against `agentSpend`, which opens a list in place without opening the card, stays open across a refresh and turns red at `warnRatio` × `agentSpend`.

- [#1355](https://github.com/E1i/mikoshi-construct/pull/1355) [`42a0135`](https://github.com/E1i/mikoshi-construct/commit/42a0135a1a61bc8268aa043859bcbc1564213817) Thanks [@E1i](https://github.com/E1i)! - A card session of the bus now runs the browser lab outside the sandbox only as `node <home>/.construct/browser-lab/bin/browser-lab.mjs`, an absolute path outside the tree that the bus installs from the factory, and only when the repository excludes that command; a copy of the script in the tree stays in the sandbox. `construct init` writes the entry into `.claude/settings.local.json` on the machine instead of the committed settings, `construct attach` writes the same absolute entry, and the lab takes its tools only from `~/.construct/browser-lab/npm-cache`, ending as unobserved when a pinned tool is missing there. A repository attached earlier needs `construct detach` and `construct attach` to replace its recorded relative entry.

- [#1381](https://github.com/E1i/mikoshi-construct/pull/1381) [`f1ba51a`](https://github.com/E1i/mikoshi-construct/commit/f1ba51adadc30702e528fcd362c1f92a585fd4e1) Thanks [@E1i](https://github.com/E1i)! - A card is amended with no file: `pnpm bus:request amend --card <N>` adds and removes witnesses and touches, appends the owner's words verbatim and changes depends, the bus edits the body, recomputes its risk and runs, runs the lane check and keeps the card in its lane. `construct-intake --amend` recomputes the risk and runs the same way, and `--touches` and `--creates` take `+a,+b`, `+a +b` and the repeated flag alike, so no form drops a path.

- [#1364](https://github.com/E1i/mikoshi-construct/pull/1364) [`2c9c7e3`](https://github.com/E1i/mikoshi-construct/commit/2c9c7e394e4c66b9eb34b3a845bc06156c0b0ed9) Thanks [@E1i](https://github.com/E1i)! - `intake --move <#N> --to later` now writes `card.deferred` instead of `card.dropped`: the card keeps its number and depends, takes no lane position and does not start, a card that depends on it keeps waiting, and a move to a launch lane returns it to the queue with no new intake. The board's warning about a planned, startable card and a new line in the launch node's log state the same reason: the card at the head of the lane, `overlap with open PR #N on <path>`, or occupied slots.

- [#1357](https://github.com/E1i/mikoshi-construct/pull/1357) [`32fb5c9`](https://github.com/E1i/mikoshi-construct/commit/32fb5c904e5f46003bf58b423a5c073fc4bb8ea0) Thanks [@E1i](https://github.com/E1i)! - `construct cost` reads session records through one registry of cost sources in `src/commands/cost/source.ts`; its output does not change.

- [#1389](https://github.com/E1i/mikoshi-construct/pull/1389) [`5c8a378`](https://github.com/E1i/mikoshi-construct/commit/5c8a3789f1c1e3bfe67138ac86d88ab90423287d) Thanks [@E1i](https://github.com/E1i)! - The bus now reads a session's stream and transcript through one reading in the client adapter; its events, usage, cost, turns, model, denials and session identity keep their values, and what the client does not report reads null. One thing a user can see: the answer node now looks for a session's transcript under `CLAUDE_CONFIG_DIR` when it is set, as the launch node already did, where it looked only in the home directory, so an answer session resumes there instead of starting fresh.

- [#1358](https://github.com/E1i/mikoshi-construct/pull/1358) [`ee02246`](https://github.com/E1i/mikoshi-construct/commit/ee022466d4e80bdd42e9a74791eee6fb183df70c) Thanks [@E1i](https://github.com/E1i)! - The factory's launch, answer, review, ladder and resume sessions now take their command, arguments and client environment from the client adapter instead of naming the client binary themselves. What each session runs does not change.

- [#1367](https://github.com/E1i/mikoshi-construct/pull/1367) [`b690918`](https://github.com/E1i/mikoshi-construct/commit/b6909180660d4f5572e4a9c863d49685597bea32) Thanks [@E1i](https://github.com/E1i)! - The window's command, including `$MIKO_CLAUDE` and `dontAsk`, its transcript readings and the sandbox directory of the quality lock now come from the client adapter instead of being named in the window's own files. What the window runs and reads does not change.

- [#1369](https://github.com/E1i/mikoshi-construct/pull/1369) [`6123e49`](https://github.com/E1i/mikoshi-construct/commit/6123e49b05ae9262652421b57988dacb13129fcd) Thanks [@E1i](https://github.com/E1i)! - The bus continues a card in its held tree when the changed paths came from the session's own commands (`lint:fix`, a copied template, a generator), not only from its Write and Edit calls; a change made after the session ended or outside every command it ran is still refused.

- [#1373](https://github.com/E1i/mikoshi-construct/pull/1373) [`1665469`](https://github.com/E1i/mikoshi-construct/commit/16654693ad37654866f6f62fc15e8a97e0531860) Thanks [@E1i](https://github.com/E1i)! - A card's second continuation is no longer refused over paths an earlier continued session wrote: the ownership check now counts every session that held the tree.

- [#1388](https://github.com/E1i/mikoshi-construct/pull/1388) [`789af0e`](https://github.com/E1i/mikoshi-construct/commit/789af0ebebc63a0672dc904a98f92a1f3e61970e) Thanks [@E1i](https://github.com/E1i)! - Owner decisions now live in the bus: the `decisions` table holds each decision's card, term, what it supersedes and its state, in force or archived, and `owner-decisions.md` with its archive is a projection the bus rebuilds. A decision leaves force with no manual step when its card merges or closes and when its term ends, in any factory, with no D-54 in the journal. `pnpm decisions:add` always queues a bus request, a card session sees only its own decisions and the general ones, and no decision is refused for its size any more.

- [#1375](https://github.com/E1i/mikoshi-construct/pull/1375) [`9ee9ccf`](https://github.com/E1i/mikoshi-construct/commit/9ee9ccfcaf19360a0b212a4cb193534b8831856b) Thanks [@E1i](https://github.com/E1i)! - The Bash guards refuse a command that prints the whole environment: bare `env`, `printenv`, `set`, `export`, `export -p`, and any word naming `/proc/<anything>/environ`. Check a variable with `test -n "$VAR"`. An init repository gets the refusal through `scripts/construct/eddies.mjs`, an attached repository through `.construct/commit-guard.mjs`; an older install has it after `construct sync`.

- [#1370](https://github.com/E1i/mikoshi-construct/pull/1370) [`43e3b1c`](https://github.com/E1i/mikoshi-construct/commit/43e3b1c172a91397303fa9f885ec8144e64c8d8f) Thanks [@E1i](https://github.com/E1i)! - `pnpm miko:exit` takes the context line this session crossed, by the hook's `budget-warn` record, as the context stop even after compaction shrank the context, and its refusal prints the context, the line and the source of each.

- [#1372](https://github.com/E1i/mikoshi-construct/pull/1372) [`3d1bc87`](https://github.com/E1i/mikoshi-construct/commit/3d1bc879ac396e5aa7aac0797ea72c446ecf873a) Thanks [@E1i](https://github.com/E1i)! - A factory's next card number follows its own row. `pnpm bus:request numbers.foreign --ids <list>` records card ids that came from another factory's row, and intake and the round-limit recut then number after the highest id not so recorded and the factory's pull requests and issues. A number never lands on a card the bus already holds, and the recorded cards stay as they are. A bus with no such record numbers as it did before.

- [#1399](https://github.com/E1i/mikoshi-construct/pull/1399) [`0b75e3e`](https://github.com/E1i/mikoshi-construct/commit/0b75e3e2866c51afce125bd44c4299a034a5b6b4) Thanks [@E1i](https://github.com/E1i)! - `contract/factory.json` now records the factory's own interface, generated from its code by `pnpm contract:update`: the signatures of every port, the bus events, payload keys, tables and `BUS_VERSION`, the concept-to-owner table, and per concept the files that implement it outside its owner with a count. `pnpm contract:overlaps` prints each of those sites as `file:line`, and a test fails when the recorded file differs from the generated one. Intake and the preflight treat the file as generated, as they treat `contract/surface.json`.

- [#1384](https://github.com/E1i/mikoshi-construct/pull/1384) [`bc42b88`](https://github.com/E1i/mikoshi-construct/commit/bc42b88b93406efdc6f812f83cb1a361700a32c4) Thanks [@E1i](https://github.com/E1i)! - A card under `card.held`, a takeover included, now stays out of the launch candidates, its pull request is denied by the merge node as held, naming the hold's reason, and a session of it that exits at a boundary is neither continued nor restarted, until `card.released`; all of them go on after it with no new request. A continuation now waits while an admission of the card has not folded, and then runs on the new body.

- [#1385](https://github.com/E1i/mikoshi-construct/pull/1385) [`fc7b07b`](https://github.com/E1i/mikoshi-construct/commit/fc7b07b63d1edc2d9581d2b79cd64c3d125d5a21) Thanks [@E1i](https://github.com/E1i)! - The intake skill names `construct-intake --amend` and `pnpm bus:request amend` as the way to edit an admitted card and points at their two `docs/cli.md` sections; export, draft and admit stay for an edit those two do not cover.

- [#1359](https://github.com/E1i/mikoshi-construct/pull/1359) [`e76cff2`](https://github.com/E1i/mikoshi-construct/commit/e76cff20ed672f67d05b83ab2150b2bd764e4212) Thanks [@E1i](https://github.com/E1i)! - A not-started `who: window` card no longer chains or binds another card into its lane and does not count as occupying one, and the board warns about a planned, startable card that has not started for 15 minutes, naming the card that holds it.

- [#1397](https://github.com/E1i/mikoshi-construct/pull/1397) [`80228c2`](https://github.com/E1i/mikoshi-construct/commit/80228c2e6de78072ef667a8da9afbbbec4166211) Thanks [@E1i](https://github.com/E1i)! - A machine-wide limit on live launch, answer and review sessions is read before any session of any bus starts, with no limit while no value is set; a card moved into a lane numbered above `lanes` waits instead of starting; and the worker budget counts the runs of every queue directory on the machine, review sessions included.

- [#1365](https://github.com/E1i/mikoshi-construct/pull/1365) [`702a3af`](https://github.com/E1i/mikoshi-construct/commit/702a3afca1c1cb2887c6d186f3fb5e8d232de96e) Thanks [@E1i](https://github.com/E1i)! - `construct cost` counts a card with a pull request from its merge, so merged cards no longer drop out of its figures when no `card.closed` was written.

- [#1374](https://github.com/E1i/mikoshi-construct/pull/1374) [`c4421f9`](https://github.com/E1i/mikoshi-construct/commit/c4421f953347c7d5608b23db6f27dccbb9bf88dd) Thanks [@E1i](https://github.com/E1i)! - The factory board no longer shows a merged card as in work or blocked after a late `card.stopped`, and `construct cost`, the card chain and `release:evidence` find a merge whose `pr.closed` event names no card through its pull request.

- [#1383](https://github.com/E1i/mikoshi-construct/pull/1383) [`fcde60f`](https://github.com/E1i/mikoshi-construct/commit/fcde60fb25b209046b46460dd5ed763a60a4d8e6) Thanks [@E1i](https://github.com/E1i)! - The bus now merges a fresh `origin/main` into a card branch itself and takes every owner path main changed from main byte for byte, so a card session is only ever handed a merge already in progress with conflicts in its own files, and never has to write an owner path.

- [#1392](https://github.com/E1i/mikoshi-construct/pull/1392) [`3d3fe0f`](https://github.com/E1i/mikoshi-construct/commit/3d3fe0fc4ceeb8c00dd233949d2f6fd7d91cb4f8) Thanks [@E1i](https://github.com/E1i)! - `task:close` now closes an implement card with no pull request in the bus by `--report`, as done with the report path, the way a probe closes, so a card whose order ended in a report no longer has to be moved to dropped. An implement card with a pull request still closes with `--pr` only, and `--pr` and `--report` together stay refused.

- [#1366](https://github.com/E1i/mikoshi-construct/pull/1366) [`04d3dee`](https://github.com/E1i/mikoshi-construct/commit/04d3dee38d136f0323429e22bad8c2025c18bc19) Thanks [@E1i](https://github.com/E1i)! - A card's `runs` field now also takes `layer:<id>`, a layer of `scripts/core/layer-map.json` that stands for the tests of that layer: an id the map does not hold is refused, and a card with no `layer:` entry parses as before.

- [#1382](https://github.com/E1i/mikoshi-construct/pull/1382) [`bdf156d`](https://github.com/E1i/mikoshi-construct/commit/bdf156d9f5974b61add5303cca8ae2c38a3fd049) Thanks [@E1i](https://github.com/E1i)! - The pre-push selection and the by-layers merge policy now read a card's runs from the same source as the session: a masked layer only adds to what the changed paths select, a new file resolves through the layer map by folder and one in an unknown folder is a full run that names it, a file in two layers takes both, and a touch no explicit run covers adds its layers.

- [#1376](https://github.com/E1i/mikoshi-construct/pull/1376) [`033024e`](https://github.com/E1i/mikoshi-construct/commit/033024e39c900c423586cec81802b4230ba3effc) Thanks [@E1i](https://github.com/E1i)! - The shift gate and the review now read a card's runs from the check catalog: a test of a layer the card masks, or of a layer its touches reach when it names no runs, counts as a run of the card. When the catalog cannot answer, only the paths the card names count, and a refusal or a review finding says why.

- [#1380](https://github.com/E1i/mikoshi-construct/pull/1380) [`6489156`](https://github.com/E1i/mikoshi-construct/commit/6489156a2ed5da0b7623834c5ecc7d029f87e6bf) Thanks [@E1i](https://github.com/E1i)! - A session the bus starts takes a named list of environment variables instead of the bus's whole environment: `PATH`, `HOME`, `TMPDIR`, `LANG`, `PNPM_HOME`, `XDG_CACHE_HOME`, `XDG_DATA_HOME`, the proxy variables, `USER`, `LOGNAME`, `SHELL`, `TERM`, `GH_TOKEN`, `NODE_EXTRA_CA_CERTS`, and anything starting with `CONSTRUCT_`, `CLAUDE_`, `ANTHROPIC_` or `LC_`. Anything else set in the bus's environment no longer reaches a card, answer, review or ladder session; a repository whose gate or hooks read such a variable sees it unset there.

- [#1379](https://github.com/E1i/mikoshi-construct/pull/1379) [`fa9a23c`](https://github.com/E1i/mikoshi-construct/commit/fa9a23c79b50ab1c3e914de6380e3cd57b791e44) Thanks [@E1i](https://github.com/E1i)! - The live-session guard now sees a client that runs under its version as its process name, such as `2.1.318`, as well as one named `claude`. A card tree with such a session in it is no longer parked or removed, the answer node holds a card whose tree has one, and the session load reading counts those sessions and says so in `producedBy`. The answer node's own copy of the lookup is gone, so the two readers use one function.

- [#1368](https://github.com/E1i/mikoshi-construct/pull/1368) [`ecc9c57`](https://github.com/E1i/mikoshi-construct/commit/ecc9c575832c2d4a11afde139900d2dd5710d875) Thanks [@E1i](https://github.com/E1i)! - A `shard.decided` from the answer node now carries the decision text, and the session receives that text; a question with no decision text is refused and held for the window instead of coming back to the session unchanged.

- [#1394](https://github.com/E1i/mikoshi-construct/pull/1394) [`2ddb1fd`](https://github.com/E1i/mikoshi-construct/commit/2ddb1fd95205e687f8a813a2c1a4884c15026da2) Thanks [@E1i](https://github.com/E1i)! - The factory's launch, answer and review sessions now start with only the file and shell tools, without the owner's user instructions and auto memory, so a card starts on less context; a card that needs more names it in a `tools:` header line. The launch header sends the session to the card's touches, and `session.heartbeat` reports `start_context` and `read_before_edit`.

- [#1393](https://github.com/E1i/mikoshi-construct/pull/1393) [`35bc5c5`](https://github.com/E1i/mikoshi-construct/commit/35bc5c5a8b09ed278c8b6d8c63d34bad8fe03594) Thanks [@E1i](https://github.com/E1i)! - `card.started` and `review.recorded` now carry `tree_origin`, `reused` or `cut`.

- [#1377](https://github.com/E1i/mikoshi-construct/pull/1377) [`843598d`](https://github.com/E1i/mikoshi-construct/commit/843598df3e128a7698e5f4796829cb43e0e6a165) Thanks [@E1i](https://github.com/E1i)! - Card and review worktrees are now reused: a closed card's clean tree parks in a small pool beside the card trees and the next card takes it, reset to its base with nothing of the card before it, instead of removing one tree and creating another. A stopped card's tree, a tree with a live session and a dirty tree never enter the pool. Installs hardlink from the shared pnpm store, the card tree home carries a Spotlight marker, and `scripts/window/session-load.ts` prints sys CPU, syspolicyd and fseventsd percent, and node per session as one reading.

## 0.45.4

### Patch Changes

- [#1351](https://github.com/E1i/mikoshi-construct/pull/1351) [`0c3f1a5`](https://github.com/E1i/mikoshi-construct/commit/0c3f1a5e8119a0164c4a81285dfcf1a7b44295ae) Thanks [@E1i](https://github.com/E1i)! - A launch session that reaches its context line with no valid handoff no longer stops the card. The bus builds a minimal handoff from the tree diff, the card body and the session's last steps, and continues in a fresh session with no push. The restart limit still bounds it, a `question:` in the report still goes to the owner, and a session that also hit its spend stop still stops. The shift header now states the exact handoff form the bus reads.

## 0.45.3

### Patch Changes

- [#1307](https://github.com/E1i/mikoshi-construct/pull/1307) [`a8e290e`](https://github.com/E1i/mikoshi-construct/commit/a8e290ec5c11afff5153653d3e647ed593780f53) Thanks [@E1i](https://github.com/E1i)! - On GitHub Actions `pnpm test` and `pnpm run quality` now name vitest's `default` and `github-actions` reporters explicitly, unless the command names a reporter of its own. Vitest 5.0.0 already defaults to `github-actions` there (`node_modules/vitest/dist/chunks/defaults.D2ip7f-X.js:67`), so annotations do not change today and this does not explain any run that lacked them; the flags keep them if that default changes.

- [#1287](https://github.com/E1i/mikoshi-construct/pull/1287) [`d559466`](https://github.com/E1i/mikoshi-construct/commit/d55946633e42b544b206c316270b908d9825a3fa) Thanks [@E1i](https://github.com/E1i)! - `construct-intake --admit` and `--amend` report ok only once they have read the card's `card.admitted` back from the bus journal, and name its event id on the line after the ok. When the journal holds no event with that card and text, the command refuses with a non-zero exit instead of printing ok.

- [#1313](https://github.com/E1i/mikoshi-construct/pull/1313) [`85c8b0c`](https://github.com/E1i/mikoshi-construct/commit/85c8b0c230a469d028e66a15f7fc47fbe2cc9fdb) Thanks [@E1i](https://github.com/E1i)! - A repository that already has `.claude/settings.json` now gets the scan allowlist: `init` and `sync --apply` add `WebFetch`, `WebSearch` and `mcp__context7` to `permissions.allow` beside the repository's own entries, and a second run changes nothing. `Edit(/**)` and `Write(/**)` are not merged, so write permission in an existing repository stays as it was. A repository without these rules now reads as `update` in `sync`, and a `permissions` or `permissions.allow` of the wrong shape reads as `conflict` and is left byte for byte.

- [#1341](https://github.com/E1i/mikoshi-construct/pull/1341) [`effba13`](https://github.com/E1i/mikoshi-construct/commit/effba139064152ea014340fa73f419a3da187d53) Thanks [@E1i](https://github.com/E1i)! - An amend of a card now also supersedes the answer task leased on the old card body, whose session the bus stops at its next beat, and a lease taken on the old body runs no session. An answer session whose question comes from an old body, or names an owner wait already closed, writes no owner question: the answer goes again, on the new body or with the closed waits of the card in its prompt. The task on the new body waits out the superseded session instead of reading it as a session the owner holds.

- [#1344](https://github.com/E1i/mikoshi-construct/pull/1344) [`14fc084`](https://github.com/E1i/mikoshi-construct/commit/14fc084a5d71836ade15c5bcef0f1d99058d578d) Thanks [@E1i](https://github.com/E1i)! - Every step of an answer round now writes an `answer.step` bus event with its seconds, so a round that stops or is denied keeps its timings instead of losing them with the `card.answered` it never wrote. A step the round never reached carries null seconds. The gate step now also counts a gate command written `pnpm --dir <tree> …`, the form sessions run, which it used to record as no gate at all.

- [#1336](https://github.com/E1i/mikoshi-construct/pull/1336) [`66d42dc`](https://github.com/E1i/mikoshi-construct/commit/66d42dca34d76ce7314b298ba0556cab894f39ba) Thanks [@E1i](https://github.com/E1i)! - cli: `construct attach` takes `--serve "<command>"` and `--serve-url <url>` and records them as `serve` in `.construct/attach.json`, with the default `readyTimeoutMs` of 30000; it still writes no `construct.json`, and one flag without the other fails before anything is written. The bus's witness node reads `serve` from `construct.json` at the head or from the attach record through one reader, so a browser witness runs in an attached repository too; a repository with neither is still refused.

- [#1294](https://github.com/E1i/mikoshi-construct/pull/1294) [`d3378af`](https://github.com/E1i/mikoshi-construct/commit/d3378aff5b69fb8a034650ad096d79b7c27d77a4) Thanks [@E1i](https://github.com/E1i)! - `construct attach --upgrade` rewrites only the attach carriers of an attached repository to the installed version and keeps its `.construct` data, the handoff, the bus and `.claude/settings.local.json`. The attach record now carries `attachedVersion`, and `doctor` on an attached repository prints the attached version and the installed one and says when the carriers are stale; a record from before this field reads as unknown.

- [#1330](https://github.com/E1i/mikoshi-construct/pull/1330) [`28e8c4e`](https://github.com/E1i/mikoshi-construct/commit/28e8c4e3e4b96486654891f17c1d1a13769aa694) Thanks [@E1i](https://github.com/E1i)! - The bus board shows a warnings strip above SERVICES: a live session or window with its context past the Eddies line (red above the limit), open pull requests over the limit the launch gate reads, open owner waits, a card with no movement past the stall threshold, and `BUS_RERUN=by-layers` while main still requires an up-to-date branch through its protection or a ruleset. With nothing to warn about the strip renders nothing. A board older than twice its refresh marks itself STALE instead of bus live.

- [#1298](https://github.com/E1i/mikoshi-construct/pull/1298) [`ca000e7`](https://github.com/E1i/mikoshi-construct/commit/ca000e7cc782ea7720a30c52cc3f482fb9cebe31) Thanks [@E1i](https://github.com/E1i)! - An env change of the bus agent now reaches the running nodes without a manual `pkill`: every detached bus process carries `BUS_RERUN` and `CONSTRUCT_REVIEW_MODEL` on its command line as `--agent-env` stamps, and `bus:bg` stops and restarts, supervisor first, each process stamped otherwise than the values it is handed. A start handed neither variable restarts nothing; set `BUS_RERUN=as-now` to go back. The merge and update nodes each log their rerun mode when they start.

- [#1283](https://github.com/E1i/mikoshi-construct/pull/1283) [`56107c6`](https://github.com/E1i/mikoshi-construct/commit/56107c64467cef051cd2cc2b69bfcba0409c3e38) Thanks [@E1i](https://github.com/E1i)! - The browser lab names the sandbox when Chromium cannot start inside it, with the bare-command rule, instead of a ProcessSingleton line that reads as a profile fault. The browser-lab skill tells the agent to run the bare command from the repository root, with no `cd`, `env` prefix or `&&`.

- [#1328](https://github.com/E1i/mikoshi-construct/pull/1328) [`3979ba6`](https://github.com/E1i/mikoshi-construct/commit/3979ba60e296f54a6db8813c9c44de80c20f07ea) Thanks [@E1i](https://github.com/E1i)! - The browser lab's `page` takes `--viewport <w[xh]>`, `--color-scheme light|dark` and `--press <keys>`, and `hands` runs on a plain site with no `--extension`.

- [#1316](https://github.com/E1i/mikoshi-construct/pull/1316) [`e0a6c91`](https://github.com/E1i/mikoshi-construct/commit/e0a6c911591b1c5f877e59b3fed071b52d09c53e) Thanks [@E1i](https://github.com/E1i)! - The bus installs the browser lab's playwright-core and Chromium before a session starts, so a session never needs the registry, and the witness node starts the server a browser witness needs from the serve field of construct.json, waits for its url, runs the witness and stops it; a browser witness on a local URL in a repository with no serve refuses instead of falling.

- [#1278](https://github.com/E1i/mikoshi-construct/pull/1278) [`4401809`](https://github.com/E1i/mikoshi-construct/commit/44018098efb22c2b0c6a4eccd2ba14ab469aa0ea) Thanks [@E1i](https://github.com/E1i)! - `construct-intake --amend <#N>` edits an admitted card straight in the bus: `--touches` and `--creates` take `+<path>` or `-<path>`, `--note` appends a line, `--witness <old>=<new>` replaces a witness, `--who` sets `shift` or `window`. The body comes from the bus, the result passes the same checks as `--admit` — a weaker witness still waits for the owner — and is recorded as a new `card.admitted` with source `amend`; `--dry-run` writes nothing. No file is written and no card number is read from a file name.

- [#1304](https://github.com/E1i/mikoshi-construct/pull/1304) [`99e28cc`](https://github.com/E1i/mikoshi-construct/commit/99e28cc124e6bbb75525bcc1de008a6cab433c57) Thanks [@E1i](https://github.com/E1i)! - A card can carry its witnesses and runs as fields: `witnesses: [{"id":"W1","run":"…","test":null,"head":"pass","base":"fail","proves":"…"}]` and `runs: […]`. `construct intake` refuses a field witness with no run, reads `head: exit:N` as that exit, admits a narrowed, moved or negated field witness with no owner decision, and asks for a downgrade by card and id (`#N W1`) instead of the witness text. Cards with prose witnesses work as before.

- [#1295](https://github.com/E1i/mikoshi-construct/pull/1295) [`3aafd05`](https://github.com/E1i/mikoshi-construct/commit/3aafd0575d9d7b89ab57759fc187338711311796) Thanks [@E1i](https://github.com/E1i)! - A card's own changeset no longer counts as a change of every layer, so with `BUS_RERUN=by-layers` a merge updates only the open pull requests its other files reach.

- [#1322](https://github.com/E1i/mikoshi-construct/pull/1322) [`bc92ce2`](https://github.com/E1i/mikoshi-construct/commit/bc92ce21b80af47666f3211abc31ec4511967431) Thanks [@E1i](https://github.com/E1i)! - The merge node now rebuilds the check catalog itself from the tree of main after a merge that changes a test or the layer map, and when the catalog is empty; a failed rebuild leaves the catalog as it was and raises a board alarm. A 405 on a merge now keeps GitHub's response text, a head that is not up to date goes to update rather than counting as a fault, and any other 405 still stops the card, now with the text.

- [#1337](https://github.com/E1i/mikoshi-construct/pull/1337) [`d1864d3`](https://github.com/E1i/mikoshi-construct/commit/d1864d363ca02ad3da5b6f1dd1af9c33ed0502c5) Thanks [@E1i](https://github.com/E1i)! - A composition record and the document its `doc` field names now follow a card whose touches reach a path one of that model's nodes names, so a card changing that code no longer stops on an owner question to widen its touches. The fence reads the models as they stand at the base, and every other guarded path still refuses to follow. A pull request carrying a composition record stays R1 for merge policy and review. `yaml` moves from a development dependency to a runtime dependency of the published package, because the factory now reads the composition models.

- [#1311](https://github.com/E1i/mikoshi-construct/pull/1311) [`0e89e00`](https://github.com/E1i/mikoshi-construct/commit/0e89e00773e66f8764eaa758f9197e69367f2071) Thanks [@E1i](https://github.com/E1i)! - An intake correction confirmed with `CONSTRUCT_WINDOW_SHARD` set now records `window under shard <id>` in `card.admitted` and prints the same label, instead of saying a person confirmed it. The `--confirm` token gate is unchanged, and the variable is not set for you: a run without it still records a person.

- [#1286](https://github.com/E1i/mikoshi-construct/pull/1286) [`17a5bfc`](https://github.com/E1i/mikoshi-construct/commit/17a5bfcb401dab75c043a35ecb196e17a303e932) Thanks [@E1i](https://github.com/E1i)! - `miko:exit` now accepts a window-core version change as a stop condition: when a session the `pnpm miko` loop started loaded an older version than `architecture/window-core.md` now carries, it ends with reason `core` given a fresh handoff, and the loop starts the next session on the new core, so the owner no longer has to type `/exit`. A session outside the loop is not stopped by it.

- [#1301](https://github.com/E1i/mikoshi-construct/pull/1301) [`45316f5`](https://github.com/E1i/mikoshi-construct/commit/45316f50906daaa3810e8f1e07e7b6d32c271aa4) Thanks [@E1i](https://github.com/E1i)! - Parallel card sessions now share a CPU budget. Vitest takes its worker limit from the number of live test pools, with a floor of one worker. The pre-push full suite and `pnpm lint` take turns with `pnpm run quality` in one queue, a session with a clean tree and no unpushed commit runs no pre-push check, and the board shows the machine load.

- [#1306](https://github.com/E1i/mikoshi-construct/pull/1306) [`c85e2d9`](https://github.com/E1i/mikoshi-construct/commit/c85e2d970226d56b3a68aeca2d5a0c2dd3b57b2e) Thanks [@E1i](https://github.com/E1i)! - `construct intake` now reads a `creates` entry ending in `/**` as covering every path under it, so a card that creates a new package no longer files its own witness as unclear or a touch under that package as missing.

- [#1312](https://github.com/E1i/mikoshi-construct/pull/1312) [`2e3741b`](https://github.com/E1i/mikoshi-construct/commit/2e3741b54b0e3682c8654eea496ea30b90dd40db) Thanks [@E1i](https://github.com/E1i)! - An owner decision bound to a card now reaches its answer session: the decisions in force that name the card go into the answer source and into the prompt as a block, and a session that stops on the same question after such a decision is denied as a repeat, with no new owner wait and no new stop, and the answer goes again.

- [#1274](https://github.com/E1i/mikoshi-construct/pull/1274) [`9aaacf2`](https://github.com/E1i/mikoshi-construct/commit/9aaacf231dbb70c243cd803389c2bdb78d63c517) Thanks [@E1i](https://github.com/E1i)! - The review node keeps its depth plan when a concurrent fetch of the shared clone moves `origin/main` under it: a fetch that fails with `cannot lock ref` is retried once before the depth is planned, and any other fetch failure still fails as before.

- [#1346](https://github.com/E1i/mikoshi-construct/pull/1346) [`b9e5eb5`](https://github.com/E1i/mikoshi-construct/commit/b9e5eb577a73188b041b1b8446e76c8fc082056f) Thanks [@E1i](https://github.com/E1i)! - `construct intake --admit` addresses a prose witness by its position, as it does a field witness: the wait for a witness downgrade prints `разрешить понижение свидетеля #N W2` instead of the witness sentence. One decision may name several witnesses: `разрешить понижение свидетелей #N W1 W2` allows those it names and leaves the card refused for the rest. A decision naming a prose witness by its text still lifts its wait.

- [#1347](https://github.com/E1i/mikoshi-construct/pull/1347) [`d987d32`](https://github.com/E1i/mikoshi-construct/commit/d987d32920d847b50e2449c6da2a61b7503825bd) Thanks [@E1i](https://github.com/E1i)! - A card with an open witness downgrade wait gets no answer round until the wait closes, and a question asked under that wait stops the card for the owner.

- [#1340](https://github.com/E1i/mikoshi-construct/pull/1340) [`a10d0ce`](https://github.com/E1i/mikoshi-construct/commit/a10d0ce279e3f3189f4ed968d319866e8ddb67ae) Thanks [@E1i](https://github.com/E1i)! - A restart of the bus onto new code no longer ends the card and answer rounds in flight. A worker holding such a lease finishes its round on the code it started with and exits, while a new worker on the new code takes new leases at once within the same slots.

- [#1338](https://github.com/E1i/mikoshi-construct/pull/1338) [`3b7009f`](https://github.com/E1i/mikoshi-construct/commit/3b7009f52b4b6d0840939a796425d8470fd3d79e) Thanks [@E1i](https://github.com/E1i)! - `pnpm bus:request drop --card <N> --reason <text>` drops a card the bus knows that has no admitted body and has not ended, so such a card no longer sits in review for ever raising a stall warning; a card with a body keeps the `pnpm intake --move` route.

- [#1348](https://github.com/E1i/mikoshi-construct/pull/1348) [`832ad1a`](https://github.com/E1i/mikoshi-construct/commit/832ad1afb1e937cbc329cadf6e87791fa88fb4da) Thanks [@E1i](https://github.com/E1i)! - A launch or answer session that reaches the context warn now writes a handoff and stops, and the bus continues the card in a fresh session from that handoff, whatever its `continue` field says, instead of pushing the unfinished work. Past `MAX_RESTARTS` the card stops with no push and says so; a launch report without a valid handoff stops the card the same way. The spend warn keeps its behaviour.

- [#1349](https://github.com/E1i/mikoshi-construct/pull/1349) [`0e8b0ad`](https://github.com/E1i/mikoshi-construct/commit/0e8b0ad16b9389adb2e95615a0987149069cfe43) Thanks [@E1i](https://github.com/E1i)! - A launch or answer session now reaches its context line at 150k, set by `cardContextLine` in `.claude/eddies.json` as an absolute value `warnRatio` does not apply to; with the key absent the line stays `contextLimit` × `warnRatio`. The coordinating window keeps its own line. The board's context reading divides by the real window of the session's model, from `modelWindows` in the same file, and shows no denominator for a model that file does not name.

- [#1329](https://github.com/E1i/mikoshi-construct/pull/1329) [`4de6098`](https://github.com/E1i/mikoshi-construct/commit/4de60987a616b907ccd39fb2aad1e00630ca5ba0) Thanks [@E1i](https://github.com/E1i)! - A user factory follows `gh auth switch` less. `construct-factory` records the GitHub account of the repository in the keep-alive as `CONSTRUCT_GH_ACCOUNT`: the gh account that started it, or the owner of the `origin` remote when that account cannot push there. Every gh call of a node and every card session the launch node starts runs with `GH_TOKEN` from `gh auth token --user <that account>`, and `doctor --factory` warns under `gh-account` when the active gh account is another one, without stopping the factory. A token gh cannot give for the recorded account fails the call and refuses the card, naming the account, rather than running as the active one. Ladder and answer sessions and the git pushes of the nodes still follow the active account. `construct-factory` now spawns `gh`, only as `api user` and `api repos/<slug>`, both read only.

- [#1327](https://github.com/E1i/mikoshi-construct/pull/1327) [`ede5415`](https://github.com/E1i/mikoshi-construct/commit/ede5415c75f1c8d777a6327f7ae16e75adbaf9ef) Thanks [@E1i](https://github.com/E1i)! - cli: A card number now comes from the bus of the factory it is admitted into, for `construct intake` and for the bus's re-cut at the review round limit alike. A factory no longer receives numbers from the shared `~/.construct/parking`, so a second factory's next card follows its own highest number. Cards already numbered are not renumbered.

- [#1324](https://github.com/E1i/mikoshi-construct/pull/1324) [`de15568`](https://github.com/E1i/mikoshi-construct/commit/de15568687c067774f19b9ffc4b98ec6d0af3da7) Thanks [@E1i](https://github.com/E1i)! - Intake's companion files and the touches fence's following files are now one table, and `src/materialize/factory-manifest.ts` follows a card whose touches reach a path the factory manifest lists. The first bus review no longer reports a file that follows the touches as outside them, so a card's own changeset or generated twin stops costing a review finding.

- [#1305](https://github.com/E1i/mikoshi-construct/pull/1305) [`4ab2977`](https://github.com/E1i/mikoshi-construct/commit/4ab297751f77fbb8c21a04ee427c76f1e284432a) Thanks [@E1i](https://github.com/E1i)! - Under a decisions shard `handoff:write` now accepts `STATUS: OWNER` at every boundary the bus keeps from the window's close of a stop: `version-pr`, `npm-stage`, `security-invariants`, `claude-config`, `owner-merges`, `workflows` and `dropped-witness`. A window can hand such a wait to the owner instead of staying on `CONTINUE`. `owner-merged-kind`, `missing-right` and `owner-question` are still refused under the shard.

- [#1281](https://github.com/E1i/mikoshi-construct/pull/1281) [`3fb3eb0`](https://github.com/E1i/mikoshi-construct/commit/3fb3eb0ca7bcfdbea5331f79a9a6966631c07ed3) Thanks [@E1i](https://github.com/E1i)! - Process heartbeats now keep only their latest value per process in a `heartbeats` table of the bus instead of appending a `process.heartbeat` event on every tick, so an idle bus no longer grows its event journal with them and the nodes' scans over events no longer read them. The supervisor's liveness reading, the loop's live-window check and the board's per-queue slot totals (`src/commands/board/bus.ts`, a reader outside the card's touches, widened here) read the table. `scripts/core/events.ts`, `scripts/core/node.ts` and `scripts/supervisor/liveness-sites.ts` needed no edit: the first keeps `process.heartbeat` as the row type, the second beats through `recordProcessHeartbeat`, the third reads no heartbeat. `node.equivalence` stays an event in the journal, a deliberate scope cut: the shadow window counts its ticks and one-sided keys from events, so its rows still grow the journal.

- [#1296](https://github.com/E1i/mikoshi-construct/pull/1296) [`d8d3132`](https://github.com/E1i/mikoshi-construct/commit/d8d3132345355c95c2530f70e7964c9f15ff2adf) Thanks [@E1i](https://github.com/E1i)! - `construct-intake --move` into a launch lane refuses while the bus projection holds an older card body than the latest `card.admitted`, instead of re-admitting that older body and silently reverting an amend. Run it again once the reducer has folded the admission. `--move --dry-run` prints the move and writes nothing: no event in the bus and no file moved.

- [#1277](https://github.com/E1i/mikoshi-construct/pull/1277) [`d983e75`](https://github.com/E1i/mikoshi-construct/commit/d983e752af5a48285e3bcd960a69a1a6b681bbd7) Thanks [@E1i](https://github.com/E1i)! - The browser lab takes `--proxy <url>`, or `CONSTRUCT_LAB_PROXY` from the environment when no flag is given, and sends its own browser through that proxy at every launch, `hands` included, so a site that blocks by IP can be reached through an exit elsewhere.

- [#1317](https://github.com/E1i/mikoshi-construct/pull/1317) [`de564ff`](https://github.com/E1i/mikoshi-construct/commit/de564ff4b14d9d02d7ce2e62316ad31e14afc616) Thanks [@E1i](https://github.com/E1i)! - The browser lab's `page` takes `--for <ms>`: it stays on the page that long after load and only then reads the title, the text and the screenshot, and every line of `console` carries its time in `at`, with the window in `listenedMs`. With `--route` the window defaults to 15 seconds, so a check a page repeats after load is reported beside the first one instead of the first one standing as the verdict; a `page` with no `--route` still reads at load. A `page --route` run now takes 15 seconds longer unless `--for` says otherwise.

- [#1321](https://github.com/E1i/mikoshi-construct/pull/1321) [`3910035`](https://github.com/E1i/mikoshi-construct/commit/3910035c80c00b8d1a8629b40e0a40db5d1a74a8) Thanks [@E1i](https://github.com/E1i)! - A ready card no longer waits behind a not-ready card of its lane when another lane is empty. When a chain of not-started cards holds a card that cannot start, the ready cards that no such card precedes and that overlap no running card or open pull request move to the empty lane as a chain of their own, and the not-ready cards stay; launch's overlap check holds the later card back while the one that moved runs. A not-ready card keeps its parent in the lane, a ready card whose touches overlap a ready card stays with it, and a lane the owner set with a move is not reflowed.

- [#1280](https://github.com/E1i/mikoshi-construct/pull/1280) [`b61f937`](https://github.com/E1i/mikoshi-construct/commit/b61f937b335ae8186c53e191a6b52300e28563f5) Thanks [@E1i](https://github.com/E1i)! - A merge task on a pull request that cannot merge now parks instead of spinning through lease → `policy.denied` → release every few seconds: on a dirty pull request it is denied once and waits for a new head, and under an open owner question it is denied once and is requeued when the question closes. The bus's `mikoshi` status check is written only when the step or state on a head changes, so a repeated lease no longer posts the same status again.

- [#1333](https://github.com/E1i/mikoshi-construct/pull/1333) [`7d642ab`](https://github.com/E1i/mikoshi-construct/commit/7d642abfa41920845b7c0fb399747271800d7796) Thanks [@E1i](https://github.com/E1i)! - The merge queue updates one green pull request at a time: a pull request the bus just updated keeps the turn until it merges, turns red, is parked or 30 minutes pass, and a pull request of documents no test reads merges without an update.

- [#1290](https://github.com/E1i/mikoshi-construct/pull/1290) [`977dbc5`](https://github.com/E1i/mikoshi-construct/commit/977dbc5fe70844a95b5cb4d9170a7af306557a82) Thanks [@E1i](https://github.com/E1i)! - An update task answered `not_behind` now ends as completed instead of failed: it no longer counts toward the failures that stop a card, writes no `card.stopped`, and the update node does not ask GitHub again for the same head. The `policy.denied` that records the answer stays.

- [#1335](https://github.com/E1i/mikoshi-construct/pull/1335) [`0789eea`](https://github.com/E1i/mikoshi-construct/commit/0789eea2b9d2d6305d7382031b96296c430c7181) Thanks [@E1i](https://github.com/E1i)! - `pnpm bus:request plan --op add` on a release that does not exist or is closed is refused with `release <id> is not open` and writes no `card.planned`. Before, it answered done and the reducer then dropped the event, so the card stayed in no release.

- [#1285](https://github.com/E1i/mikoshi-construct/pull/1285) [`d729d17`](https://github.com/E1i/mikoshi-construct/commit/d729d17dc01fc99e527f855e9ad125de8decdd97) Thanks [@E1i](https://github.com/E1i)! - The bus agent has one source: `pnpm bus:agent` renders `dev.mikoshi.bus.plist` from its template with the factory directory and the command that prints the GitHub token, taken from `--factory-dir` and `--token-source` or from `CONSTRUCT_FACTORY_DIR` and `CONSTRUCT_BUS_TOKEN_SOURCE`, and prints a diff against the installed file. Nothing is written without `--apply`, which replaces the file and reloads the agent; a missing value refuses. The agent no longer reads `CONSTRUCT_FACTORY_DIR` from `launchctl setenv`, and it does not start when the token source fails or prints nothing.

- [#1303](https://github.com/E1i/mikoshi-construct/pull/1303) [`a4a992a`](https://github.com/E1i/mikoshi-construct/commit/a4a992a9af1a56764e10ea37bc2b754e8aec166b) Thanks [@E1i](https://github.com/E1i)! - `pnpm bus:request pr.body --pr <N>` appends the code matrix count line from the card's shift report to the pull request description, so a merge denied for the missing line is queued again under the new description. It is refused with the reason named when the report is absent or holds no count line, or when the description already holds one.

- [#1279](https://github.com/E1i/mikoshi-construct/pull/1279) [`cea2ed0`](https://github.com/E1i/mikoshi-construct/commit/cea2ed00193039c5269d8e07bbee8f333115f586) Thanks [@E1i](https://github.com/E1i)! - A pull request opened without a card line in its description is no longer cut off from its card. The bus now records each pull request's head branch in `pr.observed` and `pr.closed`, and when a newly observed pull request names no card, it links it to the one card whose body declares that branch, so review, answer, CI and merge reach the card. A branch that matches no card, or the branches of two cards, leaves the pull request unlinked rather than guessed, and a card line in the description always wins over the branch.

- [#1332](https://github.com/E1i/mikoshi-construct/pull/1332) [`726960c`](https://github.com/E1i/mikoshi-construct/commit/726960c5e4a8dae48f4d1b351aa2d5f7a45f627b) Thanks [@E1i](https://github.com/E1i)! - A parked card's `priority` now takes `p1` and `p2` as well as `p0`, and the shift takes cards in the order p0, p1, p2, then cards with no priority.

- [#1309](https://github.com/E1i/mikoshi-construct/pull/1309) [`25385d4`](https://github.com/E1i/mikoshi-construct/commit/25385d4ce79651bc179a8e58eac128ab4ed3154e) Thanks [@E1i](https://github.com/E1i)! - A card whose session ends with no pull request and a plain question is no longer stopped as a fault. It waits on the question, and it starts again once the owner closes every question it asked. A session that ends with no pull request and no question is still a fault.

- [#1315](https://github.com/E1i/mikoshi-construct/pull/1315) [`9f35cf8`](https://github.com/E1i/mikoshi-construct/commit/9f35cf88c60fcc66f2107424f496599e64859014) Thanks [@E1i](https://github.com/E1i)! - A window's question becomes an owner wait by itself: `pnpm handoff:write` with `STATUS: OWNER` opens one from each `question:` line of the draft unless one with that text is open, and `owner.wait --need merge` is refused for a pull request the merge policy under the live shard leaves to the bus.

- [#1284](https://github.com/E1i/mikoshi-construct/pull/1284) [`26c734d`](https://github.com/E1i/mikoshi-construct/commit/26c734dc074c36b4c6ee062f81db3657da16071d) Thanks [@E1i](https://github.com/E1i)! - A test under `apps/<name>/tests` or `packages/<name>/tests` that imports a touched file now counts as covering it, so intake puts it in the card's runs and a card that changes it opens its pull request instead of stopping outside its touches.

- [#1343](https://github.com/E1i/mikoshi-construct/pull/1343) [`c15d14a`](https://github.com/E1i/mikoshi-construct/commit/c15d14a66d96b4106615a7544f769ea967b7332c) Thanks [@E1i](https://github.com/E1i)! - A card header can name its release with a line `release: <id>` beside `who` and `priority`: a bus-wired `--admit` or `--amend` puts the card in that release with no `--release` flag and no plan request. An id that names no open release, or a `--release` flag that names another one, is refused and nothing is admitted.

- [#1331](https://github.com/E1i/mikoshi-construct/pull/1331) [`b594c38`](https://github.com/E1i/mikoshi-construct/commit/b594c380ab940a3296aa961845129450ea99bc62) Thanks [@E1i](https://github.com/E1i)! - `pnpm bus:request` with `--help` or `-h` anywhere in its arguments prints the usage, exits 0 and leaves the bus untouched. Before, a `--help` after a kind wrote a real request, which the bus then answered.

- [#1302](https://github.com/E1i/mikoshi-construct/pull/1302) [`438c399`](https://github.com/E1i/mikoshi-construct/commit/438c3997755b22ed97c3ad9b01a5b04aadc85e4c) Thanks [@E1i](https://github.com/E1i)! - At the review round limit under an active decisions shard, the bus grants one extra round when the findings keep changing, and allows the merge when every open finding is a surviving mutation, parking those mutations as witnesses in a continuation card.

- [#1345](https://github.com/E1i/mikoshi-construct/pull/1345) [`d0db13c`](https://github.com/E1i/mikoshi-construct/commit/d0db13c6f44168e252b0f2db68b8f3ce0d1e9e38) Thanks [@E1i](https://github.com/E1i)! - intake: `construct intake` writes the tests that cover a card's touches as the `runs:` field, joined with the runs the draft declares, and no longer appends a `Runs:` line to the task; an admitted card with the old line stays valid. The intake skill's draft example shows `witnesses` and `runs` as fields, and says prose is explanation only.

- [#1275](https://github.com/E1i/mikoshi-construct/pull/1275) [`82ab00a`](https://github.com/E1i/mikoshi-construct/commit/82ab00a08a0cc2b1b5e82ee0acec6df1440cb5c3) Thanks [@E1i](https://github.com/E1i)! - The sandbox list in `scripts/ci/sandbox-failing.jsonl` again holds what the session sandbox refuses on main, so a card that touches a selector file is no longer stopped by the pre-push run on paths it does not own. The four suites that install the packed package are listed under a new refusal kind for the npm registry's 403, which the liveness trace now reads in whichever words the session's proxy uses, one run-root test moves to a new refusal kind for `mktemp` under `$TMPDIR`, and the two run-root entries that now pass are gone.

- [#1291](https://github.com/E1i/mikoshi-construct/pull/1291) [`171ffdc`](https://github.com/E1i/mikoshi-construct/commit/171ffdcef9fbe7cbccb8fbb5a403b4196d8a446a) Thanks [@E1i](https://github.com/E1i)! - A fresh `init` allows `WebFetch`, `WebSearch` and `mcp__context7` in `.claude/settings.json`, so the scan role can read documentation under `dontAsk` instead of being refused. A repository that already has `.claude/settings.json` does not get these rules: the merge there takes only hooks and sandbox.

- [#1299](https://github.com/E1i/mikoshi-construct/pull/1299) [`d8d32e3`](https://github.com/E1i/mikoshi-construct/commit/d8d32e30d63b03fc953745a7d1dfbcd73b7e6b31) Thanks [@E1i](https://github.com/E1i)! - The generated contract security test no longer assumes a bearer scheme: every operation under `/v1/admin` and `/v1/me` must name a scheme the contract's own `securitySchemes` defines, whatever its type, and an admin operation must name the `admin` scope where its scheme marks one.

- [#1310](https://github.com/E1i/mikoshi-construct/pull/1310) [`c697ce9`](https://github.com/E1i/mikoshi-construct/commit/c697ce9dd2d2cd77d2285ce8fcda7f4800985fe5) Thanks [@E1i](https://github.com/E1i)! - cli: `construct init` records how the repository brings its server up as `serve: { command, url, readyTimeoutMs }` in `construct.json`, from the preset's default: `pnpm dev` on port 3000 for `node-backend` and `monorepo`, on port 5173 for `node-frontend`, and nothing for `node-library`. A repeated `init` keeps the `serve` the repository declared, and a malformed one is dropped on read.

- [#1339](https://github.com/E1i/mikoshi-construct/pull/1339) [`02fbb81`](https://github.com/E1i/mikoshi-construct/commit/02fbb81837a426237ae3f10365fbf0572081cfbd) Thanks [@E1i](https://github.com/E1i)! - An intake correction a window confirms under an active shard is recorded and printed as `window under shard <id>` instead of a person; a person at a terminal stays `person`, and events already written stay as they are.

- [#1282](https://github.com/E1i/mikoshi-construct/pull/1282) [`44774fe`](https://github.com/E1i/mikoshi-construct/commit/44774fe0f18d97ad5764c51c1b025674bade52a3) Thanks [@E1i](https://github.com/E1i)! - The launch queue no longer runs cards one at a time just because each names the same shared registration file: files a repository lists under `sharedAppendFiles` in `construct.json` (a path, or a prefix ending in `/**`) do not block parallel launch or chain two cards into one lane when both cards name them. An overlap on any file outside that list, or a mask that covers a listed file, still blocks.

- [#1314](https://github.com/E1i/mikoshi-construct/pull/1314) [`6c05d77`](https://github.com/E1i/mikoshi-construct/commit/6c05d77a120d68a83340e8ac6c45f2b2f363ff3b) Thanks [@E1i](https://github.com/E1i)! - Every `question.owner` stop now has a lift on each route. `bus:request owner.wait.close --from answer` closes the wait on the owner's word from the owner channel and lifts the stop that wait was opened with, a stop on a reservation included, because the word is the owner's; another wait of the same card lifts nothing, and without `--from answer` a window close of a reserved stop stays refused. A card amend admitted after the stop lifts it when the amend's note names the stop id or that stop's wait id (`Q<N>`); any other later amend does not. The answer node's stop on a commit refused for changes outside touches now records the refused paths in `widen`, so an amend covering them lifts the stop with no owner wait to open or close, and an answer to a red CI on an open pull request is queued again; a refused owner path records none.

- [#1300](https://github.com/E1i/mikoshi-construct/pull/1300) [`5c82e92`](https://github.com/E1i/mikoshi-construct/commit/5c82e9293fa195d0d0bd44ef956cdaa703ae7bfa) Thanks [@E1i](https://github.com/E1i)! - `construct intake` and `intake --admit` refuse a touch shaped like a package name (`@types/express`), a host (`registry.npmjs.org`) or a route (`/v1/health`) and name the reason, so a card's touches hold only repository paths. A path of that shape that exists in the tree or is listed under `creates` is kept, except a route, which is never a repository path.

- [#1323](https://github.com/E1i/mikoshi-construct/pull/1323) [`737385d`](https://github.com/E1i/mikoshi-construct/commit/737385d48639bbabf519e4098ff945912ce8515f) Thanks [@E1i](https://github.com/E1i)! - The answer node now opens the missing pull request of a card whose session committed and ended without one. An answer that leaves a clean tree with commits ahead of `origin/main`, on a card with no pull request in the bus, runs the same `tree-pr` step the launch node runs and is recorded as `card.answered` with `published: true`, and the card goes to review on the new pull request. A `tree-pr` that opens none leaves the denial `left_nothing` as before; a tree with uncommitted changes and a card that has a pull request are unchanged.

- [#1308](https://github.com/E1i/mikoshi-construct/pull/1308) [`a1f6710`](https://github.com/E1i/mikoshi-construct/commit/a1f6710cbece6da454911c7fa809d2077b3d0022) Thanks [@E1i](https://github.com/E1i)! - factory: a pull request whose diff adds or widens a command outside the sandbox is the owner's under every shard and every decision, by the new authority rule `unsandboxed_command`, whatever file carries it: `excludedCommands`, `allowUnsandboxedCommands` other than `false`, `dangerouslyDisableSandbox`, an import of `child_process` or a bare spawn call, read from the pull request's patches. A file with added lines GitHub gives no patch for is denied as unread. Tests and `*.md` files are not read. It is a text match that closes these forms, not the whole class; `architecture/security-invariants.md` lists what it does not see.

- [#1342](https://github.com/E1i/mikoshi-construct/pull/1342) [`9d25935`](https://github.com/E1i/mikoshi-construct/commit/9d259354fefd594145de6aa948f1b7a9eb66fd5f) Thanks [@E1i](https://github.com/E1i)! - A pull request that holds the update turn and is green and clean now merges without waiting for the hold to expire. A lower pull request the merge queue sends for an update while another holds the turn waits until that hold ends, instead of being leased again every few seconds and keeping the holder out of the queue, which also spends fewer GitHub calls. Its update still comes as soon as the holder merges or loses the turn.

- [#1288](https://github.com/E1i/mikoshi-construct/pull/1288) [`a7b4dbd`](https://github.com/E1i/mikoshi-construct/commit/a7b4dbd7b74fa86b60c37b253b4a247daea72394) Thanks [@E1i](https://github.com/E1i)! - An owner decision scoped to a card now closes that card's open decision and command waits in the same write, and a card amended through `construct-intake` closes the decision waits opened before the amend. A merge wait stays open until its pull request merges.

- [#1293](https://github.com/E1i/mikoshi-construct/pull/1293) [`5a9782a`](https://github.com/E1i/mikoshi-construct/commit/5a9782aa40b48622a566ba66181b5aae215d1560) Thanks [@E1i](https://github.com/E1i)! - This repository's window has a `window-recipes` skill: one table of a card's dead ends, each row the situation, its sign in the bus, the command and who runs it.

- [#1326](https://github.com/E1i/mikoshi-construct/pull/1326) [`d499627`](https://github.com/E1i/mikoshi-construct/commit/d49962763a601fe05cdd6b81ceb011064ea75769) Thanks [@E1i](https://github.com/E1i)! - `construct init` writes a `window-recipes` skill into a generated repository: one table of a card's dead ends, each row the situation, its sign in the bus, the command that repository has and who runs it. A test asks every command in the table for its `--help`.

- [#1292](https://github.com/E1i/mikoshi-construct/pull/1292) [`c8d75c6`](https://github.com/E1i/mikoshi-construct/commit/c8d75c6e8975a5371171cb5390541b56c30d9ae5) Thanks [@E1i](https://github.com/E1i)! - `pnpm bus:request takeover --card <N> --reason <text>` lets the window take the tree of a card the bus has no route for: a `question.owner` stop with no lift, green witnesses with no open pull request, or no answer or launch task for 30 minutes on a card that needs one. It is refused with the reason named while the card has a live task or a running session. An accepted takeover records `card.held` and `card.takeover`, the answer node skips the card, and `release --card <N>` ends it and queues again the answer tasks the hold withdrew.

- [#1318](https://github.com/E1i/mikoshi-construct/pull/1318) [`e9dc0c6`](https://github.com/E1i/mikoshi-construct/commit/e9dc0c633bcd6d608f0376d8bfafdc244c808b2e) Thanks [@E1i](https://github.com/E1i)! - The card dialog on the board shows a table of a card's witnesses when it has fields, one row W1..Wn with its run, test, expected head/base with the last result on the current head and what it proves, and a line for its runs. `pnpm bus:witness-backfill` parses the `Witnesses:` and `Runs:` of existing cards into fields in one event, lists every line it could not parse by card, and changes no card text; a card it did not parse keeps its prose witnesses. The services grid on the board takes a 16rem column.

- [#1334](https://github.com/E1i/mikoshi-construct/pull/1334) [`94d9937`](https://github.com/E1i/mikoshi-construct/commit/94d9937a07bbbfd4913144900a56c71962fb0911) Thanks [@E1i](https://github.com/E1i)! - The CLI reference describes the witness and runs fields of a card: `runs`, and `witnesses` with `id`, `run`, `test`, `head`, `base` and `proves`, and that a decision allowing a downgrade names the witness as `#N W1`.

- [#1289](https://github.com/E1i/mikoshi-construct/pull/1289) [`5993ff9`](https://github.com/E1i/mikoshi-construct/commit/5993ff9c1bab2852dc27609e1a26b0b1d5483700) Thanks [@E1i](https://github.com/E1i)! - The witness node now witnesses two heads at once: its executor no longer blocks the event loop while a witness command runs, and the git fetch and worktree setup of its tasks take turns, so two tasks never run them together.

- [#1320](https://github.com/E1i/mikoshi-construct/pull/1320) [`91441d6`](https://github.com/E1i/mikoshi-construct/commit/91441d6628323fa66fb48a683081a9e0907a4f58) Thanks [@E1i](https://github.com/E1i)! - `construct-intake` no longer creates a bus. Run from a repository or worktree with no bus at the path it resolves, it refuses with exit `1`, creates nothing and assigns no number, and names what to run first: `construct-factory` or `construct attach`, or a bus named in `CONSTRUCT_BUS_DB`. Before, it opened an empty bus there and numbered the card against it. A bus named in `CONSTRUCT_BUS_DB` is still created.

## 0.45.2

### Patch Changes

- [#1254](https://github.com/E1i/mikoshi-construct/pull/1254) [`89aa4d1`](https://github.com/E1i/mikoshi-construct/commit/89aa4d152b7063dc57523bea3ed119057eb9f2d5) Thanks [@E1i](https://github.com/E1i)! - An answer session that leaves nothing — no new commit, no owner question, a clean tree — is now answered again instead of leaving the card standing silently, and the third empty answer in a row stops the card with an owner wait that names the cause.

- [#1272](https://github.com/E1i/mikoshi-construct/pull/1272) [`c470e34`](https://github.com/E1i/mikoshi-construct/commit/c470e34de9e962ac063db6f2a3f00cc9dfd13175) Thanks [@E1i](https://github.com/E1i)! - An answer round now gates only what it changed: the pre-push run takes `--round <head>` and selects tests and lints over the round's own diff from the head it started on, not the whole pull request, and `card.answered` records how long each step of the round took (lease, tree preparation, session start, first turn, gate, push).

- [#1255](https://github.com/E1i/mikoshi-construct/pull/1255) [`6bdd38f`](https://github.com/E1i/mikoshi-construct/commit/6bdd38f0e6d028697c874b89284f3ea5d438a400) Thanks [@E1i](https://github.com/E1i)! - `init` and `sync` write `architecture/decisions/window-allow-merge.md`, and the bus grants the window's allow-merge past the review round limit only while that record in its own repository reads `accepted`, no longer by an owner decision number of this repository.

- [#1269](https://github.com/E1i/mikoshi-construct/pull/1269) [`0332126`](https://github.com/E1i/mikoshi-construct/commit/033212635c074649ca312ede632755fe28784157) Thanks [@E1i](https://github.com/E1i)! - The eddies gauges on the board page no longer break apart in a narrow panel: each gauge is a three-column grid — the label, the bar taking the free space, the reading at its own width — so the bar keeps its length and the reading stays on the gauge's line.

- [#1237](https://github.com/E1i/mikoshi-construct/pull/1237) [`309ccc3`](https://github.com/E1i/mikoshi-construct/commit/309ccc3f88d7c91e2400856aed115556c61b2fd7) Thanks [@E1i](https://github.com/E1i)! - `construct board` now groups each card under the lane the bus launches it in, the latest `lane.assigned`, not the lane it was admitted or moved into, and drops a wait from the owner strip as soon as `owner.wait.closed` is recorded, without waiting for the reducer. An owner wait with need `decision` now closes when its card is merged, as every other wait of an ended card already did.

- [#1256](https://github.com/E1i/mikoshi-construct/pull/1256) [`636fe25`](https://github.com/E1i/mikoshi-construct/commit/636fe256006e8f44b2d6e6bc5253652ad572bac1) Thanks [@E1i](https://github.com/E1i)! - A corrupted bus index no longer crash-loops the bus nodes until the owner repairs `bus.db` by hand. When a node or the supervisor reports `SQLITE_CORRUPT`, the supervisor stops the nodes of its own bus by its process record and a stop flag, and never touches the nodes of another bus. It backs the bus up through the sqlite backup API into `backups/<time>/` with the `max(id)` and `count(*)` of the events. When the events table still reads whole and no `dedupe_key` repeats, it runs `REINDEX events`, `VACUUM` and `pragma integrity_check`, checks that every event of the backup is in place, runs `bus:reduce`, checks every projection watermark is at `max(id)`, and starts the nodes again. A `bus.healed` event records what was broken and what was done, and `construct board` shows it. When the events table itself is broken, or any step is not ok, the nodes stay stopped, the backup is kept, and the owner gets one question. The heal never runs `.recover`, because it can lose events. The supervisor also publishes `bus.snapshot.db` through the backup API on a timer and after each merge, for external tools to read instead of the live bus.

- [#1241](https://github.com/E1i/mikoshi-construct/pull/1241) [`a44c881`](https://github.com/E1i/mikoshi-construct/commit/a44c881d482eba34b8b392596b091eb9c431c611) Thanks [@E1i](https://github.com/E1i)! - A card's pull request in conflict with `main` now goes to the bus update node, which merges `main` into the card's tree. Where the conflicting paths lie outside the card's touches, the node takes `main`'s version, commits the merge and pushes, so the pull request runs CI again. Where a conflict lies inside the card's touches, the node aborts the merge and stops the card with `question.owner`. Before, no node took such a pull request, and only the owner could clear it. If the update node cannot merge, for example because the card's tree is gone or stands mid-merge, it records a `merge_refused` denial, and the answer node takes the conflict as before.

- [#1234](https://github.com/E1i/mikoshi-construct/pull/1234) [`58df0b7`](https://github.com/E1i/mikoshi-construct/commit/58df0b71934bdcf9e47e2c723d199e1be8fd5d89) Thanks [@E1i](https://github.com/E1i)! - `construct doctor --factory` checks two more items. `window-continue` is red until the last `STATUS:` line of the window handoff is `CONTINUE`, and its command names the handoff to rewrite. `card-permissions` is red while `.claude/settings.local.json` carries `permissions.allow`, `permissions.additionalDirectories`, `permissions.defaultMode` or a `sandbox` block, or cannot be read. Card sessions read that file, so those entries widen what a card session may do; keep them in `~/.claude/settings.json`, which card sessions do not read.

- [#1251](https://github.com/E1i/mikoshi-construct/pull/1251) [`289a7af`](https://github.com/E1i/mikoshi-construct/commit/289a7af2edb1a3d54a33e78dce88f208108af1f8) Thanks [@E1i](https://github.com/E1i)! - A merge of bus code to `main` no longer stops new cards from starting while the leases in flight drain. The supervisor now drains only the bus processes that still hold a lease, and the `leases.draining` record names the sha they run on. Every changed process that holds no lease, launch included, restarts on the new code at once and leases new tasks right away. A process is refused a new lease only while it runs code other than the sha the drain restarts onto. `construct board` shows each open drain: the node, the sha it drains, the sha the restart moves onto, and the deadline.

- [#1253](https://github.com/E1i/mikoshi-construct/pull/1253) [`c413c7c`](https://github.com/E1i/mikoshi-construct/commit/c413c7cb4b0aaec586be3f4650c275514d9f620a) Thanks [@E1i](https://github.com/E1i)! - The bus witness node no longer closes a card while someone is still working on it. Before, a card whose witnesses already passed on `main` was closed while its launch session still ran. The session then opened a pull request that the bus refused, so the pull request was never reviewed or merged. Now a green witness on `main` closes the card only when no session is running for it and no pull request of its own is open. A pull request of its own that merged, or that was closed without merging, does not keep the card open. While a session runs or its pull request is open, the green verdict is recorded and the card stays open.

- [#1232](https://github.com/E1i/mikoshi-construct/pull/1232) [`f9df51b`](https://github.com/E1i/mikoshi-construct/commit/f9df51b4597076645fc67f4bbcb5a5375748b244) Thanks [@E1i](https://github.com/E1i)! - `miko exit` now finds the Eddies context threshold when it runs from a shell that does not set `CLAUDE_PROJECT_DIR`: it reads `.claude/eddies.json` of the directory it runs in, not of the installed package. A window under the `pnpm miko` loop that is past the threshold, with a fresh handoff ending `STATUS: CONTINUE`, now exits and is restarted instead of being refused with "not at a stop condition".

- [#1270](https://github.com/E1i/mikoshi-construct/pull/1270) [`e33c2a6`](https://github.com/E1i/mikoshi-construct/commit/e33c2a6eea90d1fbb8b48419c02d02839be837b0) Thanks [@E1i](https://github.com/E1i)! - `intake` no longer chains the cards of one draft by their imports: a depends between two cards of a draft comes only from the draft. Where one card's file imports a file another card changes, the consumer's body carries an `import:` note naming that card instead of a `corrected: depends` line, and the card is not held for confirmation for it.

- [#1235](https://github.com/E1i/mikoshi-construct/pull/1235) [`7fc2e12`](https://github.com/E1i/mikoshi-construct/commit/7fc2e12521923bac46298087ac4c94ff6ffa9b15) Thanks [@E1i](https://github.com/E1i)! - `construct intake --draft` now accepts a `depends` or `blocks` on a card the bus holds, such as one in work or in review, just as `--admit` already did. Before, such a card was marked unclear as "neither a parked card, done nor merged" and parked for the window. A reference to a card that is neither parked nor held by the bus still stays unclear.

- [#1242](https://github.com/E1i/mikoshi-construct/pull/1242) [`c9e12e2`](https://github.com/E1i/mikoshi-construct/commit/c9e12e2e88dc8a25955f621b87f40d96cdbd14ae) Thanks [@E1i](https://github.com/E1i)! - `construct intake --dry-run` is now refused while a bus exists on the machine and this entry cannot reach it, for `--draft` and for `--admit`, with the same line the write prints. Before, the dry run went through without the bus's cards and could print a number the bus already holds. With no bus on the machine the dry run is unchanged.

- [#1252](https://github.com/E1i/mikoshi-construct/pull/1252) [`a54d3c0`](https://github.com/E1i/mikoshi-construct/commit/a54d3c0538434522a3b03d0a97eea5999ba52d05) Thanks [@E1i](https://github.com/E1i)! - `construct intake --admit` no longer holds a negated witness with the inverted exit, or an equivalent replacement under a standing owner decision in force, as a witness downgrade.

- [#1247](https://github.com/E1i/mikoshi-construct/pull/1247) [`f0d6af6`](https://github.com/E1i/mikoshi-construct/commit/f0d6af64954590754fb13f819234a405c8921f72) Thanks [@E1i](https://github.com/E1i)! - The bus answer node no longer takes a card the owner holds, and refuses an answer commit that changes a path outside the card's touches.

- [#1243](https://github.com/E1i/mikoshi-construct/pull/1243) [`d724753`](https://github.com/E1i/mikoshi-construct/commit/d7247539279a422656c757dd2cd613465dc301c3) Thanks [@E1i](https://github.com/E1i)! - `construct intake --admit` takes one owner word for several witness downgrades. The decision must be live and name the card in its card list, and its text must name the card right after the allowance. `разрешить понижение свидетеля <witness> у [#6](https://github.com/E1i/mikoshi-construct/issues/6), [#5](https://github.com/E1i/mikoshi-construct/issues/5) и [#4](https://github.com/E1i/mikoshi-construct/issues/4)` allows that witness on each card it lists. `разрешить понижение свидетелей у #N` allows every witness of each card it lists. A decision that only quotes a witness, or that allows one witness and mentions another, still holds the card.

- [#1230](https://github.com/E1i/mikoshi-construct/pull/1230) [`652c9f9`](https://github.com/E1i/mikoshi-construct/commit/652c9f92d33380dc1ecae341ceb7fa13bc159261) Thanks [@E1i](https://github.com/E1i)! - `construct intake` and the bus witness check now count a path under a card's `creates` as part of the tree a witness reads, and intake marks unclear a witness meant to be red on the base that names no path of the repository or of the card's `creates`.

- [#1268](https://github.com/E1i/mikoshi-construct/pull/1268) [`852148b`](https://github.com/E1i/mikoshi-construct/commit/852148bfa9b18ae62a3f007649e7c85691789644) Thanks [@E1i](https://github.com/E1i)! - The board reads a release as the cards whose release field names it: merged, in work, review and queue, the remainder of unmerged cards, and the gate as the release's exit criterion, open while the remainder holds a card and due once it is empty. Dropped cards of the release show as one dropped line instead of counting toward the total. `pnpm board --plan <release>` prints the release's plan from the bus, grouped by stage, so plan.md is no longer a second list kept by hand.

- [#1266](https://github.com/E1i/mikoshi-construct/pull/1266) [`eadd322`](https://github.com/E1i/mikoshi-construct/commit/eadd322d56dd51e76537bb00720323263afa7a8b) Thanks [@E1i](https://github.com/E1i)! - The bus keeps a card's release as a field of the card: `plan --op add` and `plan --op remove` move one card into or out of a release with one `card.planned` or `card.unplanned` event, `intake --release <id>` puts an admitted card into an open release, a release carries its gate, and `plan --op backfill` moves the cards a release's plan items linked onto the field in one event. `plan --op link` is gone, and no command writes a card into a plan item any more.

- [#1271](https://github.com/E1i/mikoshi-construct/pull/1271) [`850311e`](https://github.com/E1i/mikoshi-construct/commit/850311e38e15511a54473bf8918dd3ced3e86968) Thanks [@E1i](https://github.com/E1i)! - A card stopped with no pull request on an agent question no longer stays down for good when no window is running. The paths it asks to add to its touches keep only real files in its tree. Anything else, such as a package name, a host or a URL path, is dropped and named in the stop. When nothing is left to add, the card starts again once the owner closes its question. A stop that asks for a real path outside its touches still waits for an amend, and the amend starts it again.

- [#1248](https://github.com/E1i/mikoshi-construct/pull/1248) [`bd86eae`](https://github.com/E1i/mikoshi-construct/commit/bd86eae78fa099dd48569635bee7c0a5495d8224) Thanks [@E1i](https://github.com/E1i)! - A pull request at the review round limit can now go on with its fixes. The owner decision `continue-fixes PR #N at <head>` queues an answer task on that head, carrying the review's findings and the card's current body. The next push gets a review, and the pull request merges only after that review passes. A changes review on that push closes the rounds again, so the next step is a new decision. Before, the only answers to the round-limit question were allow-merge, a re-cut or closing the pull request, because the answer queue stayed closed whatever the owner said. The round-limit wait now names `continue-fixes` beside the other choices.

- [#1250](https://github.com/E1i/mikoshi-construct/pull/1250) [`fbff778`](https://github.com/E1i/mikoshi-construct/commit/fbff7780fe496eb662e1f7ff82db38aaab86f1e6) Thanks [@E1i](https://github.com/E1i)! - The `architecture/owner-merges.md` that `construct init` writes now puts the sandbox settings of the bus sessions (`scripts/ports/shift-settings.ts`, `scripts/ports/isolation.ts`) under `security-invariants`, so the owner merges a change to them under every shard. It also says that the owner merges a pull request that changes the table itself, whatever the table says. The bus enforces that last rule on its own, so a pull request is never judged by the row it replaces.

- [#1260](https://github.com/E1i/mikoshi-construct/pull/1260) [`1f94661`](https://github.com/E1i/mikoshi-construct/commit/1f946611ecbfb7cd19786fb7e2427c71e6a6279a) Thanks [@E1i](https://github.com/E1i)! - The bus now installs a card tree's dependencies outside the sandbox (`pnpm install --frozen-lockfile --prefer-offline --ignore-scripts`) before every card session and every answer session, as the reviewer already did before a review.

- [#1249](https://github.com/E1i/mikoshi-construct/pull/1249) [`7ad2cdd`](https://github.com/E1i/mikoshi-construct/commit/7ad2cdd48d08ba996ebaf04ee92126457fd4f77e) Thanks [@E1i](https://github.com/E1i)! - `construct-factory --mode ghost-protocol` issues a `merge+decisions` shard, so under the owner's word the window answers card questions as well as merging.

- [#1263](https://github.com/E1i/mikoshi-construct/pull/1263) [`133bc9a`](https://github.com/E1i/mikoshi-construct/commit/133bc9a12b344e7c1e22267348c962ab71748ca6) Thanks [@E1i](https://github.com/E1i)! - The intake companion module now also names the files that follow a card's touches without a question: a generated twin of a touched file (`contract/surface.json`, `architecture/add-population.md`, `architecture/self-hosting-drift.yaml`, the root copy of a touched template) and a changeset the card adds, never a `.claude`, owner-merges, security or R1 path; `construct intake` itself reads cards as before.

- [#1244](https://github.com/E1i/mikoshi-construct/pull/1244) [`414fcfd`](https://github.com/E1i/mikoshi-construct/commit/414fcfd217889c480f410428f0a9e3149e3c19ce) Thanks [@E1i](https://github.com/E1i)! - `pnpm miko:watch` no longer leaves the window blind after its parent dies. A watch whose parent process is gone (a `pnpm` killed by a Bash timeout) now exits and releases the `--once` cursor, and the cursor lock records its owner beside `miko-watch.db`: a next `--once` that finds the lock held by a watch whose owner is dead waits a few seconds for that watch to let go and takes the cursor over, instead of answering "another consumer already waits". A lock whose owner is alive is still refused at once, never waited for.

- [#1262](https://github.com/E1i/mikoshi-construct/pull/1262) [`54ecd73`](https://github.com/E1i/mikoshi-construct/commit/54ecd73bfeafff001598d46a7d5cdfdaa1996011) Thanks [@E1i](https://github.com/E1i)! - An owner question no longer ends the window's turn: a tab window whose handoff ends `STATUS: OWNER` cannot stop without a live `pnpm miko:watch`, so the question waits on the board while the window keeps settling every other card.

- [#1236](https://github.com/E1i/mikoshi-construct/pull/1236) [`ab8d33a`](https://github.com/E1i/mikoshi-construct/commit/ab8d33a591ad93651a25693d86fe86b6f23c84a6) Thanks [@E1i](https://github.com/E1i)! - `construct intake` no longer marks a vitest witness that names a test but no file as unable to be red on the base, and `intake --admit` counts the same wordings as intake for a witness that must be red on the base. The witness check that runs a card's witnesses on the base and on the head (P7) now reads the paths a witness names, the card's `creates` and the wording of a change witness through the same reader and predicate intake uses.

## 0.45.1

### Patch Changes

- [#1208](https://github.com/E1i/mikoshi-construct/pull/1208) [`8a3d48f`](https://github.com/E1i/mikoshi-construct/commit/8a3d48fb28691559398316a86705c84b1e0ac032) Thanks [@E1i](https://github.com/E1i)! - `construct attach` on a repository whose remote is not on GitHub now says plainly that the factory is unavailable there, and installs the window alone: without the harness, with no required check asked for, and with no factory place created beside it. A repository with no remote, or a remote that is a local path, attaches as before. `--harness none` attaches without a gate on purpose, and the refusal for a required check that cannot be resolved now names it as the other way forward. Gogs, Gitea and GitLab are not adapters yet.

- [#1210](https://github.com/E1i/mikoshi-construct/pull/1210) [`d3580a4`](https://github.com/E1i/mikoshi-construct/commit/d3580a4e1aec47bc96fbba9c09c8fe497262b926) Thanks [@E1i](https://github.com/E1i)! - `construct board` groups the backlog by the parking lane a card was admitted to or moved to with `intake --move`, not by the launch slot the bus gave it. The launch slot is kept apart as `slot-N` and is never named a lane, and empty `lane-1…N` headings are no longer printed. Every wait under "waits for you" now ends with a ready command and who runs it: the owner runs `gh pr merge` for a merge wait and `pnpm decisions:add` for a decision, and the window runs the `pnpm intake` and `pnpm bus:request` commands a wait names. Each open plan shows a text progress bar. When the bus holds live cards but no open plan, the board prints `plan not registered` with the command that registers one, and an empty flow names the command that admits a card. The bus also closes a wait that asked the window to amend a card as soon as that card is admitted again. On `board.html`, the BUS LIVE indicator reads the factory's liveness from the window heartbeat: a fresh heartbeat shows `bus live`, and none or a stale one shows `bus offline` in red. The header version is read when the page is rendered, so it is the version of the construct that runs the board. A service tile's ctx and spent readings wrap below the bar when the tile is narrow, instead of being cut off.

- [#1195](https://github.com/E1i/mikoshi-construct/pull/1195) [`65e5730`](https://github.com/E1i/mikoshi-construct/commit/65e5730b729927f64ba29919b3584e10f76e4085) Thanks [@E1i](https://github.com/E1i)! - `construct intake` and `/plan` set the cheap contour on every card, whatever its risk: the risk reading sets review depth and who merges, never the contour. A card stated as `ladder` stays on the ladder only when its text carries `ladder: owner <where the owner gave the word> — <the reason>`; without both, intake corrects it to cheap and says why.

- [#1217](https://github.com/E1i/mikoshi-construct/pull/1217) [`bed75e2`](https://github.com/E1i/mikoshi-construct/commit/bed75e29e80ba5fac405c21c06a02849310f3be8) Thanks [@E1i](https://github.com/E1i)! - `construct detach` no longer removes silently. Before anything goes it prints what it will take — each daemon run directory under `.construct/daemon`, the factory's directory beside the repository with its handoff, the handoff's archive and the owner decisions, each with its number of paths, and the total — and asks for confirmation. `--yes` prints the same list and removes without asking; without a terminal and without `--yes`, detach removes nothing and exits `1`.

- [#1201](https://github.com/E1i/mikoshi-construct/pull/1201) [`cc16475`](https://github.com/E1i/mikoshi-construct/commit/cc16475504b8813dc382c5990ba5a461a04cffff) Thanks [@E1i](https://github.com/E1i)! - `browser-lab.mjs hands --profile-from` no longer leaves a profile copy behind for good when its session never reaches `close`: the next hands run sweeps every other session's hands copy idle for six hours, and passes over one it cannot remove. `hands … -- close` writes to `console.json` only the console logs its own session made since its `open`, not those an earlier run left in the same evidence directory. A close that fails removes an earlier `console.json`, writes none, reports the failure and keeps the session for another close; a close with no record of its `open` refuses rather than guess which logs are its own.

- [#1214](https://github.com/E1i/mikoshi-construct/pull/1214) [`de137a7`](https://github.com/E1i/mikoshi-construct/commit/de137a7c4c4829bf26b840f24463039b5db3bf16) Thanks [@E1i](https://github.com/E1i)! - The prompt `daemon.workflow` gives each object's agent now says that `hands` runs with its working directory in that object's evidence directory, so a path passed to `hands`, a screenshot or a file to upload, resolves against the evidence directory and not the repository root.

- [#1200](https://github.com/E1i/mikoshi-construct/pull/1200) [`e604b60`](https://github.com/E1i/mikoshi-construct/commit/e604b60ce1c917d44b7189c8c29210775d23e99c) Thanks [@E1i](https://github.com/E1i)! - `npm pack` builds `dist` first, the bus names stray bus processes from another package, a witness refusal carries the command's last output lines, and a card's own changeset no longer forces a full pre-push run.

- [#1204](https://github.com/E1i/mikoshi-construct/pull/1204) [`2e05221`](https://github.com/E1i/mikoshi-construct/commit/2e052216d8f43ba8f5570bfbeb4ba7f3975146b8) Thanks [@E1i](https://github.com/E1i)! - `construct intake` refuses a draft in which two cards carry the same task text, gives every slice it cuts a goal line of its own, and makes a card that imports what another card of the draft changes depend on it. A witness can state its kind as a field, `{ "witness": …, "kind": "acceptance" | "invariant" }`, and the downgrade check reads that field before the phrase "red on main". A draft can name a `plan` whose file sits inside the repository and holds a slice table; every card then names its `item`, and a bus intake opens the plan, adds the items and links the cards. A refusal says how to add the missing table.

- [#1226](https://github.com/E1i/mikoshi-construct/pull/1226) [`8f547f8`](https://github.com/E1i/mikoshi-construct/commit/8f547f8402c3a5d9bfda0f06e1a48fd211ca5678) Thanks [@E1i](https://github.com/E1i)! - `construct intake` no longer slices by risk an XS card, nor a card whose critical side is only a row of `architecture/security-invariants.md` beside the code that changes it: it writes `whole:` with the reason itself and parks one card, with no confirmation to ask for. A `whole:` the draft states is kept as written.

- [#1215](https://github.com/E1i/mikoshi-construct/pull/1215) [`88e78e5`](https://github.com/E1i/mikoshi-construct/commit/88e78e5fa728f777ab62ba53420338cee526b935) Thanks [@E1i](https://github.com/E1i)! - `browser-lab.mjs --route <url-glob> <file>` now answers the matching requests of the extension service worker as well as those of the pages, and every command that opens the lab browser takes it, not only `page`: `sw-eval "fetch(…)" --route …` gets the file back. `hands` refuses `--route`, since its browser is opened by `@playwright/cli`. The lab opens its browser with `serviceWorkers: 'allow'` and without `PLAYWRIGHT_DISABLE_SERVICE_WORKER_NETWORK`, the two switches that would keep service worker requests off the routes.

- [#1216](https://github.com/E1i/mikoshi-construct/pull/1216) [`93a4cfd`](https://github.com/E1i/mikoshi-construct/commit/93a4cfdf89e0512fb20301129bef38bd5b219308) Thanks [@E1i](https://github.com/E1i)! - The bus no longer keeps a card waiting in a lane once every card it was queued behind has merged or been dropped. A card that has not started yet then gets a lane of its own. It goes to a busy lane only when it shares touches with a card already running there, or depends on a card that is still live. Queued cards that wait behind it never pull it back. A card moved with `intake --move` now launches from the lane it was moved to, including a parking lane numbered above the lane count.

- [#1202](https://github.com/E1i/mikoshi-construct/pull/1202) [`355d96e`](https://github.com/E1i/mikoshi-construct/commit/355d96e8ab537c763654347ec6a1980d90dbe1ab) Thanks [@E1i](https://github.com/E1i)! - `construct-factory --mode ghost-protocol` on the owner's word is the only word the factory needs: every worker it switches on runs live, merge, update, close and restart included, and the switch writes the owner decisions `allow-live merge` and `allow-live update` for the shard's term into the bus's decisions file, creating the file on a fresh factory. A closed card no longer holds a lane while close waits in shadow, and a ready pull request no longer waits for a second `construct say allow-live`. The return to window leaves no switched-off worker live, so a worker switched on later in window starts in shadow. While the owner's ghost-protocol shard is active, the merge node no longer opens an owner wait asking for `allow-live merge`; once the shard is revoked or expired it asks again.

- [#1220](https://github.com/E1i/mikoshi-construct/pull/1220) [`6807d9a`](https://github.com/E1i/mikoshi-construct/commit/6807d9ac945d009cf90c28a7151d78afdc620cec) Thanks [@E1i](https://github.com/E1i)! - The bus no longer launches a card behind a card whose pull request is still open. A card with an open pull request keeps its lane and its touches until that pull request is merged or closed, even while it stands stopped on a question or queued again after an amend.

- [#1203](https://github.com/E1i/mikoshi-construct/pull/1203) [`9e03db7`](https://github.com/E1i/mikoshi-construct/commit/9e03db74c95daacdbb33a40409a3a4957b1f7a12) Thanks [@E1i](https://github.com/E1i)! - `init` now writes the files the factory reads: the `brief`, `review` and `scan` agents (the brief agent names the repository's bus handoff and the `/implement` line the approval needs), the `probe` skill, the `/status` and `/attached-discover` commands, a default `architecture/owner-merges.md` with the column «merges under a shard», and a «Who commits» section in `CLAUDE.md`. `init` in a git repository and `attach` create `owner-decisions.md` beside the repository's bus when it is not there, so `decisions:add` no longer refuses on a first decision.

- [#1207](https://github.com/E1i/mikoshi-construct/pull/1207) [`58b0156`](https://github.com/E1i/mikoshi-construct/commit/58b015600d68e4e2cdb02832719a748eb85b2083) Thanks [@E1i](https://github.com/E1i)! - `init` pins `packageManager` to the pnpm on the path only when it is not older than the pnpm mikoshi itself pins (12.4.2); an older or missing pnpm pins 12.4.2. The monorepo preset's catalog no longer carries `@types/express`, `express`, `express-openapi-validator` and `light-my-request` when the sample app is not written, so its lint passes on a repository with no consumer of them. The `.gitignore` `init` writes ignores `.pnpm-store/`.

- [#1218](https://github.com/E1i/mikoshi-construct/pull/1218) [`245390b`](https://github.com/E1i/mikoshi-construct/commit/245390b57c82469dd2dc8ebedbd683d0d00976b9) Thanks [@E1i](https://github.com/E1i)! - The files the mikoshi factory reads in a repository — the `brief`, `review` and `scan` agents, the `probe` skill, `.claude/eddies.json`, `.claude/settings.json`, `architecture/owner-merges.md` and the hook scripts under `scripts/construct/` — are now one list in code, and a test fails when the factory names a file `init` does not carry. `construct sync --apply` brings a repository initialised before them up to date, and now also appends the factory hooks to a `.claude/settings.json` that lacks them, keeping every entry and key already there. `construct doctor` goes red when the construct carried some of them and one is missing, and says to run `construct sync --apply`; a repository whose record holds none of them is not read as run by the factory.

- [#1206](https://github.com/E1i/mikoshi-construct/pull/1206) [`794083c`](https://github.com/E1i/mikoshi-construct/commit/794083c1b94d76e384e0f12401dae0a5fea02cf9) Thanks [@E1i](https://github.com/E1i)! - `init` now writes the budget layer the factory runs on: `.claude/eddies.json` with the session, agent and run limits, and the `eddies` guard and prompt hooks that measure spend against them. It also writes a window heartbeat: `scripts/construct/window-heartbeat.mjs` runs on every tool use and records a `window.heartbeat` carrying the window's context and spend into the repository's bus. The `.claude/settings.json` it writes lets the window edit and write files in its own repository, and asks before an edit of `.claude/settings*.json` or `.claude/eddies.json`. When `init` merges into an existing `.claude/settings.json`, it now adds the browser-lab sandbox exclusion as well as the hooks. `attach` adds a `heartbeat` hook to the self-contained window hooks, which writes the same `window.heartbeat` without the gauges. A bus that is absent, or has no events table yet, is left as the hook found it.

- [#1228](https://github.com/E1i/mikoshi-construct/pull/1228) [`1f2930b`](https://github.com/E1i/mikoshi-construct/commit/1f2930b9751520cd5a22f6240673b1d0dc410664) Thanks [@E1i](https://github.com/E1i)! - A bus-wired `intake --move` into a parking directory now takes the card off the queue: a move into anything other than a launch lane (`lane-*`, `night-*`, or a dated lane with a one-letter suffix such as `2026-10-30-a`) writes `card.dropped`. It used to write `card.moved` and a fresh `card.admitted` instead, so the bus could launch the card and the board showed it as planned. A dated directory with a word suffix, such as `2026-10-30-folded`, counts as parking.

- [#1196](https://github.com/E1i/mikoshi-construct/pull/1196) [`0e08cc1`](https://github.com/E1i/mikoshi-construct/commit/0e08cc1b31df0ae81e7165baf87d6b84731fc463) Thanks [@E1i](https://github.com/E1i)! - A probe closed by its report is a satisfied dependency for the launch node and for `pnpm task:start` alike: both read one predicate, from the probe's `card.verified` on. A card whose goal is already on `main` closes without a pull request once its witnesses pass on `main`.

- [#1193](https://github.com/E1i/mikoshi-construct/pull/1193) [`5d62689`](https://github.com/E1i/mikoshi-construct/commit/5d6268988e058b50d9d9f8cc8098ae0b05ff1c4a) Thanks [@E1i](https://github.com/E1i)! - Intake no longer reads a card that touches only `src/commands/init.ts` as risk R1: what `init` writes goes into the repository it creates, not into someone else's. What `attach`, `sync` or `detach` write into another repository stays R1, including every template group and the `src/materialize` strategies they share with `init`.

- [#1209](https://github.com/E1i/mikoshi-construct/pull/1209) [`5555258`](https://github.com/E1i/mikoshi-construct/commit/5555258fc6c7c5f8eaeeae9e8c2de7bc2bd3ed37) Thanks [@E1i](https://github.com/E1i)! - `construct intake` counts a test that runs ESLint (it constructs `new ESLint(…)` or calls `calculateConfigForFile`) as covering a card that touches the root `eslint.config.*`, so that test goes into the card's runs instead of being missed.

- [#1224](https://github.com/E1i/mikoshi-construct/pull/1224) [`c3ed507`](https://github.com/E1i/mikoshi-construct/commit/c3ed5072939fe55a21888649500ef5ccb1c9b7e1) Thanks [@E1i](https://github.com/E1i)! - Bus card sessions (launch and answer) may bind local ports on localhost, so an attached repository whose gate runs tests that listen on a port passes its gate inside the session sandbox. Outbound network is unchanged, and the session's isolation reads `partial` with `sandbox.network.allowLocalBinding` named.

- [#1222](https://github.com/E1i/mikoshi-construct/pull/1222) [`a91bedb`](https://github.com/E1i/mikoshi-construct/commit/a91bedb116f74c20eda335d25a51e9e98b07baf7) Thanks [@E1i](https://github.com/E1i)! - `construct doctor --factory` says, before the factory starts, whether it will go: for each item it needs — the files it reads, the eddies and heartbeat hooks in `.claude/settings.json`, pnpm pinned at or above the mikoshi floor, `.pnpm-store/` ignored, a fresh window heartbeat on the bus, and `allow-live merge` and `allow-live update` in force — it prints goes or does not go, and under each red item the command that turns it green. It exits `1` while any item is red; `--json` prints the same checklist.

- [#1227](https://github.com/E1i/mikoshi-construct/pull/1227) [`3545e5d`](https://github.com/E1i/mikoshi-construct/commit/3545e5d316fa419ad0f9a67f62a144707c08525f) Thanks [@E1i](https://github.com/E1i)! - Bus card sessions (launch and answer) may listen on the tsx IPC pipe under `/tmp/claude-<uid>/tsx-<uid>`, so an attached repository whose gate runs the tsx CLI passes its gate inside the session sandbox. No other unix socket is allowed and outbound network is unchanged; the session's isolation reads `partial` with `sandbox.network.allowUnixSockets` named.

- [#1197](https://github.com/E1i/mikoshi-construct/pull/1197) [`e0a7837`](https://github.com/E1i/mikoshi-construct/commit/e0a78372b3d5a69c369705f506205aeecd475021) Thanks [@E1i](https://github.com/E1i)! - `pnpm miko:exit` at `STATUS: DONE` no longer ends a window whose owner has not written in it yet: the window waits for the owner's first message and takes its task. A subagent the window stopped with `TaskStop` no longer counts as running, so the exit is not refused for it. A window's heartbeat carries its repository, and a second window in the same repository names the first before it writes its own beat. The card-tree port cuts a tree for a branch that has no card, by the same path it cuts card trees.

## 0.45.0

### Minor Changes

- [#1185](https://github.com/E1i/mikoshi-construct/pull/1185) [`d919925`](https://github.com/E1i/mikoshi-construct/commit/d919925df553e9c035ff9d59bc97681674c36238) Thanks [@E1i](https://github.com/E1i)! - cli: attach and init let the browser organ start inside the Claude Code sandbox by excluding only `node scripts/construct/browser-lab.mjs *`; detach removes what attach added

- [#1184](https://github.com/E1i/mikoshi-construct/pull/1184) [`a5e9cce`](https://github.com/E1i/mikoshi-construct/commit/a5e9cce87aeb394c42ea7eee1c91fe0e5fc48a57) Thanks [@E1i](https://github.com/E1i)! - scripts: an adapter connects to the browser daemon through one file, `.construct/daemon/<name>/adapter.json`, with five fields — `extension` (a directory, optionally a build command), `prepare`, `objects`, `mechanic` and `success` — whose single source of truth is `scripts/construct/daemon-adapter.schema.json`; `node scripts/construct/daemon.mjs check <adapter>` validates an adapter against it and refuses one whose code imports `mikoshi-construct`.

- [#1189](https://github.com/E1i/mikoshi-construct/pull/1189) [`1e50b9c`](https://github.com/E1i/mikoshi-construct/commit/1e50b9ccc324011879ea54362247135d466b17f2) Thanks [@E1i](https://github.com/E1i)! - attach: carries `scripts/construct/daemon.workflow`, `scripts/construct/daemon-run.mjs` and the `daemon` skill, which run an adapter's objects in a real browser lab — a fresh agent per object, at most two at once unless `limit` says otherwise, each on a `--profile-from` copy of the base profile — and leave `.construct/daemon/<run>/<object>/evidence.json` per object; an object whose prepare fails is recorded unobserved and starts no agent. `detach` removes a `.construct/daemon` attach did not find and leaves one that was there; `cost --json` gains a `daemon` key, present when `.construct/daemon` holds evidence, listing each object's run, object, verdict, agent label and the tokens of that agent's transcript (`null` when no transcript carries the label); the text report does not print it.

- [#1186](https://github.com/E1i/mikoshi-construct/pull/1186) [`6440f8d`](https://github.com/E1i/mikoshi-construct/commit/6440f8db27efff8c32b0ff7d44a7a660cd9a0cb6) Thanks [@E1i](https://github.com/E1i)! - The browser lab collects the console of the page and of the content-script world, routes page responses, takes screenshots, runs on a copy of a base profile and hands the browser to a pinned `@playwright/cli`; CI runs its real-browser tests and fails when any is skipped.

### Patch Changes

- [#1190](https://github.com/E1i/mikoshi-construct/pull/1190) [`1833af0`](https://github.com/E1i/mikoshi-construct/commit/1833af0cbe4a8d02b4203c2d31c5b9c329564be1) Thanks [@E1i](https://github.com/E1i)! - cli: when attach refuses a collision where some paths are not recognised, the next step now reads `Move the paths marked not recognised yourself, then run: cd … && rm -- … && npx mikoshi-construct attach …`, a command a shell runs as pasted, instead of a line whose apostrophe left a quote unterminated

- [#1191](https://github.com/E1i/mikoshi-construct/pull/1191) [`48e3c14`](https://github.com/E1i/mikoshi-construct/commit/48e3c1453a39d640e9d69755e7a135f45c73e01f) Thanks [@E1i](https://github.com/E1i)! - cli: the daemon core is now proven in CI by a fixture adapter run through `daemon.workflow` in a real browser — a prepare that substitutes a config file in the lab copy reads `holds`, one that leaves it as shipped reads `false`

- [#1192](https://github.com/E1i/mikoshi-construct/pull/1192) [`8a6d48c`](https://github.com/E1i/mikoshi-construct/commit/8a6d48ca39105e46d6af1b47574c7fad4379e9ce) Thanks [@E1i](https://github.com/E1i)! - The browser lab's `hands` takes `--profile-from` and copies the base profile once per session, runs each object in its own session with the extension config whatever the position of `-s`, works under `--evidence <dir>` so no `.playwright-cli/` lands in the repository root, and on `close` writes the full console stream of its session to `console.json`.

## 0.44.3

### Patch Changes

- [#1183](https://github.com/E1i/mikoshi-construct/pull/1183) [`3f4f9b9`](https://github.com/E1i/mikoshi-construct/commit/3f4f9b9103e2914871eebfe785dfe3370ef695b9) Thanks [@E1i](https://github.com/E1i)! - attach: the window hooks deny a Write, Edit or MultiEdit into the repository's handoff directory and say to write the handoff with `miko handoff write <name> <draft>`.

- [#1181](https://github.com/E1i/mikoshi-construct/pull/1181) [`eb9c5fb`](https://github.com/E1i/mikoshi-construct/commit/eb9c5fbdaf829e9dd3266468634337b89277579f) Thanks [@E1i](https://github.com/E1i)! - cli: the attached window gets `.construct/window-rules.md` as context at every session start, not only after a compaction, and `attach` no longer writes the `Write` rule for the Engram directory, which Claude Code does not apply; `Read` and `Edit` stay.

- [#1180](https://github.com/E1i/mikoshi-construct/pull/1180) [`c93d4a0`](https://github.com/E1i/mikoshi-construct/commit/c93d4a0b1bf0229219ac720058868e8c94891e8c) Thanks [@E1i](https://github.com/E1i)! - window: the handoff check reads `decisions: none` as no decisions file, and `handoff write` accepts `next task: none` with `STATUS: DONE`.

- [#1179](https://github.com/E1i/mikoshi-construct/pull/1179) [`d264f2f`](https://github.com/E1i/mikoshi-construct/commit/d264f2ff087734f49226d4a4a5560f87780f3c8e) Thanks [@E1i](https://github.com/E1i)! - miko: `miko --help` lists the window commands, `handoff write` and `handoff check` among them, one line each, before the product CLI help.

- [#1177](https://github.com/E1i/mikoshi-construct/pull/1177) [`1ddbb4b`](https://github.com/E1i/mikoshi-construct/commit/1ddbb4b1658189447adc100828f4802c26b461fe) Thanks [@E1i](https://github.com/E1i)! - cli: the rerun line `attach` prints after a collision refusal carries the `--required-check` the run was given, so the rerun no longer exits 2 in a repository with no CI job running the harness.

- [#1182](https://github.com/E1i/mikoshi-construct/pull/1182) [`9b99e0e`](https://github.com/E1i/mikoshi-construct/commit/9b99e0e3db2a47572725cd58a4ecaec3f9884746) Thanks [@E1i](https://github.com/E1i)! - window: `miko exit` refuses, naming them, while a subagent the window started is still running or a worktree holds uncommitted changes.

## 0.44.2

### Patch Changes

- [#1173](https://github.com/E1i/mikoshi-construct/pull/1173) [`54c6d83`](https://github.com/E1i/mikoshi-construct/commit/54c6d831abff93db32694b0de41819e2667f1e7c) Thanks [@E1i](https://github.com/E1i)! - `construct attach` adds the Read, Edit and Write allow rules for the repository's own Engram directory to `.claude/settings.local.json`, and `construct detach` removes exactly those.

- [#1174](https://github.com/E1i/mikoshi-construct/pull/1174) [`0d5ea75`](https://github.com/E1i/mikoshi-construct/commit/0d5ea75e7738861441c4ac43602c1f271c22802f) Thanks [@E1i](https://github.com/E1i)! - cli: `attach --harness <cmd>` without `--required-check` takes the CI job whose step runs that command, and refuses with exit 2 when no such job is found.

- [#1175](https://github.com/E1i/mikoshi-construct/pull/1175) [`5fbf366`](https://github.com/E1i/mikoshi-construct/commit/5fbf366d11f1b4e8172d87116b7f3e758c4bc4ae) Thanks [@E1i](https://github.com/E1i)! - The intake skill and the window architecture say the draft is always taken from the bus with `pnpm intake --export '#N'`, never from a parking file.

## 0.44.1

### Patch Changes

- [#1168](https://github.com/E1i/mikoshi-construct/pull/1168) [`4de7138`](https://github.com/E1i/mikoshi-construct/commit/4de7138688deff4e15ac0b8ad2aaed23bad5f5ff) Thanks [@E1i](https://github.com/E1i)! - `attach` now carries `/construct-atlas` and `/attached-discover` as hidden carriers; in an attached repository the interpretation goes only into the Engram under `~/.construct/engram/`, and `detach` removes both carriers.

- [#1169](https://github.com/E1i/mikoshi-construct/pull/1169) [`da911e8`](https://github.com/E1i/mikoshi-construct/commit/da911e846c551d4f1a776a3d51be0ba9dc0b9c91) Thanks [@E1i](https://github.com/E1i)! - cli: attach carries a generic window rules document beside the window hooks and records `push: none`, under which the bus neither commits, pushes nor opens a pull request in that repository.

- [#1166](https://github.com/E1i/mikoshi-construct/pull/1166) [`4b60286`](https://github.com/E1i/mikoshi-construct/commit/4b60286b275795d5369ce69fb5458e092cf55610) Thanks [@E1i](https://github.com/E1i)! - attach records the CI job its harness candidate came from in attach.json, and the bus reads that job as the required check; where the job's check name is not in the workflow (a matrix, an expression in its name, a reusable workflow) attach refuses until `--required-check <name>` names it

- [#1171](https://github.com/E1i/mikoshi-construct/pull/1171) [`430a20d`](https://github.com/E1i/mikoshi-construct/commit/430a20d0a50859cd35513146f9100e67bab8f0e6) Thanks [@E1i](https://github.com/E1i)! - factory: `miko handoff write` and `miko handoff check` resolve a relative handoff name against the repository's handoff directory — `~/.construct/<owner>--<repo>/handoff` in a repository other than mikoshi-construct, `~/.construct/handoff` in a mikoshi-construct checkout, `CONSTRUCT_HANDOFF_DIR` when it is set — and the first handoff in a new repository is created with its directory. Before, `miko handoff write miko.md <draft>` from the root of a fresh repository resolved `miko.md` against the working directory and refused it as not this session's handoff, so the window in a new repository could not write its first handoff.

- [#1167](https://github.com/E1i/mikoshi-construct/pull/1167) [`1aa2295`](https://github.com/E1i/mikoshi-construct/commit/1aa2295d6934e4bbfd1370b7071ed4e890f44fad) Thanks [@E1i](https://github.com/E1i)! - factory: a merge task's key now carries the sha of the pull request body, so a task withdrawn on the body (`decision_unread`, `no_matrix_count_line`) is queued again under a new key once the body is edited, and the `board.alarm` raised for the withdrawal names that task key.

- [#1164](https://github.com/E1i/mikoshi-construct/pull/1164) [`5998af3`](https://github.com/E1i/mikoshi-construct/commit/5998af31dbe4a62b85e8165d782b1e1e01170e14) Thanks [@E1i](https://github.com/E1i)! - factory: the `miko` bin runs the window of the repository it is started in. `miko` with no arguments starts the window loop; `miko watch`, `miko handoff write`, `miko handoff check`, `miko request <kind>` and `miko exit` run the window's commands from the package; every other `miko <command>` is the CLI as before. In a repository other than mikoshi-construct, the handoff lives in `~/.construct/<owner>--<repo>/handoff`, the bus is that repository's own with no fall back to the machine-wide `~/.construct/bus.db`, and the loop's continue prompt names that handoff and the `miko …` commands instead of `pnpm` scripts. Before, `miko` with no arguments printed the CLI usage, and the window could only run inside a mikoshi-construct checkout.

- [#1165](https://github.com/E1i/mikoshi-construct/pull/1165) [`a91845e`](https://github.com/E1i/mikoshi-construct/commit/a91845e9288e6b6f0325b4e1caa69502d7a97c5a) Thanks [@E1i](https://github.com/E1i)! - factory: a red `witness.recorded` now keeps the names of the failed tests and the first lines of their errors, cut at a limit, after the refusal line. Before, a red witness kept only the last line of the output, so which test failed was lost.

## 0.44.0

### Minor Changes

- [#906](https://github.com/E1i/mikoshi-construct/pull/906) [`83c4d2d`](https://github.com/E1i/mikoshi-construct/commit/83c4d2d35325570d43173cab3f1b1940939553b7) Thanks [@E1i](https://github.com/E1i)! - templates: the acceptance build in `scripts/construct/check-acceptance.mjs` now refuses a brief whose Acceptance or Invariants items were not split where the author meant. An item that holds more than one `— witness:` marker is refused, because the build splits items only on `;` and such an item would be checked by its last witness alone. An item that begins with a command continuing the witness before it is refused too, because a `;` between two witness commands cut it off its own item. Each refusal names the item and says how to write it: end each item with `;`, and give each witness command its own item. Before this, such a brief built and its ladder ran on fewer items than the brief listed

- [#945](https://github.com/E1i/mikoshi-construct/pull/945) [`a989b0b`](https://github.com/E1i/mikoshi-construct/commit/a989b0b8b209618f4a9cac0256f7630a0fa21366) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake --admit <parking>/<id>.md`, when the bus is wired and the file is not in the parking, reads the card's body from the bus (the text its last admission recorded). It writes no file back into the parking.

- [#726](https://github.com/E1i/mikoshi-construct/pull/726) [`9796252`](https://github.com/E1i/mikoshi-construct/commit/9796252ca2b12e70b77ea015cf3ddeabe9961532) Thanks [@E1i](https://github.com/E1i)! - cli: `construct atlas` draws a map you can click: the contours your repository declares at the top, at most 30 nodes at first sight, a click unfolding a contour into components and a file into its relations with path:line, arrows counting the relations under them and marking those that bypass a declared entry; templates: discovery names the components of each contour in the Engram's `interpretation` layer, and the Engram is `modelVersion` 6

- [#749](https://github.com/E1i/mikoshi-construct/pull/749) [`9eb0012`](https://github.com/E1i/mikoshi-construct/commit/9eb0012af38d6b2e13757f47d2a7c445ff5a9c2c) Thanks [@E1i](https://github.com/E1i)! - cli: `construct atlas` shows the entry points of a repository — its `package.json` scripts, workflow steps and Claude Code hooks — each linked to the files its command names, and candidate file channels — a module that calls a `node:fs` write and a module that calls a `node:fs` read, joined because both name the same file name, not traced to the call — with `path:line` on both sides; the Engram records them as `runs`, `writes` and `reads` relations beside `imports` and `calls`

- [#1067](https://github.com/E1i/mikoshi-construct/pull/1067) [`8bcd951`](https://github.com/E1i/mikoshi-construct/commit/8bcd951ed18be7969c12ececa3760a4906aaa5c5) Thanks [@E1i](https://github.com/E1i)! - `construct atlas`: the map and the docs pages have a new look. Each page now opens with a top bar (the MIKOSHI atlas · engine mark, the Map / Docs switch and a ◐ theme button) and a header naming the repository, with counts of contours, parts, files, read and unread files, entry points and relations, and a bar showing the share of files read. The map sits in a Map panel with search, edge filters and sorting, a canvas and an inspector that shows a hint until something is selected, followed by a Legend panel and a status line. The docs page uses the same style. The pages are dark by default and light when the system prefers light; the ◐ theme button switches between the two and remembers the choice. Both pages still fetch nothing: the fonts are system fonts, and the theme switch runs inside the one script whose hash the page's Content-Security-Policy names. The map page no longer draws the stage columns or their second legend; the stages are read on the docs page.

- [#920](https://github.com/E1i/mikoshi-construct/pull/920) [`fe99ce0`](https://github.com/E1i/mikoshi-construct/commit/fe99ce00ba53f06a511204c8e461d15a836d258b) Thanks [@E1i](https://github.com/E1i)! - cli: the `construct atlas` map reads as a selection, a filter and a search. A selected node lights its edges and neighbours and dims the rest. Each edge kind can be hidden from the legend and shown again, and a note names every hidden kind. A folded group or contour keeps its `bypass` or `unknown` mark under every filter. Search finds contours, parts and entry points as well as files, and opens and centres what it finds. The parts inside a contour sort by name, edge count or state. Edge labels show on hover, on the selection and when zoomed in. On a narrow page the side panel floats over the map

- [#962](https://github.com/E1i/mikoshi-construct/pull/962) [`4fc45af`](https://github.com/E1i/mikoshi-construct/commit/4fc45af894a86439c8549bcd429e7fa50e46dfe3) Thanks [@E1i](https://github.com/E1i)! - cli: a `construct atlas` source link opens in an editor or on the remote instead of as a raw file. Set `"atlas": { "open": "vscode" }` in `construct.json` (or `cursor`, `zed`, `idea`, or a template such as `vscode://file/{abs}:{line}`) and the map opens each file at its line in that editor; the absolute root is worked out in the browser from where the page lies, so no path of the machine is written into the page. Without a template, a GitHub or GitLab remote gives `{remote}/blob/{sha}/{path}#L{line}`, read from the repository's git files with no `git` process; with neither, the link stays relative as before. The docs page opens with a summary of parts and bound files, shows each part in order with what it does, its links and its code folded as a folder tree, and folds the code no part claims into a folder tree with the one command that binds it, `/construct-discover`. With no part in the Engram yet, the docs page builds its parts from the packages and directories the code declares; with no model at all it says so and names the command that starts one

- [#947](https://github.com/E1i/mikoshi-construct/pull/947) [`b49c071`](https://github.com/E1i/mikoshi-construct/commit/b49c07126bb1528fc4a31f7b9df787b2d4f49acc) Thanks [@E1i](https://github.com/E1i)! - `construct atlas` now refuses a repository that has neither a `construct.json` written by `construct init` nor an attach record, writes nothing, and exits 1 with a line that names `construct attach` as the way in. Before this it wrote an Engram and a page under the home directory for any repository at all. A repository attached by this build runs as before: a test now holds that `construct attach` on a foreign repository leaves every tracked file byte for byte as it was, an existing `construct.model.json` included, which is what lets the Atlas run there.

- [#1073](https://github.com/E1i/mikoshi-construct/pull/1073) [`898413c`](https://github.com/E1i/mikoshi-construct/commit/898413ccccd8dc2c72a744d0a61113128fbd1322) Thanks [@E1i](https://github.com/E1i)! - `construct atlas`: the header of the map and the docs pages names the repository and describes it, and says where each came from. The name is the `name` in `package.json`, else the first `#` heading of the README, else the folder name, else "unknown repo"; the description is the `description` in `package.json`, else the first paragraph of the README, else nothing. Before, the header showed only the folder name.

- [#680](https://github.com/E1i/mikoshi-construct/pull/680) [`fa58d2f`](https://github.com/E1i/mikoshi-construct/commit/fa58d2f09d5823c12d35ed117b1d298df14df3f4) Thanks [@E1i](https://github.com/E1i)! - attach record v3: harness may be none; an older build refuses to detach it

- [#1077](https://github.com/E1i/mikoshi-construct/pull/1077) [`c31a55d`](https://github.com/E1i/mikoshi-construct/commit/c31a55d52d0ddc8f0257771072cdce71ea335673) Thanks [@E1i](https://github.com/E1i)! - `construct attach` now also writes `.construct/window-hooks.mjs`, a self-contained hook script, and registers it in `.claude/settings.local.json` next to the commit guard: a `Stop` entry that keeps a tab window going while its handoff ends `STATUS: CONTINUE`, a `PreCompact` entry that names a stale handoff, and a `SessionStart` entry for `compact` that tells the compacted session which handoff to continue from. `construct detach` takes the three entries and the script out again, and gives back a settings file that existed before attach byte for byte. The attach record is now `recordVersion` 4.

- [#1036](https://github.com/E1i/mikoshi-construct/pull/1036) [`e538278`](https://github.com/E1i/mikoshi-construct/commit/e53827865ed18c2312930a9827a6de611b3a65bb) Thanks [@E1i](https://github.com/E1i)! - cli: `construct board` opens with one line per open plan, read from the plan journal in the bus instead of a release number guessed from card text: `<plan>: delivered N of M · queued · in progress · review · slices without cards: K · +X in 24 h · backlog: B`. A slice counts as delivered only when every card linked to it is merged; a dropped card does not count, a second card on one slice does not grow the total, and a card linked to no slice is in the backlog. A closed plan leaves the board. A bus with no open plan shows no plan line.

- [#986](https://github.com/E1i/mikoshi-construct/pull/986) [`b8b1f4f`](https://github.com/E1i/mikoshi-construct/commit/b8b1f4fabd07923a08995bf61cf5b40d28ceb931) Thanks [@E1i](https://github.com/E1i)! - cli: `construct board` opens Flow with the goal line, `goal · release 0.44 · — · N of M merged`: the release that owner decision D-193 names, and how many of the cards whose `Path (D-76):` line names that release are merged, out of all of them except the dropped; with no such decision in the bus the line is absent

- [#922](https://github.com/E1i/mikoshi-construct/pull/922) [`8c7deff`](https://github.com/E1i/mikoshi-construct/commit/8c7deff0b500c018dba01edb65f4554c2d404024) Thanks [@E1i](https://github.com/E1i)! - cli: `construct board` reads the bus and shows Flow, Backlog with swimlanes by lane, and Services with the step each task is at, under a header with the version and the mode; `--geek`, `--prs`, `--all` and a non-default `--stale` show the raw ledger and pull request sections instead, `--json` stays the raw board and does not read the bus, a window subagent with no recorded end drops out of Services after 12 hours, and the start hint now says Miko chooses how each task runs

- [#948](https://github.com/E1i/mikoshi-construct/pull/948) [`9f3398b`](https://github.com/E1i/mikoshi-construct/commit/9f3398b9e82e8f84a551da89efe2108820a560a0) Thanks [@E1i](https://github.com/E1i)! - cli: `construct board` shows, under Services, the latest check matrix the bus holds for each pull request — killed, survived and not run at its head, or why it was a full run

- [#966](https://github.com/E1i/mikoshi-construct/pull/966) [`ff7e6ff`](https://github.com/E1i/mikoshi-construct/commit/ff7e6ff2676bb7427c22d25cb63789f5bfba7963) Thanks [@E1i](https://github.com/E1i)! - cli: `construct board` shows only live cards in Flow and Backlog — a card with no card body, or one closed through `task:close`, is not in work, and a card dropped, merged or closed more than 12 hours ago appears in Backlog only under `--all`, which now keeps the screens instead of switching to the raw sections; Services also names the window's role record and each session's step with its pulse, a card's check matrix stands beside it in Flow, and a lost session counts as the last failure

- [#1151](https://github.com/E1i/mikoshi-construct/pull/1151) [`8b7ebb6`](https://github.com/E1i/mikoshi-construct/commit/8b7ebb6caf3d0159caddc904740501cacb88f23f) Thanks [@E1i](https://github.com/E1i)! - factory: every card session (the launch, the resume after a refusal, and the answer session) now starts with `--settings` carrying its own permissions: the sandbox on, with no way to start without it or to run a command outside it; allow rules for exactly the gate commands of the repository's `construct.json` and for edits inside the card tree, `.construct/report.md` included; the answer session also gets its one owner-question file. A card session in a foreign repository no longer depends on that repository's or your own `.claude/settings.json` for its permissions, and nothing in them is changed. The rules still merge with yours: an `allowWrite` in your `~/.claude/settings.json` also opens that path to the session's commands.

- [#1152](https://github.com/E1i/mikoshi-construct/pull/1152) [`8a6774e`](https://github.com/E1i/mikoshi-construct/commit/8a6774e6c42e389d3bf4372450868210f14a86e0) Thanks [@E1i](https://github.com/E1i)! - factory: every card session (the launch, the resume after a refusal, and the answer session) now starts with `--setting-sources project,local` beside its own `--settings`, so your `~/.claude/settings.json` is no longer loaded into it: an `allowWrite` or allow rule there no longer opens anything to the session. The repository's `.claude/settings.json` and `.claude/settings.local.json` still load, and managed settings still apply.

- [#938](https://github.com/E1i/mikoshi-construct/pull/938) [`5fc8c7a`](https://github.com/E1i/mikoshi-construct/commit/5fc8c7a2ce198483120b613b75a705ec757a57a6) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake` run without `--parking` now places each card it writes in a lane of the parking. A card goes to the lane that holds a card it depends on. Otherwise it goes to the first lane whose touches overlap its own; a lane's touches are those its `lane.json` lists plus those of the cards parked in it. Otherwise intake opens a new `lane-NN` and writes its `lane.json`. The `card.admitted` event names that lane. With `--parking`, the card is written to that directory as before.

- [#1159](https://github.com/E1i/mikoshi-construct/pull/1159) [`ee9a1bc`](https://github.com/E1i/mikoshi-construct/commit/ee9a1bc2a3e7a6e4a1c7c80acec06a2e8349e651) Thanks [@E1i](https://github.com/E1i)! - The CI workflow `construct init` writes now ends with a `required` job that waits for every other job and fails unless each of them succeeded. A branch rule or a merge tool can require that one check, and it stays the right check when jobs are added to the workflow.

- [#804](https://github.com/E1i/mikoshi-construct/pull/804) [`dceeb64`](https://github.com/E1i/mikoshi-construct/commit/dceeb64b0faee8c7e7a2c5dd37994e9a1a83eaea) Thanks [@E1i](https://github.com/E1i)! - `construct intake` reads a `depends` or `blocks` as merged from a journal merge line written before `2026-10-12T17:04Z`, or from a card the bus a caller wires in holds `merged` or `closed`; when a caller wires a bus in, a journal line written after that time counts only through it.

- [#930](https://github.com/E1i/mikoshi-construct/pull/930) [`dc8c354`](https://github.com/E1i/mikoshi-construct/commit/dc8c35420c21142284b095cfd434c0c8f70c17b4) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake` now turns the slices it proposes into cards. Each `slice:` line ends with `· depends N` when a file in that slice has a relative import of a file in slice N. Intake reads those imports from the repository given by `--dir`. A card with proposed slices waits for `--confirm`. Once confirmed, intake parks one card per slice instead of the whole card. Each slice card is named `<name>-slice-<n>` and gets its own number. Its depends come from the import order between slices, and its body says `whole: slice <n> of <name>`, so it is not held for slicing again. A slice card keeps the card's witnesses that name one of its test files. A witness that names a test of no slice goes to every slice. A slice left with no witness keeps all of them and is marked unclear. Intake refuses a card whose slices import each other, because no order of their cards holds. A card the complexity seam flags with no slices to offer is no longer held at `who: window`.

- [#1134](https://github.com/E1i/mikoshi-construct/pull/1134) [`edec351`](https://github.com/E1i/mikoshi-construct/commit/edec3519dd3e8b3b62650b4ec9899c121df03b65) Thanks [@E1i](https://github.com/E1i)! - templates, cli: `construct init` writes a `/construct-atlas` skill for Claude Code, which runs `/construct-discover` and then `construct atlas`; `construct atlas` on a model whose interpretation names no part opens with a line naming `/construct-atlas` and `/construct-discover`, and until a part is named the picture shows the parts the code itself declares

- [#809](https://github.com/E1i/mikoshi-construct/pull/809) [`b390962`](https://github.com/E1i/mikoshi-construct/commit/b39096247407c8b4ebcbf106c3a69f6ad273f7d4) Thanks [@E1i](https://github.com/E1i)! - `construct cost` counts a cheap task closed in the window journal only when its closing line was written before `2026-10-12T17:04Z`; a later one is left out of the cheap forecast, and the class names how many were left out and why. `construct cost` reads no bus.

- [#1047](https://github.com/E1i/mikoshi-construct/pull/1047) [`752bfc0`](https://github.com/E1i/mikoshi-construct/commit/752bfc0fb6d1d638cc2208d8a7f6f191cbac91a8) Thanks [@E1i](https://github.com/E1i)! - cli: `construct cost` no longer opens `~/.construct/handoff/ghosts.jsonl`. The cheap forecast reads the window's journal half of history from the legacy lines of the bus database (`CONSTRUCT_BUS_DB`, default `~/.construct/bus.db`), and counts every session a closed card's `card.started` and `card.answered` events name, its minutes from the first start. `cheap.windowJournal` in the cost report is now `cheap.bus`.

- [#907](https://github.com/E1i/mikoshi-construct/pull/907) [`a62af93`](https://github.com/E1i/mikoshi-construct/commit/a62af93688c9291d05cbfca19037d0dcb4c71e57) Thanks [@E1i](https://github.com/E1i)! - cli: `construct cost` takes a closed cheap card from the cards and card_bodies projections and its start and close events in the bus database (`CONSTRUCT_BUS_DB`, default `~/.construct/bus.db`), so cards closed after the journal half of history ends are counted instead of reported as not read. The minimum Node rises from 20 to 22.13.0, the first 22.x release where `node:sqlite` loads without a flag.

- [#705](https://github.com/E1i/mikoshi-construct/pull/705) [`226a3d9`](https://github.com/E1i/mikoshi-construct/commit/226a3d9abb1ff838c608c0fb36f4c551e21bbbfd) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake --draft` and `--admit` derive a card's decision from `architecture/owner-merges.md` — a touch that meets an owner glob makes it `owner`, otherwise `auto` — and `--admit` refuses a hand-written `owner` on a card that touches no owner path, naming it, until the token it prints confirms `auto`; a repository without that file keeps the card's own decision

- [#1142](https://github.com/E1i/mikoshi-construct/pull/1142) [`df6c024`](https://github.com/E1i/mikoshi-construct/commit/df6c024e4b40eee908bf498d511439434d8a945a) Thanks [@E1i](https://github.com/E1i)! - The documentation site carries the text and the atlas. `pnpm docs:build` now runs `construct atlas` from the checkout before VitePress and publishes the page as `atlas.html` beside the guide, which gains INIT, HIJACK, the factory and its two modes, Miko's window, the atlas, and an Architecture section included from `architecture/*.md`. `construct.model.json` carries the interpretation of this repository, with no `mechanics`. The factory (`construct-factory`, WINDOW and GHOST PROTOCOL) is marked beta, our label, until 24 hours of autonomy are proven.

- [#980](https://github.com/E1i/mikoshi-construct/pull/980) [`cf4ee6e`](https://github.com/E1i/mikoshi-construct/commit/cf4ee6ea4525032c9d19e14ebeefac07892ac9b4) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake --move <card> --to archive|dropped|superseded` is a drop: the bus holds it as `card.dropped`, a transition of the card automaton, instead of `card.moved`, and the printed line names the event the bus holds. A parked card the bus never admitted can now be dropped; a move into any other directory still refuses such a card. A dropped card is no launch candidate and holds neither its lane nor its touches, including a ladder card waiting on its Ghost review.

- [#1093](https://github.com/E1i/mikoshi-construct/pull/1093) [`1e54d3c`](https://github.com/E1i/mikoshi-construct/commit/1e54d3c5ba61fcdbdbd2a520394105e1e60a56e1) Thanks [@E1i](https://github.com/E1i)! - The package now carries the factory as built JavaScript: every module that the bus, shift, ghosts, miko, decisions and owner scripts load, spawn or read beside themselves, under `dist/scripts/**` and `dist/src/**` at the paths they have in the repository, with the data files they read copied beside them. A factory entry runs with plain `node` from an installed package, without tsx and without devDependencies, for example `node dist/scripts/bus/reducer.js`. New command `construct say "<words>"`: the owner's words, written as one unused answer into `~/.construct-owner/answers/`, the channel an owner decision is accepted from. No published command starts the factory yet.

- [#1096](https://github.com/E1i/mikoshi-construct/pull/1096) [`40e4ec5`](https://github.com/E1i/mikoshi-construct/commit/40e4ec5e9d58122f70cefffbad7269eddf878710) Thanks [@E1i](https://github.com/E1i)! - New bin `construct-factory`: run in your repository, it starts the factory from the installed package — the bus, its switched-on workers and their supervisor, each as `node` on its built file and detached so it survives closing the terminal — and on macOS installs a per-user launchd agent that keeps it running for that repository; the factory's own checkout keeps its own agent and gets none.

- [#1143](https://github.com/E1i/mikoshi-construct/pull/1143) [`96c7371`](https://github.com/E1i/mikoshi-construct/commit/96c7371ab39fe41698db650808f51af25ba7f2c4) Thanks [@E1i](https://github.com/E1i)! - factory: `construct-factory` in a repository other than the factory's own checkout starts over that repository's bus, `~/.construct/<repo-id>/bus.db`, even before that bus exists and while another factory runs over `~/.construct/bus.db`; until now it fell back to the machine bus, found the other factory's processes, start locks and pid files there, and started nothing. Every factory process now carries its bus as `--bus <absolute path>` on its command line, and a process counts as already running only when that argument names the same bus; the bus is no longer read from another process's environment, which `ps` does not show on macOS. A review worker's pid file is honoured only for a worker of that bus, and the command exits non-zero when it started nothing for its bus and found nothing proven to run over it. A running process whose bus cannot be read is still left alone and named, but no longer counts as this bus's factory being up.

- [#1148](https://github.com/E1i/mikoshi-construct/pull/1148) [`1fbc180`](https://github.com/E1i/mikoshi-construct/commit/1fbc180f53d2bc01229b7369f75a903a9789ec46) Thanks [@E1i](https://github.com/E1i)! - templates: `composition:check` and `composition:render` in the `package.json` that `construct init` writes now run as `node --import tsx …` instead of through the `tsx` command. The `tsx` command opens a local IPC socket, which a sandbox without local binding refuses with EPERM, so `pnpm run quality` failed inside an agent's sandboxed session. A repository already initialised keeps its scripts until you change those two lines by hand.

- [#1111](https://github.com/E1i/mikoshi-construct/pull/1111) [`3bc57b2`](https://github.com/E1i/mikoshi-construct/commit/3bc57b2b51be23c177fed8ed9366047a875e37e7) Thanks [@E1i](https://github.com/E1i)! - attach accepts a repository that carries its own construct, such as a clone of a constructed repository at a tag: the carriers its construct already tracks stay its own and are neither written nor recorded, where before attach refused with "already carries a construct". attach now deploys the factory beside the repository, the directory `~/.construct/<repository id>/` with an empty bus, so the factory started there keeps its bus apart from the machine bus, and records it as `factoryBeside` in `.construct/attach.json`. detach removes that directory and the Engram `construct atlas` wrote for the repository under `~/.construct/engram/`, and nothing else outside the repository; it refuses, removing nothing, while a plist in the user's `Library/LaunchAgents` names that directory, since launchd would raise the factory again, or while a plist there cannot be read. It removes what is beside the repository before anything in it, so a path there it cannot remove is a refusal naming that path, with the repository and its attach record untouched. detach writes nothing into `.git` beyond its exclude block: a card branch the factory cut, and its worktree record, stay the user's. A factory started beside a repository keeps its launch logs and session reports in that directory, so detach removes them with it, and `construct atlas` on an attached repository that carries its own construct writes its Engram under `~/.construct/engram/`, leaving the tracked `construct.model.json` as it was. Whether a factory process still runs is not detach's judgement: stop the factory before detaching it.

- [#1150](https://github.com/E1i/mikoshi-construct/pull/1150) [`5c4edb5`](https://github.com/E1i/mikoshi-construct/commit/5c4edb528159223999f53841b03cf0ef50e832bc) Thanks [@E1i](https://github.com/E1i)! - templates: the `/health` tests that `construct init` writes for `node-backend` and the `monorepo` API now call the Express app in memory through `light-my-request` instead of `supertest`. `supertest` opens a port on 127.0.0.1, which a sandbox without local binding refuses with `listen EPERM`, so `pnpm run quality` failed inside an agent's sandboxed session. The three tests check the same things: 200 with the exact body and no `x-powered-by`, 503 when the probe fails, 404 outside the contract. `supertest` and `@types/supertest` leave the generated manifests and the monorepo catalog. A repository already initialised keeps `supertest` until you change `tests/health.test.ts` and its `package.json` by hand.

- [#1076](https://github.com/E1i/mikoshi-construct/pull/1076) [`7753659`](https://github.com/E1i/mikoshi-construct/commit/775365997912746bad55f0cf905150c2e62b64f5) Thanks [@E1i](https://github.com/E1i)! - `init` and `attach` now ask how many parallel lanes the bus runs, default 3, and take `--lanes <count>` instead. `init` records the answer as `lanes` in `construct.json`; `attach` records it as `lanes` in `.construct/attach.json` and still writes no `construct.json`, so `doctor` and `sync` keep reading an attached repository as attached. A second `init` reads the recorded count and does not ask again. The bus takes its lane count from `construct.json`, else from the attach record, else 3.

- [#1092](https://github.com/E1i/mikoshi-construct/pull/1092) [`b8fb87f`](https://github.com/E1i/mikoshi-construct/commit/b8fb87f3fe2536ae95e46fc546229595fdf0241c) Thanks [@E1i](https://github.com/E1i)! - `construct init` now puts the tab-window hooks into the repository it materializes, tracked: it writes `scripts/construct/window-hooks.mjs`, the same script `attach` writes to `.construct/window-hooks.mjs`, and registers it in `.claude/settings.json` with a `Stop`, a `PreCompact` and a `SessionStart` (`compact`) entry. Into a `.claude/settings.json` that is already there, init appends the three entries after the repository's own and keeps every other key; a file it cannot read as hook settings is left alone and reported. The entries pass `--needs-construct`, so with no `construct` on the `PATH` each hook prints one line on stderr and does nothing.

- [#665](https://github.com/E1i/mikoshi-construct/pull/665) [`dcb82b7`](https://github.com/E1i/mikoshi-construct/commit/dcb82b749e3c9089b8a0e2c148f4eec6f1b21673) Thanks [@E1i](https://github.com/E1i)! - cli: in a repository that has `tests/harness-membership.test.ts`, `construct intake` adds it and `CONTRIBUTING.md` to the touches of a card that touches `package.json`, recording each as a correction that needs no confirmation; a repository without that test gets nothing added

- [#840](https://github.com/E1i/mikoshi-construct/pull/840) [`2a25a30`](https://github.com/E1i/mikoshi-construct/commit/2a25a30776176483c63bc0a6e10c9fdceee36c75) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake --admit` refuses, with exit `1` and nothing written, when a bus database exists on the machine (`~/.construct/bus.db`, or the file `CONSTRUCT_BUS_DB` names) and the run has no bus wired to write `card.admitted` into it; the refusal names `pnpm intake --admit`. Before, such a run wrote only the journal line, and a reader of the bus never saw the card admitted. On a machine with no bus database the command admits into the journal as before.

- [#791](https://github.com/E1i/mikoshi-construct/pull/791) [`f6525f3`](https://github.com/E1i/mikoshi-construct/commit/f6525f3667d76ffbf286b5d40a160417dedb862c) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake --admit` no longer says that `task:start` and the shift take the card it admitted. It prints what the run wrote: the card's `intake` line in the journal, and that no bus was wired, so no `card.admitted` was written. `task:start` and the shift are not part of the published CLI, so the old line promised something no generated project has. On a card it already admitted it says the same: no bus is wired, so nothing was written.

- [#883](https://github.com/E1i/mikoshi-construct/pull/883) [`4d1aec5`](https://github.com/E1i/mikoshi-construct/commit/4d1aec554a7e82b1217f1657ad2006a5f9caf011) Thanks [@E1i](https://github.com/E1i)! - `construct intake --admit` no longer admits a card whose `depends` name a card that is not merged: the card stays parked, a bus-wired run records a `card.waiting` naming those cards, and the exit is `3`. An amend of an admitted card is not affected.

- [#1066](https://github.com/E1i/mikoshi-construct/pull/1066) [`1b94f64`](https://github.com/E1i/mikoshi-construct/commit/1b94f64cacd8622f064aab4be0a67072ebab7500) Thanks [@E1i](https://github.com/E1i)! - Breaking: `construct mutate judge` drops its `--journal` flag, and `contract/surface.json` no longer records it; before 1.0 a removed flag is a minor bump, as `contract:bump` requires. A script that passed `--journal` is now refused as passing an unknown flag; drop the flag. `construct intake` and `construct mutate judge --card` no longer write `~/.construct/handoff/ghosts.jsonl`: intake records each card only through the bus a caller wires in, and `mutate judge --card` records its `mutation-judged` line in that bus and is refused when none is wired.

- [#819](https://github.com/E1i/mikoshi-construct/pull/819) [`3d050a4`](https://github.com/E1i/mikoshi-construct/commit/3d050a495b07e4ff339aa909a93c3d39be588456) Thanks [@E1i](https://github.com/E1i)! - cli: when a caller wires a bus into `construct intake`, a card admitted, amended or moved after `2026-10-12T17:04Z` is recorded only as `card.admitted` or `card.moved` in the bus, with no `intake` or `intake-move` line in the journal, and numbers, admissions and amendments read the bus for that time; without a bus, as in the published CLI, the journal lines are written as before

- [#1079](https://github.com/E1i/mikoshi-construct/pull/1079) [`0cc5a02`](https://github.com/E1i/mikoshi-construct/commit/0cc5a02bf80e59355f03e35c7e782f39fa67aaf9) Thanks [@E1i](https://github.com/E1i)! - Breaking: `construct intake` drops its `--journal` option and its `~/.construct/handoff/ghosts.jsonl` default. Closed and merged cards, numbers and recorded admissions are read from the bus the caller wires in alone; with no bus wired, a `#<id>` in `depends` or `blocks` is kept and marked unclear unless it is parked. `defaultWindowJournal` and `WINDOW_JOURNAL_FILE` are no longer exported.

- [#1098](https://github.com/E1i/mikoshi-construct/pull/1098) [`8179f03`](https://github.com/E1i/mikoshi-construct/commit/8179f0356d5409c0c138fe1c69e4b72d1cdc4bfd) Thanks [@E1i](https://github.com/E1i)! - New bin `construct-intake`: `construct intake` with every admit, slice and move recorded on your repository's bus, so the factory `construct-factory` started launches the card. Beside that bus `construct intake` no longer parks a card the factory cannot see: it writes nothing, names `construct-intake` and exits 1. From the installed package the factory's launch now cuts the card's tree and opens its pull request through the package's own built files, not through scripts of the mikoshi-construct checkout.

- [#877](https://github.com/E1i/mikoshi-construct/pull/877) [`f89b976`](https://github.com/E1i/mikoshi-construct/commit/f89b976e0ebd0ec761a289a5001f696c1a4dc48e) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake --move <card> --to <dir>` refuses, with exit `1` and nothing moved, when the run has no bus wired to write `card.moved`; the refusal names `pnpm intake --move`. Before, such a run moved the file and wrote only a journal line that no reader of the bus saw. A move to the directory the card already sits in no longer refuses as a taken number: it leaves the file where it is and records the move in the bus. When the bus write throws, the file goes back to where it was, a directory the move created is removed, and no journal line is left behind.

- [#984](https://github.com/E1i/mikoshi-construct/pull/984) [`a3c2150`](https://github.com/E1i/mikoshi-construct/commit/a3c215025a14ee107e780631a92757931f40165e) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake` adds a `seam: volume` line to a card whose touches hold more reading than one session context leaves room for (about 100000 tokens, counted from the size of every file the touches name). It proposes `slice: N volume` lines that each fit, keeping a generated file with its sources and a template with its twin, and holds the card for a person to confirm the slices or keep it whole.

- [#1061](https://github.com/E1i/mikoshi-construct/pull/1061) [`b81e14f`](https://github.com/E1i/mikoshi-construct/commit/b81e14fb1174b538809c2f171204bdaad8cb9097) Thanks [@E1i](https://github.com/E1i)! - cli: when a caller wires a bus into `construct intake`, intake writes no parking file: a sliced card's text travels in its `card.admitted` alone, `--admit` leaves a person's file as it was written, and `--move` of a card with no file moves it in the bus. The published CLI, which has no bus, parks cards as before.

- [#1160](https://github.com/E1i/mikoshi-construct/pull/1160) [`ae92723`](https://github.com/E1i/mikoshi-construct/commit/ae9272358223596d0716dda7ce117e7f45e6a612) Thanks [@E1i](https://github.com/E1i)! - The `/implement` ladder now reads an acceptance item written as a list item (`- item — witness: \`cmd\``), the form its skill documents, as the same criterion whether or not the harness reports it with its list marker. Before, such a brief never counted as witnessed and climbed every rung. A criterion that no reported witness names stops the run on its first rung as `base unverified`, naming the unmatched criteria, instead of climbing the ladder.

- [#955](https://github.com/E1i/mikoshi-construct/pull/955) [`1d63ab7`](https://github.com/E1i/mikoshi-construct/commit/1d63ab745000fe1b0cb4a56c39b2a98ca0de732a) Thanks [@E1i](https://github.com/E1i)! - cli: a card's milestone is no longer checked against a list built into the tool. `parseCard` takes the project's milestone list as an argument and refuses a milestone outside it. With no list, it accepts any slug of a-z, 0-9 and '-', or '—', so a card written in another repository parses. A project lists its milestones as the `milestones` array of its construct.json, and `construct intake --admit` and `task:start` hold a card to that list; this repository's own list now lives there.

- [#1153](https://github.com/E1i/mikoshi-construct/pull/1153) [`83265dc`](https://github.com/E1i/mikoshi-construct/commit/83265dc1d80e0c6358d2ea0a824bf4e03ab98f35) Thanks [@E1i](https://github.com/E1i)! - factory: owner decisions and the owner's words now belong to the bus of their repository. A repository bus `~/.construct/<repo-id>/bus.db` reads and writes `~/.construct/<repo-id>/owner-decisions.md` and accepts an owner word only from `~/.construct-owner/answers/<repo-id>/`, which is where `construct say` writes when run in that repository; the machine bus `~/.construct/bus.db` keeps `~/.construct/owner-decisions.md` and `~/.construct-owner/answers/`. A decision or a word given for one repository, an `allow-live` included, no longer reaches another repository's factory. A `tree.cut` requested right after `construct intake --admit` is no longer refused for a card body the bus had not applied yet.

- [#1040](https://github.com/E1i/mikoshi-construct/pull/1040) [`bbd3245`](https://github.com/E1i/mikoshi-construct/commit/bbd32453cb962d62d669668b5b85126ab5ca5422) Thanks [@E1i](https://github.com/E1i)! - cli: the waits in `construct board` come only from the owner waits the bus records, each shown with its id, what it needs (a decision, a merge or a command), its text and the command to run; the board no longer guesses a wait from a stopped card's question, an authority denial or an open version pull request

- [#1146](https://github.com/E1i/mikoshi-construct/pull/1146) [`0c273d7`](https://github.com/E1i/mikoshi-construct/commit/0c273d7900bfcc33918b957d9a74496104eb634c) Thanks [@E1i](https://github.com/E1i)! - factory: the prompt a shift session and the answerer receive for a repository now names only what the package ships or what that repository's `construct.json` declares, instead of mikoshi-construct's own `scripts/ci/prepush.ts`, `scripts/window/handoff-check.ts`, `architecture/code-matrix.md` and `pnpm handoff:write`. An optional `shift` record in `construct.json` declares the repository's pre-push commands (`prepush`), its handoff writer (`handoffWrite`) and its code matrix (`codeMatrix`); without it the pre-push check is the `harness.command` that `init` writes for every preset, and the handoff and code-matrix lines are left out. The handoff fields are listed in the prompt itself. tree-pr refuses a pull request for a missing code matrix count line only in a repository that declares a code matrix. Every manifest written so far reads unchanged, so `manifestVersion` stays where it is.

- [#1155](https://github.com/E1i/mikoshi-construct/pull/1155) [`4424774`](https://github.com/E1i/mikoshi-construct/commit/442477478e7370d6edbde1a2001746fa2c3ffea2) Thanks [@E1i](https://github.com/E1i)! - factory: a factory in window mode now runs launch, witness, review and answer live, and merge in shadow, so the bus launches shifts, reviews and checks CI while a person merges. `construct-factory` on a fresh bus and `construct-factory --mode window` write that live set into the bus's `workers.json` with no `allow-live` word, and a round trip through ghost-protocol keeps it. A second `construct-factory` over a factory that is already running, or that another start is starting, exits 0 and names the process it left alone; it exits non-zero only when nothing serves the bus after it. `bus:run` takes `bus-run.lock` in its bus directory, and a second `bus:run` on the same bus exits non-zero naming the lock and the pid that holds it.

- [#1042](https://github.com/E1i/mikoshi-construct/pull/1042) [`b2eedc5`](https://github.com/E1i/mikoshi-construct/commit/b2eedc56448228c5f78ef9fbd8c3851305a593ec) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake --admit` no longer admits an amend that deletes an admitted witness or drops "red on main" from one; it leaves the admitted body standing, exits 3, names the decision the owner records to allow each downgrade, and with the bus wired writes a `card.waiting` the bus turns into an owner wait. Once the owner's decision scoped to the card names the downgrade, the amend is admitted. Adding or tightening a witness, and a card with no admitted body, are admitted as before

- [#699](https://github.com/E1i/mikoshi-construct/pull/699) [`d253c30`](https://github.com/E1i/mikoshi-construct/commit/d253c30f55a2a671f34ed1319111c800f8838d8f) Thanks [@E1i](https://github.com/E1i)! - cli: when `construct intake` proposes a risk seam, a test now goes into the slice of the higher-risk code it checks. This covers tests under `tests/` and tests under `scripts/tests/<area>/`, which match only code under `scripts/`. A test matches when its file name or one of its directories under the test root matches a path segment of that code. The test name may also be that segment followed by `-` and more. The top-level directory of the code path and `commands` never count as a match. Before this, every test went into the lower slice, where it could not fail on the code it checks. Intake also refuses a card whose task text has its own `slice:` lines when a seam proposes different slices, unless a person kept the card whole. The reason it gives names both ways to settle it

### Patch Changes

- [#683](https://github.com/E1i/mikoshi-construct/pull/683) [`41f8d96`](https://github.com/E1i/mikoshi-construct/commit/41f8d9609f1e55bc7663c1e5e215b87c4625095f) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake --admit` refuses a card whose witness passes a `-t` that is not a valid regex, naming the witness and the compile error as `--draft` already does, so a card parked earlier or edited by hand can no longer be admitted with a witness that never exits 0

- [#904](https://github.com/E1i/mikoshi-construct/pull/904) [`6c368b8`](https://github.com/E1i/mikoshi-construct/commit/6c368b84e3ffa293f205e2af65d31c0e1ec14a3e) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake --admit` now holds a card it corrects, including one whose merged `depends` it drops, behind a confirmation token and exit 2 until `--confirm <token>` or `--auto-confirm` is given; only an added script companion passes without one, and a person's confirmation is recorded only when `--confirm` was given

- [#693](https://github.com/E1i/mikoshi-construct/pull/693) [`7021a38`](https://github.com/E1i/mikoshi-construct/commit/7021a387ba5975cedcf52793c5ae332d2812733a) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake --admit` resolves a card's depends and blocks against every lane under the parking root, not only the card's own directory, so a card that depends on one parked in another lane is no longer marked unclear

- [#1054](https://github.com/E1i/mikoshi-construct/pull/1054) [`33a7bb5`](https://github.com/E1i/mikoshi-construct/commit/33a7bb5754350168defcd1fbbc533713885128d4) Thanks [@E1i](https://github.com/E1i)! - cli: the board's bus reader lists the queued and leased tasks of the bus and the latest events of each card, which `pnpm board --json` prints beside each card's stage; with the bus database unreadable, `pnpm board` prints `the bus stopped at <ts>: <error>`, the open owner waits from the last board snapshot and the handoff, and the snapshot's age, red when older than two ticks

- [#1023](https://github.com/E1i/mikoshi-construct/pull/1023) [`7b963f9`](https://github.com/E1i/mikoshi-construct/commit/7b963f9eb3b04613ef90371fff1ca94f7dfbc5ba) Thanks [@E1i](https://github.com/E1i)! - cli: `construct board` gives each card its stage (planned, in work, review, answer/changes, ready, merged, stopped, dropped) from its open task in the bus queues, else from its state, and the Backlog prints that stage; the goal line reads `merged N/M` followed by the count of the goal's cards in each open stage; a `waits for you` line under it lists an open owner question, an owner-only merge denial on an open pull request and an open pull request that no card owns, and is absent when nothing waits; Services shows a session only while it is live — its card is not merged or closed, its step is the card's current stage, and its last pulse is at most 10 minutes old

- [#1016](https://github.com/E1i/mikoshi-construct/pull/1016) [`7daba99`](https://github.com/E1i/mikoshi-construct/commit/7daba993851b1b9d492db9839018e659973de6a8) Thanks [@E1i](https://github.com/E1i)! - cli: `construct board` names the bus's last failure of any kind in its footer: a card that fell, a card that lost its session, or a `card.stopped` with reason `fault`, which reads `card #N stopped on a fault at <ts>`; before, a fault stop was skipped and the footer could name an older failure

- [#1074](https://github.com/E1i/mikoshi-construct/pull/1074) [`a5ff444`](https://github.com/E1i/mikoshi-construct/commit/a5ff4445a74b6e89bc553b6d3c7dab8144a6172a) Thanks [@E1i](https://github.com/E1i)! - cli: `construct board` reads one stage per card: a stopped card whose answer, review or merge task is leased shows at that task's stage and counts as live, and the Flow columns sort cards by stage, so a card in answer after a stop is no longer missing from Flow, and a card's task and its session of the same role and task show as one service tile, not two

- [#977](https://github.com/E1i/mikoshi-construct/pull/977) [`c371715`](https://github.com/E1i/mikoshi-construct/commit/c3717154b48fbc7a01cb9930c8f1abe624d27463) Thanks [@E1i](https://github.com/E1i)! - cli: `construct board` builds its three screens from one model that the factory's board page now renders too, so both show the same lines; the command's output is unchanged

- [#1035](https://github.com/E1i/mikoshi-construct/pull/1035) [`a501e0a`](https://github.com/E1i/mikoshi-construct/commit/a501e0a5e44edd0db56f186119dc138541a3fc7b) Thanks [@E1i](https://github.com/E1i)! - `construct board` reads each queue's capacity from its bus node's latest `process.heartbeat` and shows slots as `<queue> used/total`, for example `answer 0/5`; the "(the bus records no capacity)" note is gone. A queue whose node has written no heartbeat shows only the slots in use, with no denominator.

- [#873](https://github.com/E1i/mikoshi-construct/pull/873) [`ca84dc0`](https://github.com/E1i/mikoshi-construct/commit/ca84dc0bedca87116d55ad4de9612773cb900f97) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake` reads a touch of `scripts/bus/queue.ts` as risk R1, the factory mechanism that decides on merging, so a card that changes it gets decision `owner` and the bus never merges it on its own; the rest of `scripts/bus/` stays R4

- [#823](https://github.com/E1i/mikoshi-construct/pull/823) [`e317e82`](https://github.com/E1i/mikoshi-construct/commit/e317e820e004cebe0ffdfce375719a6f1dc50d35) Thanks [@E1i](https://github.com/E1i)! - When a caller wires a card-event port into `construct intake`, each `card.admitted` event it hands over now also carries the admitted card's whole `text` and its sha256 as `textSha`. Without a port, which is how the published CLI runs, `construct intake` writes the same parking files and journal lines as before.

- [#1099](https://github.com/E1i/mikoshi-construct/pull/1099) [`26b57c0`](https://github.com/E1i/mikoshi-construct/commit/26b57c0ef76671a31ac0bdf8369e96836ab31d9c) Thanks [@E1i](https://github.com/E1i)! - factory: a card session the factory starts no longer inherits `CONSTRUCT_BUS_DB`, so a session working in another repository cannot write into the bus that launched it; the step after the session that opens its pull request still runs on the launching bus. Inside a repository, a `CONSTRUCT_BUS_DB` that names a bus under `~/.construct` belonging to another repository — neither this repository's own bus nor the machine bus `~/.construct/bus.db` — is refused, and the built bus intake exits `1` with the reason and writes nothing. A path outside `~/.construct`, and the bus the supervisor pins for a worker started outside any repository, are still taken as named.

- [#1156](https://github.com/E1i/mikoshi-construct/pull/1156) [`f0dc29c`](https://github.com/E1i/mikoshi-construct/commit/f0dc29c1c4f5a4327bf4cf267db391e96722a17c) Thanks [@E1i](https://github.com/E1i)! - factory: a card's tree under the old `~/.construct/worktrees/mc-<id>` path now belongs only to the bus that made it. A second bus no longer takes that tree for its own card with the same number: it cuts `<bus>/worktrees/<id>`, unless its own `card.started` for that card names the old path. The original machine bus at `~/.construct/bus.db` keeps the old trees of the cards it already started.

- [#754](https://github.com/E1i/mikoshi-construct/pull/754) [`2dac2c3`](https://github.com/E1i/mikoshi-construct/commit/2dac2c31178e59af9ee536a0b4f112540efa8958) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake` and `construct intake --admit` add a changeset to a card's touches only for a path the package publishes, read from the `files` field of the repository's `package.json` — a `templates/` path directly and a `src/` path when `dist` is published — so a touch under `scripts/` gets none, and a repository with no `files` field gets no changeset companion

- [#1115](https://github.com/E1i/mikoshi-construct/pull/1115) [`35e69de`](https://github.com/E1i/mikoshi-construct/commit/35e69de79072ed3ea296715489d4a4337dab26d8) Thanks [@E1i](https://github.com/E1i)! - A card whose pull request closed without merge, with no pull request of it still open, no longer holds its lane, and its next admission opens a new run that launch takes; before, the start with the closed pull request kept the card running for ever and a re-admitted card was never launched. A pull request still open, or one that merged, keeps the run.

- [#684](https://github.com/E1i/mikoshi-construct/pull/684) [`b9d84b6`](https://github.com/E1i/mikoshi-construct/commit/b9d84b67aae25dc6957820a2d996c0e7f318da5a) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake` adds what every change of a kind carries to a card's touches as a correction — the README, `docs/cli.md` and a `docs/guide` page for a change to the command definitions, a changeset for published code, and the test beside a source module — each row only in a repository that keeps the file that holds it

- [#813](https://github.com/E1i/mikoshi-construct/pull/813) [`30453a2`](https://github.com/E1i/mikoshi-construct/commit/30453a20583da2f066bfab0a812610bbebd5eba8) Thanks [@E1i](https://github.com/E1i)! - `construct cost` names a cheap task closed in the window journal at or after `2026-10-12T17:04Z` in its class's note even when the journal holds no start line for it, taking the class from the task's intake line; such a task was left out silently before.

- [#697](https://github.com/E1i/mikoshi-construct/pull/697) [`28f61df`](https://github.com/E1i/mikoshi-construct/commit/28f61dfcccf5a3638fb43e480fc8a34baf9877d4) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake` reads a `creates` entry written as `<path> (ghosts)` or `<path> (plain)` as the path it creates, the same way the shift guard does, and refuses any other form (`--admit` marks it `unclear: creates`) instead of treating the whole entry as a path that does not exist

- [#812](https://github.com/E1i/mikoshi-construct/pull/812) [`4d1641c`](https://github.com/E1i/mikoshi-construct/commit/4d1641c7c81b9a225df94a612d6fdd3d4f0aec51) Thanks [@E1i](https://github.com/E1i)! - Without a connected bus — the published CLI wires none — `construct intake` counts every journal line whatever its time, so a merge line written after `2026-10-12T17:04Z` removes a `depends` or `blocks` again; the cutoff applies only when a caller wires a bus in.

- [#1100](https://github.com/E1i/mikoshi-construct/pull/1100) [`14f3320`](https://github.com/E1i/mikoshi-construct/commit/14f3320f073240581fc4d2b4036a429b77e82ca8) Thanks [@E1i](https://github.com/E1i)! - factory: a cheap card whose diff MORSE predicts for the ladder no longer returns to its session for a `Path (D-76):` line; the pull request opens and its path line reads `cheap holds as the default path of D-224`. A reason the card or the session report names still comes first. The review session now reads the pull request description, as GitHub holds it when the review starts, between `<pull-request>` markers beside the card, and a full review no longer makes a missing D-76 reason a finding.

- [#1121](https://github.com/E1i/mikoshi-construct/pull/1121) [`7be6f99`](https://github.com/E1i/mikoshi-construct/commit/7be6f9985854ddee87150de57552a794654703cf) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake --admit` admits a card whose depends are not merged yet, carrying them in its `card.admitted` beside the `card.waiting` that names them, so the bus launches it once the last one merges with no second `--admit`; only a card whose corrections need a person still waits unadmitted. A depends on a card the bus dropped is refused at admission, naming that card, instead of holding the card for ever. A depends on a read-only probe clears on the probe's `card.verified` with a report, since a probe never merges

- [#1141](https://github.com/E1i/mikoshi-construct/pull/1141) [`8c8a195`](https://github.com/E1i/mikoshi-construct/commit/8c8a195252468880a022cf76d42a6356dff6bcd3) Thanks [@E1i](https://github.com/E1i)! - `construct atlas` in a repository `construct init` made no longer writes the Engram's `mechanics` into the tracked `construct.model.json`, where they could grow the file from kilobytes to megabytes. They go into `.construct/mechanics.json`, which the construct's `.gitignore` ignores; `construct.model.json` keeps its facts, claims, hypotheses, nodes and `interpretation`, and a `mechanics` block an earlier build wrote there is dropped on the next run. Discovery gives the same mechanics for one commit, so a fresh checkout rebuilds them and draws the same Atlas. An attached repository's Engram stays where it was, under `~/.construct/engram/`.

- [#1031](https://github.com/E1i/mikoshi-construct/pull/1031) [`6c6a991`](https://github.com/E1i/mikoshi-construct/commit/6c6a991fbe1fbff22b9c5cdf3da02c85e3c1a0a6) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake` adds `scripts/tests/core/events.test.ts` to the touches of a card that touches a file under `scripts/` or `src/`, because that test reads every source file in both trees.

- [#1132](https://github.com/E1i/mikoshi-construct/pull/1132) [`e05e57f`](https://github.com/E1i/mikoshi-construct/commit/e05e57fed09edf4f34007a75acb7e47e4b758ff6) Thanks [@E1i](https://github.com/E1i)! - `construct-factory` now takes a mode. A fresh factory starts in WINDOW, with the review, launch, answer and witness workers on and merge off, so a human merges; `construct-factory --mode ghost-protocol [--hours <n>]` switches every worker on and merges under a window shard for that term, and needs an unused owner word `ghost-protocol <n>h` from `construct say`, without which it switches nothing and prints the command to run. At the end of the term the supervisor returns the factory to WINDOW by itself; `construct-factory --mode window` returns sooner and revokes the shard. `construct-factory --live <worker>` makes a queue live on an owner word `allow-live <worker>`, and `--shadow <worker>` returns it to shadow.

- [#1095](https://github.com/E1i/mikoshi-construct/pull/1095) [`265ef4d`](https://github.com/E1i/mikoshi-construct/commit/265ef4d287507a7ec2c932cefc66696693d980cf) Thanks [@E1i](https://github.com/E1i)! - `construct board`: the board reads the bus of the repository `--dir` names, at `~/.construct/<owner>--<repo>/bus.db`, where `<owner>/<repo>` comes from that repository's git remote (`origin` first; a repository without a remote gets a local id of its own). A foreign repository no longer shows another repository's lanes and cards. A machine-wide `~/.construct/bus.db` from before is still read until the repository has a bus of its own; `CONSTRUCT_BUS_DB` still names a bus outright. The bus that serves a repository keeps its database, logs and switch file in that same `~/.construct/<owner>--<repo>/`. The launchd job `scripts/bus/launchd/dev.mikoshi.bus.plist` no longer starts in a fixed checkout and no longer passes a `GH_TOKEN` for a fixed account: gh answers with its active account, and the job runs in the checkout `CONSTRUCT_FACTORY_DIR` names. Set it once with `launchctl setenv CONSTRUCT_FACTORY_DIR <checkout>` before reloading the job; without it the job exits 1 and `~/.construct/dev.mikoshi.bus.log` names the missing variable.

- [#913](https://github.com/E1i/mikoshi-construct/pull/913) [`21afabc`](https://github.com/E1i/mikoshi-construct/commit/21afabcd2f9efa5c8e7bb8c2c5f145c8cd2283d9) Thanks [@E1i](https://github.com/E1i)! - The generated `/implement` skill instructs the session to wait in the same turn after launching the ladder's Workflow, instead of ending the turn.

- [#757](https://github.com/E1i/mikoshi-construct/pull/757) [`95a076e`](https://github.com/E1i/mikoshi-construct/commit/95a076e3dfddbaa18b3d4a448f28ae33a5e69fe4) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake --draft` and `--admit` make a card `owner` when any of its touches reads risk R1, whatever `architecture/owner-merges.md` lists; the `.changeset/**` companion intake adds reads no R1 and `.changeset/config.json` does, so the card's risk line and its decision read the same risk; they never lower a card's `owner` decision to `auto`; `--admit` no longer refuses a hand-written `owner` on a card that touches no owner path

- [#1032](https://github.com/E1i/mikoshi-construct/pull/1032) [`43398de`](https://github.com/E1i/mikoshi-construct/commit/43398de7900fea1dd10f81e1f7cfa6df01827555) Thanks [@E1i](https://github.com/E1i)! - `construct intake` and `construct intake --admit` now run `bash -n -c` on every witness command and mark a witness unclear when the shell rejects it, naming the witness and the shell's message. The spawn lives in one module, `src/commands/intake/bash-syntax.ts`, the only file of intake the lint policy lets import `node:child_process`.

- [#1024](https://github.com/E1i/mikoshi-construct/pull/1024) [`a5c4b7f`](https://github.com/E1i/mikoshi-construct/commit/a5c4b7fe0162bce7ac78278ac3fe6809348389fc) Thanks [@E1i](https://github.com/E1i)! - `construct intake` now marks a witness unclear when one of its commands names `origin/main`, which moves while a run is in progress. The check now lives in the intake check, and the ghosts preflight imports it from there.

- [#1094](https://github.com/E1i/mikoshi-construct/pull/1094) [`3aa1cb2`](https://github.com/E1i/mikoshi-construct/commit/3aa1cb2e30ca6a0f9cfcd4862189958614e4388d) Thanks [@E1i](https://github.com/E1i)! - The `intake` skill that `init` and `attach` write into `.claude/skills/intake/SKILL.md` no longer names the removed `--journal` option or its `~/.construct/handoff/ghosts.jsonl` default: it says `construct intake` checks cards against the closed and merged cards the bus records, and records each parked card in the bus as one `card.admitted`.

- [#775](https://github.com/E1i/mikoshi-construct/pull/775) [`c945284`](https://github.com/E1i/mikoshi-construct/commit/c945284253ef2ecd5b996fa566183480a690a953) Thanks [@E1i](https://github.com/E1i)! - internal: `construct intake --admit` and `--move` can hand `card.admitted` and `card.moved` to an event port that a caller inside the repository supplies, after the journal line they write as before. The published CLI supplies none, so its behaviour is unchanged

- [#1129](https://github.com/E1i/mikoshi-construct/pull/1129) [`a720c89`](https://github.com/E1i/mikoshi-construct/commit/a720c899bb3d6ec6186aaeb899d7912633cb6871) Thanks [@E1i](https://github.com/E1i)! - The launchd agent `construct-factory` installs now runs `/usr/bin/env construct-factory` and finds node and the supervisor each time it starts, so upgrading the package or node no longer breaks an installed factory. Run `construct-factory` once in each repository to rewrite an agent an earlier version installed.

- [#1051](https://github.com/E1i/mikoshi-construct/pull/1051) [`e47dbbf`](https://github.com/E1i/mikoshi-construct/commit/e47dbbfae3f8ff22083e1bbad83ae4278eeb3c29) Thanks [@E1i](https://github.com/E1i)! - cli: `construct board` groups the backlog by the lane the bus last assigned each live card (`lane.assigned`), not by the parking folder its admission named, and shows every one of the bus's N chain lanes, the empty ones included; a merged, closed or dropped card shows no lane and is found through the merged and closed filters.

- [#1122](https://github.com/E1i/mikoshi-construct/pull/1122) [`5d16065`](https://github.com/E1i/mikoshi-construct/commit/5d1606584d970b850df919b78ccf16ea97d6cf13) Thanks [@E1i](https://github.com/E1i)! - A launch lease held for 10 minutes with no session started on its card now fails with the reason `launch_unstarted`, which frees the launch slot and queues the card again; before, it held the only slot until the 30-minute lease ran out. A dropped card is no longer given a lane by an admission older than its drop; a new admission after the drop lays it again.

- [#1144](https://github.com/E1i/mikoshi-construct/pull/1144) [`6ece776`](https://github.com/E1i/mikoshi-construct/commit/6ece776b8a93a744a728c8d039faaf827a3dfc3e) Thanks [@E1i](https://github.com/E1i)! - factory: a factory over a bus whose path contains `--live`, such as `~/.construct/<owner>--live-<name>/bus.db`, no longer restarts its shadow processes every few seconds. The supervisor read a process's mode by finding `--live` anywhere in its command line, and since every factory process ends its command line with `--bus <path>`, the bus path counted as the flag. Flags and script markers are now read only from the command line before the last `--bus`.

- [#807](https://github.com/E1i/mikoshi-construct/pull/807) [`b807ab3`](https://github.com/E1i/mikoshi-construct/commit/b807ab38494b9a5bff9bb7d4940adaa75576b9bc) Thanks [@E1i](https://github.com/E1i)! - `src/card/closed.ts` exports `writtenBeforeHistoryEnds`, the predicate that decides whether a journal line was written before `2026-10-12T17:04Z`, unchanged.

- [#1102](https://github.com/E1i/mikoshi-construct/pull/1102) [`9878514`](https://github.com/E1i/mikoshi-construct/commit/9878514bb0cd68babebb613017f058779bbc0040) Thanks [@E1i](https://github.com/E1i)! - factory: the bus no longer merges a card's pull request while an owner question of that card is open. The merge is denied with the reason `owner_question_open`, the detail names each open question by its id and text, and the merge task goes back to the queue without counting as a failure; it merges once the question is answered. A pull request GitHub already merged at the leased head is still recorded.

- [#1154](https://github.com/E1i/mikoshi-construct/pull/1154) [`8b4cb81`](https://github.com/E1i/mikoshi-construct/commit/8b4cb8135c11cc46f2c621a6632f41e32efc3f33) Thanks [@E1i](https://github.com/E1i)! - board: a pull request merged without the bus shows on the board as a merge past the bus only for 24 hours after its merge, and is never written into the handoff's in-flight list, which now holds only cards in work and open pull requests.

- [#1113](https://github.com/E1i/mikoshi-construct/pull/1113) [`45c67b4`](https://github.com/E1i/mikoshi-construct/commit/45c67b4cfeaef10fcea963800595212c4f245a7d) Thanks [@E1i](https://github.com/E1i)! - bus: a pull request that conflicts with `main` and whose card tree stands mid-merge (a `MERGE_HEAD`, unmerged paths) now gets an answer round that finishes that merge where it stands: the session resolves and stages every unmerged path, never runs `git merge --abort`, `git reset` or a new merge over it, and the bus commits the tree, which concludes the merge, and pushes it. When the card tree cannot be read, the answer opens a named owner wait for the pull request instead of staying silent, and spawns no session.

- [#1157](https://github.com/E1i/mikoshi-construct/pull/1157) [`aaf0101`](https://github.com/E1i/mikoshi-construct/commit/aaf010157ff2d76de0198b707f88249e0dee3a0b) Thanks [@E1i](https://github.com/E1i)! - factory: `construct-factory --mode window` now revokes the ghost-protocol shard on a real bus and exits 0. The revoke was recorded under an actor the bus does not accept, so on a live install merge went off while the shard stayed open until its term and the switch exited 1. The mode now records `shard.revoked` as `policy`: a narrowing of what the factory may do, never a word of the owner.

- [#1108](https://github.com/E1i/mikoshi-construct/pull/1108) [`7474393`](https://github.com/E1i/mikoshi-construct/commit/74743938eedb291170ff5a1a658a42b74aeab22b) Thanks [@E1i](https://github.com/E1i)! - bus: `bus:bg` and the supervisor count a process as running for a bus only when it serves that bus. A process carries the `CONSTRUCT_BUS_DB` it was started with (read from its environment through `ps -E` on macOS, `/proc/<pid>/environ` on Linux); one that names another bus — a supervisor started from an installed package for a probe, say — no longer holds this bus's lock, is not left alone in its place, and is never signalled when this bus stops its own instance. A second supervisor of the same bus is still refused, and a process whose bus cannot be read still counts for every bus.

- [#1105](https://github.com/E1i/mikoshi-construct/pull/1105) [`b30d784`](https://github.com/E1i/mikoshi-construct/commit/b30d784f728997079215d2f98bf353ab84b536ee) Thanks [@E1i](https://github.com/E1i)! - factory: the owner board no longer loses or refuses what it should show. A card's merge leaves its open decision questions open; they still close when the card is closed or dropped. `bus:request owner.wait.close` now closes a `W` wait as well as a `Q` one. An owner wait to check the proof mechanism, which names a pull request and no command, is opened instead of rejected. A session the launch node stops by fault raises a `board.alarm` naming its launch task, so a window requeue of that task is accepted, and a requeue the bus rejects is answered as refused, not done.

- [#1118](https://github.com/E1i/mikoshi-construct/pull/1118) [`6b9cdfa`](https://github.com/E1i/mikoshi-construct/commit/6b9cdfa10d97832770cb6e63f6ef193b84dd75cc) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake --admit` no longer holds a card for the owner when an amend rewords a witness from "non-zero on main" into the "red on main" form: the witness keeps its command and only gains the red-on-main claim, so it is admitted as a tightening rather than refused as a downgrade

- [#706](https://github.com/E1i/mikoshi-construct/pull/706) [`7f607e6`](https://github.com/E1i/mikoshi-construct/commit/7f607e66269c29dda044b38df5ab69f1507f2da2) Thanks [@E1i](https://github.com/E1i)! - cli: no change in behaviour — `construct intake` and `construct intake --admit` now walk the parking lanes through one shared reader instead of two copies of it

- [#696](https://github.com/E1i/mikoshi-construct/pull/696) [`410ba6e`](https://github.com/E1i/mikoshi-construct/commit/410ba6edf494c7e3dee45acc57548a6d76cb00df) Thanks [@E1i](https://github.com/E1i)! - card: `readBodyCard` in `src/card/grammar.ts` is the one reader of a pull request body's card line, accepting the line with or without a leading `card: `; `shift:merge` (merge, verdict and `--carry`), `task:merged` and `task:close` read the body through it, so a body opening with `card: #N …` is no longer refused as "not a card". The line is still written in one form, `cardLine`, without the prefix

- [#1119](https://github.com/E1i/mikoshi-construct/pull/1119) [`bb9ad7e`](https://github.com/E1i/mikoshi-construct/commit/bb9ad7e8a453e7d12df8aee340db2160dc13fa14) Thanks [@E1i](https://github.com/E1i)! - bus: a review prompt now carries the card body whose sha its task key names, read from that `card.admitted` event, not whatever body the projection held when the review started, so a review queued just after an amend no longer reads the body before it. An answer round on a `changes` verdict that GitHub shows but whose `review.recorded` the bus does not hold yet waits a tick, counting no failure, instead of answering with no findings and reading an older verdict off the pull request.

- [#1145](https://github.com/E1i/mikoshi-construct/pull/1145) [`a2e647c`](https://github.com/E1i/mikoshi-construct/commit/a2e647c2392cd3d726264d4f5fd6840ddd08dba0) Thanks [@E1i](https://github.com/E1i)! - factory: a shift session now writes its report to `.construct/report.md` inside its own card tree, which it can always write, instead of to the bus's launch directory, which a sandboxed session could not reach. The bus collects the report out of the tree before anything is staged, so the commit never carries it, whatever the repository's `.gitignore` says; it saves it where `finding:` and `question:` lines were always read from, and puts it back into the tree before a continued session. The launch shell records the session's exit code. A cheap card whose session ended with no report, or an empty one, stops with `card.stopped` code `report-missing`, naming the tree path and the exit code, and tree-pr refuses the same way instead of opening a pull request.

- [#937](https://github.com/E1i/mikoshi-construct/pull/937) [`821fb83`](https://github.com/E1i/mikoshi-construct/commit/821fb834b1768888be1d264c83efd9c88c82954c) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake` puts a test file in the risk slice of the code it is named for, and no longer in the slice of any code that shares one of its directory names. Before, every test under `scripts/tests/bus/` followed `scripts/bus/queue.ts` to the R1 slice. The bus files that decide on closing, merging and admitting a task now read R1 like `scripts/bus/queue.ts`: `admissions.ts`, `close-executor.ts`, `merge-executor.ts`, `round-limit-decision.ts` and `update-done.ts`. They read R4 before.

- [#1003](https://github.com/E1i/mikoshi-construct/pull/1003) [`3df6db5`](https://github.com/E1i/mikoshi-construct/commit/3df6db594613cf30c1ea96aad31452c50b64253f) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake`, `construct board` and `construct cost` read the bus event names and the bus database path from one shared module instead of each holding its own copy; every event string and the default bus path stay byte-identical, so nothing a command prints, writes or reads changes

- [#1126](https://github.com/E1i/mikoshi-construct/pull/1126) [`5e3116d`](https://github.com/E1i/mikoshi-construct/commit/5e3116dc31279a91076dbb1936eb8e126c80999a) Thanks [@E1i](https://github.com/E1i)! - cli: the factory script paths that `construct intake` and the risk matrix read now come from one registry module instead of each holding its own literal copy; every path value stays byte-identical, and the packed factory build gains one file, `dist/scripts/core/factory-paths.js`, which the factory scripts import; one printed line changes: the `Runs:` line of every card `construct intake` cuts with a `src/` or `scripts/` touch now also names `scripts/tests/core/factory-paths.test.ts`, which scans both trees

- [#1127](https://github.com/E1i/mikoshi-construct/pull/1127) [`48437ea`](https://github.com/E1i/mikoshi-construct/commit/48437eacf678d91e172e9a31d0c62e7bbd6a8d16) Thanks [@E1i](https://github.com/E1i)! - The factory scripts are laid out by contour: `scripts/{core,ports,policy,nodes/<name>,supervisor,window,intake,ladder,cli}/**` in place of `scripts/{bus,ghosts,shift,miko,decisions,shredder,lanes}/**`, in the repository and under `dist/scripts/**` in the package, with every file keeping its name. A factory entry runs as, for example, `node dist/scripts/core/reducer.js`; `construct-factory` runs `dist/scripts/supervisor/start.js`, `construct-intake` runs `dist/scripts/intake/intake.js`, and the launchd job is `scripts/supervisor/launchd/dev.mikoshi.bus.plist`.

- [#1053](https://github.com/E1i/mikoshi-construct/pull/1053) [`8a34374`](https://github.com/E1i/mikoshi-construct/commit/8a34374aa16137e8c9eaed8bd91ca5634450eaef) Thanks [@E1i](https://github.com/E1i)! - cli: the `card.moved` or `card.dropped` event `intake --move` writes into the bus carries a dedupe key that names the target lane, not its absolute directory, so the same log replayed in a copy of the repository at another path yields the same keys.

- [#1011](https://github.com/E1i/mikoshi-construct/pull/1011) [`bb70a92`](https://github.com/E1i/mikoshi-construct/commit/bb70a925bd99d06ded25681044c8dab0afbf42dc) Thanks [@E1i](https://github.com/E1i)! - `construct intake --admit` now derives a card's decision from the paths it touches and the paths it creates: a new R1 file listed under `creates:` makes the decision owner.

- [#1086](https://github.com/E1i/mikoshi-construct/pull/1086) [`2420840`](https://github.com/E1i/mikoshi-construct/commit/242084059653aea3a10af5d617c632de2b2b025f) Thanks [@E1i](https://github.com/E1i)! - `construct intake` names `scripts/tests/bus/journal-guard.test.ts` on the Runs line of a card that touches `src/` or `scripts/`, since that test walks both trees.

- [#1107](https://github.com/E1i/mikoshi-construct/pull/1107) [`c1b9aaf`](https://github.com/E1i/mikoshi-construct/commit/c1b9aafacb71bcc4c37a6480a3bf9106bbfdc51f) Thanks [@E1i](https://github.com/E1i)! - bus: the merge node reads the Secret scan check beside the required one. A pull request whose Secret scan is red is red to the bus, and one whose Secret scan is still running is pending, however green the required check is; a head with no Secret scan reported reads as before. The fake GH_TOKEN of the factory-off-owner-machine test is now a value the gitleaks GitHub token rule does not match.

- [#1123](https://github.com/E1i/mikoshi-construct/pull/1123) [`0e5d3cd`](https://github.com/E1i/mikoshi-construct/commit/0e5d3cdbd733525bfbc2311118e3d3b53b696646) Thanks [@E1i](https://github.com/E1i)! - bus: a card question that names an R1 path, such as a `.github/workflows` change, is no longer decided by the window under a `merge+decisions` shard, and every answer that stops a card for the owner now opens one owner wait on the board, in the same commit as the stop, with the `pnpm decisions:add --card` line that answers it

- [#1114](https://github.com/E1i/mikoshi-construct/pull/1114) [`0468c1b`](https://github.com/E1i/mikoshi-construct/commit/0468c1b5f5fe255b8e45410c5a445ef120ea867e) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake --move <card> --to <dir>` accepts a sliced stub, a parked file whose whole text is `sliced into #<child>, #<child>`, which it used to refuse for naming no `who:`. Moving one, into any directory, writes `card.dropped` with the stub's line as `reason` and the child numbers as `children`, so the parent card leaves the bus queue and its lane instead of staying queued. The bus rejects a `card.dropped` whose `children` are not card numbers other than the dropped card, or that names children without a reason.

- [#1109](https://github.com/E1i/mikoshi-construct/pull/1109) [`e17dd2b`](https://github.com/E1i/mikoshi-construct/commit/e17dd2bc667e73b0434ef6de09f8134ae8ddca2e) Thanks [@E1i](https://github.com/E1i)! - factory: a card whose pull request cannot move by itself no longer holds its lane. A card is stalled when its pull request is open, no task of the card is queued or leased, and either its merge task at the pull request's head was withdrawn (an authority denial such as `no_matrix_count_line`, or the `witness` denial) or an owner merge wait is open on the pull request. The bus raises one `board.alarm` with the reason `stalled`, naming the card, the denial's rule or reason as `cause`, and its detail. A queued card in that lane whose touches do not overlap the stalled card's, and which does not depend on it, launches. A queued card laid behind it next to another queued card moves to an empty lane. The merge decision is unchanged.

- [#1116](https://github.com/E1i/mikoshi-construct/pull/1116) [`e042f99`](https://github.com/E1i/mikoshi-construct/commit/e042f999ed5aefd83a308c18ca8a28a68f8d35e0) Thanks [@E1i](https://github.com/E1i)! - factory: the PR status step in `bus:run` reads the steps it posts one at a time instead of holding a read open across the GitHub post, so a write another bus process commits meanwhile no longer ends the step with «database is locked» and «the status step broke and recorded nothing»: its writes wait on the bus with the same busy timeout as the workers. The supervisor judges a card silent by the beats of its current life only: a card whose latest `card.started` or `card.continued` is later than its last session heartbeat is measured from that start, so a new session is no longer judged silent seconds after it starts by the last beat of the previous one.

- [#965](https://github.com/E1i/mikoshi-construct/pull/965) [`5cd8cbd`](https://github.com/E1i/mikoshi-construct/commit/5cd8cbd71c07062fa9e84f1cf30f559aa99236bb) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake` adds to a card's touches every test that imports a touched file, directly or through other modules, and for `package.json` the tests that read its scripts, without asking a person to confirm. A directory with more than six such tests is added as one `<dir>/**`. These tests do not count toward the "more than 6 touches" signal that proposes cutting a card into slices.

- [#973](https://github.com/E1i/mikoshi-construct/pull/973) [`ba9f321`](https://github.com/E1i/mikoshi-construct/commit/ba9f321ccd2580c86a66ce8af8cf42d668589ecc) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake` no longer adds the tests that cover a card's touched files to its touches. It writes them on a `Runs:` line of the card body instead: the tests the card runs, which it may also change. Two cards that share only runs are no longer counted as overlapping. A test the card must carry as a companion, such as `tests/harness-membership.test.ts` for `package.json`, stays in touches.

- [#1045](https://github.com/E1i/mikoshi-construct/pull/1045) [`8140ac4`](https://github.com/E1i/mikoshi-construct/commit/8140ac40e9c593fb1633d4ec95e9b2033af24d65) Thanks [@E1i](https://github.com/E1i)! - `construct intake` and `construct intake --admit` now refuse a card whose touches put a `/**` mask over a directory of the factory's shared code (`scripts/bus`, `scripts/core`, `src/commands/board` and the rest of one explicit list). Masks over `tests/**`, `scripts/tests/**`, `.changeset/**` and a new directory named in `creates` are still accepted. The refusal names the mask and, when the contour map lists files under that directory, proposes them in its place.

- [#1147](https://github.com/E1i/mikoshi-construct/pull/1147) [`25d0b2f`](https://github.com/E1i/mikoshi-construct/commit/25d0b2f70de48f9011db31d700279fd1e2f7f45b) Thanks [@E1i](https://github.com/E1i)! - A card tree now lives under its own bus directory, `<bus directory>/worktrees/<card>`, so card 2 of two different buses gets two different paths. A card whose tree already exists at `~/.construct/worktrees/mc-<card>` keeps it until it ends, and `CONSTRUCT_WORKTREE_HOME` still overrides the root when set.

- [#1162](https://github.com/E1i/mikoshi-construct/pull/1162) [`bf1d58c`](https://github.com/E1i/mikoshi-construct/commit/bf1d58c58972883737e9923862caea34831b3d07) Thanks [@E1i](https://github.com/E1i)! - factory: `miko:watch` now wakes the window on what changes on its own card: a `window.request.done` answering a request this window made (a tree cut that succeeds), every red `witness.recorded` and a green one after red, and a `pr.observed` where CI on a window card's pull request turns green. Before, a successful tree cut, the witness and green CI left the window asleep until someone pointed it at the card.

- [#1140](https://github.com/E1i/mikoshi-construct/pull/1140) [`5941fd7`](https://github.com/E1i/mikoshi-construct/commit/5941fd7ca60273be3639da3ae687e439741c7671) Thanks [@E1i](https://github.com/E1i)! - templates: the intake skill says how to amend an admitted card where the bus is wired: take its body with `pnpm intake --export '#N'`, edit it in a draft outside the repository and hand it in with `pnpm intake --admit <draft>`; a parking file is the draft only when one exists.

- [#1158](https://github.com/E1i/mikoshi-construct/pull/1158) [`d0e441c`](https://github.com/E1i/mikoshi-construct/commit/d0e441cd6a564ab91c526e4e7f93602ac0b766bc) Thanks [@E1i](https://github.com/E1i)! - The window hooks that `construct init` and `construct attach` write now read the handoff of their own repository, `~/.construct/<repo-id>/handoff/miko.md` beside that repository's bus, when neither `CONSTRUCT_HANDOFF` nor `CONSTRUCT_HANDOFF_DIR` names one. A session in one repository is no longer held at its stop by the `STATUS: CONTINUE` of another repository's handoff, and a repository with no handoff of its own never blocks a stop.

- [#1104](https://github.com/E1i/mikoshi-construct/pull/1104) [`203c75d`](https://github.com/E1i/mikoshi-construct/commit/203c75de1f97c1dff071a1108c8c3cf89609d785) Thanks [@E1i](https://github.com/E1i)! - factory: the witness node and the merge gate read a card's body sha and its witnesses from one admission, the latest `card.admitted` that carries the card text, so a witness record taken while a card amend has not yet reached the bus's card-body projection no longer pairs the new body's sha with the previous body's witnesses.

- [#1103](https://github.com/E1i/mikoshi-construct/pull/1103) [`ebb0f12`](https://github.com/E1i/mikoshi-construct/commit/ebb0f12e60ee670a09b32d241461b9f36a8be3dc) Thanks [@E1i](https://github.com/E1i)! - intake: a witness that cannot run is marked unclear before launch, at intake and at `--admit` alike, with the witness and the reason named. Three new reasons sit beside the unresolved command, `origin/main` and `bash -n` ones: a witness written as prose (a `→` step chain, output "in the PR body", a step done by hand), a witness whose command names a path outside the worktree it runs in (`~/…`, `$HOME`, or any absolute path, the checkout intake reads included; `/dev/`, a `-t` test-name pattern and an output redirect target are not read paths), and a witness that reads nothing the tree under test can change (no repository path, and no `pnpm`, `node`, `git` or similar tool beyond `--version` or `--help`), so its result cannot depend on the head.

## 0.43.0

### Minor Changes

- [#617](https://github.com/E1i/mikoshi-construct/pull/617) [`4a06c20`](https://github.com/E1i/mikoshi-construct/commit/4a06c20fe102c42a0d5d524ddf601675996360f9) Thanks [@E1i](https://github.com/E1i)! - cli: a parked card records the paths it creates on a `creates:` line, and `construct intake --admit` reads it back, so admitting a card does not mark a path it creates as unclear

- [#630](https://github.com/E1i/mikoshi-construct/pull/630) [`00103c8`](https://github.com/E1i/mikoshi-construct/commit/00103c842e9f8806c8dcd78e85162c20f0aac829) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake --admit` amends an admitted card whose only change is its `touches` line, writing a new `intake` line with `"source":"amend"`, while a card admitted before this release and unchanged since still writes nothing

- [#642](https://github.com/E1i/mikoshi-construct/pull/642) [`c4a579e`](https://github.com/E1i/mikoshi-construct/commit/c4a579ecba2cfe82bfadc595e3e33a25f7118eeb) Thanks [@E1i](https://github.com/E1i)! - cli: `construct atlas` discovers the code a repository's git tracks, writes it into the Engram (`construct.model.json` after `init`, `~/.construct/engram/<repo>-<hash>/` after `attach`, now `modelVersion` 5) and renders the Atlas page into `.construct/`, writing no tracked file of an attached repository; `construct graph` loses `--out`, since the page to open is the Atlas.

- [#645](https://github.com/E1i/mikoshi-construct/pull/645) [`4b72eb1`](https://github.com/E1i/mikoshi-construct/commit/4b72eb18ad59286f55d3971d067ed5b9698c03af) Thanks [@E1i](https://github.com/E1i)! - cli: in a repository `init` made, `construct atlas` writes a second view of the same Engram beside the map, `atlas-docs.html`: the stages and parts read in order, with a Map / Docs switch on both pages. An attached repository and one with neither get the map alone: the Atlas writes no documentation into a tree it does not own.

- [#650](https://github.com/E1i/mikoshi-construct/pull/650) [`6171274`](https://github.com/E1i/mikoshi-construct/commit/6171274781ca1bbe6a5680eabb788d4c59866317) Thanks [@E1i](https://github.com/E1i)! - cli: `construct atlas` makes every tracked file a component of the Engram and a node of the Atlas; a file discovery cannot read keeps its place with its relations `unknown` and the reason, and each part on the page shows its status word and reason (`unknown — not run`) beside its colour. An import of a tracked file of a type discovery does not read now resolves to that file instead of an `unknown` relation; a component of model version 5 carries `relations` and `reason`

- [#651](https://github.com/E1i/mikoshi-construct/pull/651) [`815c4c3`](https://github.com/E1i/mikoshi-construct/commit/815c4c347a493dbeb4dde0e4be92b2607f4799a8) Thanks [@E1i](https://github.com/E1i)! - cli: discovery reads imports through named adapters. The TS/JS reader is the first. The second, `sfc-script`, reads the `<script>` blocks (and an Astro-style leading `---` fence) of `.vue`, `.svelte` and `.astro` single-file components, so the relations they declare reach the Engram at their own line numbers.

- [#652](https://github.com/E1i/mikoshi-construct/pull/652) [`8990691`](https://github.com/E1i/mikoshi-construct/commit/89906917817c5ef3adc173bd683e176440ae459e) Thanks [@E1i](https://github.com/E1i)! - cli: discovery resolves a non-relative import through the repository's own configuration — the `paths` of the nearest `tsconfig.json` or `jsconfig.json` (with `baseUrl` and relative `extends`), and the workspace packages `pnpm-workspace.yaml` or the `workspaces` of `package.json` list (their `exports`, `module`, `main`, then the directory). A cross-package or aliased import becomes a relation in the Engram; a specifier no configuration names, such as an npm dependency, is still left out.

- [#644](https://github.com/E1i/mikoshi-construct/pull/644) [`52ecc5d`](https://github.com/E1i/mikoshi-construct/commit/52ecc5dcbb19042e18ff2aff62671a956a8e2150) Thanks [@E1i](https://github.com/E1i)! - cli: a node of `construct atlas` is painted held only when a test report that covers it was read here and its covering tests passed; a covering test that ran and failed reads the node absent; a node that stands only on what the repository's files say is no longer held. The Engram state of each node is now confirmed, assumption or unknown, with a reason for the last two: absent, not run, confirmed elsewhere, or written in the repository.

- [#607](https://github.com/E1i/mikoshi-construct/pull/607) [`a962328`](https://github.com/E1i/mikoshi-construct/commit/a9623282240a6d2bb7288d04d5ea2cded087e02b) Thanks [@E1i](https://github.com/E1i)! - templates: the browser lab takes `--profile <dir>` and keeps that browser profile after the run, so a login done by hand once and the extension's storage survive into later runs, and it installs the Chromium build it needs when the playwright cache lacks it

- [#602](https://github.com/E1i/mikoshi-construct/pull/602) [`f5faeff`](https://github.com/E1i/mikoshi-construct/commit/f5faeffbd1acde89ddb4df133c9734d78d5a49a1) Thanks [@E1i](https://github.com/E1i)! - templates: the browser lab's `network` command lists the requests of an extension's service worker — sent, answered or failed — while it opens a page in the same browser and listens

- [#635](https://github.com/E1i/mikoshi-construct/pull/635) [`fac93e6`](https://github.com/E1i/mikoshi-construct/commit/fac93e6711bff9b3f2b42ec8420c94cf9cce80cd) Thanks [@E1i](https://github.com/E1i)! - cli: `construct detach` leaves no trace of the guest ([#656](https://github.com/E1i/mikoshi-construct/issues/656)). When `.claude/settings.local.json` existed before `attach`, attach keeps its original bytes as a `0600` copy under `.construct/attach/<key>/` in the home directory and records the copy's path and hashes as `settingsHook.original` in `.construct/attach.json`; detach puts those bytes back when the file is still what attach left, refuses before any write when the copy is missing or does not match, and then deletes the copy. detach also removes the ladder's runtime files and browser-lab run directories the guest created, including the runs inside a `.construct/browser` that existed before attach, and leaves what was there at attach. After a byte-for-byte restore detach says the original bytes came back instead of "guard entry removed". `attach` writes the names it found in `.construct/browser` into `.construct/attach.json` as `browserHeld`, and `recordVersion` stays 2; a repository attached by an earlier build has no such list, so detaching it still leaves every run directory in a `.construct/browser` that was there at attach. `docs/cli.md` documents the record fields and the removal

- [#642](https://github.com/E1i/mikoshi-construct/pull/642) [`c4a579e`](https://github.com/E1i/mikoshi-construct/commit/c4a579ecba2cfe82bfadc595e3e33a25f7118eeb) Thanks [@E1i](https://github.com/E1i)! - cli: graph --out removed, use atlas

- [#613](https://github.com/E1i/mikoshi-construct/pull/613) [`4046087`](https://github.com/E1i/mikoshi-construct/commit/40460875421e887dd4b7da6230624dbb614d3eed) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake --move <#N> --to <dir>` moves a parked card between the parking root and its subdirectories, unchanged and under the same number, and writes an `intake-move` line to the journal; a number found in several places, or already in the target directory, is refused

- [#609](https://github.com/E1i/mikoshi-construct/pull/609) [`057de35`](https://github.com/E1i/mikoshi-construct/commit/057de35422cb16912c570fb6efcfda2407f084c1) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake` refuses a witness whose vitest `-t` argument does not compile as a regular expression, naming the witness and the compile error, because such a witness can never exit 0

- [#631](https://github.com/E1i/mikoshi-construct/pull/631) [`411125c`](https://github.com/E1i/mikoshi-construct/commit/411125c9744edc4bcb791592912712adaedec957) Thanks [@E1i](https://github.com/E1i)! - cli: `construct mutate judge` now refuses a report in which the test named in the prediction was skipped, even when other tests passed, because a skipped test cannot fail.

- [#661](https://github.com/E1i/mikoshi-construct/pull/661) [`99be14e`](https://github.com/E1i/mikoshi-construct/commit/99be14e2181eeccd100d87b03f38b90e1fbdc62d) Thanks [@E1i](https://github.com/E1i)! - The `/implement` ladder in a generated project keeps the finished diff when the base moves under a verified attempt: a clean rebase re-runs only the witnesses whose paths the base change touches plus the harness, a conflict reworks only the conflicting hunks, and a diff that does not apply starts a fresh attempt on the same rung. The run stops with `base moved` only after the base moved more than twice.

- [#606](https://github.com/E1i/mikoshi-construct/pull/606) [`dd7e93a`](https://github.com/E1i/mikoshi-construct/commit/dd7e93a7b7a85a0466b4057bb89a62f8cffec5b7) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake`: an intake whose only corrections remove dependencies the journal shows merged needs no person's confirmation and is written with confirmation `none`; any other correction still waits for one

- [#620](https://github.com/E1i/mikoshi-construct/pull/620) [`8d413e2`](https://github.com/E1i/mikoshi-construct/commit/8d413e28a8189c86ee5c60dc3b468481a21075da) Thanks [@E1i](https://github.com/E1i)! - cli: `construct mutate judge` refuses a report in which no test ran instead of judging the mutation as nothing-red, restores the file and journals nothing

- [#611](https://github.com/E1i/mikoshi-construct/pull/611) [`91cdc0b`](https://github.com/E1i/mikoshi-construct/commit/91cdc0bb6fc1000ab79044b1e3332d738078283b) Thanks [@E1i](https://github.com/E1i)! - templates: a generated project pins every typescript-eslint package to 8.71.0 in `overrides`, because 8.71.1 reports false `no-unused-vars` "only used as a type" errors (typescript-eslint#12980), and declares `minimumReleaseAgeExclude` as a block list after `minimumReleaseAgeExcludePrune`, holding the already-mature `why-is-node-running@3.2.1`, so the entries pnpm adds for a dependency younger than a day land where the project's own lint accepts them; the override is removed once a release closing typescript-eslint#12980 is older than a day

- [#632](https://github.com/E1i/mikoshi-construct/pull/632) [`ebf48d9`](https://github.com/E1i/mikoshi-construct/commit/ebf48d978f9ef86379fee8162b7dbb1c9b089c18) Thanks [@E1i](https://github.com/E1i)! - A brief's Invariant command now keeps the spaces inside its backticks exactly as written, as an Acceptance witness already did, so an invariant whose pattern needs two spaces in a row can match.

### Patch Changes

- [#643](https://github.com/E1i/mikoshi-construct/pull/643) [`42326e3`](https://github.com/E1i/mikoshi-construct/commit/42326e337f1fbd1259a51b894cdbdf27e87d5d6b) Thanks [@E1i](https://github.com/E1i)! - cli: `construct atlas` no longer refuses its own Engram when a source file imports a file that is not TypeScript or JavaScript (`.json`, `.css`, `.vue`, …), so the Atlas page is written for Mikoshi itself and for any repository with such imports.

- [#649](https://github.com/E1i/mikoshi-construct/pull/649) [`7896bf6`](https://github.com/E1i/mikoshi-construct/commit/7896bf69e3435381e4ce27c7e7004663598b7c6d) Thanks [@E1i](https://github.com/E1i)! - docs: the session under relaunch is the Operator and the interactive window is Mikoshi, with message tags `[operator]` and `[mikoshi]`

## 0.42.0

### Minor Changes

- [#591](https://github.com/E1i/mikoshi-construct/pull/591) [`f93df2c`](https://github.com/E1i/mikoshi-construct/commit/f93df2c9c1c14f9a1525ef031bf29d13f3f1c152) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake --admit` amends a card the journal already admitted when its card line, task text or witnesses changed: the card is checked with the parking grammar and gets a new `intake` line with `"source":"amend"`, instead of a report that it is already admitted. Every `intake` line now records `bodySha`, the digest of the card's text below its header; an unchanged admitted card still writes nothing.

- [#579](https://github.com/E1i/mikoshi-construct/pull/579) [`f29f0c7`](https://github.com/E1i/mikoshi-construct/commit/f29f0c7cb4334a747272967d3bbd974c2f6d6b13) Thanks [@E1i](https://github.com/E1i)! - templates: the `/implement` ladder stops with `base moved`, naming both shas, when the HEAD its harness observed after a rung is not the base pinned at preflight, and the implementer is told the base and not to move HEAD, so a run no longer carries on over a base that changed under it.

- [#571](https://github.com/E1i/mikoshi-construct/pull/571) [`d00e91c`](https://github.com/E1i/mikoshi-construct/commit/d00e91cbb966ea6bc24523a839cffdebd0942119) Thanks [@E1i](https://github.com/E1i)! - ledger: a run ledger row may carry `sketch`, the sha of the sketch its run started from or null (`ledger-row/1.2`), copied from the build's handle by step 4 of the implement skill, and `ghosts:expect-sample --sketch` reads it before the Ghost journal.

- [#585](https://github.com/E1i/mikoshi-construct/pull/585) [`5193511`](https://github.com/E1i/mikoshi-construct/commit/519351192a3aa4d32a2b3954881f8477ad6a1985) Thanks [@E1i](https://github.com/E1i)! - cli: `construct mutate judge --card <n>` appends a `mutation-judged` line — card, mutation id, outcome, whether it matched — to `--journal` (default `~/.construct/handoff/ghosts.jsonl`) after a verdict, so a task closed as verified by mutation can be checked against a mutation that ran; without `--card` nothing is written, as before.

- [#598](https://github.com/E1i/mikoshi-construct/pull/598) [`a89b489`](https://github.com/E1i/mikoshi-construct/commit/a89b48948dfe11327370833a3878e47b6cb1cadd) Thanks [@E1i](https://github.com/E1i)! - cli: inside a shift, whose session carries its card in `CONSTRUCT_CARD`, `construct mutate judge --id` without `--card` is refused before the mutated file is touched, and the refusal names the card to pass; `--baseline`, an `--id` run with `--card`, and every run outside a shift are unchanged.

### Patch Changes

- [#595](https://github.com/E1i/mikoshi-construct/pull/595) [`1c039c7`](https://github.com/E1i/mikoshi-construct/commit/1c039c7e36f79dd5ea9d41ea139be3febc37289d) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake` with `--parking` set to a subdirectory of the parking assigns a number no card already holds: the cards parked in the parking root and in every subdirectory of it count as taken, and so does every number an `intake` line in the journal names, not only the files of the `--parking` directory.

- [#589](https://github.com/E1i/mikoshi-construct/pull/589) [`4da69fd`](https://github.com/E1i/mikoshi-construct/commit/4da69fdfd9e1da22f4a95f7c12da8e1bf10be83b) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake` takes an optional `whole: "<reason>"` on a draft card; a card a person kept whole despite its seam keeps the `who` its draft proposed instead of `window`, and the parked card carries `whole: <reason>` under its seam lines. A card with an unclear field still goes to the window.

## 0.41.0

### Minor Changes

- [#570](https://github.com/E1i/mikoshi-construct/pull/570) [`4b53772`](https://github.com/E1i/mikoshi-construct/commit/4b537721e1ea2b99c4a824261d69b7266fd3eeee) Thanks [@E1i](https://github.com/E1i)! - templates: the `browser-lab` skill and `scripts/construct/browser-lab.mjs` are carried by init, sync --apply and attach; the script observes an extension or a page and exits 0 observed, 1 no content script ran, 127 could not observe.

- [#558](https://github.com/E1i/mikoshi-construct/pull/558) [`1106b00`](https://github.com/E1i/mikoshi-construct/commit/1106b002da0528ecff4cbe21516ac561dfca548e) Thanks [@E1i](https://github.com/E1i)! - cli: `construct cost --expect [--effort low|medium|high] [--json]` prints the forecast of the next run from `.construct/runs.jsonl`, the same calculation the ghost launcher uses.

- [#541](https://github.com/E1i/mikoshi-construct/pull/541) [`33d1900`](https://github.com/E1i/mikoshi-construct/commit/33d19008a9a0ba2dc71ca33458113f3d5d9c5ef4) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake --admit <parking>/<id>.md` admits a card parked before intake confirmed cards: it checks the card by facts under its own number, holds a correction until a person confirms it, and writes the card's `intake` line, so `task:start` and the shift take it.

- [#552](https://github.com/E1i/mikoshi-construct/pull/552) [`9dc5192`](https://github.com/E1i/mikoshi-construct/commit/9dc5192627305fb58a49a0c31d02f3c8eccb1ce1) Thanks [@E1i](https://github.com/E1i)! - templates: the intake skill says `construct intake` corrects a `depends` or `blocks` on a task already in main — an implement task whose merge line is in the journal, or a probe closed by its report — instead of on a closed card.

- [#545](https://github.com/E1i/mikoshi-construct/pull/545) [`bc9f30c`](https://github.com/E1i/mikoshi-construct/commit/bc9f30c2f9401fefbe56162e61f4d5ac2d7e3f9f) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake` counts complexity signals in each card — too many touches or areas, the mechanism the task runs on, a generated file with its sources, too many unclear fields — and, when two or more fire, writes the slicing principle, the signals and proposed disjoint slices into the card and holds it for the window.

- [#565](https://github.com/E1i/mikoshi-construct/pull/565) [`b34481a`](https://github.com/E1i/mikoshi-construct/commit/b34481a10df71e73e04550b39240d241e09183f2) Thanks [@E1i](https://github.com/E1i)! - templates: the `/plan` brief skeleton carries an `expect:` line on line 3, the first line `construct cost --expect --effort <class> --plain` prints, so a repository's entry card and `parseExpect` read the forecast from it.

- [#554](https://github.com/E1i/mikoshi-construct/pull/554) [`40a41d3`](https://github.com/E1i/mikoshi-construct/commit/40a41d345d857ae9f1ed23543e9bc4805a37e40a) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake` writes a `risk: R<n>` line into every card, read from its `touches`: R1 for the ladder mechanism, for anything `init`, `attach`, `sync` or `detach` write into another repository and for the security invariants; R4 for documentation, tests, logs and scripts outside the gate. When a card mixes R1 with R3–R4 work and the split signal proposed no slices, intake proposes a risk seam — `seam: risk` and one `slice:` line per side with its level, a generated file kept with its sources and a template with its twin, named capability / delivery when that is the cut — and holds the card for the window. It only proposes; the card line is unchanged.

- [#564](https://github.com/E1i/mikoshi-construct/pull/564) [`642a924`](https://github.com/E1i/mikoshi-construct/commit/642a924356999ddcb9274bd959ed795fe9a3afca) Thanks [@E1i](https://github.com/E1i)! - intake: the complexity seam keeps a generated file with its sources and a template with its twin in one slice; when its slices would still hold R1 together with R3–R4 work it proposes none and the risk seam is offered; a proposed risk seam waits for the same `--confirm` token as corrections. `scripts/ghosts/**` and `scripts/shift/**` read as R2, except the approval and launch gate (`approval.ts`, `hash.ts`, `launch.ts`), which is R1.

### Patch Changes

- [#547](https://github.com/E1i/mikoshi-construct/pull/547) [`2f5f849`](https://github.com/E1i/mikoshi-construct/commit/2f5f849feb0eafd87b60dc97d952fd22fac9900b) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake` keeps a `depends` or `blocks` on a task that is done but not merged and removes it only when a merge line names the task.

- [#567](https://github.com/E1i/mikoshi-construct/pull/567) [`f09f4b6`](https://github.com/E1i/mikoshi-construct/commit/f09f4b638443514a55fe0f37f8ba094aa95f642f) Thanks [@E1i](https://github.com/E1i)! - `construct cost --expect` names what raises a `none` reading: below five counted runs the line adds how many more done runs at that selection it takes, as in `expect: none — n=4 for effort medium; 1 more done run at effort medium raises it`.

- [#543](https://github.com/E1i/mikoshi-construct/pull/543) [`a49775c`](https://github.com/E1i/mikoshi-construct/commit/a49775c80669acd99b3a2c28300eac2202c86346) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake` counts a witness command named by an absolute path to an existing file, such as `/usr/bin/env`, as resolved instead of marking it unclear.

- [#548](https://github.com/E1i/mikoshi-construct/pull/548) [`b06e7cc`](https://github.com/E1i/mikoshi-construct/commit/b06e7cca0c48bb22959d2806623c6fb60bd11dfa) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake` checks every backticked command of a witness, not only the first, and counts an absolute command path as resolved only when it names an executable file.

## 0.40.0

### Minor Changes

- [#518](https://github.com/E1i/mikoshi-construct/pull/518) [`8c20c37`](https://github.com/E1i/mikoshi-construct/commit/8c20c37fdbbfe949b9895a169faccc051c6e6cbf) Thanks [@E1i](https://github.com/E1i)! - templates: the `/implement` skill says `agreedSha256` is the sha256 of the whole agreed text, `Sketch:` line included, and no longer calls it the approved hash. ghosts: the approval hash of a brief leaves out its `Sketch:` line and the approval line stores the approved sketch's full sha, so `pnpm ghosts:launch` starts a sketch rebased onto a newer `origin/main` without a new approval when `git range-diff` shows every commit as `=`, and refuses it with `re-approve` otherwise; an approval written under the earlier rule is refused once with `re-approve`, and the `event:task` journal line gains `approvedSha256`, `approvedSketch` and `rangeDiff`.

- [#520](https://github.com/E1i/mikoshi-construct/pull/520) [`dcbc016`](https://github.com/E1i/mikoshi-construct/commit/dcbc01600e299c22a5b50695fc9a351b8af6767b) Thanks [@E1i](https://github.com/E1i)! - templates: discovery writes an attached repository's high-effort areas to `.construct/high-effort-areas.md` and `/implement` reads them there, instead of from a CLAUDE.md section nobody fills.

- [#524](https://github.com/E1i/mikoshi-construct/pull/524) [`11c6900`](https://github.com/E1i/mikoshi-construct/commit/11c69004c308ab7ee4d284083766511c44d0c4b6) Thanks [@E1i](https://github.com/E1i)! - templates: `construct attach` now writes a second file beside the commit guard, `.construct/shell-parser.mjs`, which holds the guard's reader of the command line, and `construct detach` removes it; the guard imports it inside the checked call, so a missing parser refuses with exit 2, and the refusals are unchanged.

- [#532](https://github.com/E1i/mikoshi-construct/pull/532) [`5a836c7`](https://github.com/E1i/mikoshi-construct/commit/5a836c76cd748357dac2002491ffd44cc9560859) Thanks [@E1i](https://github.com/E1i)! - cli: `construct.model.json` goes to `modelVersion` 4 with stages, nodes and links, versions 1 to 3 still read with the lists empty, and an older build reads version 4 as ahead of it.

- [#514](https://github.com/E1i/mikoshi-construct/pull/514) [`95bf0d2`](https://github.com/E1i/mikoshi-construct/commit/95bf0d21c4f22b946e99eb4af3a74300cd05d1cf) Thanks [@E1i](https://github.com/E1i)! - cli: `init` refuses a repository that `attach` holds — with `.construct/attach.json` present, readable or not, it writes nothing and says to run `construct detach` first.

- [#536](https://github.com/E1i/mikoshi-construct/pull/536) [`b1d96b2`](https://github.com/E1i/mikoshi-construct/commit/b1d96b24b215459aecb6c2170225b108b6a7cfee) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake` parks no card whose corrections a person has not confirmed: it prints them with a token and exits `2`, `--confirm <token>` parks the cards as shown, `--auto-confirm` (off by default) parks them at once, and every parked card gets an `intake` line in `--journal` with its confirmation and corrections.

- [#534](https://github.com/E1i/mikoshi-construct/pull/534) [`433fea5`](https://github.com/E1i/mikoshi-construct/commit/433fea5b0122e6d63936d212fa6213f2ea8f44ff) Thanks [@E1i](https://github.com/E1i)! - `construct intake` checks each card against the repository and the journal and writes every correction into the card as `corrected: <field> — <was> → <now> — <reason>`.

- [#531](https://github.com/E1i/mikoshi-construct/pull/531) [`1cc512b`](https://github.com/E1i/mikoshi-construct/commit/1cc512b4615efce9eeca75e76e6919507d364337) Thanks [@E1i](https://github.com/E1i)! - `construct intake` turns a draft of sliced cards into parking cards: it assigns the next numbers free in the parking and among the pull requests and issues `--taken` lists, writes each card in the parking format, marks every field the retelling left unclear as an `unclear:` line and keeps such a card with `who: window`, and parses every card back with the card grammar before writing. The `intake` skill slices a person's retelling into that draft, and `attach` now carries it as a tenth carrier.

- [#533](https://github.com/E1i/mikoshi-construct/pull/533) [`6dad0a2`](https://github.com/E1i/mikoshi-construct/commit/6dad0a2b3924e0c7a7a7efefbc3ef7d2f4c7defc) Thanks [@E1i](https://github.com/E1i)! - templates: the `/implement` ladder runs on a red base whose failures are identified and pinned, and passes a rung that adds no failure; a base red in a way that cannot be identified still runs nothing.

### Patch Changes

- [#539](https://github.com/E1i/mikoshi-construct/pull/539) [`740f828`](https://github.com/E1i/mikoshi-construct/commit/740f828d88054148b2ee1126d487fd77d7886a03) Thanks [@E1i](https://github.com/E1i)! - skill: the intake skill writes the taken numbers to a file beside the draft and passes `--taken <file>` instead of piping them, names `pnpm --silent dev intake` for the repository that builds construct, and describes the confirmation gate: exit `2` with a token, `--confirm <token>`, `--auto-confirm` off by default, the `intake` journal line, and a confirmed card keeping the draft's `who`.

- [#538](https://github.com/E1i/mikoshi-construct/pull/538) [`e7d9cb9`](https://github.com/E1i/mikoshi-construct/commit/e7d9cb9784ab2ce76c842bef505e38cf22f02db2) Thanks [@E1i](https://github.com/E1i)! - cli: `construct intake --taken -` and `construct board --prs -` wait for a slow producer on stdin instead of refusing with EAGAIN.

## 0.39.0

### Minor Changes

- [#498](https://github.com/E1i/mikoshi-construct/pull/498) [`a459805`](https://github.com/E1i/mikoshi-construct/commit/a459805f6448d1aec3b68527a59fdb2459bf8d88) Thanks [@E1i](https://github.com/E1i)! - cli: `attach` refuses a repository that already holds `.construct/attach.json`, whether or not its carriers are still there, and leaves the record as it was

- [#504](https://github.com/E1i/mikoshi-construct/pull/504) [`c0db020`](https://github.com/E1i/mikoshi-construct/commit/c0db020ac8ad242b411e6b0422d87717036a2548) Thanks [@E1i](https://github.com/E1i)! - templates: `init` and `attach` also write `scripts/construct/check-baseline.mjs`, which runs every harness step even after a red one and prints, for each step, the eslint, Vitest, Jest or tsc failures it recognises (`null` when it recognises none) and the sha256 of the whole set; nothing calls it yet.

- [#495](https://github.com/E1i/mikoshi-construct/pull/495) [`cd991cc`](https://github.com/E1i/mikoshi-construct/commit/cd991ccf05bbde299dd06a1ab67733eacc64d901) Thanks [@E1i](https://github.com/E1i)! - cli: `construct cost` ends with a signal block per class of finished cheap task — the median tokens (input, cache writes and output; cache reads left out) and minutes from five tasks or more, or none with the count below that

- [#511](https://github.com/E1i/mikoshi-construct/pull/511) [`3de32f4`](https://github.com/E1i/mikoshi-construct/commit/3de32f455bdcd876bd5147b0e7ed999f3e092e17) Thanks [@E1i](https://github.com/E1i)! - templates and cli: the `/implement` entry card's `EXPECT` names what it covers — `ladder: <forecast> · brief, review not recorded` — so it no longer reads as the cost of the whole task; `construct cost` prints its run, multi-run and turn-journal totals in tokens without cache reads (input, cache writes and output), the unit of the step split and the forecasts, and names that unit on the total line, so a total from before this release is larger than the same run reads now

- [#494](https://github.com/E1i/mikoshi-construct/pull/494) [`e7609f7`](https://github.com/E1i/mikoshi-construct/commit/e7609f733ba4be64ff7a5dec734fb868c59b4de4) Thanks [@E1i](https://github.com/E1i)! - templates: /implement's report names the rung the run passed on, and says so when no rung passed

- [#508](https://github.com/E1i/mikoshi-construct/pull/508) [`d380646`](https://github.com/E1i/mikoshi-construct/commit/d380646257489cffd222aa14da31d6837a50e28e) Thanks [@E1i](https://github.com/E1i)! - templates: `/implement` prints an entry card before the first token is spent and ends its report with the same card, whose CONTRACT and EXPECT repeat the entry's byte for byte

- [#497](https://github.com/E1i/mikoshi-construct/pull/497) [`5daeac6`](https://github.com/E1i/mikoshi-construct/commit/5daeac67e3572967a772edcb5c855f77d448b816) Thanks [@E1i](https://github.com/E1i)! - cost: the cheap forecast also counts window tasks. `task:close` records when a task ended and each session it used with the project key its session file lies under, and the sample reads those sessions under that key. A session recorded under two tasks counts for neither, and `construct cost` names each task it leaves out, including a close without a verification word.

### Patch Changes

- [#501](https://github.com/E1i/mikoshi-construct/pull/501) [`f564649`](https://github.com/E1i/mikoshi-construct/commit/f5646491757e1030680b069645e5d7c815af4ca3) Thanks [@E1i](https://github.com/E1i)! - ghosts: `pnpm ghosts:hash` runs `check-acceptance build` on the brief's `/implement` text first and prints no hash when the build fails, naming its first error; when the build passes it prints the whole line for the `.approved-sha256` file, `approved /implement text sha256: <hash> (<date>, <approver>; sketch <short sha>|none)`, instead of the bare hash. The approver is `--by <name>`, else `git config user.name`; with neither it refuses and prints no hash

- [#496](https://github.com/E1i/mikoshi-construct/pull/496) [`38a2c3e`](https://github.com/E1i/mikoshi-construct/commit/38a2c3e31999d6a014d27cea0316cffe1c032f75) Thanks [@E1i](https://github.com/E1i)! - cli: the cheap forecast in `construct cost` names its source, Claude Code shift sessions, on its EXPECT line

- [#492](https://github.com/E1i/mikoshi-construct/pull/492) [`a7a8d5a`](https://github.com/E1i/mikoshi-construct/commit/a7a8d5a25fef93ac78a80d814c8631c5427ff26e) Thanks [@E1i](https://github.com/E1i)! - cost: one reader counts a Claude Code session file's tokens for both the step split and the cheap forecast, and the cheap forecast counts them in the ladder's unit — input, cache writes and output, cache reads left out

- [#505](https://github.com/E1i/mikoshi-construct/pull/505) [`f09b1c9`](https://github.com/E1i/mikoshi-construct/commit/f09b1c9b2da8acf1b8de9695724d040e598f5fb6) Thanks [@E1i](https://github.com/E1i)! - ghosts: `pnpm ghosts:expect-sample --effort <e>` prints the brief's `expect:` line from the one sample the brief and the launcher use — the done runs of that effort that `parseLedgerLine` accepts — followed by its sources and every reason a row was left out. The class is optional. A missing ledger or journal, or a class no journal line carries, is named as the reason (`runs not recorded in <ledger>`, `class not recorded on <N> lines in <journal>`) instead of a bare `n=0`. Rows the parser rejects are counted and named (`<N> rows the ledger parser rejects not counted in <ledger>`). Briefs that counted raw rows printed n=64 where this line prints n=58 on the same ledger: the 6-row difference is exactly those rejected old-schema rows. `parseExpect` reads a forecast line that carries this tail.

- [#510](https://github.com/E1i/mikoshi-construct/pull/510) [`29f982c`](https://github.com/E1i/mikoshi-construct/commit/29f982c5a68755b65e5939b42188744d525e34de) Thanks [@E1i](https://github.com/E1i)! - ghosts: `pnpm ghosts:launch` carries a Ghost's ledger lines into the main checkout's `.construct/runs.jsonl` as soon as its session ends, keyed by run, so a later carry adds no duplicate and a Ghost worktree removed by hand no longer takes its run with it. A carry that fails is named on the launcher's line for that task, and the status row is still freed. `architecture/window.md` now says Ghost worktrees are removed only with `pnpm ghosts:cleanup`, never `git worktree remove`.

- [#502](https://github.com/E1i/mikoshi-construct/pull/502) [`4570316`](https://github.com/E1i/mikoshi-construct/commit/45703165cb7dfe8f20fad8e3136d4199dada37f3) Thanks [@E1i](https://github.com/E1i)! - ghosts: the owner-merged kind `ghosts` names the 13 files that change the ladder, approval, merge or security instead of all of `scripts/ghosts/**`, and the other 15 are listed as plain; a file under `scripts/ghosts/` in neither list turns the harness red until it is classified. `architecture/owner-merges.md` is itself owner-merged, under `own-instructions`.

## 0.38.0

### Minor Changes

- [#483](https://github.com/E1i/mikoshi-construct/pull/483) [`235f3bb`](https://github.com/E1i/mikoshi-construct/commit/235f3bbe8f9d26913e4d7dcb2b4d1a745d5c07fc) Thanks [@E1i](https://github.com/E1i)! - templates: `/implement` opens its report with `contract:`, `expect:`, `action:` and `result:`, in that order, each carried from the build's handle, the Workflow run and `.construct/runs.jsonl`; a value no record holds reads `<what> not recorded <where>`, and `expect:` says `expect not recorded in .construct/runs.jsonl` instead of a forecast of the agent's own

## 0.37.0

### Minor Changes

- [#480](https://github.com/E1i/mikoshi-construct/pull/480) [`21f9059`](https://github.com/E1i/mikoshi-construct/commit/21f9059f9f00dd63f4b42a9cb7ef9d8649523004) Thanks [@E1i](https://github.com/E1i)! - cli: `attach` no longer counts a `.construct/` directory as something to attach to: a repository holding nothing but `.construct/`, empty or not, is refused with nothing to attach, as a repository holding only a README already was

- [#482](https://github.com/E1i/mikoshi-construct/pull/482) [`84d86c6`](https://github.com/E1i/mikoshi-construct/commit/84d86c6dc1ea0fc584101afb008ac1341b2c3262) Thanks [@E1i](https://github.com/E1i)! - templates: `attach --entry` has the agent read how the repository names its branches and writes its commits from its history instead of asking: each convention is reported as an observed share with its count and the command that counted it, and a history too small to count, or one where no form holds at least 60%, is said as such, with its search; an absent upstream, `FETCH_HEAD` or interpreter now points to the same rule as every other absence

## 0.36.0

### Minor Changes

- [#475](https://github.com/E1i/mikoshi-construct/pull/475) [`4ebe900`](https://github.com/E1i/mikoshi-construct/commit/4ebe900ddcb7597af19456f31cea3cbd128c9f28) Thanks [@E1i](https://github.com/E1i)! - templates: `attach --entry` has the agent prove every absence it reports — a suite CI does not run, a step left out, no hooks — with the search that reached the CI step or the call where the value decides and what that search returned, and say `not determined` when the search stopped at a config file or a loader

## 0.35.0

### Minor Changes

- [#463](https://github.com/E1i/mikoshi-construct/pull/463) [`86cfe6e`](https://github.com/E1i/mikoshi-construct/commit/86cfe6e9c1b731daf49071a85f327baf6d4a3398) Thanks [@E1i](https://github.com/E1i)! - templates: a browser witness carrier, `scripts/construct/browser-witness.mjs`, starts a dev server on a free port, opens its pages in system Chrome at the widths asked for, and exits 0 when every assertion holds, 1 when one is false and 127 when it could not observe (`could not observe: …`) or was called wrongly (`usage error: …`); `init` and `attach` write it

- [#471](https://github.com/E1i/mikoshi-construct/pull/471) [`2bfdb52`](https://github.com/E1i/mikoshi-construct/commit/2bfdb5295c6bf909891e027fed56c7e546fe1c5b) Thanks [@E1i](https://github.com/E1i)! - templates: the commit guard `attach` installs refuses with exit 2 on everything but an explicit allow, so input that is not a JSON object or an error while checking a call no longer exits 1, on which Claude Code runs the `git commit` anyway

- [#459](https://github.com/E1i/mikoshi-construct/pull/459) [`d6280bf`](https://github.com/E1i/mikoshi-construct/commit/d6280bf0687b93a826f7935d01c2b02ae7df6af0) Thanks [@E1i](https://github.com/E1i)! - templates: `attach --entry` and `/construct-discover` have the agent name, before anything is installed, the Python version a repository needs and the file it came from, the interpreter and the command that selects it, and which locked packages build from source, what that build needs and for which architecture

- [#472](https://github.com/E1i/mikoshi-construct/pull/472) [`a73d5f8`](https://github.com/E1i/mikoshi-construct/commit/a73d5f86c2869e5302d33e1ab11cc11178f333f7) Thanks [@E1i](https://github.com/E1i)! - cli: `construct board` adds the columns `EXPECT` (`expect not recorded in .construct/runs.jsonl` on a ladder row) and `ACTUAL` (the run's tokens and seconds) after `NEXT`; `--json` is unchanged

- [#473](https://github.com/E1i/mikoshi-construct/pull/473) [`90bf98c`](https://github.com/E1i/mikoshi-construct/commit/90bf98cfe0f34face12f2662aed5d58bbda2a5f2) Thanks [@E1i](https://github.com/E1i)! - cli: `construct cost` keeps the steps of each ledger run — role, attempt, effort, tokens, seconds — in `.construct/steps.jsonl`, so a run's split survives after Claude Code clears its session files.

### Patch Changes

- [#460](https://github.com/E1i/mikoshi-construct/pull/460) [`38ac698`](https://github.com/E1i/mikoshi-construct/commit/38ac69839d23367a1e8a10c881f64b018e8abd37) Thanks [@E1i](https://github.com/E1i)! - ghosts: `pnpm ghosts:cleanup` appends a worktree's ladder ledger lines that the main tree's `.construct/runs.jsonl` lacks before it removes the worktree, keeps the worktree when they cannot be written, and `--ledger-only` carries them without removing anything

- [#474](https://github.com/E1i/mikoshi-construct/pull/474) [`30c3a92`](https://github.com/E1i/mikoshi-construct/commit/30c3a9288d973cc8a79623169ca08b8796db31eb) Thanks [@E1i](https://github.com/E1i)! - cli: `construct cost` takes a run's step only from the agent's workflow phase, never from its type; an agent whose phase is not a step is reported unread and its run is not written to the step cache

## 0.34.0

### Minor Changes

- [#456](https://github.com/E1i/mikoshi-construct/pull/456) [`2400dcb`](https://github.com/E1i/mikoshi-construct/commit/2400dcb84e187b8be4a8e59744da0765585e773f) Thanks [@E1i](https://github.com/E1i)! - templates: the `/implement` ladder stops on a witness that fails as on the base only when it does so on two rungs in a row; on one rung the ladder goes on to the next, and a witness the shell cannot run still stops the run at once

## 0.33.1

### Patch Changes

- [#446](https://github.com/E1i/mikoshi-construct/pull/446) [`8fda43b`](https://github.com/E1i/mikoshi-construct/commit/8fda43b14a55a1fad83f50f1509209008e8a76a4) Thanks [@E1i](https://github.com/E1i)! - cli: `construct board` reads a `--prs` list with a null check as unreadable and still prints the board (exit 0), keeps pull request titles whole, and sorts a time ahead of now as the newest in its group

## 0.33.0

### Minor Changes

- [#430](https://github.com/E1i/mikoshi-construct/pull/430) [`dcf29e3`](https://github.com/E1i/mikoshi-construct/commit/dcf29e3c4ba611c9aaf80c941a7bf70e11e52e40) Thanks [@E1i](https://github.com/E1i)! - attach: the commit guard also refuses a commit, push, merge, rebase or tag behind `env -S`, `nice` and `xargs`, or spelled with `$'…'` or `$"…"`

- [#424](https://github.com/E1i/mikoshi-construct/pull/424) [`44b8ae5`](https://github.com/E1i/mikoshi-construct/commit/44b8ae5d8431e44253bc8f9328d71ee33e95ec77) Thanks [@E1i](https://github.com/E1i)! - templates: open questions move out of `AGENTS.md` into `architecture/open-questions.md`, so they stop loading into every session — `AGENTS.md` keeps one line pointing there, `sync` leaves an already-filled block where it was, and the next `/construct-discover` moves it

- [#428](https://github.com/E1i/mikoshi-construct/pull/428) [`4b09370`](https://github.com/E1i/mikoshi-construct/commit/4b093704e9c6d29fac1a04372a37feb42c4dc8fd) Thanks [@E1i](https://github.com/E1i)! - templates: /plan reads each task's risk from what the change does before choosing its contour, and a critical sign asks for the ladder path and a human who approves the brief

- [#443](https://github.com/E1i/mikoshi-construct/pull/443) [`9401d7c`](https://github.com/E1i/mikoshi-construct/commit/9401d7c1d33d6d6408a6a23b221eac5f0b4c2824) Thanks [@E1i](https://github.com/E1i)! - cli: `construct board` shows where each task stands in a repository from the ladder runs in `.construct/runs.jsonl` and a pull request list handed over with `--prs`, and writes no file

- [#441](https://github.com/E1i/mikoshi-construct/pull/441) [`f99a1d2`](https://github.com/E1i/mikoshi-construct/commit/f99a1d29cb046aab8c33f9d9f8c6b133b6c747d0) Thanks [@E1i](https://github.com/E1i)! - cli: the review-verdict contour moves to `review-verdict/2` — a verdict now carries `tree`, the tree it reviewed, and this repository's `ghosts:verdict` refuses it unless that is the tree of the pull request commit; journal lines written under `/1` still read

## 0.32.0

### Minor Changes

- [#421](https://github.com/E1i/mikoshi-construct/pull/421) [`09e3180`](https://github.com/E1i/mikoshi-construct/commit/09e31805b8cf7ba7c5fb79e3d4509c053c2f71e0) Thanks [@E1i](https://github.com/E1i)! - templates: `/implement` starts from the sketch a brief names — the args carry the sketch's tree, a staged sketch is the expected base diff, anything beyond it is a red base, and a staged tree that is not the sketch's stops the run as unverified with both trees named

- [#419](https://github.com/E1i/mikoshi-construct/pull/419) [`a54a139`](https://github.com/E1i/mikoshi-construct/commit/a54a139a498134cbcbd5da397283b658014f153d) Thanks [@E1i](https://github.com/E1i)! - cost: the ledger-row contour is 1.1 — a row may carry `agreedSha256` and `argsSha256`, each 64 lowercase hex, and `construct cost` refuses a row whose hash has another form, naming the field; rows without them read as before; step 4 of the /implement skill copies both from the build handle into the row

## 0.31.0

### Minor Changes

- [#404](https://github.com/E1i/mikoshi-construct/pull/404) [`1f3681b`](https://github.com/E1i/mikoshi-construct/commit/1f3681b2cc164ddcb1909f7a53e46139f81ab739) Thanks [@E1i](https://github.com/E1i)! - templates: the /implement ladder reads its args by path and sha256 — check-acceptance build --out writes .construct/implement-args.json and prints a handle, the Workflow receives the handle and never the file, the harness reports the file's sha256 on every call and extracts each witness through a witness mode that refuses another hash, and a mismatch ends the run as args unverified

- [#409](https://github.com/E1i/mikoshi-construct/pull/409) [`82fb68f`](https://github.com/E1i/mikoshi-construct/commit/82fb68fe899aa481d10e665081373ff5245baf71) Thanks [@E1i](https://github.com/E1i)! - cli: contract/contours/ledger-row.schema.json records the run ledger row and construct cost refuses a row whose run is present but not a non-empty string; the launcher, the watch and the board read the same shape through parseLedgerLine

- [#398](https://github.com/E1i/mikoshi-construct/pull/398) [`b40da12`](https://github.com/E1i/mikoshi-construct/commit/b40da127c8ee385bcbf020b5b58cd87146c96afd) Thanks [@E1i](https://github.com/E1i)! - cli: the commit guard attach installs finishes its stdin read without a top-level await, and every hook script this repository ships is linted for a synchronous stdin read

- [#396](https://github.com/E1i/mikoshi-construct/pull/396) [`dd4c32c`](https://github.com/E1i/mikoshi-construct/commit/dd4c32c4cbd6cadd183a51ac2392162a4706e2e3) Thanks [@E1i](https://github.com/E1i)! - cli: cost reports the turn journal that this repository's Claude Code hooks write to .construct/turns.jsonl, as turns, sessions, main-thread and subagent usage, unmeasured turns and gaps, and reads an absent journal as not recorded

### Patch Changes

- [#408](https://github.com/E1i/mikoshi-construct/pull/408) [`9f9973a`](https://github.com/E1i/mikoshi-construct/commit/9f9973aa2fcb0f6d78cdd3fc7a5515571685ec90) Thanks [@E1i](https://github.com/E1i)! - templates: the /implement ladder extracts each witness by its sha256 instead of its position, so a handle that drops or reorders a criterion no longer runs another criterion's command; check-acceptance witness takes --witness-sha256 in place of --n

## 0.30.0

### Minor Changes

- [#392](https://github.com/E1i/mikoshi-construct/pull/392) [`16d379e`](https://github.com/E1i/mikoshi-construct/commit/16d379e630122d04f5d14cd04be0ec821a9d6e4a) Thanks [@E1i](https://github.com/E1i)! - cli: upgrade the CLI before running detach on a repository this release attached, because attach now writes a PreToolUse guard into the untracked `.claude/settings.local.json` that refuses the agent a `git commit`, push, merge, `rebase` or tag, recordVersion becomes 2, and an older detach refuses that record and removes nothing while `detach` here takes exactly that entry out

- [#389](https://github.com/E1i/mikoshi-construct/pull/389) [`a4f3a92`](https://github.com/E1i/mikoshi-construct/commit/a4f3a9237969202633b35608baf25ccdf5ee1560) Thanks [@E1i](https://github.com/E1i)! - cli: attach --entry prints the protocol by which the agent reads a repository and proposes one harness the owner answers yes or no; the no-harness refusal names it, and a collision labels each existing path construct's own or not recognised against the known set of earlier files and prints the one command that deletes only the recognised ones and runs attach again

## 0.29.0

### Minor Changes

- [#381](https://github.com/E1i/mikoshi-construct/pull/381) [`e6b86a3`](https://github.com/E1i/mikoshi-construct/commit/e6b86a3eebd349ca0e5b6f7f6258f679f696f722) Thanks [@E1i](https://github.com/E1i)! - cli: attach refuses a harness whose first word is not a command on PATH (a script name such as `quality`, or `vitest` from `node_modules/.bin`) and prints the command to use instead, and warns when the harness edits files (`:fix`, `--fix`, `--write`)

## 0.28.0

### Minor Changes

- [#363](https://github.com/E1i/mikoshi-construct/pull/363) [`7522771`](https://github.com/E1i/mikoshi-construct/commit/75227713f7a4e84a2b65ab16d28c3a33be9d00b2) Thanks [@E1i](https://github.com/E1i)! - The ladder counts a declared contract check as run only when the harness reports it under the exact command declared in AGENTS.md; a check reported under any other command is `contract check failed`, with both commands named.

- [#374](https://github.com/E1i/mikoshi-construct/pull/374) [`89b3a6b`](https://github.com/E1i/mikoshi-construct/commit/89b3a6b4059d9d040c8ee71bf12301b620db2599) Thanks [@E1i](https://github.com/E1i)! - cli: `construct detach` removes `.construct/` only when `attach` created it. `attach` records this as `ledgerCreated` in `.construct/attach.json`. Before, detach removed an empty `.construct/` that already existed before attach, a directory it had no record of creating. A record written before this field existed does not say, so detach leaves `.construct/` in place.

- [#372](https://github.com/E1i/mikoshi-construct/pull/372) [`183e731`](https://github.com/E1i/mikoshi-construct/commit/183e731be2beed6660d350c146b79bb59f8cc365) Thanks [@E1i](https://github.com/E1i)! - templates: the discovery protocol's inventory step reads every README, at the root and in each app, from start to end before it writes down how to install, run or test anything. Before, it named the configs and entry points but not the README, and a partial read left out the environment and the dev server commands that the README stated.

- [#362](https://github.com/E1i/mikoshi-construct/pull/362) [`eb735e7`](https://github.com/E1i/mikoshi-construct/commit/eb735e7a5d3abdb42c349651b48c2cb04979619c) Thanks [@E1i](https://github.com/E1i)! - The harness agent reads a pytest skip or expected failure added to a test as a weakened test: `@pytest.mark.skip`, `@pytest.mark.skipif` and `@pytest.mark.xfail`, with or without parentheses, and `pytest.skip(` / `pytest.xfail(` calls. Before, only `.skip(` and `.only(` were named, which a bare `@pytest.mark.skip` does not match.

- [#361](https://github.com/E1i/mikoshi-construct/pull/361) [`2cb8c27`](https://github.com/E1i/mikoshi-construct/commit/2cb8c27bb08991dc187de01e865984729f55b12f) Thanks [@E1i](https://github.com/E1i)! - The `/implement` skill uses `.construct/implement-agreed.txt` as it is when the file already exists, instead of rewriting it from `$ARGUMENTS`. The Ghost launcher now writes that file from the approved brief before the session starts, so the agent no longer retypes the text the witnesses are parsed from.

- [#375](https://github.com/E1i/mikoshi-construct/pull/375) [`43e1a9d`](https://github.com/E1i/mikoshi-construct/commit/43e1a9d9c40d31676092f0d1e249665b04c49a65) Thanks [@E1i](https://github.com/E1i)! - templates: the ladder script is now `scripts/construct/implement.workflow`, with no `.mjs`. What to do: in a repository made by `init`, run `construct sync --apply`. It removes `scripts/construct/implement.workflow.mjs` when its bytes are still what was recorded and writes the new path; sync reports this as the new class `moved`, and `--json` lists it under `retired`. If you edited the old file, sync writes neither path and reports both as `conflict`; move your edits across by hand. In an attached repository, run `construct detach`, then `construct attach`. Why: the script ends with a top-level `return`, the format the Workflow runtime runs, and a repository whose harness is `eslint .` parsed the `.mjs` and went red on its first check after attach. ESLint does not lint a file without a JavaScript extension, so the generated `eslint.config.mjs` no longer needs, and no longer carries, the `scripts/construct/*.workflow.mjs` ignore.

## 0.27.0

### Minor Changes

- [#332](https://github.com/E1i/mikoshi-construct/pull/332) [`6c7c143`](https://github.com/E1i/mikoshi-construct/commit/6c7c143caf3992af7e62fdcd29b952a816652e25) Thanks [@E1i](https://github.com/E1i)! - templates: the `/implement` ladder now reads the `Contract paths:` and `Contract check:` lines from the repository's AGENTS.md, never from CLAUDE.md — a line found only in CLAUDE.md makes the build refuse, naming it and saying it moved to AGENTS.md. When a repository declares a `Contract check:` line, the ladder runs it after the harness command passes and a red or unreported check ends the rung `contract check failed`, never `done`.

- [#282](https://github.com/E1i/mikoshi-construct/pull/282) [`32977e5`](https://github.com/E1i/mikoshi-construct/commit/32977e58ac0825f002c2c6a38cbfa8e8b20ec9c3) Thanks [@E1i](https://github.com/E1i)! - templates: the `/implement` skill no longer has the agent copy the brief's acceptance, witnesses, invariants and immutable paths into the ladder's args. `node scripts/construct/check-acceptance.mjs build --brief <file>` parses the brief and prints the whole args object, `harness` included, and the skill passes it to the Workflow unchanged; a brief with no acceptance, an item with no witness or a witness holding a backtick is refused with the item and the reason, and nothing is printed on stdout. A label counts only at the start of a line or after the end of a sentence, and the witness is read after the last `— witness:` outside backticks; the check mode (`--agreed` / `--args`) reads briefs through the same parser.

- [#348](https://github.com/E1i/mikoshi-construct/pull/348) [`01717ed`](https://github.com/E1i/mikoshi-construct/commit/01717edea964bc36f17a383b06212b0c4b0e8562) Thanks [@E1i](https://github.com/E1i)! - templates: the `/implement` ladder no longer asks the harness agent to report a witness's `command`. Since a reported witness is matched to the brief's by its criterion and `ranSha256`, the field decided nothing; the verify prompt, `.claude/agents/harness.md` and the verdict schema drop it. A contract check is declared only when `harness.contractCheck` is a non-empty string, so an `undefined`, `null` or numeric value leaves every harness prompt unchanged instead of asking for a check named `undefined`. A red contract check's reason now names the command and its exit code (`pnpm contract:bump exited 1`), followed by its last lines when it reported any, so a check with an empty excerpt no longer hands the next implementer an empty reason.

- [#286](https://github.com/E1i/mikoshi-construct/pull/286) [`52b2aa1`](https://github.com/E1i/mikoshi-construct/commit/52b2aa15eb562018ee50a9b1e3badc7e45200c95) Thanks [@E1i](https://github.com/E1i)! - templates: the `/implement` ladder's outcome is now `untested change` — never `done` — for a rung that changed a source file (a path with a `src/` segment ending in `.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs` or `.cjs`, not `.d.ts`) and no test file (a path with a `tests/` segment named `*.test.` with one of those extensions); the attempt's reason names the source files, and the run goes on to the next rung. A red harness, an unchanged tree, an immutable path and an unwitnessed acceptance keep their own outcomes.

- [#318](https://github.com/E1i/mikoshi-construct/pull/318) [`d75d52c`](https://github.com/E1i/mikoshi-construct/commit/d75d52ca5fe4a6ea7783af75b06e9b40d71591cd) Thanks [@E1i](https://github.com/E1i)! - templates: `/plan` gains the brief and witness rules: the Design and the Invariants must not contradict each other; a Design names every file its own decisions force; each witness is run as the ladder runs it (`bash -n`, red on the base for a behavioural reason, green on a known solution where one exists) before approval, and a changed brief goes back for a new approval; the fixtures its witnesses run against are merged before the ladder starts; a block of witness-writing rules; producer and consumer order by what passes between them (a data format: the reader first; a behaviour: the consumer last); deferrals, import rules for a new module, half-done migrations and verifications each get a task of their own; and a `high` task is planned as its design step followed by `medium` implementation tasks carrying the settled design. The implement skill states where a ladder may start (the task's own worktree, never after `EnterWorktree`), links `high` to the design it requires, and keeps the tree read-only after `done`. The security invariants header and discovery step 10 require `Enforced by` to name the mechanism and what it matches, never a bare tool name.

- [#296](https://github.com/E1i/mikoshi-construct/pull/296) [`163ab4c`](https://github.com/E1i/mikoshi-construct/commit/163ab4cbfab9956093bfa8ebba8d81d8587b6cdd) Thanks [@E1i](https://github.com/E1i)! - templates: `/plan` gains two rules. Every line of a task brief's Design, and every case a line lists, is held by a should / should-not witness pair or fixture pair; the brief's author checks Design line → witness line by line before approval and gives an unheld line a witness or removes it. Independent tasks — write contours that do not intersect, no dependency on each other's results — are planned and run in parallel by default (subagents for reviews, checks and brief preparation; separate sessions or worktrees for implementation), and a task is sequential only when it shares a write resource or needs another's result, which the plan states in one line.

- [#346](https://github.com/E1i/mikoshi-construct/pull/346) [`78d8889`](https://github.com/E1i/mikoshi-construct/commit/78d8889beffcd9cbae55697fdac9ceba787df158) Thanks [@E1i](https://github.com/E1i)! - templates: `/plan` outputs each ladder-path task as the full skeleton of its brief — the `/implement` line, `Effort:`, `Design:`, `Acceptance:` with a `— witness:` per item, `Invariants:` and `Immutable:` — in the shape the implement build parses, instead of a one-line task the build refused for having no `Acceptance:` section. `/plan` also states that a task is never done twice: the brief proves its witnesses executable and does not implement the task, and an implementation its author wrote anyway becomes the pull request with no Ghost launched.

- [#341](https://github.com/E1i/mikoshi-construct/pull/341) [`dee1ff3`](https://github.com/E1i/mikoshi-construct/commit/dee1ff3363097bd82fb94a3188ec15d2f4b08736) Thanks [@E1i](https://github.com/E1i)! - templates: a `/implement` witness that cannot be witnessed is no longer read as a red one. When, after the change, a witness exits 126 or 127, exits 2 with a shell syntax error, or fails with the same exit code and the same last lines as on the base (temporary paths replaced by `<tmp>`), the rung's outcome is `witness invalid`, its reason names the witness, and the ladder stops at once with `base unverified`: no higher rung and no design step, since no implementation could turn that witness green. The harness agent now reports each witness's last lines on the working tree as `afterExcerpt`. A witness red on the base and green after, or red after with a different failure, is decided as before. A reported witness is now matched to the brief's by its criterion and its `ranSha256`: the `command` the harness copies back is informational, so a paraphrased command no longer turns a witnessed criterion into `acceptance not witnessed`, and a sha that differs is `witness not run verbatim` whatever command is reported.

- [#301](https://github.com/E1i/mikoshi-construct/pull/301) [`505ebff`](https://github.com/E1i/mikoshi-construct/commit/505ebff8b20b2d456f46c0e9a3cddf6b715999e7) Thanks [@E1i](https://github.com/E1i)! - templates: the `/implement` ladder now runs every witness verbatim. The build keeps a witness command byte for byte (double spaces, tabs and newlines inside the backticks survive), refuses one `bash -n` rejects before calling any agent with the item, `bash -n` and bash's own message, and prints `witnessDigests` — each witness's criterion, base64 and sha256 of the raw command — alongside `witnesses`. The verify prompt gives the harness agent each witness only as base64, in three fixed lines (decode, `shasum -a 256`, run), never the raw command; the verdict schema now requires `ranSha256`, and a rung whose reported sha256 does not match the digest is `witness not run verbatim`, checked after an immutable path and before an unwitnessed acceptance, never `done`. A brief's `Design:` section, when present, is carried verbatim into `args.design` and into the architect's and implementer's prompts; a run whose witness has no digest in `args.witnessDigests` is blocked before any agent.

### Patch Changes

- [#327](https://github.com/E1i/mikoshi-construct/pull/327) [`0811e65`](https://github.com/E1i/mikoshi-construct/commit/0811e6506deb9872d6df57f380af21ac3cf7ef79) Thanks [@E1i](https://github.com/E1i)! - templates: `architecture/principles.md` names the principle behind the reasoning budget — every change goes through the cheapest contour that yields the proof it needs, and not every change goes through the ladder — and `/plan` chooses each task's contour first: a cheap path (an ordinary session, the harness and CI) or a ladder path (a brief with witnesses, run by `/implement`), with the criteria for each.

- [#307](https://github.com/E1i/mikoshi-construct/pull/307) [`d9eddf1`](https://github.com/E1i/mikoshi-construct/commit/d9eddf134cc1d87184f983eb8b1659c28c168d76) Thanks [@E1i](https://github.com/E1i)! - templates: the `/implement` ladder's verify prompt now names the witness scratch directory once, up front — "Make `<dir>` once, before the first witness, with `mktemp -d`, and write the absolute path it printed wherever `<dir>` stands: it lies outside the repository, so it still resolves after the `cd` into the base worktree and adds no file to the working tree" — instead of the single "in a scratch directory of your own, `<dir>`", which said where the scripts go but not how or when to make that directory; `.claude/agents/harness.md` says the same. A brief's empty `Design:` section (`design: ""`) no longer puts a `Design from the brief:` block into the architect's or the implementer's prompt, and the build's `Design:` label counts only at the start of a line, so one written mid-sentence stays plain text.

## 0.26.0

### Minor Changes

- [#276](https://github.com/E1i/mikoshi-construct/pull/276) [`7614b0a`](https://github.com/E1i/mikoshi-construct/commit/7614b0abdef3b7b04abc7357d637e321f8839926) Thanks [@E1i](https://github.com/E1i)! - cli: every command refuses a flag it does not declare, and `init --preset`, `init --ai`, `init --review`, `attach --ai` and `mutate judge --format` refuse a value outside their options, before anything is read or written: the usage is printed, stderr names every unknown flag as it was typed (or the flag, the value and every allowed one), and the exit code is 1. A script that passed a misspelt or unsupported flag and had it silently ignored now fails; drop or correct the flag. `contract/surface.json` records the options of each enumerable flag, as an optional field (`surfaceVersion` stays 2: a file without it records flags that had no options), and `contract:bump` reads an option removed as breaking and an option added as additive. Previously `mutate judge --format junit` was read as the default Vitest JSON and reported the report as not JSON; it is now refused naming `vitest-json` and `junit-xml`.

## 0.25.1

### Patch Changes

- [#264](https://github.com/E1i/mikoshi-construct/pull/264) [`8e737a8`](https://github.com/E1i/mikoshi-construct/commit/8e737a84655644b75ff64f9b503e3bc438bc8cc7) Thanks [@E1i](https://github.com/E1i)! - cli: `construct cost` joins a ledger entry to its run when the run's session was started in a git worktree. Claude Code files a session under the directory it started in, so a ladder run from a worktree session read as `entriesWithoutSession` from the main checkout, and stayed that way after the worktree was removed. A run the ledger names and this directory's sessions do not hold is now looked up by its `run` identifier under every other project key; only runs the ledger names are taken from there.

- [#272](https://github.com/E1i/mikoshi-construct/pull/272) [`7b9dfcb`](https://github.com/E1i/mikoshi-construct/commit/7b9dfcbeeb166f088dbc29e05aba7eba057e99d4) Thanks [@E1i](https://github.com/E1i)! - cli: with a harness command the user named, `construct.model.json` no longer claims what that command runs. `every-change-passes-the-harness` states `<command> passes on every change` with no verification when the harness is not `pnpm run quality`, instead of always claiming lint, typecheck and tests pass with an ESLint verification it cannot know holds; `lint-policy` is not born at all, since it names a pnpm script and a test file the harness command may not run.

- [#270](https://github.com/E1i/mikoshi-construct/pull/270) [`95b53d9`](https://github.com/E1i/mikoshi-construct/commit/95b53d9b958877407ffd25a95c29506684bd29e3) Thanks [@E1i](https://github.com/E1i)! - cli: `init` takes `--harness <command>`, as `attach` does. Without it, a repeated `init` keeps the command recorded in `construct.json` by the previous run, and a first `init` still defaults to `pnpm run quality`. The `harness-steps` claim — which spells out the pnpm scripts the harness command runs — is only born when the harness command is `pnpm run quality`; any other command leaves that claim unwritten, since the construct cannot know what it runs.

- [#273](https://github.com/E1i/mikoshi-construct/pull/273) [`8c67db5`](https://github.com/E1i/mikoshi-construct/commit/8c67db50709febf69a4a17b1850546e7f94ea4df) Thanks [@E1i](https://github.com/E1i)! - cli: `mutate judge` takes `--format vitest-json` (the default) or `--format junit-xml`, so a JUnit
  XML report from any runner can stand in for Vitest's json reporter. A JUnit report is refused,
  naming the missing run start time, when none of its `<testsuite>` elements carries a `timestamp`
  attribute — the file's own modification time is never used as a stand-in.

- [#274](https://github.com/E1i/mikoshi-construct/pull/274) [`86c9fdb`](https://github.com/E1i/mikoshi-construct/commit/86c9fdb711e16c5429790a7eb1f4869deb46aebf) Thanks [@E1i](https://github.com/E1i)! - cli: with a harness command other than `pnpm run quality`, `construct.model.json` no longer carries the facts `lint-policy-test` and `lint-policy-test-loads-eslint`, which only the `lint-policy` claim stood on and which that harness leaves unwritten.

## 0.25.0

### Minor Changes

- [#256](https://github.com/E1i/mikoshi-construct/pull/256) [`b73b16e`](https://github.com/E1i/mikoshi-construct/commit/b73b16ed91a8aaa3805853ba64b22a4bcc22869e) Thanks [@E1i](https://github.com/E1i)! - templates: a brief can name `Immutable:` paths — files, or directories ending in `/` — that the change may not touch. `check-acceptance` stops when one is missing from the args, and the ladder fails a rung whose changed files include one as `immutable changed`, even with the harness green and every acceptance item witnessed.

### Patch Changes

- [#260](https://github.com/E1i/mikoshi-construct/pull/260) [`472adba`](https://github.com/E1i/mikoshi-construct/commit/472adba12013165398dea9b67c61943483ebb064) Thanks [@E1i](https://github.com/E1i)! - cli: doctor reads an attached repository (no construct.json, `.construct/attach.json` present) as `state: "attached"` with the harness command and its coverage state, instead of reporting no-manifest.

## 0.24.0

### Minor Changes

- [#243](https://github.com/E1i/mikoshi-construct/pull/243) [`6aa1cc8`](https://github.com/E1i/mikoshi-construct/commit/6aa1cc8d5d7f20f3cf7a2224815dbc75f80381b5) Thanks [@E1i](https://github.com/E1i)! - A `report-covers` or `report-misses` fact carries a `format`: `vitest-json` (the default, read when
  `format` is absent) or `junit-xml`. Point a `junit-xml` fact's `path` at a report produced by
  `pytest -o junit_family=xunit1 --junitxml=<path>`; the reader takes a testcase's repository path only
  from its `file` attribute, reads a `<skipped>` testcase as not run and `<failure>`/`<error>` as run,
  and yields `unknown` coverage rather than throwing on a file it cannot parse. The model format goes to
  `modelVersion` 3.

### Patch Changes

- [#245](https://github.com/E1i/mikoshi-construct/pull/245) [`67d7268`](https://github.com/E1i/mikoshi-construct/commit/67d7268b7b0fe1d64f18f44d75dccf0b837cdcec) Thanks [@E1i](https://github.com/E1i)! - `attach` no longer reads the stack. It refused a repository whose detected layout was `empty` or `unknown`, and that detector reads directory names: a Go repository with a `services/` directory attached, while the same repository without it was refused ([#232](https://github.com/E1i/mikoshi-construct/issues/232)). Now a repository with anything in it attaches whatever it is written in. Only a tree holding nothing but `.git` and the files an empty directory may hold is refused, as `Refused: this repository holds nothing to attach to.` `doctor` does not read an attached repository yet: it answers `No construct.json here`, so nothing reports whether the harness you name covers the code ([#247](https://github.com/E1i/mikoshi-construct/issues/247)).

- [#244](https://github.com/E1i/mikoshi-construct/pull/244) [`5558437`](https://github.com/E1i/mikoshi-construct/commit/55584378c440699e841c44ba63f029335026663a) Thanks [@E1i](https://github.com/E1i)! - The implement skill says to start the ladder only from a turn whose only user message is the `/implement` itself. The Workflow runtime relays the message that triggered the run to the ladder's agents as a request that outranks the computed brief, so a message sent in the same turn becomes the implementer's task. The ladder cannot check this, and the skill says that the rule holds by discipline alone.

## 0.23.0

### Minor Changes

- [#234](https://github.com/E1i/mikoshi-construct/pull/234) [`ef66481`](https://github.com/E1i/mikoshi-construct/commit/ef66481c4bb7e4452177a7c080cef609d1a86d58) Thanks [@E1i](https://github.com/E1i)! - Breaking: `doctor --json` `harness.state` gains `does-not-cover`, and `checked` changes meaning (decision 0033). It is now the projection of the verification stage of the discovery-written claim `harness-covers-target`: `checked` only when a Vitest JSON report lists a file of the repository's own verification surface as executed, `does-not-cover` when a complete, fresh report shows none of it ran, `unknown` otherwise. A consumer that read `checked` as "the command is a package script" now gets `unknown` on the same repository; `harnessProblems` and `ok` are unchanged. The model format goes to `modelVersion` 2 with the fact kinds `file-lacks`, `report-covers` and `report-misses`. `construct graph` draws report-backed entries in a fixed `runtime-report` class and never reads a report.

### Patch Changes

- [#239](https://github.com/E1i/mikoshi-construct/pull/239) [`36f7abc`](https://github.com/E1i/mikoshi-construct/commit/36f7abc9815cea1962b05bcf98bdcec193ba9fc5) Thanks [@E1i](https://github.com/E1i)! - The generated `.claude/agents/implementer.md` runs the implementer with `model: sonnet` instead of `inherit`, so the low-effort rung no longer runs on whatever model the session uses. The architect and harness agents still inherit. The Cursor channel is not affected. The Sonnet default is under observation; set `model: inherit` to go back.

- [#241](https://github.com/E1i/mikoshi-construct/pull/241) [`dfd14aa`](https://github.com/E1i/mikoshi-construct/commit/dfd14aa5242c88c65173b1de9413643f007f51b8) Thanks [@E1i](https://github.com/E1i)! - The implement ladder reports `done` only when every acceptance item from the brief was witnessed failing on the base and passing after the change. Before, a green harness was enough, and a rung that changed nothing passed on a tree that was green by construction.
  
  - Each acceptance item ends with its witness, `` — witness: `<command>` ``. The witness is fixed in the brief before the run. The implementer only sees it and cannot substitute one, and `check-acceptance` stops a run whose args carry a different witness.
  - The harness runs each witness twice: on the working tree, and against the base sha in a worktree of its own, never by stashing or rewriting files in the working tree.
  - A brief now splits into acceptance, which must go from red to green and is the gate, and an `Invariants:` section, which stays green throughout and is held by the harness. An item such as "the harness is green" belongs in invariants.
  - A base that cannot witness reads `base unverified` and ends the run, never red: no install ran or the install failed, or a witness could not run on the base because a command or a package is missing.
  - A rung that changes no file is a `no change` attempt. A brief with no acceptance, or an acceptance item with no witness, returns `blocked` before any agent runs.

- [#237](https://github.com/E1i/mikoshi-construct/pull/237) [`9f2e45a`](https://github.com/E1i/mikoshi-construct/commit/9f2e45a8b34ee27c535e4da18959fce0fb0109b1) Thanks [@E1i](https://github.com/E1i)! - A freshly initialised project installs again. Vitest 5.0.2 depends on `why-is-node-running ^3.2.1`, which resolved to 3.2.2 — a release published without the provenance 3.2.1 carries — and the generated `trustPolicy: no-downgrade` refused it, so `pnpm install` failed on every preset. The generated `pnpm-workspace.yaml` now overrides `why-is-node-running` to 3.2.1 rather than exempting 3.2.2 from the trust check. A project already initialised can add the same `overrides` entry to its `pnpm-workspace.yaml`.

## 0.22.0

### Minor Changes

- [#231](https://github.com/E1i/mikoshi-construct/pull/231) [`8756aea`](https://github.com/E1i/mikoshi-construct/commit/8756aeaf1b0fdca1d856561112d619830ddec7e2) Thanks [@E1i](https://github.com/E1i)! - sync: `construct.json` moves to manifest version 6 (decision 0032). Every write of a block target (`AGENTS.md`, `CLAUDE.md`, `.gitignore`) by `init` or `sync --apply` now records the sha of the construct block's owned view and a snapshot of the vars it was written with. With these, `sync` reads such a target as `block-edited` (the block differs from what was written), `record-vars-edited` (the block is what was written but `vars` in `construct.json` changed since), `template-moved-on` (both as written, today's template renders differently; `--apply` writes it) or `keep`. A record cut before version 6 is never back-filled: where it reads `unknown`, sync says the record predates the fields that would answer, and running the construct again records them. `sync --json` gains the count keys `block-edited`, `record-vars-edited` and `template-moved-on`.

### Patch Changes

- [#229](https://github.com/E1i/mikoshi-construct/pull/229) [`807d1ef`](https://github.com/E1i/mikoshi-construct/commit/807d1ef07a6a749d3935f9c9dab1bbd91cb19500) Thanks [@E1i](https://github.com/E1i)! - release: a publish that awaits approval reads as pending, not as absent. The Release run publishes with `npm stage publish` (npm 11.15.0 or newer, which the job now installs) instead of `changeset publish`. It uploads `{version, stageId}` as the `release-stage` artifact, and `changeset tag` still writes the git tags and GitHub releases. Release verification downloads that record. If the version is absent from the registry and a stage record exists for it, the run prints the stage id with a notice to re-run this run after approval, then cancels itself: it ends grey, and Published smoke stays skipped. If the cancellation does not take effect, the run ends red, never green. If the version is absent with no stage record, it still fails with the same message as before.

## 0.21.0

### Minor Changes

- [#225](https://github.com/E1i/mikoshi-construct/pull/225) [`d05d282`](https://github.com/E1i/mikoshi-construct/commit/d05d282239dbd74a8a5ba73316f9faf0ab1220a3) Thanks [@E1i](https://github.com/E1i)! - templates: the ladder derives `contractChanged` instead of asking the harness agent to judge it. The harness agent reports `changedFiles` — `git diff --name-only HEAD` plus untracked files, verbatim — and the VERDICT schema no longer has a `contractChanged` field. `implement.workflow.mjs` sets the result's `contractChanged` when a changed file equals, exactly, one of `args.harness.contractPaths`, and returns `changedFiles` beside it. The `/implement` skill fills `contractPaths` by reading `contracts.path` and `contracts.types` from `construct.json` and a `Contract paths:` line from `CLAUDE.md`; `.construct/attach.json` records no contract paths, so an attached repository names them in that line.

- [#222](https://github.com/E1i/mikoshi-construct/pull/222) [`c5a8882`](https://github.com/E1i/mikoshi-construct/commit/c5a8882cd70073b73a124e2de62d611487b4416f) Thanks [@E1i](https://github.com/E1i)! - templates: `AGENTS.md` and `.github/workflows/ci.yml` name the recorded harness command instead of a literal `pnpm run quality`, and the workflow's quality step quotes a command that would not parse as a bare YAML scalar (one carrying `: ` or ` #`), so its `run` is the command verbatim; with `pnpm run quality` the output is unchanged byte for byte. `construct doctor` checks a `pnpm`/`npm`/`yarn`/`bun` script command against `package.json` as before, and reports any other command — `make check`, say — as `harness.state: "unknown"`, named in the output as not statically checkable, rather than as a missing `package.json`; `doctor --json` gains the `harness` field, and `unknown` never makes `ok` false.

## 0.20.0

### Minor Changes

- [#211](https://github.com/E1i/mikoshi-construct/pull/211) [`6a95be8`](https://github.com/E1i/mikoshi-construct/commit/6a95be827378b2b6a2d3df3b626a0171574b85e0) Thanks [@E1i](https://github.com/E1i)! - templates: `/implement` copies an agreed `Acceptance:` section into the ladder's arguments verbatim and checks it with `scripts/construct/check-acceptance.mjs` before calling the ladder, stopping when an agreed item dropped out; the ladder logs the acceptance it received and echoes it as `acceptance` on every result, and `construct attach` now writes the check as a seventh file.

## 0.19.1

### Patch Changes

- [#205](https://github.com/E1i/mikoshi-construct/pull/205) [`e0e2b28`](https://github.com/E1i/mikoshi-construct/commit/e0e2b2856bdf385a69f9bc13a86b80d5cb187f9b) Thanks [@E1i](https://github.com/E1i)! - cli: `construct mutate apply --from <file> --id <id>` applies a brief's named wrong implementation with a copy and a record in `.construct/mutations/`, and `construct mutate judge --id <id> --report <file>` restores it byte for byte from the copy and judges the outcome from the Vitest JSON report the runner hands over (`--baseline` records the green run apply requires); the CLI runs no test itself.

## 0.19.0

### Minor Changes

- [#196](https://github.com/E1i/mikoshi-construct/pull/196) [`0f905ea`](https://github.com/E1i/mikoshi-construct/commit/0f905ead82fce992234c15b8222726d1ee19a2a5) Thanks [@E1i](https://github.com/E1i)! - contract: CI computes the bump a pull request's change to the public surface requires and fails when the declared bump is weaker. `contract/surface.json` gains `surfaceVersion` 2 and records the JSON type of each `--json` sample's root beside its key paths. `pnpm contract:bump` compares the surface at the latest release tag reachable from `HEAD` with the surface at `HEAD`: before 1.0, additions require at least a patch changeset and a breaking change at least a minor one. No command-line behaviour changes.

- [#198](https://github.com/E1i/mikoshi-construct/pull/198) [`4152fed`](https://github.com/E1i/mikoshi-construct/commit/4152fed85de999b07b439d5efeffcc6fc1577b22) Thanks [@E1i](https://github.com/E1i)! - contract: CI generates the base from the tag's code when the tag carries no surface of the current surfaceVersion; no CLI behaviour changes.

## 0.18.0

### Minor Changes

- [#186](https://github.com/E1i/mikoshi-construct/pull/186) [`714f2e1`](https://github.com/E1i/mikoshi-construct/commit/714f2e196210a8e49b6d32c05c1c9c5e358b4f83) Thanks [@E1i](https://github.com/E1i)! - `init` refuses a Node preset in a directory whose root has another ecosystem's manifest (`go.mod`, `Cargo.toml`, `pyproject.toml` and others) and no `package.json`. It names the preset and the manifest, writes nothing and exits 1. Until now it wrote the whole Node baseline into a Go repository and exited 0. `soulkill` reports the manifests it found on a new `Other stacks' manifests` line, and `--json` carries them as `existing.foreignManifests`.

- [#192](https://github.com/E1i/mikoshi-construct/pull/192) [`7e53958`](https://github.com/E1i/mikoshi-construct/commit/7e5395827511170d4dfd96cf77236e8b807dbe31) Thanks [@E1i](https://github.com/E1i)! - cli: `doctor --json`, `sync --json`, `sync --apply --json`, `cost --json` and `soulkill --json` carry a top-level `schemaVersion` (1), the version of that key set; `cost`'s `version` and `sync`'s `fromVersion`/`toVersion` still name CLI versions. With no `construct.json`, `doctor`, `sync` and `sync --apply` under `--json` now print `{ "schemaVersion": 1, "state": "no-manifest" }` instead of `null`, with the same exit code `1`: a script that tested for `null` tests for `state` being `"no-manifest"`. The key paths each of these outputs prints in each state are recorded in `contract/surface.json`.

- [#184](https://github.com/E1i/mikoshi-construct/pull/184) [`93327fd`](https://github.com/E1i/mikoshi-construct/commit/93327fd434ff4693544ad96f0dd4eb55ec6bd734) Thanks [@E1i](https://github.com/E1i)! - templates: the `/implement` ladder checks the base with the harness before its first rung. A red base stops the run as `base red` with the failure excerpt, and a verdict the schema rejects stops it as `base unverified`; neither runs an implementer or an architect. Every run now costs one more harness call.

- [#190](https://github.com/E1i/mikoshi-construct/pull/190) [`c8401f2`](https://github.com/E1i/mikoshi-construct/commit/c8401f2eaf6e8fe2c216ee1a2950eba41a195ab4) Thanks [@E1i](https://github.com/E1i)! - templates: `/implement` gains an eighth status, `stopped`, for a run stopped from outside before it returned. A ledger entry that ended without passing carries a `cause`: `stopped` takes `environment` or `human`, and `failed` takes `environment` or `task`. `construct cost` reads the following as malformed: a cause that belongs to another status, a cause on any other status, and a stopped entry with no cause. A failed entry with no cause reads as `not recorded`, so entries written before the field are kept as they are. A ledger entry may also name where its token figure came from with an optional `tokensSource` (`runtime`); without it, the figure is the Workflow tool's own report.

### Patch Changes

- [#187](https://github.com/E1i/mikoshi-construct/pull/187) [`bd1f32b`](https://github.com/E1i/mikoshi-construct/commit/bd1f32bfa22be9f6dc3d3ab41c0ebe463730d698) Thanks [@E1i](https://github.com/E1i)! - cli: the command-line surface (commands and aliases, flags, exit codes per command and state, format versions, the paths `init` and `attach` write, and the block markers) is recorded in `contract/surface.json` and compared with the code on every change. No command, flag, exit code or output changes.

- [#180](https://github.com/E1i/mikoshi-construct/pull/180) [`256fc30`](https://github.com/E1i/mikoshi-construct/commit/256fc30539ce4419b46d57f66a149f7024b64f3b) Thanks [@E1i](https://github.com/E1i)! - `soulkill` puts the pnpm version it finds on its own `CLI pnpm` line, saying it is the pnpm on the PATH construct runs with and was not read from the repository. The `Package manager` line now carries only what was read from the repository.

## 0.17.2

### Patch Changes

- [#178](https://github.com/E1i/mikoshi-construct/pull/178) [`3b5bccd`](https://github.com/E1i/mikoshi-construct/commit/3b5bccde04aab95f5fba1d4d71e4c4af58cdb8f6) Thanks [@E1i](https://github.com/E1i)! - The detected facts that `soulkill`, `inspect`, `capture` and `init` print label the Node major as `CLI runtime` and say it is the Node running construct, not something read from the repository. The line used to read `Runtime`, which looked like a fact about the project.

## 0.17.1

### Patch Changes

- [#173](https://github.com/E1i/mikoshi-construct/pull/173) [`030fc66`](https://github.com/E1i/mikoshi-construct/commit/030fc6645568030e28eb61c5b16ff8c7d530ffae) Thanks [@E1i](https://github.com/E1i)! - `construct detach` reads `recordVersion` in `.construct/attach.json` before anything else. A record written by a newer construct is refused with the same line a later `construct.json` gets, naming both versions. A missing or non-integer `recordVersion` is refused with its own reason. Nothing is removed in either case. Records written by this build are version 1 and detach exactly as before; until now, a record of any version was accepted without being checked.

## 0.17.0

### Minor Changes

- [#166](https://github.com/E1i/mikoshi-construct/pull/166) [`66597f2`](https://github.com/E1i/mikoshi-construct/commit/66597f230514519a1f0598e0269ebf0709446102) Thanks [@E1i](https://github.com/E1i)! - `construct attach` (alias `jack-in`): the reasoning-budget carriers for a repository the construct did not write
  
  A repository with its own agent configuration and often a different package manager can now take
  only the carriers of the reasoning-budget discipline — the `/plan` command, the `/implement` skill,
  the three agents and the ladder script — without a construct. `attach` writes those six files, hides
  them and `.construct/` through `.git/info/exclude`, and records what it created in
  `.construct/attach.json`: the harness command, the sha256 of each file, the directories it made and
  whether it created the exclude file. It never modifies a tracked file; `git status` is as clean after
  it as before.
  
  Seven refusals run before anything is written, in a fixed order, and each one creates nothing: no
  `.git`, a `.git` that is a file, a `construct.json` already here, a stack the detector does not
  recognise, a carrier path that already exists, `--yes` without `--harness`, and `--ai cursor` or
  `both`. Nothing is assumed about the harness: without `--harness` the command asks, and without a
  terminal it refuses.
  
  The carried commands read the record. The `/implement` skill takes `harness.command` from
  `.construct/attach.json` when there is no `construct.json`, the harness and architect agents accept a
  git toplevel that holds either record, and the ladder script no longer defaults the harness command
  to `pnpm run quality`: a run with no `args.harness.command` returns `blocked` with a question and
  calls no agent.
  
  The carriers are written exclusively (`wx`). A carrier that appears between the collision check and
  the write is never overwritten: attach removes what this run wrote, restores `.git/info/exclude` byte
  for byte and refuses with `COLLISION`.
  
  A later `detach` removes exactly what the record lists.

- [#167](https://github.com/E1i/mikoshi-construct/pull/167) [`edbb648`](https://github.com/E1i/mikoshi-construct/commit/edbb648d63c6b92761542bddf800c15545473e97) Thanks [@E1i](https://github.com/E1i)! - `construct detach` (alias `jack-out`): the inverse of `attach`
  
  Removes exactly what `.construct/attach.json` lists and nothing else: the recorded files whose bytes
  are still what attach wrote, the recorded directories that emptied, the block attach added to
  `.git/info/exclude`, and the record. Every read happens before any write. A carrier you committed
  with `git add -f` is adopted and stays; a carrier already gone is named; a carrier whose bytes changed
  refuses the whole run with nothing removed. A file attach did not write — the ledger
  `.construct/runs.jsonl`, a local `.claude/settings.local.json` — is never deleted and is named as left
  behind. There is no `--force`.
  
  The tracked set is read from `.git/index` directly, versions 2 and 3, `sha1` and `sha256`; the CLI
  still runs no `git`. Four index shapes are refused with their own reason before anything is removed:
  version 4, a split index, a sparse index, and an object format that is neither `sha1` nor `sha256`.
  
  Attach's rollback now removes the block it added to `.git/info/exclude` through the same inverse
  instead of restoring the file from memory, so a line appended into the file in the meantime survives.

## 0.16.4

### Patch Changes

- [#164](https://github.com/E1i/mikoshi-construct/pull/164) [`92c6be9`](https://github.com/E1i/mikoshi-construct/commit/92c6be9a3f15af4e0dc6bdbe403ba874f9a3ee67) Thanks [@E1i](https://github.com/E1i)! - The README names no version, and its opening paragraph says what the tool is today
  
  The front page opened with **v0.3.** while the published package was 0.16.x. Replacing the number
  would have been the wrong repair: nothing kept the claim true, so a correct number restarts the
  same decay from a later date. The defect is that the README asserts a fact it has no way to hold,
  and the fix has to remove the assertion or give it a source.
  
  Between the two shapes — the README naming no version, or the version rendered into it from
  `package.json` by a harness step — it names none. Nothing is lost by that: npm prints the version
  beside the README on the package page, the documentation site prints it, and `construct doctor`
  reports the version that materialized a given repository, which is the number a reader of a
  *repository* actually needs. A render script and a check would add a second producer of a fact
  three surfaces already publish.
  
  `tests/readme-version.test.ts` holds the property under either shape: every version-shaped claim in
  the README must equal the version in `package.json`. A README that names no version passes because
  it claims nothing; a rendered one would pass because it claims the right thing. The test also reads
  a claim out of a constructed sample and reads the token counts in the cost section as measurements,
  so it cannot pass by detecting nothing.
  
  The same paragraph was stale in content. It named the presets and `construct sync` alone, from when
  `sync` was the newest thing; there are six commands now, and it said nothing about the two records
  that carry what a repository is — `construct.json` for provenance, `construct.model.json` for
  knowledge — which is what discovery, `doctor` and `graph` stand on. It now names both and stays a
  paragraph.

## 0.16.3

### Patch Changes

- [#162](https://github.com/E1i/mikoshi-construct/pull/162) [`62d8a2a`](https://github.com/E1i/mikoshi-construct/commit/62d8a2aae889519b1fed22c99e6cd7f296d3d80b) Thanks [@E1i](https://github.com/E1i)! - An observation: a true output read for the wrong relation, and the refusal that ended it
  
  A false premise entered a task brief from the reviewing session, survived the owner re-running the
  command it rested on, and was stopped at the implementer by a measurement. `git tag | tail -3` was
  read as the three newest versions; it answers the last three lexicographically, and here those are
  `v0.8.0`, `v0.9.0`, `v0.9.1`, because `9` sorts after `1`. From that reading followed a count of
  untagged releases, a claim about what the release action pushes, and a claim that the header comment
  in `release.yml` is false — two briefed pull requests, and a correction drafted for a changeset.
  `git tag --sort=v:refname` ended it: 31 tags against 32 published versions, one gap at `0.1.0`, which
  is the version `release.yml` already documents as published by hand before trusted publishing could
  work.
  
  What makes the specimen worth recording is that the command succeeded. Its exit status was zero, its
  output was real, every tag it printed exists, and re-running it reproduced the same three lines. Only
  the relation between that output and the question was wrong. A failure would have announced itself;
  this did not, and the second run — by a second person — read as confirmation rather than as a
  repetition of the same reading.
  
  The entry states two readings and promotes neither. It is a third instance of a valid result read as
  evidence for a different relation, after `git ls-files` in decision 0014 and a commit range read for a
  temporal question; all three are git, in each case the default output answered an adjacent question —
  what is listed rather than what is tracked, ancestry rather than time, lexicographic rather than
  version order — and in each case a flag existed that would have answered the question asked. Three
  instances on one mechanism are material for the entry and are not grounds to extend anything, the
  trigger for that being a third instance on a different mechanism. And the carrier that stopped it was
  neither a check nor a rule but the implementer declining to write code from a brief that did not match
  the tree: the fourth refusal to build recorded here, and the first where the refusal kept a false
  statement out of a published record rather than out of an unbuilt artifact.
  
  No remedy is proposed and nothing is promoted to a decision or a rule. The boundary is one premise,
  one night, one project and three parties — a form, not a rate, and nothing about how often a true
  output is read for the wrong relation.

## 0.16.2

### Patch Changes

- [#160](https://github.com/E1i/mikoshi-construct/pull/160) [`9016086`](https://github.com/E1i/mikoshi-construct/commit/9016086ee04becc541abf1c33d9c3fcae89f521e) Thanks [@E1i](https://github.com/E1i)! - Two open questions: a check that can never be green, and a path that left no evidence
  
  `doctor` exits 1 on this repository for two conditions that are legitimate and permanent —
  `tsconfig.base.json` recorded in the manifest's `sync` branch and absent from the tree, and fifteen
  baseline files modified since `init`, which is what a repository that edits its own construct files
  looks like. Neither will become green, and a third condition — a real one — would arrive in the same
  exit code and go unread. A check that can never be green reports as much as one that can never fail.
  The question recorded is whether an owner can declare a construct-owned path they do not want, and
  files they maintain themselves, so that `doctor` can tell a declared deviation from an unknown one.
  
  The second question comes from the first one's evidence. Measured: the recorded hash `040735e3…` is
  byte-identical to `templates/harness/tsconfig.base.json`, and `git log --all --follow` over the path
  returns nothing, so git holds no evidence either way about whether the file was ever on disk here.
  Stated, not measured: the message of commit `9c00c33` says `--apply` wrote the path and that it was
  then deleted; the owner does not recall deleting it. A path `sync --apply` writes that git does not
  track leaves no evidence of having existed, so what the run did is recoverable only from prose — and
  the two kinds of claim above are why the entry keeps them apart rather than reading the message as a
  record of the action.
  
  Both are named and neither is answered. No design, no code, and nothing repaired: the `sync` record is
  a record of the past.

- [#155](https://github.com/E1i/mikoshi-construct/pull/155) [`9428ade`](https://github.com/E1i/mikoshi-construct/commit/9428ade0cec5f1e84971b03bbc07711efa34c1a8) Thanks [@E1i](https://github.com/E1i)! - Why a marker with no recorded provenance is not backfilled, said where the reader meets the gap
  
  `doctor` now reports markers that carry no recorded provenance, and the obvious next move — compute a
  sha over each body and write it down — is the one move that must not be made. A sha asserts that the
  body it hashes is what that run wrote. Computing one over a body nobody recorded asserts authorship of
  text whose author is exactly what is unknown, turning *never looked* into *checked and matching*: rule
  2 in the direction that manufactures support.
  
  `docs/cli.md` says this under the table of readings, so a reader who meets `unrecorded` there finds the
  reason rather than an apparent backlog. Provenance is written only by the run that writes the body: a
  discovery run records it for the markers it fills, a marker it did not fill keeps the entry it had,
  and `unrecorded` stays until a run rewrites that marker.
  
  This repository's own `open-questions` marker carries the question that leaves open, with its shape
  stated rather than a design proposed: the step that knows what body it wrote is a hand-written L0 step,
  and any command that records provenance after the fact is indistinguishable at the moment it runs from
  the laundering above. So an answer cannot be a command the owner runs afterwards — either the write
  happens inside the same act that authors the body, or it does not happen.
  
  No behaviour changes and no code changes; the nine markers stay unrecorded.

- [#157](https://github.com/E1i/mikoshi-construct/pull/157) [`ed97251`](https://github.com/E1i/mikoshi-construct/commit/ed9725181a5a62b3268030010be31e1f6320858d) Thanks [@E1i](https://github.com/E1i)! - Two pointers in this repository's own markers named a file that is not here
  
  `AGENTS.md` pointed at `docs/PLAN.md` twice — once in `module-map`, listing it among the directories
  the layout table does not cover, once in `high-effort-areas`, citing a section of it beside the
  discovery protocol. The file does not exist and is not tracked. Both pointers are removed and neither
  is replaced: what that file held now appears to live across `architecture/decisions/`,
  `architecture/observations.md` and `docs/guide/`, but that is an inference, and a marker is not the
  place for one. The sentences around them stand without a destination.
  
  Nothing else changes. Both markers carry no recorded provenance and still do.

- [#158](https://github.com/E1i/mikoshi-construct/pull/158) [`8d21eac`](https://github.com/E1i/mikoshi-construct/commit/8d21eacdb3746f9326f7e6b17784b62aef6d9212) Thanks [@E1i](https://github.com/E1i)! - Two source files imported across the dependency policy with no boundary to hold them to it
  
  `AGENTS.md` says dependencies inside `src/` point one way and that `eslint.config.mjs` enforces it.
  `ALLOWED_INTERNAL_IMPORTS` keyed a directory or file per module, and two files that import other
  modules had no key at all, so nothing was enforced for them: `src/failure.ts`, which reaches the
  vocabulary in `src/ui`, and `src/cli.ts`, which composes everything.
  
  The acceptance is the general property rather than the two files: **every source file that names an
  internal import is covered by a boundary.** It was run red first and named both — the second was not
  known before it ran. A file that names no internal import is asked for nothing, so `src/record-ahead.ts`
  and `src/version.ts` carry no entry and are not made to carry an empty one; that case ships as a test
  beside the criterion.
  
  The entries say what each file imports today, not what it might: `src/failure.ts` may reach `ui` and
  nothing that holds a record, and `src/cli.ts` may reach the commands, the presets, the vocabulary, the
  version and `detect`, but not the manifest, the model, the materializer or `sync` behind them. Both
  cases are in `tests/dependency-policy.test.ts`.
  
  No behaviour changes: nothing in `src/` moved, and the new rules are satisfied by the tree as it stands.

- [#159](https://github.com/E1i/mikoshi-construct/pull/159) [`6b22a07`](https://github.com/E1i/mikoshi-construct/commit/6b22a0736936b16d9e6f0831bb3505f12c3905f4) Thanks [@E1i](https://github.com/E1i)! - An open question: the machine-readable output declares nothing and refuses nobody
  
  `construct.json` declares `manifestVersion` and `construct.model.json` declares `modelVersion`, and each
  refuses a record written by a later build through one shared error. `doctor --json` declares nothing:
  `src/cli.ts` serialises `DoctorResult` as it stands, so the output carries no statement of what it is
  and there is nothing for a reader to check or for the tool to refuse. A consumer matching a value that
  has since changed — `authorship: "unknown"`, which 0.16.1 no longer emits — receives no error; its
  branch simply stops firing.
  
  The question is recorded in this repository's `open-questions` marker with the measurement behind it:
  nothing the construct materializes calls `doctor --json` — not the templates, not the workflows, not
  `construct-discover.md` — and every match outside the source is built documentation or release-note
  prose. The consumer count is zero today, and that is what makes an answer cheap now rather than what
  makes it unnecessary.
  
  No design is proposed and no code changes.

## 0.16.1

### Patch Changes

- [#151](https://github.com/E1i/mikoshi-construct/pull/151) [`2cf0662`](https://github.com/E1i/mikoshi-construct/commit/2cf0662376e9ba8ef3532ed948343cc572c8be23) Thanks [@E1i](https://github.com/E1i)! - Release verification says which of three states left the version absent, and derives the third
  
  `mikoshi-construct@0.15.0` was versioned and never reached the registry. Release verification caught
  it, which is what it is for. Its message then named two causes — a staged publish awaiting approval,
  or a publish that failed while reporting success — and prescribed the repair for the first:
  `npm stage approve`, then re-run. The real cause was neither. The release action had found an
  unconsumed changeset in `.changeset/` and updated the version pull request instead of publishing, so
  there was nothing staged to approve and nothing to re-run. Every fact in the line was true and it
  pointed the reader at a repair that does not exist for the state they were in.
  
  **Three states produce the identical 404**, and they take three different repairs: approve the staged
  version, read the failed publish's log, or consume the changesets and release again. The message now
  names all three and prescribes none of them while the state is undetermined — the reader is told what
  tells them apart, not what to do before they know which one they have.
  
  **The third is not one of three guesses, because it is readable.** Which branch the release action
  takes is decided by the tree it runs on: unconsumed changesets in `.changeset/` mean it versions
  rather than publishes. The verification checks out that tree to read the version it is verifying, so
  it reads the directory from the same checkout and states the cause, with the count and the filenames
  that carry it. A tree with nothing pending excludes that state instead, and two are named rather than
  three.
  
  **Boundary.** The reading is of the tree the verification checked out, and it says so in those terms.
  A changeset merged after a successful publish, while the registry is still catching up, would be read
  as versioning; the window is the poll's two and a half minutes and the claim stays scoped to what was
  seen. Nothing about the exit codes changes: absent is still 1, unreachable still 2, and unreachable
  still claims nothing.

- [#154](https://github.com/E1i/mikoshi-construct/pull/154) [`424df7f`](https://github.com/E1i/mikoshi-construct/commit/424df7f9b851296b87b52cfc90d3c0349593570e) Thanks [@E1i](https://github.com/E1i)! - Discovery provenance reports every state it computes, and the three causes of "unknown" become three states
  
  `doctor` derived four things about a discovery marker and printed one. `markerAuthorship` answered
  `unknown` for three different causes — the marker was never construct-authored, no sha was ever
  recorded, and the body could not be read — and the report then kept only the markers still reading
  back what discovery wrote and returned early when that list was empty. So `owner`, the one state the
  sha exists to surface, was computed on every run and never printed, and a marker whose provenance was
  never recorded was indistinguishable from one the owner had rewritten.
  
  Measured on this repository before anything changed: nine of ten markers recorded as `unknown` with no
  sha, one recorded as construct-authored whose body no longer hashes to its recorded sha. `doctor`
  printed no provenance section at all.
  
  **The incoherent record is now unconstructable rather than handled.** `MarkerProvenance` is a union of
  the two combinations that can occur — `construct` with the sha of the body that run wrote, or
  `unknown` with `null` — so `construct` with no sha cannot be expressed. `upgradeManifest` is the one
  door such a record can arrive through, and it reads it back as `unknown` with `null`. That removes one
  of the three causes at the type level and leaves two real states, which is why `authorship` has four
  members and no flag:
  
  | reading | what it means |
  |---|---|
  | `construct` | recorded, and the body still hashes to the recorded sha |
  | `owner` | recorded, and the body no longer matches: edited since, and read as the owner's |
  | `unrecorded` | nothing was recorded, so there is nothing to compare a body against |
  | `unreadable` | recorded, and the body could not be read here |
  
  The report renders each of them from one table keyed by the reading, so a state added later has
  nowhere to be silently dropped, and the section is omitted only when there is no marker at all. On the
  repository above it now names the edited marker as the owner's and says that nine carry no recorded
  provenance.
  
  **`authorship` in `doctor --json` no longer emits `unknown`**; it emits `unrecorded` or `unreadable`,
  whichever the reading was. Nothing else about the output changes, and provenance still never changes
  the exit code.
  
  The nine markers are left without shas: recording them is a separate change, and doing it here would
  have removed the state this was measured against.

- [#152](https://github.com/E1i/mikoshi-construct/pull/152) [`c4411fb`](https://github.com/E1i/mikoshi-construct/commit/c4411fb11ccca58e17d73f38da4b1fd48cf717a5) Thanks [@E1i](https://github.com/E1i)! - Two observations: the cells of a blind discovery run, written before it, and what the run produced
  
  A copy of this repository was taken before either record existed, to ask whether the discovery
  protocol surfaces a form stated nowhere in the tree: *an assertion that cannot be subjected to a
  meaningful attempt to refute it is a declaration, not a check*. The tree carries an instance of that
  form — decision 0027, on acceptance criteria, rendered in three further files — and an adjacent
  generalisation in decision 0024 and in observations.md. The prescribed reading surface of
  `.claude/commands/construct-discover.md` names none of them.
  
  The first entry fixes the four cells before the run: what a hypothesis matching the form would mean
  with the carriers unread or opened, and what its absence would mean in each case. Two readings are
  stated plainly there because both were got wrong on the way to writing them — that a protocol which
  does not prescribe a file is not an agent failing to read it, which is why the run asks for the list
  of files actually opened, and that a hypothesis matching the form is attributable to independent
  discovery only if that list shows every carrier unread.
  
  The second entry records the outcome. In one blind run the protocol produced four new instances of
  the form — three in the enforcement plane, one in verification — and did not state the form as a
  general property; no carrier of it was opened. The cells were binary on whether a hypothesis
  appeared and had nowhere to put four instances written without the generalisation, which is recorded
  rather than adjusted. No mechanism is offered for why the form was not stated. A second run by a
  different tool is excluded as invalid rather than counted as a negative result, and one of the four
  instances — nine of ten discovery markers carrying no recorded provenance — is left unrepaired on
  purpose, because repairing it would have changed the specimen.
  
  Neither entry is promoted to a decision or a rule. The boundaries are one run, one specimen, one
  protocol, and an agent of the same lineage as the one with which the form was first stated.

- [#151](https://github.com/E1i/mikoshi-construct/pull/151) [`2cf0662`](https://github.com/E1i/mikoshi-construct/commit/2cf0662376e9ba8ef3532ed948343cc572c8be23) Thanks [@E1i](https://github.com/E1i)! - 0.15.0 and 0.16.0 each carry a dated notice naming the other
  
  The changelog asserts that 0.15.0 is a release. It is not: no tag, nothing on the registry. Under
  [0021](https://github.com/E1i/mikoshi-construct/blob/main/architecture/decisions/0021-a-record-of-the-past-is-not-edited.md)
  the entry is not corrected — it records what was versioned, and that did happen — so a dated notice is
  added beside it instead, and the entry is left as it was written.
  
  **The notice is written in both directions, and the more important one is on 0.16.0.** A reader
  arrives at the version they installed, not at the one that does not exist: someone on 0.16.0 sees an
  entry naming a single pull request and has no way to learn that two more shipped inside it. So 0.16.0
  says it carries what is listed under 0.15.0, and 0.15.0 says its changes went out as 0.16.0. This is
  0021's own remedy for a stale record — a pointer from the old statement to the new one — applied to a
  pair rather than to one file.
  
  A notice is parsed out of the changelog rather than kept in a second list, and a test fails when one
  points at a version that answers nothing back, so the pair cannot be half-written. The rendered
  release-notes page carries both, because it is generated from the changelog.

## 0.16.0

> **Recorded 2026-09-22 — this release also carries the work versioned as 0.15.0.** The entry below
> names only what 0.16.0 versioned itself. Everything listed under 0.15.0 is in this release too:
> that version was versioned and never published, so if you installed 0.16.0, read the 0.15.0 section
> as part of what you have.

### Minor Changes

- [#149](https://github.com/E1i/mikoshi-construct/pull/149) [`fda1950`](https://github.com/E1i/mikoshi-construct/commit/fda19505c9cb9c21df8b7924eb18925c96cf1d76) Thanks [@E1i](https://github.com/E1i)! - `/plan` in Claude Code requires a criterion to be seen failing before the change
  
  The plan command asked for acceptance criteria a harness run or a test can confirm, and for each
  criterion to be verified by what the task changes itself. Both are satisfied in full by a criterion
  that has never been shown failing, so a task could carry four criteria, all of them green from the
  first moment, none of them able to tell a change that worked from one that was never needed. The
  command now asks for the criterion to be run and seen failing first.
  
  **It is scoped, and the scope is the point.** The requirement reads *where a criterion can fail
  against the repository as it stands*. A criterion for a defect or for absent behaviour can; one
  written to forbid a wrong implementation cannot, and the command says nothing about that case in
  either direction. Stating the wide form would have a planning agent reject a legitimate guard;
  stating the narrow form as universal would do the same. Silence here is the honest state of a
  question that is open.
  
  **This is not enforcement, and the distinction is worth reading slowly.** What changes is that the
  rule reaches the planning command in Claude Code — not planning in general, and not Cursor, which
  this tool gives no `/plan` equivalent. The instruction is prose an agent may or may not follow —
  L0 on the scale this tool reports, exactly like the discovery protocol, and nothing reports a
  violation of it. The carrier is the evidence a run leaves behind, and it is not built here. Anyone
  reporting this release as *the rule now works* is making a claim wider than what was done.

## 0.15.0

> **Recorded 2026-09-22 — versioned, never released.** No `v0.15.0` tag exists and the registry has
> never served this version. The release run on the version commit found an unconsumed changeset in
> `.changeset/` and updated the next version pull request instead of publishing — nothing was staged
> and nothing failed, the publish never ran. The changes below reached the registry in 0.16.0. The
> entry itself is left as it was written.

### Minor Changes

- [#146](https://github.com/E1i/mikoshi-construct/pull/146) [`4dd1b57`](https://github.com/E1i/mikoshi-construct/commit/4dd1b57e35605358a5e315c1bdc9d4ae7108a41e) Thanks [@E1i](https://github.com/E1i)! - A construct.model.json from a later build is a named state, not a schema failure
  
  A model declaring a `modelVersion` this binary does not understand produced a generic parse failure —
  the same path as a missing field or a malformed array. It is now reported as what it is, with the
  record, the field and both versions, and the command exits `1` without reading or writing anything.
  `doctor`, `graph`, `sync` and `init` all inherit it, because all four read the model.
  
  **The state was not built twice.** One already existed for `construct.json` and everything about it
  fitted except that the error and its line named that file and that field in their own text. The
  carrier now takes the record and the field as values and both readers raise it, so there is one
  mechanism rather than two of the same shape. A manifest from a later build reports exactly the text it
  reported before.
  
  The check also runs before the unknown-property check, since a model from a later build will usually
  carry fields this binary has never seen and the symptom would otherwise be reported instead of the
  cause.
  
  **What it closes.** `readModel` returns `null` when the file is absent, and `null` already means *no
  model*, which `doctor` explains by saying `construct init` writes one. Had a version-ahead model
  collapsed into that reading, `doctor` would have told someone holding a newer model to run `init` —
  proposing to overwrite the file it had just failed to read.
  
  Nothing migrates an older model, no fact kind is added, and `MODEL_VERSION` does not move.

### Patch Changes

- [#148](https://github.com/E1i/mikoshi-construct/pull/148) [`70f8c07`](https://github.com/E1i/mikoshi-construct/commit/70f8c0796a40ab1a879f2ad5a650410e9d6df155) Thanks [@E1i](https://github.com/E1i)! - An observation: an acceptance played a second role at 0027's first use
  
  Decision 0027 requires an acceptance to be red on the current tree before the implementation exists.
  Its first application — decision 0028 — carried two axes, and only one behaved that way. The second
  was green and could not have been red, because the defect it describes does not exist on that tree;
  it becomes red only against a specifically named wrong implementation, which is what it was run
  against.
  
  So an acceptance has two legitimate roles and the rule describes one: detecting an existing defect,
  which is red on the current tree, and forbidding a named wrong fix, which never is. The second needs
  a clause the first does not, or it is satisfiable by construction — the named wrong implementation
  must be one a reasonable implementer would actually reach for. Here it was the one the task brief
  itself described as the current state.
  
  The entry does not extend 0027. Whether "red on the current tree" should become "red on the current
  tree, or against a plausible named wrong implementation" is named and left open on one application
  and one gap, with the trigger stated: a second acceptance that turns out to be a guard against a
  wrong fix, in an unrelated task.

## 0.14.1

### Patch Changes

- [#145](https://github.com/E1i/mikoshi-construct/pull/145) [`71ff5d2`](https://github.com/E1i/mikoshi-construct/commit/71ff5d2fc583b44924a2f1f78365e1f023af3935) Thanks [@E1i](https://github.com/E1i)! - Decision 0027: an acceptance is red before the implementation exists
  
  The lifecycle had an unnamed stage between the brief and the implementation, and it had been doing
  real work. It is acceptance discipline, and it is not the reasoning ladder: one answers whether we
  may proceed to reasoning at all, the other how much reasoning to give once the harness says the
  solution does not work. A new normative area takes a new number rather than widening the ladder into
  a job it never had.
  
  The rule is one mechanical test. A criterion that cannot be shown failing is a statement of intent
  however specific its wording, and the discriminator for every checkpoint in the stage is that it is
  met by producing something a second party can check rather than by an answer about one's own work.
  Two stops come with it — a baseline that cannot be reproduced is reported rather than assumed, and a
  criterion is never adjusted to make the test green — and one condition, that the party writing the
  acceptance is not the party measuring it.
  
  `the-cycle.md` §3 keeps both of its existing rules, which the record names individually: the first
  bounds what a criterion may depend on and survives untouched, the second orders tasks and is not
  about criteria at all. Neither provides red-before-implementation, so the third statement lives in
  the decision and §3 points at it.
  
  The record carries L1 and says why: nothing today can report a violation, so by this repository's own
  observation it is a rule carried by memory. What would make it L3 is named and not built.
  
  The record carries two things a later reader would otherwise have to rediscover. The chain of
  carriers has a stated end — it stops at the first level where enforcement can fail without a human
  deciding it has failed, and where that failure has been demonstrated on a real case the carrier was
  expected to catch — with both clauses shown against examples already here: the dependency audit under
  `continue-on-error` fails the first, and the post-publish smoke satisfies the second by having been
  run red on 0.12.2 and green on 0.13.0. And the path to enforcement is written as three rungs rather
  than one, because the middle rung — the planning agent reading the rule — is necessary, is still L0,
  and is the one that will be reported as completion.

- [#143](https://github.com/E1i/mikoshi-construct/pull/143) [`f7c9da5`](https://github.com/E1i/mikoshi-construct/commit/f7c9da573059901c869e9f205a4c1054fd00bfdb) Thanks [@E1i](https://github.com/E1i)! - Three observations: rules without carriers, plans that ended in not building, and six stops on a false premise
  
  **A rule with no independently checkable carrier is carried by memory.** Two rules stated clearly and
  observed by whoever remembered them: the documentation claim that stood ten minor versions, and the
  reasoning ladder, whose only artifact is a ledger line recorded for 29 of 65 runs. What they share is
  not that they were broken but that breaking them produces nothing, so the absence of complaints is
  evidence about the reporting rather than about the rule. The rule was considered for promotion to a
  numbered epistemic rule and was not promoted, because it fails its own requirement — nothing would
  exist if it were broken.
  
  **Three plans that ended in not building, each with its reason recorded.** The discovery plan skill,
  whose hand-written plan came out empty; the trace of an unmade claim, which 0020 left open and 0024
  answered by refusing to record one; and the rule above, which declined its own promotion on the
  standard it proposes. None was dropped quietly, each reason is specific to the thing, and in each
  case the output was a record rather than the artifact.
  
  **Six stops on a false premise, in one night.** Each premise as stated, and what measurement showed.
  Five were the reviewing session's and one the implementing session's. The condition that makes it
  work is that in all six the party who wrote the criterion was not the party who measured it.
  
  All three carry their boundary: a form, not a rate, and none of them says how often any of it
  happens.

## 0.14.0

### Minor Changes

- [#140](https://github.com/E1i/mikoshi-construct/pull/140) [`f1b1728`](https://github.com/E1i/mikoshi-construct/commit/f1b17286a6670f7acd425afb73dbb6a00dba797b) Thanks [@E1i](https://github.com/E1i)! - The workspace policy is recorded, not derived again on every run
  
  Decision 0026, implemented. `allowedWorkspaceImports` answered two questions at once: which packages
  exist, which is a fact about the tree, and what each may import, which is a decision. A second `init`
  re-derived both, so a leaf recorded as importing nothing came back allowed to import the app, and
  `sync --apply` then wrote that looser policy into `eslint.config.mjs` — a dependency policy loosening
  on a repository nobody edited.
  
  Which packages exist is still derived on every run, so a package added since the last one becomes a
  new key. What each may import is now kept once recorded. A new key is given the preset's default for
  a package of its kind: a package under `apps/` may import every other workspace package, anything
  else may import nothing. The run names the keys it added, what each may import, and that
  `eslint.config.mjs` is not rewritten there so a later `sync --apply` would write the new policy into
  it — the consequence, not only the delta.
  
  **Adopting a monorepo whose packages already import each other will now fail lint until you widen the
  policy deliberately.** The default for a first `init` on a monorepo that already carries packages
  used to be permissive — every package allowed to import every other — because the packages were
  detected rather than created. It is now the same narrow default as everywhere else: `packages/*`
  starts at importing nothing. Widening it is a one-line edit to `eslint.config.mjs`, and from then on
  the record keeps what you chose. The old default blessed whatever the repository already did without
  anyone deciding to, and under this release that unchosen policy would have been recorded and kept.
  
  `construct.json` carries the policy as structure under `policy` and declares `manifestVersion` 5. The
  rendered form is derived from the structure and is never read back to recover it, so a formatting
  function is not the authority on what was decided. The rendered entries are sorted by package
  directory, so the policy no longer depends on the order the packages were enumerated in.

### Patch Changes

- [#142](https://github.com/E1i/mikoshi-construct/pull/142) [`341ff2c`](https://github.com/E1i/mikoshi-construct/commit/341ff2cdd41af28459142f564bbfb04fff907965) Thanks [@E1i](https://github.com/E1i)! - The CLI reference carries the line the picture has carried since 0.11.1
  
  `docs/cli.md` describes the picture's legend and the state on each entry, and stopped before the
  sentence the page prints under that legend — that colour carries the derived state and not the
  enforcement level, so the same green covers an L0 claim nobody is obliged to read and an L3 claim
  that fails the build. Nothing in the reference was false; it was incomplete about the one thing the
  page goes out of its way to say.
  
  The reference now repeats that line rather than restating it, and a test holds both against the same
  constant in `src/model/svg.ts`, so a change to the sentence cannot leave the document behind.

- [#139](https://github.com/E1i/mikoshi-construct/pull/139) [`c4b8c6a`](https://github.com/E1i/mikoshi-construct/commit/c4b8c6a9e83e1a418679921553ff4989946ddd69) Thanks [@E1i](https://github.com/E1i)! - The written count says which of two questions it answers
  
  `init` printed "Written: 4 files" and no next step in the same run. Both were right and they counted
  different things: the count was applied write operations, the next step was derived from the
  operations whose content actually differed from what was on disk. On a second run the merges and
  appends reproduce what is already there, so four operations are applied and nothing changes — and the
  reader was left reconciling two numbers that answer different questions under one word.
  
  The row now names both: `59 files, 59 changed` on a first run, `4 files, 0 changed` on a second, `5
  files, 1 changed` where one file was restored. The count is not removed, because the four operations
  did happen. The changed set is now computed once and read by both the count and the next step, so
  they cannot drift apart again.
  
  The three cases of the closing line are unchanged.

## 0.13.0

### Minor Changes

- [#136](https://github.com/E1i/mikoshi-construct/pull/136) [`d640935`](https://github.com/E1i/mikoshi-construct/commit/d640935fe5e7feee71443e45b4b410e043966465) Thanks [@E1i](https://github.com/E1i)! - A second init reads the record instead of asking the directory, and instead of asking you
  
  Three places where `init` derived an answer from the state of the directory when `construct.json`
  already held it. All three are only wrong from the second run onward, which is why the rollout is
  what triggers them.
  
  **A second `init` deleted the `lint-policy` claim from `construct.model.json`.** Whether the
  repository carries the preset's sample was computed from whether the directory is empty — false on
  every re-run — so the model was rebuilt without that claim and `mergeModel` dropped it, silently,
  while the sample sources were still on disk and every fact under the claim still held. It is now
  answered by whether the construct ever materialized the sample here, which the manifest records and
  `sync` already computed the same way; the reading is one function both commands call. Three runs on a
  tree materialized from empty now leave `construct.model.json` byte-identical from the second run on,
  carrying the same claims the first run wrote.
  
  `doctor` follows the same reading, so the two cannot disagree. Where the construct did materialize the
  sample and the owner deleted the claim by hand, `doctor` now reads `every-fact-holds` — a run here
  really would record it — instead of promising the opposite.
  
  **A second `init` asked again for what it had already been told.** The preset, the agent target, the
  project name and the code-review provider are all recorded, and a re-run now reads them and names
  them in the configuration block rather than putting the same four questions. A flag still overrides
  any of them. The confirmation before writing stays, because it authorises this run rather than
  restating a value. The recorded review model is kept too, instead of falling back to the default.
  
  **`init` against a `manifestVersion` from a later build writes nothing**, which `docs/cli.md` has
  asserted all along and nothing held. It is now a test.

- [#134](https://github.com/E1i/mikoshi-construct/pull/134) [`e2db78c`](https://github.com/E1i/mikoshi-construct/commit/e2db78c7f8d39ac2f84f4d438739e1b31ffaa8a5) Thanks [@E1i](https://github.com/E1i)! - Three output lines stop claiming a case they are only true in
  
  Found by taking a live adopted monorepo through `sync`, `sync --apply`, the harness, `init` and
  `doctor`. The model was written and five claims recorded; the output made it read as though nothing
  had happened.
  
  `doctor` told an adopter that `lint-policy` stood on facts that all hold and that `construct init`
  would record it. It never will. The claim comes with the preset's sample sources, and `init`
  materializes those only into an empty directory — which the tree `doctor` inspects never is, because
  it carries a `construct.json`. The `every-fact-holds` reading now splits: it keeps that name and that
  promise only where a run in this repository really would write the claim, and reads `sources-omitted`
  where it would not, saying so instead. `--json` carries the fourth value under `reading`.
  
  `init` reported how many records it carried over and how many it added *after* the list of paths, so
  a second run read as a full re-materialization until the last line. The count, and the variables this
  run changed, now print before the list. What the run changed is reported before what it looked at.
  
  `init`'s closing line named `pnpm install && pnpm run quality` whatever the run did. It now names
  install and the harness where the run wrote a package manifest, the harness alone where it changed
  other files, and nothing at all where it changed no file — which is what a third `init` on the same
  tree does.
  
  `init` chose the `AGENTS.md` and `CLAUDE.md` form from whether the file exists, when the question is
  which form the construct wrote. By the second run the file always exists, so a second `init` replaced
  the full document it had written itself with the short form meant for a repository that already had
  one — on a real adopted monorepo that silently removed the baseline command list. The form now comes
  from `variants` in `construct.json`, which records it, and `appendBlock` no longer counts the heading
  inside its own block as a document heading it must demote. A second and a third `init` on a tree the
  construct materialized from empty now leave both files exactly as the first run wrote them.

### Patch Changes

- [#138](https://github.com/E1i/mikoshi-construct/pull/138) [`8b977cf`](https://github.com/E1i/mikoshi-construct/commit/8b977cfd5a15b779920233c05aecaf1e99e5c45d) Thanks [@E1i](https://github.com/E1i)! - Decision 0026: which packages exist is derived, what each package may import is recorded
  
  A second `init` on the monorepo preset re-derived `allowedWorkspaceImports` from the packages the
  first run created, recording `'packages/shared': ['@x/api']` where the first run recorded `[]`.
  `eslint.config.mjs` is skipped on a re-run, so the file kept the strict policy and the record no
  longer matched it; `sync` reads that path as `update`, and `sync --apply` closes the gap by writing
  the looser policy into the file. Confirmed by running it.
  
  The variable answers two questions at once. Which packages exist is a fact about the tree. What each
  may import is a decision, and after the first run it is the owner's — re-deriving it is the construct
  overwriting what it does not own, which is the shape 0013 and 0006 already settled for the record.
  
  The record decides: the key set is derived every run, so a package the owner added is picked up; the
  allowances of a key already recorded are never re-derived; a new key gets the default the preset
  applies to a package of its kind, measured as `apps/*` may import every other workspace package and
  anything else may import nothing. Widening and narrowing stop being separate cases because a recorded
  value is not touched.
  
  The decision is recorded; its implementation and test are not, and the record says so and carries L0
  rather than a level it does not have.
  
  The record carries two named constraints rather than leaving them to whoever implements it. A run
  that changes a policy variable names both values **and what the change will do** — naming both
  values has held since 0013, and the defect was read and not understood rather than invisible, so the
  consequence is the requirement and the delta is not. And the recorded allowances are kept by
  recording the structure beside the rendered form, never by parsing the map back out of the rendered
  source, which would make a formatting function the authority on what was decided.

- [#137](https://github.com/E1i/mikoshi-construct/pull/137) [`be73f5d`](https://github.com/E1i/mikoshi-construct/commit/be73f5d7eb6085347952a49723b454fac9a84a90) Thanks [@E1i](https://github.com/E1i)! - An observation: the claim that a second init was fixed, from the day it was made to the day it failed
  
  Decision 0013 measured a second `init` on a 43-path tree, made `construct.json` additive and named
  `variants` among the branches that must survive. `docs/guide/upgrading.md` then concluded "That is
  fixed: the record is additive now." The second clause was true and tested; the first read as *the
  second `init` is fixed*, when what was fixed was its record layer. It shipped in v0.3.0 and stood
  through v0.12.2.
  
  The defect rode in on 0013's own sentence — the branches carry the previous entries, "then the
  entries this run wrote". `AGENTS.md` is written by every run, so the freshly computed variant always
  replaced the carried one, and the record handed the right answer to the caller that computed the
  wrong one. The tests held the record's self-consistency and not its stability: the carry-over
  assertion was guarded by a clause excluding every path the run wrote, and a case named *is
  idempotent* asserted four properties the replacement satisfies. Nothing compared what `init` rendered
  across two runs until this week.
  
  The entry is kept because it is the one claim in this corpus with a complete lifespan: when it was
  made, what it was measured on, the layer that evidence covered, the layer the sentence claimed, when
  it was falsified and by what. It is one claim in one repository and carries no rate.

## 0.12.2

### Patch Changes

- [#132](https://github.com/E1i/mikoshi-construct/pull/132) [`f8f32a7`](https://github.com/E1i/mikoshi-construct/commit/f8f32a738b08689c710568af4d5a2ebca7722d57) Thanks [@E1i](https://github.com/E1i)! - The discovery plan skill was not built, and an open question on interpretation freshness
  
  Written out by hand against this repository's model before any code, the plan came out empty: seven
  hypotheses, twenty-eight facts, all holding, zero items under each of the three decay kinds the skill
  was scoped to name. The emptiness is the result. Had anything decayed, `doctor` would already say so
  through the same projection, so the skill as scoped was a second rendering of what the report already
  carries.
  
  The observation also records the procedure, on its second use in a day: a plan written by hand before
  any code, as a check of necessity rather than a preparation for implementation. It sent one change to
  repairing its inputs and stopped this one from being built.
  
  A new open question sits beside the enforcement-capability one and answers something different:
  whether an interpretation has been reconsidered since the tree under its facts moved. Nothing is
  claimed to be stale — what is unknown is whether a reconsideration is owed. The obstacle is named
  too: answering it means reading what changed since a `baseSha`, which means `git`, and `doctor`
  executes nothing.

## 0.12.1

### Patch Changes

- [#129](https://github.com/E1i/mikoshi-construct/pull/129) [`7fed773`](https://github.com/E1i/mikoshi-construct/commit/7fed773488110ee2f1d8c94b3b33136d98c5994d) Thanks [@E1i](https://github.com/E1i)! - Observation: a command that did not run, read as a measurement that did
  
  Two cases on one machine in one day, under the same broken shim: a scan reported pull request bodies
  clean from a run where the tool was never found, and an `evidenceClean` computation would have
  written `true` for five hypotheses from a `git` that never executed.
  
  Recorded as one shape rather than as two tool problems — a command fails, returns empty, and the
  empty is read as a successful measurement. The entry keeps the part that makes it worth recording:
  the failure was visible only because an unrelated expectation happened to contradict the value, and
  on a clean tree the failed measurement and the correct answer coincide exactly. Catching it was luck.
  
  The requirement it leaves is procedural, not a check for a missing binary: a result is not a
  measurement merely because it has the expected shape; the measurement must also evidence that it was
  performed. Where a hypothesis depends on one that cannot show it ran, no hypothesis is written.

- [#128](https://github.com/E1i/mikoshi-construct/pull/128) [`77f7db8`](https://github.com/E1i/mikoshi-construct/commit/77f7db8d5641670340a7f4f14c601c4079189f01) Thanks [@E1i](https://github.com/E1i)! - Discovery runs on this repository, and the open questions name what holds them
  
  The tool had interpreted a specimen, a corporate site and two adopted trees, and never its own
  repository: the model carried zero hypotheses. Running the materialized protocol here writes seven,
  each `authoredBy: discovery` with a computed `baseSha` and a computed `evidenceClean`, and `doctor`
  now reports hypotheses where it reported none.
  
  Three of the four open questions asserted something false about this repository and nothing could
  re-check them. Decision 0025 states why: a hypothesis stands on facts and is re-derived on every
  read, so it cannot go stale silently; a question stands on nothing and therefore can. Premises that
  fit the two fact kinds are now hypotheses the questions cite by id; the judgment halves stay prose
  and the marker says they age.
  
  The elision in the rendered picture now keeps the tail of a long label. Two facts on one long path
  rendered as the same visible line — the latent property recorded a few hours earlier, arriving on
  the first new data. The demonstration moves with it: the blind spot is now the middle of a line, not
  its end.

- [#131](https://github.com/E1i/mikoshi-construct/pull/131) [`18c435c`](https://github.com/E1i/mikoshi-construct/commit/18c435c92e72dcd00b64e49e21afa766d6834304) Thanks [@E1i](https://github.com/E1i)! - The reading-that-never-happened observation no longer rests on one broken toolchain
  
  The entry recorded two cases under one broken shim, which left it readable as one machine's
  misconfiguration. The same reading arose in that session from a second, unrelated cause — a 403 from
  a proxy on the GitHub API — which has no shim under it at all. Zero matches distinguishes neither
  "the tool was not found" nor "the API refused": two sufficient causes, one empty result, and the
  result names neither.
  
  Recorded as reported by the reviewing session and not verified here. Its weight is that the form does
  not depend on the shim, so the opening no longer offers the shim as the explanation.

## 0.12.0

### Minor Changes

- [#126](https://github.com/E1i/mikoshi-construct/pull/126) [`806dd4a`](https://github.com/E1i/mikoshi-construct/commit/806dd4a971918c2c4e25506b99675acf70cee343) Thanks [@E1i](https://github.com/E1i)! - doctor names the claims this preset can make and this repository does not carry
  
  Since the birth gate, a claim whose evidence does not hold is not written — which left `doctor`
  showing a short list and explaining nothing. It now names each claim the preset can make and the
  model does not carry, with the first fact that does not hold:
  
  ```
  Not claimed here: this preset can make these and this repository does not carry them. They have no
  level, because nothing is enforced by a claim that was never made.
    no-committed-secret — .github/workflows/security.yml does not carry what it would stand on.
  ```
  
  **Nothing about this is stored.** The expected set is rebuilt on every read from the preset and vars
  already in `construct.json`, compared with the model, and evaluated against the tree by the same
  machinery that evaluates the claims the model carries. No new entry, no schema change, no
  `MODEL_VERSION` bump, nothing written by `init`. A trace would state what was true at `init` and go
  stale in silence; a derivation stops being reported the moment it stops being true.
  
  The expected set is what the preset **can** claim, not what one `init` materialized: `node-library`
  ships no sample and therefore cannot make `lint-policy` at all, so its absence is a fact about the
  preset and is never reported. An absent claim carries no level, sits in its own block, and changes no
  exit code. Where the tree carries every claim its preset can make, nothing is printed.
  
  Decision 0024 records it, and closes 0020's open question as incorrectly posed: the answer was not to
  record the absence but that the absence needs no recording.

### Patch Changes

- [#126](https://github.com/E1i/mikoshi-construct/pull/126) [`806dd4a`](https://github.com/E1i/mikoshi-construct/commit/806dd4a971918c2c4e25506b99675acf70cee343) Thanks [@E1i](https://github.com/E1i)! - An absent claim distinguishes evidence that fails from evidence that could not be read
  
  The first cut of the not-carried block tested `evaluation !== 'holds'`, which merged two different
  states — *this is false here* and *we could not look* — and left the choice between them to the
  declaration order of `supportedBy`.
  
  Each absent claim now carries its reading: a fact that does not hold, a fact that could not be read,
  or every fact holding. Where both a failing and an unreadable fact are present the failing one is
  reported, because it is the one a reader can act on, and that preference is stated rather than
  inherited from list order.

## 0.11.1

### Patch Changes

- [#124](https://github.com/E1i/mikoshi-construct/pull/124) [`eeeb89c`](https://github.com/E1i/mikoshi-construct/commit/eeeb89c75f0d74f1ec7a08a5640722825c2b5aad) Thanks [@E1i](https://github.com/E1i)! - The picture stops implying that colour carries enforcement strength
  
  On a default-preset tree an L0 claim nobody is obliged to read and an L3 claim that fails the build
  are the same green — true of this repository's own picture, where `vulnerable-dependencies-are-visible`
  is L0 and `no-committed-secret` is L3. The level is written inside each claim, but colour is read
  first and text second, so the page implied that green means *fine* when it means *the facts named
  under it hold*.
  
  One sentence now renders with the legend, because the legend is what explains the colour: colour
  carries the derived state and not the enforcement level, and each claim's level is written inside it.
  Nothing else on the page moves — no new channel, no new colour, no layout change — and stdout is
  untouched.
  
  Decision 0023 records what this does not do: the picture does not show enforcement strength and is
  not intended to, and the sentence prevents a wrong reading rather than supplying a right one. A
  visual channel of its own for strength was costed and set aside, deferred on the same condition 0023
  already sets for interaction — built when there is a recorded reading of the picture, not before.

## 0.11.0

### Minor Changes

- [#118](https://github.com/E1i/mikoshi-construct/pull/118) [`3ef5abf`](https://github.com/E1i/mikoshi-construct/commit/3ef5abffe53edace3b3b03e36fa8035529590134) Thanks [@E1i](https://github.com/E1i)! - A construct.json from a later build is reported, not silently normalised
  
  `upgradeManifest` read any `manifestVersion` whatever its value: a manifest from a later build was
  treated as one from an earlier build, its unfamiliar branches discarded and `manifestVersion`
  rewritten down. Decision 0009 settled the backward direction and left this one open.
  
  Now a `manifestVersion` above what the binary understands throws a named error carrying both
  numbers, and every command that reads the manifest — `doctor`, `sync`, `init`, and `cost` where the
  environment does not already name the runtime — reports one line naming the version found, the
  version understood, and that a newer CLI is needed. Nothing is read and nothing is written.
  
  **This does not help anyone already running an older binary.** A published 0.1.1 will keep throwing
  on a v4 manifest; nothing here reaches it. The change is prospective: it makes the next shape change
  a reportable state instead of a second stack trace, and decision 0022 says so rather than reading as
  a repair of the crash that prompted it.

- [#122](https://github.com/E1i/mikoshi-construct/pull/122) [`cb8683c`](https://github.com/E1i/mikoshi-construct/commit/cb8683c4ed6393ee81272ddacdc54582dd038b43) Thanks [@E1i](https://github.com/E1i)! - construct graph --out writes a picture you can open
  
  `graph` put Mermaid on stdout, which is the right machine-readable artifact and is not something a
  person can open: it needs a viewer that lives somewhere else. `--out <path>` now also writes one
  self-contained HTML file — inline SVG, inline styles, a few kilobytes, and **nothing fetched when you
  open it**: no CDN, no script, no network from a `file://` URL or anywhere else.
  
  stdout is untouched and stays the default. The Mermaid comes out byte for byte as before, pinned by a
  fixture captured from the renderer as it stood before this change.
  
  The renderer is ours rather than an inlined Mermaid, on numbers taken before any code was written:
  the published package is 0.28 MB and Mermaid's minified bundle alone is 3.4 MB, so inlining it would
  grow the package roughly thirteenfold, weigh every rendered file at 3.4 MB, and make a tool whose
  invariant is that it executes no code it did not ship start shipping 3.4 MB of third-party
  JavaScript. Paying that before any person has read the picture inverts the order decision 0017 sets.
  
  Both outputs are serialized from one structure, so they can differ in layout and cannot differ about
  what is in the picture — a test holds them to each other. Decision 0023 records that, and records
  before the fact what would count as evidence the picture is used: one observable signal, and a plain
  statement that the others cannot be measured by a CLI that emits no telemetry.

- [#116](https://github.com/E1i/mikoshi-construct/pull/116) [`165fd6a`](https://github.com/E1i/mikoshi-construct/commit/165fd6a4491742f3b29ef8dd9eec090d3da45f69) Thanks [@E1i](https://github.com/E1i)! - harness-steps names every step of the quality script the construct writes
  
  The templates have always written `pnpm composition:check` into the `quality` script, and no fact
  named it. The claim said the harness runs lint, typecheck and tests, and stood on three needles — so
  it under-reported the script it was standing on, and a composition check silently dropped from that
  script would not have moved the claim.
  
  A `file-contains` fact for `pnpm composition:check` now sits under the claim, and its statement and
  mechanism name the step alongside the others.
  
  The needles are deliberately not widened to also match `pnpm run …`. A literal substring cannot tell
  one invocation from the other, and one that tried would be guessing at a script the construct did
  not write. The needle is the construct's signature on its own script; decision 0020 is what keeps it
  honest, by checking the facts before the claim is made.
  
  `tests/harness-steps-facts.test.ts` holds the template and the facts to each other in both
  directions: every needle must be a substring of the quality script each preset renders, and every
  step of that script must be named by a needle. The second direction is what the missing fact failed.

- [#115](https://github.com/E1i/mikoshi-construct/pull/115) [`4d74a48`](https://github.com/E1i/mikoshi-construct/commit/4d74a48c425df729be851e6831796075ce9a5ff6) Thanks [@E1i](https://github.com/E1i)! - A construct claim is written only where its evidence holds on the tree init just wrote
  
  `init` used to write facts it never evaluated. On a repository whose owner had written their own
  `quality` script, the `harness-steps` claim was grounded in needles looking for the construct's
  spelling of the harness steps — false at the moment they were written, and reported by `doctor` as
  `unsupported` from the first run. That is a finding about what the preset shipped dressed as a
  finding about the repository, which is the defect `hook` was removed for.
  
  Now a construct-authored claim is made only when every fact it declares holds on the tree, the facts
  nothing else stands on are not written, and `init` names each withheld claim with the evidence that
  failed. A claim already in the record is kept whatever its state, so drift still reads `unsupported`
  instead of disappearing; a claim whose evidence is merely unknown is still written, because not
  having looked is not evidence of absence.
  
  **On an adopted repository this withdraws four claims, not one.** A tree already carrying its own
  `ci.yml` and `security.yml` keeps only the claims standing on files the construct wrote. The report
  is shorter than it was — not because less is checked, but because less of it was pretending, which
  is the sentence 0.5.0 shipped under and now covers a larger set. Decision 0020 records what the
  construct stops asserting, that discovery is what may legitimately claim over the owner's own files,
  and the asymmetry this accepts: a withheld security claim and an absent security practice both read
  as silence.

### Patch Changes

- [#117](https://github.com/E1i/mikoshi-construct/pull/117) [`b1a634a`](https://github.com/E1i/mikoshi-construct/commit/b1a634a30e47fa3050d8d1163a9496745d03581c) Thanks [@E1i](https://github.com/E1i)! - Decision 0021: a record of what a past version said is not edited
  
  0019 exempted a frozen fixture from the rewriting it otherwise requires, and gave the reason: the
  fixture states what a past version wrote. That reason was written as a property of one kind of file,
  and it is not one. A published release note listing an older version's harness steps was left alone
  for the same reason, and that file carries no specimen and no address — so the case cannot be a
  carve-out from a rule about how specimens are described.
  
  0021 states the class. A frozen fixture, a published release note, a dated entry in
  `observations.md`: the test is not the file's location but its tense. If an artifact's job is to
  state what was true then, it is not corrected when that stops being true, and what replaces the
  correction is a new dated record saying what changed.
  
  0019 keeps its fixture paragraph and gains a pointer, with no scope of its own — what may be named
  and what may be rewritten are two axes, and by this repository's own convention new scope takes a
  new number rather than widening an existing entry. The record reopens nothing: it states the rule
  those decisions were already following.

- [#112](https://github.com/E1i/mikoshi-construct/pull/112) [`e39ee77`](https://github.com/E1i/mikoshi-construct/commit/e39ee770c78ad051a735eb5b7e3878f90605a148) Thanks [@E1i](https://github.com/E1i)! - Records describe a specimen by structure, never by address
  
  `architecture/decisions/0019` promotes a rule that had been living as a clause inside one
  observation, where it governed nothing: a repository used as a specimen is described by its layout,
  role, package manager, relation to this tool and the artifacts the finding turns on — never by name,
  npm scope, owner, URL, identifying commit or problem domain. Where the address sits inside quoted tool
  output, the quotation is either dropped for a description or marked redacted, never silently edited.
  
  Nine sites that named specimens by address were corrected and one stale citation to a test that does
  not exist was fixed. Frozen fixtures under `tests/fixtures/` are exempt by the record: they are what a
  past version wrote, not what this repository is still authoring.
  
  The record also states the cost rather than softening it. The three runs those entries describe are no
  longer reproducible: their addresses are not held anywhere this repository can cite, and 0001's
  findings corpus is a decision rather than a repository that exists. Addresses already published remain
  in git history and in pull request bodies; the rule governs records written from now on.

- [#119](https://github.com/E1i/mikoshi-construct/pull/119) [`2899345`](https://github.com/E1i/mikoshi-construct/commit/2899345042e478ae18d5e266587068c36c04d247) Thanks [@E1i](https://github.com/E1i)! - doctor says what writes a construct.model.json
  
  On a repository without one, `doctor` reported the absence three times — in Enforcement, in
  Hypotheses and in `YOU ARE HERE` — and never named the command that creates the file. All three
  readings were correct and together they were a dead end: the sentence that resolves it existed only
  in the 0.5.0 release note, which is not where a person meets this.
  
  The Enforcement section now carries one further line, once, saying the file is written by
  `construct init`, that `init` is additive and overwrites nothing it does not own, and that nothing
  forces you to have one. The three existing readings are unchanged and the sentence is added beside
  them: an absent model is a state to explain, not a fault to repair, and it still does not move the
  exit code.

- [#123](https://github.com/E1i/mikoshi-construct/pull/123) [`56e289f`](https://github.com/E1i/mikoshi-construct/commit/56e289f973ce9df3567c51f35456ac1462b58575) Thanks [@E1i](https://github.com/E1i)! - Edge labels in the rendered picture cannot sit on top of each other
  
  The picture's stage labels were separated only where two edges ran between the same pair of nodes.
  Labels belonging to different claims were not touched, and on this repository's own model they stood
  9 pixels apart in one column — the same illegible overprint the parallel-edge fix was meant to end,
  arriving by a route that fix did not cover.
  
  Label placement now excludes the collision by construction rather than detecting it: an anchor that
  would land within one line height of an already-placed one is pushed clear before it is written, so
  no rendered file can contain the forbidden state.
  
  `tests/edge-labels-do-not-collide.test.ts` holds the property, taking the threshold from the
  renderer's own constant rather than repeating a number, and its own description says what it holds:
  **distance, not readability**. Readability was found by a person opening the file, and a green suite
  here is not a claim that the picture reads well — only that no two labels are closer than a line.

- [#120](https://github.com/E1i/mikoshi-construct/pull/120) [`7114467`](https://github.com/E1i/mikoshi-construct/commit/71144671b1b3e15c7a532b78466c6d0ca6c0d382) Thanks [@E1i](https://github.com/E1i)! - The add population is named, before anything is done about it
  
  A live run against an adopted repository left two construct-written artifacts that do not fit it.
  Neither is a conflict — the construct added them and the owner never touched them — so they read as
  ours and sit there inert or wrong.
  
  `architecture/observations.md` now records what `add` actually tests: a path absent from the tree,
  with no recorded sha, that the template groups produced. There is no notion of applicability in the
  classification at all. The only two conditionalities in the tool are `onlyWhenEmpty` mounts and the
  `omittedGroups` they produce, and both key on the tree being empty rather than on what the tree is.
  
  Every path the four presets produce is partitioned rather than sampled: 87 distinct paths, 37 reached
  only in an empty directory, and the remaining 50 across four kinds. Of the five kinds two are already
  conditional and one cannot misfit, so the population where a misfit can occur is exactly 23 paths
  plus the keys merged into `package.json` — and the observed pair fell one in each of the two.
  
  `tests/add-population.test.ts` checks the partition in both directions, so a new template either
  moves the record or fails the build. No fix ships here: nothing under `templates/`, `src/sync/` or
  `src/materialize/` changes.

- [#113](https://github.com/E1i/mikoshi-construct/pull/113) [`2ce9dcf`](https://github.com/E1i/mikoshi-construct/commit/2ce9dcf229d532c515e1d9ea900ca87214b574c6) Thanks [@E1i](https://github.com/E1i)! - Epistemic rule 10: true when written is not true when merged
  
  A sentence whose truth-maker is changed by the same diff that contains it is false on arrival. The
  rule names where such sentences concentrate — the passages that explain the change, and the
  artifact's own account of itself — and requires both to be reread against the finished diff before
  the change is done.
  
  It caught its own introduction. This file's first line counted the rules; adding rule 10 falsified
  that count, inside rule 10's own diff. Fixed in the same change, which is the rule's first
  application and its acceptance test.
  
  Evidence is two sentences written an hour apart in one afternoon, each inside a passage explaining
  the change it sat in. Two occurrences, one author, one file: a shape, not a rate. No mechanical
  check is proposed — the set of such sentences is given by meaning rather than form.

- [#121](https://github.com/E1i/mikoshi-construct/pull/121) [`c4140ee`](https://github.com/E1i/mikoshi-construct/commit/c4140eef662bd22fed481b16d03c40f5d874cea2) Thanks [@E1i](https://github.com/E1i)! - The upgrading guide knows about the model, and about a manifest it cannot read
  
  `docs/guide/upgrading.md` described a four-step loop that has never written a `construct.model.json`,
  so a repository carried forward from before 0.5.0 followed the page exactly and still had none. The
  page now carries the one upgrade case that needs `init`, why it is safe — the record is additive, and
  a construct claim is written only where its evidence holds, so the run cannot invent enforcement the
  tree does not have — and the fact that `doctor` says all of this itself.
  
  It also warns that the list of claims will be **shorter** than before rather than longer, in 0.5.0's
  own words: shorter not because less is checked, but because less of it was pretending. And it carries
  the one failure upgrading produces on its own, a stale CLI meeting a manifest from a later build,
  which now stops with a named line instead of a stack trace.
  
  Written from a run of the sequence, in order, against a tree materialized by an early 0.1.x release
  and carried forward with no model — structurally that tree and no other. `sync`, `sync --apply`,
  `doctor` before and after, `init`, and the later-manifest case were each run and their output is what
  the page quotes. `pnpm run quality` is the one step in the page not exercised there, because that
  tree has no installed toolchain; it is unchanged from before.
  
  No change to `sync`, `init` or any template.

## 0.10.2

### Patch Changes

- [#110](https://github.com/E1i/mikoshi-construct/pull/110) [`02e15b0`](https://github.com/E1i/mikoshi-construct/commit/02e15b0dea6e86365b19a60719d742a18d87ac5f) Thanks [@E1i](https://github.com/E1i)! - `construct graph` shipped in 0.10.0 and was documented in the CLI reference and the README command
  table, and mentioned zero times in the walkthrough a new user actually reads. Reachable is not
  discoverable — the same gap the release sidebar had. Getting started now ends on the picture, which is
  the payoff of the walkthrough: `init` writes the files, `doctor` reports on them, and the graph shows
  what those reports are read out of.
  
  The example is the real rendering of a repository straight after `init`, not a sketch, and the
  documentation site now renders Mermaid fences as diagrams rather than as source.
  
  It also states the two things somebody meeting the model for the first time would otherwise discover by
  surprise: a repository with no `construct.model.json` draws nothing and says so, and `init` is what
  creates one.
  
  **Why a plugin and not a build-time render, decided rather than defaulted.** `vitepress-plugin-mermaid`
  works outside its declared support — it names `vitepress: ^1.0.0` against this site's `2.0.0-alpha.20`,
  and `mermaid: 10 || 11` against mermaid 12, pinned here to 11. That is a real upgrade risk. The
  alternative, rendering to SVG at build time, removes it and ships no renderer to the client, but
  `@mermaid-js/mermaid-cli` peer-requires puppeteer, which puts a headless browser in every CI run, and
  the SVG becomes a generated artifact needing a writer and a staleness check.
  
  The deciding fact is that `docs:build` runs inside `pnpm run quality`, so a VitePress upgrade that
  breaks the plugin turns the harness red on the pull request that bumps it — the most visible moment
  rather than an unpredictable one. The client cost is lazy: mermaid is code-split across chunks loaded
  only when a diagram of that type renders, so pages without one pay nothing.
  
  **The trigger for revisiting is written down**: if a VitePress upgrade breaks the plugin, or a second
  diagram type pulls in chunks that are not lazy, render to SVG at build time instead. Migrating later
  costs roughly one edit per diagram page, which is why the trigger is recorded now rather than left to
  be rediscovered.

## 0.10.1

### Patch Changes

- [#108](https://github.com/E1i/mikoshi-construct/pull/108) [`e6a214c`](https://github.com/E1i/mikoshi-construct/commit/e6a214ce1824a49e73d7a5d84ea11011d960334f) Thanks [@E1i](https://github.com/E1i)! - The release index asserts that versions run newest first, and the next release is the first with a
  two-digit minor — the point at which a string comparison puts `0.10.0` below `0.9.0`. The ordering was
  already numeric and the index takes its sequence from `CHANGELOG.md` rather than sorting it, so the
  assertion and the data cannot agree on one wrong comparison; both properties are now pinned by tests
  instead of being true by accident, with a mutation to a character comparison failing them.
  
  Checked before the release rather than by it, and of the same family as an assertion that pinned the
  newest version as a literal: code written while every minor was a single digit, correct up to the day
  it is not.
  
  **Predicted, so it is not read as a defect.** `0.10.0` is also the first version whose index anchor
  carries a two-digit minor. The link is built as `#_0-10-0`, by the rule observed in rendered output for
  single-digit minors, and nothing asserts that VitePress slugs the two-digit case the same way —
  deliberately, because reasoning about the slugifier is what `docs:anchors` exists to replace. So the
  first real check of that anchor happens in the version pull request that introduces `0.10.0`. If it
  turns red there, `docs:anchors` is doing its job on the render rather than on an assumption, and the
  fix is the anchor, not the gate.

## 0.10.0

### Minor Changes

- [#106](https://github.com/E1i/mikoshi-construct/pull/106) [`0cc12d0`](https://github.com/E1i/mikoshi-construct/commit/0cc12d08afc499caed37bd8ee16b000a190aeb1f) Thanks [@E1i](https://github.com/E1i)! - **The model has a picture you can look at: `construct graph`.** The renderer that draws
  `construct.model.json` as a Mermaid flowchart was reachable only from this repository's own scripts;
  now every installation has it. The diagram goes to stdout so it pipes into a file or a viewer, and
  the states in it are derived on read by the same code `doctor` reports from — the command decides
  none of them itself.
  
  Absence stays a reading of its own: a repository with no `construct.model.json` gets a line on
  stderr and an empty diagram, a model that parses and names no entry gets a different line, and both
  exit `0`, because nothing to draw is not a failure.

## 0.9.1

### Patch Changes

- [#102](https://github.com/E1i/mikoshi-construct/pull/102) [`1d1a639`](https://github.com/E1i/mikoshi-construct/commit/1d1a63943c481c3b8aea041edec4c0d970c00e08) Thanks [@E1i](https://github.com/E1i)! - The documentation sidebar listed `0.5.0`, `0.4.0` and `0.3.0` under Releases — the three versions that
  happen to have hand-written pages — so a visitor saw `0.5.0` as the highest number in the navigation
  and concluded that was where the project stood, while the index below listed everything through the
  current release. The gate added earlier was not at fault: it required every version to be reachable,
  and every version was. Reachable and prominent are different properties, and only the first had been
  asserted.
  
  The sublist is now computed at config time from the same functions the index renders from, so there is
  no generated artifact that can fall behind and no second writer to enumerate. A version with a
  hand-written page links to that page and stays named however old it gets; a version without one links
  to its own section in the index. `pnpm docs:anchors` checks those section links against the rendered
  HTML, because an anchor that misses still lands on the page and says nothing. It runs inside
  `pnpm run quality` rather than only in the docs deployment, which fires on pushes to the default
  branch and never on a pull request — and whose path filter did not cover the sources that generate the
  anchors.

## 0.9.0

### Minor Changes

- [#95](https://github.com/E1i/mikoshi-construct/pull/95) [`905533b`](https://github.com/E1i/mikoshi-construct/commit/905533b95cd18a504bbd568188219fc5c979ad34) Thanks [@E1i](https://github.com/E1i)! - cli+templates: Every `construct cost` report names the version of the CLI that produced it — before
  the numbers in the text register, as `version` in `--json` — and the `/implement` instructions now
  require every figure in the closing usage line to name what measured it: the Workflow tool's own
  accounting, or `construct cost` at the version that command reports. A whole session of published
  cost figures came from a binary that reported `0.1.1` and, on inspection of the bundle itself,
  predates the response-deduplication fix — while the sources they were quoted against are at `0.8.0`.
  Nothing in any of those numbers said so, and the version the binary reports turned out not to be
  enough on its own to place it. A hypothesis already records what tree it was read from; a cost figure
  recorded nothing, and that asymmetry is what this closes.
  
  No figure changes: the arithmetic is untouched and pinned by a test, and the two counting methods
  that are known to disagree remain unreconciled — while they are, provenance is what lets a reader see
  which of them a number came from.

- [#93](https://github.com/E1i/mikoshi-construct/pull/93) [`c727686`](https://github.com/E1i/mikoshi-construct/commit/c727686f287a6f5d6345a024bf476fda157a03d8) Thanks [@E1i](https://github.com/E1i)! - templates: A hypothesis records whether its own evidence was committed, not whether the tree was clean.
  `baseClean` becomes `evidenceClean` and speaks only of the files the facts under that hypothesis name.
  The first live discovery run on an adopted repository recorded `false` on every hypothesis and could
  not have recorded anything else — `init` writes forty-two files into the repository it adopts before
  discovery reads a line — so a required field had one reachable value and distinguished nothing. Scoped
  to the evidence it answers both ways on that same path: a hypothesis standing on the repository's own
  committed files reads `true`, one standing on a file `init` just wrote reads `false`. The discovery
  protocol now carries the command that computes it, `git status --porcelain --` over the paths of that
  hypothesis's facts, under the same compute-it-never-estimate-it instruction as the sha256 one-liners.
  `doctor`'s annotation says the evidence under the hypothesis was not committed when it was read, which
  is neither a doubt about the hypothesis nor a refutation of it. The schema is closed, so a model
  written with `baseClean` is rejected by name rather than ignored; nothing in the wild carries a
  hypothesis yet. The reasoning is in
  [architecture/decisions/0018-evidence-clean-scopes-to-the-evidence.md](https://github.com/E1i/mikoshi-construct/blob/main/architecture/decisions/0018-evidence-clean-scopes-to-the-evidence.md).

- [#97](https://github.com/E1i/mikoshi-construct/pull/97) [`50f7978`](https://github.com/E1i/mikoshi-construct/commit/50f797816c2e29388a3f0bbd1391733a1ebb7c5b) Thanks [@E1i](https://github.com/E1i)! - cli: `construct.model.json` gets its third projection — a Mermaid picture, rendered through the same
  mechanism that already renders `architecture/composition/*.yaml`. `pnpm model:render` writes the
  graph into `architecture/model.md`, and `pnpm model:check` — wired into `pnpm run quality` — reports
  the committed block as stale when the model moves without it. Claims and hypotheses are nodes, the
  facts under them are nodes, and **a fact several entries stand on is drawn once with one edge from
  each of them**: that fan-in is the shape a list cannot show and the reason the projection exists. A
  claim's edges carry the stage they come from, so its two `supportedBy` lists stay apart.
  
  The renderer holds nothing of its own. Every state in it comes from `deriveModelState`, and the gate
  that guards `doctor` is repeated here: a renderer that decides a state from the model — from how many
  dependents a fact carries, from the level a claim declares — fails the test. A repository with no
  `construct.model.json` renders a sentence saying so rather than an empty diagram, and a model that
  parses and names nothing renders a different one: absence is a third reading, not emptiness.

### Patch Changes

- [#96](https://github.com/E1i/mikoshi-construct/pull/96) [`a9a4674`](https://github.com/E1i/mikoshi-construct/commit/a9a467428adfd994f98ae6a6f13874db52d2ce57) Thanks [@E1i](https://github.com/E1i)! - The documentation site stops at a version that no longer exists. `docs/release-notes/` carried three
  hand-written pages and the `Releases` nav link pointed at 0.5.0, while the changelog had already
  recorded nine more releases — the content existed and was simply never rendered, on the page a reader
  lands on when the tool did not work for them.
  
  A generated index at `docs/release-notes/` now lists every version `CHANGELOG.md` carries, newest
  first, rendered by `pnpm release-notes:render` and committed the way the composition diagrams are. A
  release with a hand-written note — 0.5.0 and its upgrade sequence, which no changeset roll-up would
  produce — is linked rather than repeated, so hand-written notes stay the better thing where a release
  needs one.
  
  The floor is held by two tests rather than by remembering: one fails when the committed index drifts
  from the changelog, the other reads the versions from `CHANGELOG.md` and the wiring from the real
  VitePress config and fails in both directions — a version added to the changelog and wired nowhere,
  and wiring removed for a version that exists.

- [#99](https://github.com/E1i/mikoshi-construct/pull/99) [`fd8c76f`](https://github.com/E1i/mikoshi-construct/commit/fd8c76f5319bbffb8427e931e8e0ca4d2c58eaaf) Thanks [@E1i](https://github.com/E1i)! - templates: The discovery protocol's hypothesis step now tells the run to regenerate a rendered model
  where the repository has one, the way its composition step already says to run `composition:render`.
  Writing `construct.model.json` and leaving the artifact rendered from it behind turns the next harness
  run red for a reason nobody connects to the step that caused it.
  
  Found by sweeping every gate over a generated artifact for all the writers of its source, after a gate
  tested in both directions still shipped a release-blocking defect: both of its mutations had been
  performed by one writer, and a second one — the version bot — wrote the source and called no renderer.

- [#100](https://github.com/E1i/mikoshi-construct/pull/100) [`c103628`](https://github.com/E1i/mikoshi-construct/commit/c103628c801951822b2861822d83a2a0f74d7541) Thanks [@E1i](https://github.com/E1i)! - A test guarding the generated release index asserted `order[0]` was `0.8.0` — the newest version on
  the day it was written. Every release moves that value, so the check failed on the release after it
  shipped, for a reason that had nothing to do with what it was guarding. It now asserts the property it
  meant: the list is in descending version order, with more than one entry and a guard against the
  assertion holding vacuously.
  
  The same defect the repository keeps recording in other forms — a statement true of the present
  standing in for the property — this time inside a test written to enforce a property.

- [#98](https://github.com/E1i/mikoshi-construct/pull/98) [`c407022`](https://github.com/E1i/mikoshi-construct/commit/c40702233312bbacb1f42696dd25c91fb989d839) Thanks [@E1i](https://github.com/E1i)! - The release index is generated from `CHANGELOG.md`, and `changeset version` writes `CHANGELOG.md` —
  so every version pull request bumped the changelog, left the generated page behind, and failed its own
  harness on the gate added to keep that page current. The gate was right and the pipeline was missing a
  step: `version-packages` now runs the renderer after `changeset version`, so the page is regenerated
  by the same step that invalidates it.
  
  A test resolves the version script the release workflow names, follows it through `package.json`, and
  fails when that chain no longer reaches the renderer — the state every release was in until now.

## 0.8.0

### Minor Changes

- [#89](https://github.com/E1i/mikoshi-construct/pull/89) [`dfd6598`](https://github.com/E1i/mikoshi-construct/commit/dfd6598df48eb29cb30bf6cbb3c346a538072e8a) Thanks [@E1i](https://github.com/E1i)! - templates: discovery writes hypotheses into `construct.model.json`. The protocol gains a step of its
  own after the markers — not a reading of them: a marker is prose answering *what is where*, a
  hypothesis is a structural record answering *what this is*, standing on the same two fact kinds and no
  third, carrying the commit the run read from and whether that tree was clean. Everything it writes is
  authored by `discovery`, so the next `init` leaves it alone. An interpretation those two fact kinds
  cannot support stays prose in a marker, and one that looks as though it needs a third kind is recorded
  as an open question rather than inventing a way of knowing. The step where the run records what it
  wrote now names both addressees: provenance goes to `construct.json` and nowhere else, interpretation
  to `construct.model.json` and nowhere else.
  
  The step is instructions to an agent, which nothing enforces — L0. What ships proven is that the
  template materializes, that its worked example parses against the schema, and that a discovery-written
  hypothesis survives a second `init` while the construct's own half is rewritten byte for byte. That
  the netrunner actually comes back from the model with something written in it is shown by a live run
  on a real repository, and that run has not happened yet.

## 0.7.0

### Minor Changes

- [#86](https://github.com/E1i/mikoshi-construct/pull/86) [`cb99c0c`](https://github.com/E1i/mikoshi-construct/commit/cb99c0c25c779ab70a4c463b42f109decb080ba6) Thanks [@E1i](https://github.com/E1i)! - `doctor` reads back what the construct was taken to be. The result gains a knowledge-family
  `hypotheses` field: one entry per hypothesis in `construct.model.json`, carrying its statement, the
  base it was read from, and the state derived from the facts named under it — held, unsupported with
  the paths that no longer match, or unknown. The two ways of being unknown stay apart on the wire and
  in the report: a hypothesis whose facts could not be read says so and names them, and a hypothesis
  with nothing named under it says that instead of reading like a reading that failed. An empty list
  never passes for a repository that was looked at and found standing, and a hypothesis recorded
  against a tree with uncommitted changes is reported as one.
  
  Two defects on the hypothesis path go with it: the derivation kept only the state and dropped the
  reason, and it resolved with no facts in hand, so a fact that stopped holding was named by its id
  instead of the path it points at.
  
  The rule that a reading may not be worded as a verdict now covers hypotheses as well as claims, and
  lives in one place both read from rather than in the test beside one renderer. It matters more here
  than it did for claims: `unsupported` on a claim is a statement about a mechanism, while on a
  hypothesis it is a statement about what the repository is, so the false reading — *you are not that*
  — sounds more confident than the true one, which is only that the ground under the interpretation
  stopped matching. Both registers are held to it at the strings, because a rendered line in a test
  resolves to the plain register whatever theme it asks for.

## 0.6.0

### Minor Changes

- [#85](https://github.com/E1i/mikoshi-construct/pull/85) [`6e56f8a`](https://github.com/E1i/mikoshi-construct/commit/6e56f8aa669033b63c414cef975e9c46b2c5966a) Thanks [@E1i](https://github.com/E1i)! - A hypothesis now records the tree it was read from, not just the commit. Beside `baseSha`,
  `construct.model.json` requires `baseClean`: whether the working tree the run began reading carried
  no uncommitted change, before the run had written anything of its own. A construct that engrams an
  interpretation off a dirty deck should say so on the record, so a SHA in the model can no longer
  stand for bytes the interpretation was never formed from.
  
  Both fields are required and neither constrains the other — a repository with files and no commit is
  `baseSha: null` with `baseClean: false`. `baseClean` is a claim discovery writes about its own run,
  never a measurement anything can confirm later, and hypotheses carrying different bases coexist by
  design: the base is how a fresh interpretation is told from a stale one.

## 0.5.4

### Patch Changes

- [#81](https://github.com/E1i/mikoshi-construct/pull/81) [`5916b79`](https://github.com/E1i/mikoshi-construct/commit/5916b7906afe1b1e20a24fa34945d9b9ba09858c) Thanks [@E1i](https://github.com/E1i)! - The identifier scan classifies every JSON block in the documentation instead of selecting the ones it
  recognises.
  
  Selection caught the set narrowing — rename a table heading and it failed — and was blind to a block
  of a new shape never joining the scan at all. Nothing was missing, so nothing could be missed. A
  `construct.model.json` example added to the guide would have gone unscanned in silence, and its claim
  ids are exactly the identifiers at issue.
  
  Every block is now one of four kinds: a doctor result and a repository model, both scanned; a
  manifest and a sync report, both deliberately not, because their keys belong to other vocabularies.
  **A block of any other shape fails the test and is named.** Adding one forces a decision rather than
  slipping past.
  
  A model block has its claim ids and `checkId`s read while its structural keys — `modelVersion`,
  `facts` — are not treated as identifiers, so the second scanned kind needed no allowlist either.
  
  This is the same move as the field classification that admits a `mixed` value and the type that makes
  an unclassified field a compile error: name the forbidden state so it can be prohibited, rather than
  arranging for it not to arise.

## 0.5.3

### Patch Changes

- [#78](https://github.com/E1i/mikoshi-construct/pull/78) [`62a317b`](https://github.com/E1i/mikoshi-construct/commit/62a317b0a25eba890cb1717dfc7077f21aebd97c) Thanks [@E1i](https://github.com/E1i)! - cli: When `red-gate`, `hook`, `construct-tests` and `weakestLink` left `doctor`, the documentation went
  on naming them and nothing failed; a reader would have found out before the build did.
  
  The code now owns two lists instead of one. **Current** is derived and never written by hand — the
  keys of `DOCTOR_FIELD_FAMILY` plus every claim id and check id the model builder produces. **Retired**
  is the new exported list of identifiers this tool has published and no longer uses. Every identifier
  the docs and templates name must sit in one of them, so a removal can be described freely while a name
  in neither list fails the build. The two are asserted disjoint, which is the list's second and larger
  job: a retired name may never come back meaning something else, or every past mention would
  retroactively start saying something false.
  
  A mention is a token in code formatting — a key or an `id` value in a fenced JSON result, a
  single-backticked cell in the tables that list fields and verdicts — never a word in prose. The English
  word "hook" in the L2 level description is not an identifier, and a rule that flagged it would be
  demanding edits that make the documentation worse.
  
  **What the scan deliberately does not read.** Only blocks whose shape is a doctor result, and the
  field and verdict tables. The manifest and sync-report examples are left alone: their keys —
  `manifestVersion`, `strategy`, `counts` — belong to other vocabularies and are in neither list, so
  scanning them would have forced exactly the allowlist this design exists to avoid. A test states that
  exclusion rather than leaving it to be inferred from a regex.
  
  The gap that leaves is tracked rather than merely named. The scan *selects* the blocks it reads, and
  selection catches narrowing — a reworded heading fails — while being blind to a block of a new shape
  never joining the set at all. Replacing the selection with a partition, so that every JSON block must
  be classified and an unclassified one fails, is issue [#79](https://github.com/E1i/mikoshi-construct/issues/79).

- [#77](https://github.com/E1i/mikoshi-construct/pull/77) [`8084a24`](https://github.com/E1i/mikoshi-construct/commit/8084a24e5265497f84053781bca6ce065b40903b) Thanks [@E1i](https://github.com/E1i)! - `What it refuses to claim` described a version that no longer exists, which is an uncomfortable thing
  for a page about not overstating.
  
  It taught the old three states — `present`, `absent`, `unknown` — which were the check vocabulary
  before verdicts became projections of the model. The states are `held`, `unsupported` and `unknown`
  now, and the page gives each one the reading it is **not**: `held` is not *proven*, because the facts
  under a claim are necessary and never sufficient; `unsupported` is not *not enforced*, because a
  named fact stopped matching and the report says which; `unknown` is not *absent*.
  
  It also still said the harness question is "always `unknown`, because proving it means running it".
  That verdict is gone. A blind spot is represented by a stated boundary now, not by a verdict
  manufactured to fill the space — an answer nobody can act on is not a smaller finding than no answer,
  it is a worse one, because it looks like a finding.
  
  The levels table carries the precondition every level above `L0` was already assuming: the mechanism
  must be able to report a failure. And a new refusal joins the list — that a level it reports is
  proven — with the note that whether a mechanism could fail at all is an open question rather than
  something assumed either way.
  
  `getting-started` lists `construct.model.json` among the files a new repository gets, since it is
  committed and a reader meets it in their tree on the first run.

## 0.5.2

### Patch Changes

- [#75](https://github.com/E1i/mikoshi-construct/pull/75) [`1d04d5b`](https://github.com/E1i/mikoshi-construct/commit/1d04d5be2ca05567892832073583e72b6933e33b) Thanks [@E1i](https://github.com/E1i)! - The baseline fix in 0.5.1 repaired two things and only one was tested. Files compared against stale
  `init` hashes were reported modified, which is what prompted the work; a path recorded **only** by
  `sync` was never examined at all, which produced no symptom and so appeared in no test. It shipped
  repaired and unheld, free to regress as quietly as it arrived.
  
  It is held now: a path the `init` record never contained is reported missing when it is deleted and
  modified when it is edited. Reverting the fix fails all three cases.
  
  The case that asserts silence while the path matches passes under the defect as well, because never
  looking is also silent. Only the cases demanding a positive report tell the two apart — which is why
  they are the ones that matter here.

## 0.5.1

### Patch Changes

- [#71](https://github.com/E1i/mikoshi-construct/pull/71) [`211da72`](https://github.com/E1i/mikoshi-construct/commit/211da72236db1817fe9f00c2721381a861311407) Thanks [@E1i](https://github.com/E1i)! - `doctor` compared every path against the frozen `init` record and ignored everything `sync` had
  recorded since, so on any repository that has run `sync --apply` it reported the files sync had just
  written as modified. Found on a real tree, not a fixture: seven fabricated entries sitting beside
  nineteen genuine ones, with nothing in the output telling them apart, and one more added by every
  future sync.
  
  `construct.json` holds two records on purpose — the `init` record is frozen by decision 0006, and the
  sync record carries what has been written since. The latest recorded state for a path is the first
  overlaid by the second, which is what `recordedShas` has always returned and what `sync` itself
  reads. `doctor` simply did not use it. That was visible in the output before it was visible in the
  code: `versionGap` reached the sync record through `replay` while `modifiedFiles` did not, one
  sibling backed and the other bare.
  
  The same defect was in two more places. `uncollectedTests` looked for the runner config and
  enumerated recorded test files in the init record alone, so anything sync added was invisible to it.
  And `init` counted the records it carried over from an existing `construct.json` without the sync
  half, under-reporting what it kept and over-reporting what it added.
  
  Three occurrences make it structural rather than a bug to fix again, so the shared boundary is now
  enforced: reading `manifest.files` directly anywhere under `src/` fails lint, with `src/manifest.ts`
  the single exemption, since it is the file that defines what the two records mean.

- [#71](https://github.com/E1i/mikoshi-construct/pull/71) [`211da72`](https://github.com/E1i/mikoshi-construct/commit/211da72236db1817fe9f00c2721381a861311407) Thanks [@E1i](https://github.com/E1i)! - The model every repository gets from `init` claimed `vulnerable-dependencies-are-visible` at **L3**,
  and the job behind it ships with `continue-on-error: true` in `templates/base`. A job with that flag
  is marked successful even when its step fails, so the check is green whether or not a vulnerability
  was found. The claim asserted a level the mechanism cannot reach, in the release that shipped the
  model, in every repository materialized by it.
  
  The level is now `L0` and the mechanism says why: the audit runs on a schedule and on pull requests,
  reports into the log, and can never fail a check, so nobody is obliged to act on it.
  
  The scale reads `L3` as "CI that does not block a merge", which superficially fits — but that wording
  presumes a check able to report a failure at all, and distinguishes `L3` from `L4` by whether the
  failure blocks. A check that is green in both worlds carries no information and sits below the scale.
  
  The mechanism was left as it is rather than made to fail. A dependency audit reads an external
  advisory database, so making it block would fail on news rather than on the change, which is
  presumably why the flag was set. Lowering the claim to the truth is the repair; raising the mechanism
  is a separate question with its own costs.
  
  This is rule 8 applied to the tool itself — the presence of a command is not the level at which it is
  enforced — and the first case where a claim was `held` on facts that were all true while the
  mechanism it named could not fail. `supportedBy` gives necessary conditions, never sufficient ones.

- [#73](https://github.com/E1i/mikoshi-construct/pull/73) [`73f4d54`](https://github.com/E1i/mikoshi-construct/commit/73f4d540c1e6ce89af5235171c52b37e69b74cd4) Thanks [@E1i](https://github.com/E1i)! - The enforcement scale now states the assumption every level above L0 was already making: the
  mechanism must be able to **report a failure**.
  
  L3 read as "CI that does not block a merge", which literally describes a job carrying
  `continue-on-error` — it is CI, and it does not block. The wording presumed a check capable of
  failing and distinguished L3 from L4 by whether the failure blocks, without ever saying so. The
  distinction between L0 and L3 is whether a failure can be raised at all, and that half was never
  written down.
  
  A check that is green whether or not the invariant holds reports nothing and is L0, however much
  machinery stands behind it.
  
  This is a precondition being written out, not scope being added: it is what the levels already
  assumed, and exactly one record was affected by the gap — the dependency-audit claim corrected in
  this same release. Writing it now, while that single case is known and already repaired, means the
  sentence reclassifies nothing retroactively. Left for later it would silently move an unknown number
  of past records, and nobody would be able to tell a clarification from a change of scope.

## 0.5.0

### Minor Changes

- [#52](https://github.com/E1i/mikoshi-construct/pull/52) [`a572b5a`](https://github.com/E1i/mikoshi-construct/commit/a572b5ae6098dbf58431ce8c7d4442d4c51ab177) Thanks [@E1i](https://github.com/E1i)! - `init` now writes a second file beside `construct.json`: `construct.model.json`, a single
  machine-readable model of what this tool holds to be true about a repository. Nothing reads it yet.
  `doctor`, `sync`, the invariants table and every report work exactly as they did.
  
  The two files are separate authorities and stay that way. The manifest records file provenance — what
  `init` and `sync` wrote. The model records repository knowledge — what is claimed and how each claim
  is held. Neither reads state from the other, and that is a lint rule running in both directions rather
  than a sentence in a decision record: `src/model` cannot import `src/manifest.ts` and `src/manifest.ts`
  cannot import `src/model`. The rule shipped in the same change that named the modules, because a plan
  item promising enforcement later is itself only a promise.
  
  Three properties of the model are worth stating, because each one is a thing the schema refuses rather
  than a thing it offers.
  
  There is no state stored anywhere in the file, and the parser rejects a `state` property at any depth.
  A hypothesis is held by the facts named under it or it is not held at all, and that is computed on
  every read. A hypothesis whose supporting file has been deleted reports `unsupported` without anything
  having to notice the deletion.
  
  There is no confidence field under any name — not `confidence`, `strength`, `score` or `support`.
  Epistemic rule 7 separates confidence from evidence state, and a number beside a hypothesis is read as
  a probability. Whoever wants one has to change the schema and defend it.
  
  `unsupported` and `unknown` are different answers and the derivation keeps them apart. A fact that
  could not be evaluated at all — an unreadable path, a directory where a file was expected — leaves the
  hypothesis `unknown`. `unsupported` is reachable only when every named fact was actually evaluated and
  at least one does not hold. Rule 2 again: not having looked is not a finding, and a negative verdict
  needs full evidence exactly as a positive one does.
  
  An enforcement carries the facts that hold its level up rather than a bare level, which is rule 8 taken
  seriously — the presence of a mechanism is not the level at which it is enforced. A claimed L3 whose
  workflow has been deleted stops being held, where a bare `"level": "L3"` could never rot.
  
  The rule that picks where a chain stops being held ships here too, with the fixture that pins it, even
  though nothing renders it until the next step. Ties are reachable, and declaration order breaks them,
  because that is what stays stable in a diff.

### Patch Changes

- [#57](https://github.com/E1i/mikoshi-construct/pull/57) [`4b233d6`](https://github.com/E1i/mikoshi-construct/commit/4b233d6317e0f43e782506c3f811adb8e9fa44f2) Thanks [@E1i](https://github.com/E1i)! - The proof that a malformed model stops `init` before anything is written now runs against a repository
  the construct has actually materialized, rather than against an empty directory.
  
  The distinction is the whole point. In a real repository the model becomes malformed *after* the
  repository exists, so the invariant is that nothing was **changed** — not merely that nothing was
  created. The test now materializes a complete repository, breaks a `supportedBy` reference, snapshots
  every path in the tree with its bytes, and requires the tree to be identical after the failing run. The
  only path excluded from that snapshot is `construct.model.json`, which the previous step deliberately
  edited, and it is asserted separately so nothing is lost.
  
  A content snapshot alone would have proved less than it appears to, because `init` is deliberately
  idempotent: re-running it writes byte-identical content, so the comparison would hold whether or not
  the materialization step ran. The test therefore deletes a file `init` is known to create before the
  failing run and requires it to still be absent afterwards, which can only be true if the run stopped
  first. A sibling test deletes the same file with the model intact and shows `init` does bring it back,
  so the probe is known to be live rather than a file that was never going to return.
  
  The error assertion now covers the whole safety contract rather than part of it: the file, the missing
  fact, that nothing was replaced, and both ways out — putting the fact back, or dropping the reference
  that names it. Those two clauses exist so that deleting the committed record never looks like the
  remedy, and they are now protected against a later wording change.

- [#66](https://github.com/E1i/mikoshi-construct/pull/66) [`e692a53`](https://github.com/E1i/mikoshi-construct/commit/e692a5341284b09bb3c526f67233a88c76475456) Thanks [@E1i](https://github.com/E1i)! - `doctor` no longer dies on a repository it cannot fully read, and no longer reports clean over a tree
  it never opened. Put a directory where `construct.json` records a file and the command crashed —
  `EISDIR` out of an unguarded `readFileSync` in the baseline verdict — while the model path one field
  away already handled the same situation correctly, returning `unevaluable` and reporting `unknown`.
  Auditing a repository it does not control is the whole job ([decision 0007](architecture/decisions/0007-doctor-executes-nothing.md)),
  so dying on an odd tree is a failure at exactly that job.
  
  Unlike the six changes to `doctor --json` before it, this one is an **addition**: `unreadableFiles:
  string[]` joins the provenance family, and a consumer that does not know about it reads the same
  result it read before. Nothing is renamed, moved or removed.
  
  A recorded path that exists and cannot be read goes there and nowhere else. It is not `missingFiles`
  — it exists — and not `modifiedFiles` — nothing was compared — and calling it either would be a claim
  about a file the command never opened, which is the substitution
  [rule 2](architecture/epistemic-rules.md) forbids. It makes `ok` false, because a part of the tree
  `doctor` could not answer for is not a construct it can call intact.
  
  Catching the error and reporting it ship as one change on purpose. A read wrapped in `try` and left
  unreported drops the file out of the inspected set in silence, and a clean report over a tree part of
  which was never opened is [decision 0014](architecture/decisions/0014-a-check-answers-only-about-what-it-was-shown.md)
  by our own hand — worse than the crash, because a crash is loud. Every read in the doctor path is now
  made through one reader that records what it could not open: the baseline hashes, the discovery
  markers and the composition models, the runner config behind `uncollectedTests`, and `package.json`
  behind the harness verdict, which no longer reports a file it could not read as missing.
  
  One category serves every cause. A directory standing where a file is expected, a permission that is
  not there, a broken link, a `package.json` that is not JSON — the reading either succeeded or it did
  not, and which of them it was travels in the entry beside the path rather than in a second code path.
  A new cause needs no new code.
  
  The defect survived a full suite because fixtures are built by people imagining a well-formed tree,
  so the fixtures now carry a hostile one: a directory standing where a recorded file is expected,
  asserted both ways — the file is reported unreadable, and it is absent from `missingFiles` and from
  `modifiedFiles`.
  
  The line that stops the next one is a lint rule rather than a note: under `src/commands/doctor/**`
  nothing may import `readFileSync` or `readdirSync` directly, and `readings.ts` is the single exemption.
  A fourth unguarded read cannot be written now, rather than being noticed by somebody eventually. The
  block restates the dependency boundary it sits on top of, because in flat config the last matching
  block replaces a rule's whole option array — a test asserts both halves, so the guard cannot silently
  cost the boundary it was added beside.
  
  **If you script on doctor's exit code, read this line.** No field was renamed and none was removed, so
  this change is invisible in a list of field changes — but the meaning of the exit code moved. When
  `doctor` could not read part of what it was asked about, the run is no longer reported as successful.
  
  `ok` collapses a three-valued world into one boolean and now collapses toward inspection rather than
  toward confidence: it answers whether the inspection completed, not whether everything is held. The
  opposite choice puts a quiet false calm into an exit code, which is the worst place for one.
  
  That splits the two origins of `unknown`, which share a name and mean different things here.
  Obstruction — asked to read, could not — leaves the inspection incomplete and makes `ok` false.
  Absence of a subject — no model at all, or no fact named under a claim — means there was nothing to
  inspect and the answer is complete, so `ok` stays true. A repository that simply predates
  `construct.model.json` is therefore not reported as broken, which matters because after this release
  most adopted repositories will be exactly that.

- [#60](https://github.com/E1i/mikoshi-construct/pull/60) [`37187c5`](https://github.com/E1i/mikoshi-construct/commit/37187c5e9580288db0a7f677d8ffc8787d7229d2) Thanks [@E1i](https://github.com/E1i)! - Two records about a state that is about to become the common one: a repository with no
  `construct.model.json` at all.
  
  The model is written only by `init` and is not materialized from templates, so `sync` never creates
  one. Every repository materialized before 5.0 and carried forward with `sync` therefore arrives at 5.1
  — the step where `doctor` starts reading the model — without a model to read.
  
  5.1's acceptance now requires that case explicitly. Absent is a third state, distinct from empty and
  from malformed, and by rule 2 it is `unknown`: `doctor` must complete on such a repository and say
  plainly that it knows nothing about claims there. A `doctor` that fails, or one that reports claims as
  `absent`, would turn missing data into an assertion about enforcement, which is the error the rule
  exists to prevent.
  
  How such a repository eventually gets a model is recorded as an open question rather than settled:
  `sync` could write one, an explicit command could, or nothing could until the next `init`. Each trades
  differently against the line 0016 draws between file provenance and repository knowledge, and the
  no-model acceptance has to land before the choice, not after — it is what makes the cheapest option
  survivable.

- [#68](https://github.com/E1i/mikoshi-construct/pull/68) [`16e7e20`](https://github.com/E1i/mikoshi-construct/commit/16e7e20d0ce68e4eaff7589336a0fa3ec22bdc51) Thanks [@E1i](https://github.com/E1i)! - A repository with no `construct.model.json` now reads as one, instead of reading as a repository in
  perfect health. Run `doctor` on such a tree before this change and the Enforcement section was empty
  with nothing said about why, and the last line read `You are here: no claim stops before the end of
  its chain` — a sentence rendered from `youAreHere: null`, which `selectPath` returns both when every
  chain is complete and when there are no chains at all. The two collapsed onto the reassuring side,
  which is the direction nobody reports as a bug, and after 0.6.0 it is the majority of repositories:
  the model is written only by `init` and never by `sync`.
  
  The distinction now lives in the data rather than in the renderer's inference from an empty list.
  `youAreHere` is a discriminated union carrying `at`: `no-model` (there is no `construct.model.json`,
  so nothing was read and nothing is known about what the repository claims), `no-claim` (it was read
  and it names none), `no-stop` (it carries claims and none of their chains stops), and `stop` (the
  first chain that stops, under `stop`). Reading `no-model` as `no-claim` is not a wording mistake the
  next renderer can make: the shapes are different, and the case that used to be silent has to be
  handled to compile. The Enforcement section says which of the first two it is rather than printing an
  empty list a reader would take for a clean repository.
  
  None of this is a failure and none of it moves `ok`: **the exit code does not change for this case**
  — a repository with no model still exits `0`. Absence of a subject is not obstruction, and by
  [rule 2](architecture/epistemic-rules.md) not having looked is not a finding; saying nothing is known
  is not saying nothing is enforced. No verdict is reported as `absent`, `doctor` writes no model and
  repairs none, and how a repository acquires one stays the open question it was.
  
  `doctor --json` changes shape at one field: `youAreHere` is `{at, stop?}` and is never `null`.
  
  Three fixtures cover the three situations — no model, a model naming no claim, a model whose chains
  all hold — and each asserts the **rendered line**, not only the structured value, because the defect
  was invisible in the JSON and visible only in the text.

- [#59](https://github.com/E1i/mikoshi-construct/pull/59) [`b9668e8`](https://github.com/E1i/mikoshi-construct/commit/b9668e87c67f9e7bc6784ec13d72ebefee653138) Thanks [@E1i](https://github.com/E1i)! - `architecture/epistemic-rules.md` now says that a rule's normative scope is fixed once written. New
  scope takes a new number; an existing rule may gain a "see also" reference to it, never additional
  scope of its own.
  
  The header already promised stable numbering, and that promise is easy to misread as making the rules
  safely extensible. It is not, and the two guarantees are different. Stable numbering protects what a
  reference points at. This protects what it means: widening an existing rule would silently change what
  every citation of it already asserted, across decision records and commit messages nobody is going
  back to reread. A rule that stops applying is struck through in place for the same reason.
  
  The open question about evidence of enforcement capability now carries the constraint concretely. If
  it resolves towards being a repository fact it becomes a new rule, not an expansion of rule 8 — *a
  command exists → the enforcement level* is rule 8, and *the enforcement level → the capability
  demonstrated* would be the new one. Adjacent in meaning is the argument for two numbers rather than
  against.

- [#65](https://github.com/E1i/mikoshi-construct/pull/65) [`4d4380a`](https://github.com/E1i/mikoshi-construct/commit/4d4380a2ea391f7aab7d980221e7bf2093a80eed) Thanks [@E1i](https://github.com/E1i)! - `doctor` stops assembling its own picture of enforcement and becomes a projection of
  `construct.model.json`. Its verdicts now take their level from the claim's `enforcement.level` and
  their state from the chain derived on read; nothing in that family is computed from evidence any more.
  
  Six changes to `doctor --json`, listed together because six discoveries in six diffs is worse than
  one list:
  
  `red-gate` leaves. It was always `unknown` for one reason — doctor executes nothing — which is a
  statement about doctor's own limit rather than a fact about a repository. The report now says that
  plainly in one line instead of manufacturing a verdict about it.
  
  `hook` disappears. No preset ships a hook, so reporting its absence announced the lack of something
  nobody required: a task rather than a finding, and an implied claim nobody wrote. If a repository has
  one, discovery records it with its facts and doctor speaks about it, because then there is a claim.
  
  `construct-tests` becomes `uncollectedTests`, in the provenance family. It asks whether the test files
  `construct.json` recorded are still collected by the runner config `init` also wrote — which changes
  only when the construct's own files change. It reports nothing where the runner config is not in the
  record, because there the construct never wrote that end.
  
  `weakestLink` becomes `youAreHere`, taken from the model's own path selection rather than recomputed.
  
  `harnessProblems` is classified `mixed` and splits next.
  
  `checks` becomes the whole model rather than a selection from it. The mapping of doctor check ids
  onto claims lived inside `doctor` and decided what the Enforcement section would show, so a model
  carrying four claims rendered one — while `youAreHere` selected across all four and could point at a
  claim the section did not contain. A projection that keeps its own whitelist is not a projection. The
  list is gone: one verdict per claim, in the model's declaration order, and the two names consumers
  already read — `ci` and `lint-policy` — survive as an optional `checkId` on the claim itself, so the
  identifier lives once, in the model, and `id` falls back to the claim id everywhere else.
  
  Completeness is now a property with a gate on both sides: the set of rendered claim ids is compared
  with the set the model carries, and the test proves it by constructing each direction — a claim the
  report withholds and a verdict naming a claim nobody wrote — and watching it go red. Where
  `youAreHere` names a claim, that claim is asserted to be among the rendered verdicts, so the two
  halves of the output cannot disagree again.
  
  The output is quieter on an adopted repository, and that is the point rather than a side effect.
  Today's `hook: absent` and `lint-policy: absent` read as findings about your repository and are
  findings about what the preset shipped. That substitution is the thing this tool exists to prevent,
  and it had been sitting in its own output.
  
  A verdict that is not `held` now says what it actually knows, and a line that omits it cannot be
  built. Renaming `.github/workflows/ci.yml` used to print `unsupported` beside the claim's
  `enforcement.mechanism` — a positive assertion, sitting next to the state that denies it, naming no
  fact — so a reader concluded the enforcement was gone and went looking for enforcement nobody
  removed. `evidence` is now `mechanism`, rendered as what the claim expects, and each verdict carries
  what its state knows: `doesNotHold` with the fact paths that no longer match under `unsupported`,
  and `reason` — `unevaluable` with the paths that could not be read, or `no-fact-named` — under
  `unknown`. `youAreHere` carries the same facts, from the same derivation rather than a second one.
  
  The three states stay three. `unknown` has no failing fact by definition, so it names none and blames
  nobody: a fact nobody could read is never reported as one that does not hold, which is the
  substitution [rule 2](architecture/epistemic-rules.md) exists to prevent. The renderer carries that
  structurally rather than by inspection — the facts are a required argument of the call that renders a
  verdict which is not held, typed so a line without them does not compile, the same move as the schema
  having no `state` key.
  
  The tests now build the broken repository instead of waiting for one: a fact that does not hold, a
  fact that cannot be evaluated (a directory where a file is expected), and a stage with no fact named
  at all, each asserted down to the rendered line, with all three re-readings held explicitly — `held`
  is not proof, `unsupported` is not enforcement gone, `unknown` is not absence.

- [#67](https://github.com/E1i/mikoshi-construct/pull/67) [`8240074`](https://github.com/E1i/mikoshi-construct/commit/8240074017e4c8387f553c05d3a648c532c7c973) Thanks [@E1i](https://github.com/E1i)! - `harnessProblems` was classified `mixed` last release, deliberately and temporarily: half of what it
  returned asserted enforcement and half was provenance, and calling it either would have been a
  statement known to be false. It now splits along the rule
  [architecture/model.md](architecture/model.md) already states — a verdict is knowledge when it can
  become false without anything `init` wrote changing, and provenance when it goes false only when
  what `init` installed has changed.
  
  The step-coverage entries leave the field. *"quality" does not run lint*, *typecheck*, *test* and
  *contracts:check* asked about a `package.json` script that belongs to the repository's owner, who can
  rewrite it tomorrow with no construct file touched. They are read off the `harness-steps` claim
  instead, which already carried the first three; where a preset materializes an HTTP contract, that
  command's `contracts:check` step now stands under the same claim rather than nowhere.
  
  What stays in `harnessProblems` is the record around the command: `package.json` is gone, it has no
  script under the name `construct.json` recorded, or a contract path that manifest points at is
  absent. The field is `provenance`, and the `mixed` value is deleted rather than left as a member
  nothing uses.
  
  **The exit code does change, for one case.** A repository whose harness command stopped running
  `lint`, `typecheck` or `test` used to make `doctor` exit non-zero, because that assertion lived in
  `harnessProblems` and `ok` consumes that field. It is now an unsupported claim instead, and `ok` no
  longer moves for it.
  
  That follows from the correction rather than sitting beside it. `ok` is a provenance answer: it says
  whether the construct's own installation is intact and fully inspectable, and it says nothing about
  what is claimed of the repository. A step-coverage assertion was never provenance — a `package.json`
  belonging to the repository's owner can stop calling the right command with no construct file
  touched — so `ok` consuming it was downstream of the misclassification this release fixes.
  
  If you script on the exit code and relied on it catching a harness that had stopped running its
  steps, read `checks` for the `harness-steps` claim instead. The report still says so, and says it
  more precisely than before: it names the fact that stopped matching.
  
  The scope is now enforced rather than described. `ok` is computed by a function whose argument type
  is derived from the classification and contains only the provenance fields, so reading a knowledge
  field while computing it does not fail a test — it fails to compile. That replaces a claim about two
  points in time, which nothing observing one point can hold, with a claim about where the value comes
  from, which is true or false today.
  
  The promise the previous release made is now closed by a test rather than by memory: no field is
  classified `mixed`, none carries a family the code does not declare, and none escapes the question.
  Gate A covers `harnessProblems` with no edit to the gate's own source — it reads the classification,
  which is demonstrated by reclassifying the field in the gate's input and watching the gate speak
  about it.

- [#54](https://github.com/E1i/mikoshi-construct/pull/54) [`6920510`](https://github.com/E1i/mikoshi-construct/commit/692051012ef2109509cb84d733f3e694fe13bd2d) Thanks [@E1i](https://github.com/E1i)! - A second `init` no longer replaces `construct.model.json` wholesale. The model is a committed record
  meant to be read and edited by hand, and discovery will write hypotheses into it, so overwriting it on
  every run was a way to lose authored content quietly. `init` now owns exactly the entries it wrote —
  those whose `authoredBy` is `construct` — and carries everything else over untouched, which is what
  decision 0013 already settled for the manifest.
  
  For that rule to be expressible, authorship had to become uniform. Facts carry an `authoredBy` like
  claims and hypotheses already did, and all three read it from one list: `construct`, `discovery` or
  `unknown`, the same vocabulary the manifest uses for a discovery marker. A construct-authored entry the
  preset still makes is rebuilt in the place it already held; one the preset no longer makes is dropped,
  unless a surviving entry still stands on it, because a dropped fact would take referential integrity
  with it. Surviving entries keep their relative order and only new entries are appended, since
  declaration order in `claims` is what breaks a tie when two chains stop at the same stage.
  
  The corollary is the thing to remember when editing the file: an entry that still says it was authored
  by the construct is the construct's to rewrite. Change its author and the edit survives. There is no
  force flag, no backup file and nothing that refuses to write.

- [#63](https://github.com/E1i/mikoshi-construct/pull/63) [`b9083ea`](https://github.com/E1i/mikoshi-construct/commit/b9083ea574d06d25fa5db7681c0d53fdce158d40) Thanks [@E1i](https://github.com/E1i)! - The enforcement levels are now one list rather than two kept in step. `src/model/schema.ts` owns
  `ENFORCEMENT_LEVELS` and `doctor` imports it; `LEVELS` remains exported under its own name, so nothing
  that consumed it has to change and `doctor --json` is byte-identical.
  
  The audit in the previous release found the levels declared twice and tied the copies together with a
  test, because `doctor` could not read the model at the time and a stopgap was the honest thing to ship.
  A guard that confirms two copies agree, kept indefinitely, ends up blessing the duplication it was
  meant to be temporary cover for — so now that `doctor` can import from the model, the second copy is
  gone rather than supervised.
  
  The test changed with it, from asserting that the two lists agree to asserting there is only one. It
  compares by identity rather than by value, which is what makes it able to catch the thing worth
  catching: a reintroduced list with the same five entries fails, where a value comparison would have
  passed and gone on passing until somebody widened one of them.

- [#62](https://github.com/E1i/mikoshi-construct/pull/62) [`a56a3dc`](https://github.com/E1i/mikoshi-construct/commit/a56a3dc67f311368192cf02e39052a5693d35bee) Thanks [@E1i](https://github.com/E1i)! - The rule that a normative scope is fixed once written now has an audit behind it, and one gap it found
  has a check.
  
  Two identifier vocabularies in this repository are cited by name and would rewrite history if their
  meanings moved: `doctor`'s check ids, which every report already published asserts something with, and
  the enforcement levels L0–L4, which every invariant already recorded at L3 depends on.
  
  The check ids are clean. Five ids in five files, each declaring its own and emitting no other, and `ci`
  goes further by naming in a constant what it cannot see — branch protection lives in the GitHub API —
  rather than quietly covering it.
  
  The levels were not. They were spelled out twice in code, once for `doctor` and once for the model,
  with nothing tying the copies together. They agreed, so nothing was wrong; but either could have been
  widened on its own and no check would have failed, which is precisely the silent move the scope rule
  forbids. A test now holds the two lists to each other, verified by widening one and watching it fail.
  
  The audit is recorded with its date and with what it inspected, because an unexamined vocabulary and a
  clean one look identical from the outside.

- [#55](https://github.com/E1i/mikoshi-construct/pull/55) [`bc99fed`](https://github.com/E1i/mikoshi-construct/commit/bc99fed9f85001fa90b9c60744e190cfb818af50) Thanks [@E1i](https://github.com/E1i)! - `architecture/model.md` now states how ownership inside the repository model is determined:
  `authoredBy` is the sole source of it. `init` may replace only entries authored by `construct`, and
  entries with any other author are carried over unchanged.
  
  The rule was already what the writer does, but it lived in the writer's implementation and in a
  reviewer's head, which is L0. The next consumer that needs to know who owns an entry would have
  derived it some other way — from what references it, from whether the preset still produces it, from
  where it sits in the file — and the model would have had two answers to one question. The document
  names the derivations that are not permitted, rather than only the one that is.
  
  It also says plainly that nothing checks this mechanically: the rule is held by review. That is the
  honest level for a sentence, and stating it is better than letting a reader assume a test stands
  behind it.

- [#64](https://github.com/E1i/mikoshi-construct/pull/64) [`43e04e5`](https://github.com/E1i/mikoshi-construct/commit/43e04e5ab937ab6d8851043c16c6a22614b8b95a) Thanks [@E1i](https://github.com/E1i)! - The model now carries two claims it was missing. `harness-steps` says that the harness command runs
  lint, typecheck and tests rather than merely existing as a script, grounded in the script body
  `package.json` actually holds — `pnpm lint`, `pnpm typecheck`, `pnpm test`, as the harness template
  writes them — never a bare word like `test`, which matches half a manifest by accident. `lint-policy`
  says the declared lint policy is itself checked by a test, and exists only where the preset's sample
  group was materialized, because only there did `init` write the test it stands on. A claim with no
  materialized file behind it is worse than no claim at all, so the condition is part of the claim, not
  a caveat beside it.
  
  `doctor` still computes its own verdicts; nothing under `src/commands/doctor` changed and
  `doctor --json` is byte-identical. What changed is that every one of its check ids now has a recorded
  decision about where its verdict belongs, asserted over an enumeration derived from `CHECK_IDS` rather
  than from a list retyped in the test. The mapping is not one-to-one — `ci` maps onto a claim that
  already existed, `construct-tests` is provenance, `hook` and `red-gate` are dropped with their reasons
  — and that is the hazard the test closes: a check with no claim of its own is indistinguishable from a
  forgotten one unless somebody wrote the decision down. A new member of `CHECK_IDS` with no entry now
  fails the suite by name.
  
  `architecture/model.md` gains the two rules behind that. Why a `Claim` carries exactly one enforcement,
  so that CI and a local hook are two claims about two mechanisms and not one claim read as a duplicate;
  and the test for where a verdict belongs — knowledge if it can become false without anything `init`
  wrote changing, provenance if it becomes false only when what `init` installed has changed, with
  `harness-steps` and `construct-tests` worked through as the two sides.

- [#69](https://github.com/E1i/mikoshi-construct/pull/69) [`68ec7c3`](https://github.com/E1i/mikoshi-construct/commit/68ec7c36210ed89b56e09cbbfa1f48e02bec08c1) Thanks [@E1i](https://github.com/E1i)! - The you-are-here line now names the fact that stopped matching, instead of stopping at the claim and
  the stage.
  
  It is the one line a reader sees if they see one line, and it is the line most often read apart from
  everything around it — torn into a CI log, a grep result, a forwarded snippet. A line that pointed at
  the verdict above it would say nothing in exactly the places it actually gets read, so it says the
  fact itself. The verdict and the line are two projections of one value rendered in one run; they
  cannot drift, and a second store is what the no-duplication rule forbids.
  
  Length is bounded by form rather than by truncation: a stage with several failing facts names one and
  counts the rest — `package.json, and 2 more` — with the full list staying in the verdict. A stage that
  could not be read names no fact, because nothing was established about it. The facts are a required
  argument of the call that renders the stopped line, so a line claiming a stop without naming one
  cannot be written.
  
  The three situations with no path — no model, a model carrying no claim, a model whose every chain
  holds — read exactly as before.
  
  A stage that could not be read names the path it could not read, and still blames nothing. Naming
  what was unreadable is information; naming a fact as failing when none did would be the substitution
  this release exists to remove, and the two are easy to confuse. Without the path the line said that
  *something* could not be read — true, and useless to anyone reading it out of a CI log, which is the
  one thing this line is for.
  
  Where several facts stopped matching the count says what it is counting — "and 2 more facts" rather
  than "and 2 more" — because the line is read where nothing around it explains the number.

- [#56](https://github.com/E1i/mikoshi-construct/pull/56) [`b54a4bc`](https://github.com/E1i/mikoshi-construct/commit/b54a4bcf66a97f268cf805dba0d29ff59ee62161) Thanks [@E1i](https://github.com/E1i)! - The rule that a construct-authored fact survives while an entry the construct does not own still
  stands on it, and the rule that a model naming a fact nobody declares does not parse, are the same
  invariant read from two sides: `init` cannot produce a model the next `init` cannot read. That was
  true and untested. It is now proved through `runInit` itself, for both ways an entry reaches a fact —
  a discovery-authored hypothesis, and a claim standing on one fact through its enforcement and another
  through its verification — and it is proved against the file on disk rather than against the merge
  function, so it still holds if the set of facts stood on is computed differently tomorrow. The
  opposite direction is asserted by the same run: a construct-authored fact nobody stands on is still
  dropped.
  
  `writeModel` now parses the bytes it is about to commit and refuses to write them if they would not
  parse, which turns a retention regression into a failure at the moment it would create the unreadable
  record instead of a puzzle on the next run. The one remaining way to reach a model that cannot be read
  is by hand, so a dangling `supportedBy` gets an error of its own that names `construct.model.json`,
  names the missing fact, and says the model was neither written nor replaced — the safe recovery is
  putting the fact back, not deleting the committed record. The existing model is read and validated
  before anything is materialized, so that failure leaves the directory exactly as it found it.
  
  When the merge does keep a fact for an entry it does not own, `init` says so, next to the lines that
  already report what it carried over.

- [#58](https://github.com/E1i/mikoshi-construct/pull/58) [`199b8eb`](https://github.com/E1i/mikoshi-construct/commit/199b8eb48b96d53178a4e9037997461c04836231) Thanks [@E1i](https://github.com/E1i)! - A question this line of work opened is now recorded as open rather than carried in a thread.
  
  The model represents the declared enforcement mechanism and evidence that the mechanism exists and
  runs. It does not represent evidence that the mechanism can actually fail when the invariant it
  protects is violated — and those are different facts. A workflow that runs is not the same as a
  workflow that would catch anything.
  
  Two kinds of evidence for that capability have now been seen. Harness mutation tests are the
  deliberate kind. The atomicity work added an observed one: the ladder's `testsWeakened` guard caught a
  narrowed assertion inside a live implementation change, not in a fixture built to be caught. Whether
  enforcement capability is therefore a fact about a repository that the model should carry, or process
  evidence belonging to the corpus and the harness history, is genuinely undecided.
  
  It stays undecided on purpose. The question is not resolvable before `doctor` reads the model on a
  real repository and a real diagnosis shows what it actually needs, so 5.1 carries a review-level check
  that looks for exactly that and returns here if it finds one.
  
  Until then the blind spot is represented by the absence of a question the model can answer. It is not
  represented by an `unknown` value or any derived equivalent, because `unknown` asserts that something
  was asked and came back empty, and nothing has been asked.

## 0.4.0

### Minor Changes

- [#50](https://github.com/E1i/mikoshi-construct/pull/50) [`c226031`](https://github.com/E1i/mikoshi-construct/commit/c22603160ddd90cf5253f8305a5c5701a315f504) Thanks [@E1i](https://github.com/E1i)! - A run whose design step ran out now names the way out of it. The result carries a `recovery` field and
  the log says the same thing: re-run this task one class lower with the design written into the brief.
  
  That is not advice, it is the measured route. Three of the three occasions it has been tried on the
  construct's own repository produced the design the architect had failed to return — which is a better
  record than anything the ladder does automatically, and it cost almost nothing, because the person
  already had the design in their head when they wrote the brief.
  
  The message also says why the run does not simply try again, because a route offered without that
  reads as a missing feature: a second agent entry pays for the exploration again, 385k to 1.48M tokens
  on this repository, against one more attempt inside an entry already paid for at 57k to 100k. That is
  decision 0008, and it stays as it is. What was missing was not a retry but a sentence, and its absence
  left a dead end where there was a documented path with three successes behind it.
  
  `/implement` relays `recovery` verbatim, because a dead end that names no way out is how the next
  person concludes the ladder is broken rather than that this run wants re-running lower.

### Patch Changes

- [#47](https://github.com/E1i/mikoshi-construct/pull/47) [`a4c586e`](https://github.com/E1i/mikoshi-construct/commit/a4c586e3b7ad2bbd48225b7332d3115f9e20df16) Thanks [@E1i](https://github.com/E1i)! - A capture harness for the design step, built so that it cannot repeat the defect that cost the last
  investigation its answer. `pnpm bench:architect` runs the architect alone — one brief, one
  invocation, no implementer and no harness agent — and records, for every call: the payload whole with
  no cap, the byte offset at which parsing fails, the character sitting at that offset and its
  surroundings, every control character anywhere in the payload with its offset and name, the reason
  generation stopped, and the output token count.
  
  It streams with `eager_input_streaming` and accumulates the raw fragments itself rather than reading
  the SDK's parsed input, because both of those layers would repair or silently truncate exactly the
  bytes in question: the server validates a buffered tool parameter before emitting it, and the SDK
  accumulates fragments with a tolerant parser that returns a shortened object instead of raising. The
  harness holds what the model actually emitted, and the whole stream consumption is wrapped so that a
  payload survives even when the SDK rejects it.
  
  The classifier separates the two things the old record could not tell apart: an escaped `\n` inside a
  value, which is legal and parses, and a raw newline, which is not and does not. It names each refusal
  as `control-character`, `ended-early`, `not-an-object` or `unnamed`, and a test exercises every one of
  those names against a handwritten payload, including the pair that is the whole open question.
  
  The corpus is the nine real briefs from this repository's own ladder runs, frozen alongside the
  outcomes they produced. Using our own briefs rather than another project's keeps the measurement free
  of someone else's material and costs nothing, because the defect is in the shape of the output and not
  in the subject of the task. The schema and the instructions come from the ladder script and the
  architect agent file rather than being restated, so the harness measures the contract that ships.
  
  Its first run is diagnostic, not acceptance — the script says so before it does anything, and says
  that no result from it may be reported as a rate. A rate is measured afterwards, against whatever
  cause the diagnosis names. The script also refuses to spend money without `--yes`, and nothing about
  it is wired into `pnpm run quality`.

- [#48](https://github.com/E1i/mikoshi-construct/pull/48) [`4f3c840`](https://github.com/E1i/mikoshi-construct/commit/4f3c840ff88eeaed857e4efc30aca3ae0eab8a5a) Thanks [@E1i](https://github.com/E1i)! - `construct cost` counted every response two or three times, and the numbers this project has been
  publishing and deciding with were about twice their true size.
  
  The reader summed the `usage` of every assistant line in an agent's journal. The journal writes one
  line per content block of a response — thinking, text, tool call — and repeats that response's `usage`
  on each of them. So a run's cost grew with how many blocks its answers happened to be split into. It
  now deduplicates by request identifier, and a test fails if it stops: one response counted once
  however many lines carry it, two responses counted twice, and a line the runtime recorded without an
  identifier still counted, so the fallback is deliberate rather than accidental.
  
  Every figure this defect produced has been re-derived from the run it names and corrected where it was
  published. The release note for 0.3.0 and the reasoning-budget guide carry the correction with the
  method named rather than a silent swap of digits, and both say plainly that the comparisons they make
  are unaffected: the same bias ran through every figure, so what the numbers were used to argue —
  that the entry into the repository dominates, that it grows with the repository rather than the task,
  that the reasoning class predicts the price poorly — stands exactly as written. What was wrong was
  every absolute number. The four architect entries that returned nothing burned 8,312,965 tokens rather
  than 18,580,617; the same role grew 1.19M, 2.05M, 3.16M, 3.91M across one day rather than 2.9M to 8.5M.
  
  Decision 0008, which chose `retryLimit: 0`, is amended rather than reopened. Its conclusion survives,
  but the ratio under it does not: splitting five architect entries at their first structured-output call
  measures the exploration a new entry pays at 385k to 1.48M and one further attempt inside an entry
  already paid for at 57k to 100k, so the margin is five to twenty to one and not the thousand to one
  the release note claimed. The amendment also records an argument against its own conclusion that the
  evidence did not previously contain — a refused answer recovers, twice observed, and the entries that
  died had exhausted the runtime's internal attempts — with its price attached and a note that the next
  measurement must weigh it again.

- [#49](https://github.com/E1i/mikoshi-construct/pull/49) [`942ae87`](https://github.com/E1i/mikoshi-construct/commit/942ae87de93bf0c4c5af2b274953218081bcbc3e) Thanks [@E1i](https://github.com/E1i)! - A source file that both git and eslint ignore is checked by nothing, and a test now names any that
  exists. That is the shape behind the `bench/` pattern which hid `scripts/bench` from version control
  and from the linter at once: each reader answered honestly about the set it was shown, and neither
  said anything about what had fallen out of it.
  
  The invariant is deliberately weaker than "both readers see every file", because one-sided exemptions
  are legitimate and declared — `templates/` is tracked and not linted on purpose, captured payloads are
  written and not tracked on purpose. What must never happen is that a source is exempt from both at
  once, because then nothing is left holding it.
  
  It is built on git's ignore decision rather than on what git tracks, which matters: `git ls-files`
  reports an already-committed file as tracked whatever `.gitignore` says, so a check written against
  tracking passes over the very defect it is meant to catch. The first version of this test was written
  that way, and reintroducing the real `.gitignore` pattern left it green. It is proven the other way
  now — the test writes a source file into a directory both readers skip and requires the check to name
  it — and that probe, not the assertion over today's tree, is what says the check works.

- [#44](https://github.com/E1i/mikoshi-construct/pull/44) [`1b95f34`](https://github.com/E1i/mikoshi-construct/commit/1b95f34c93029fed2c31356ccdbb8fd28ad0a4ee) Thanks [@E1i](https://github.com/E1i)! - Ten `StructuredOutput` calls the runtime refused are frozen as fixtures, harvested from two architect
  entries that died in the Design phase of one `/implement` run on a repository this construct had
  materialized: two tasks entered Design, and neither returned a design or a line of code. The
  journals of that run live under `~/.claude/projects/` and go away with the first cleanup of that
  directory, so this record could not have been made twice.
  
  They were harvested before anything was fixed, because the fix that seemed obvious is not the one the
  record supports. Seven of the ten calls never reached schema validation at all: the runtime could
  not read the input as JSON and said so, naming sizes from 3436 to 10 293 bytes. The other three
  arrived as an object with no properties. A bound declared on the schema is a limit the validator
  applies *after* an input parses, so for seven of these ten it would have changed nothing — and both
  agents had already
  shortened their answer twice over and been refused each time, one of them at 3436 bytes. Size alone
  does not separate a call that works from one that does not.
  
  Every recorded completion stopped with `tool_use` rather than `max_tokens`, so the model considered
  each of these calls finished. All ten ran at `xhigh`, the effort the ladder gives Design.
  
  The accompanying note draws the line between what the runtime reported and what the logger kept: the
  journal stores the first 2048 characters of a tool input, so the stored payloads are prefixes that are
  themselves cut off, and the bytes at which these answers actually became invalid are gone. A test that
  proved one of these prefixes fails to parse would have proved something about the logger. The
  vocabulary of the private project's product surface is replaced the way the frozen manifests were,
  the arity and shape of each list kept, and the two task briefs are not stored at all because they
  named a private repository and the accounts that own it.

- [#46](https://github.com/E1i/mikoshi-construct/pull/46) [`1f7baa5`](https://github.com/E1i/mikoshi-construct/commit/1f7baa567f9c90916bde475d84007007bbe31d08) Thanks [@E1i](https://github.com/E1i)! - Every architect entry this repository's own `/implement` runs recorded is frozen as a fixture, and the
  accounting it produces is worse than the one the rejected payloads showed. Nine entries: three
  returned a design, four returned nothing, and **two returned a design in which every value is a
  placeholder and were recorded as a success**.
  
  Both of those came after three payloads the runtime could not read. The answer that finally passed was
  `decision: "test"`, `contractChanges: "test"`, `compositionChanges: "test"`, `constraints: ["a"]`,
  `acceptance: ["a"]`, `files: ["a"]`. The schema accepted it because the schema constrains shape and
  never content, the run moved on to the Implement phase, and the implementer was handed `Acceptance
  criteria: - a` and `Design spec from the architect: test`. Nothing was red. Six of the nine entries
  produced no usable design and only four of the six were visible as failures.
  
  The same nine runs settle the question the rejected payloads left open. The three real designs are
  10 667, 13 963 and 17 081 bytes; the largest was accepted on the first attempt, with a
  2481-character `decision` and 416 backticks among its values, while the smallest payload the runtime
  is known to have refused was 3436 bytes. The size of an answer does not separate one that is accepted
  from one that is refused, so a remedy that shortens the answer is aimed at something these runs
  contradict — and the two placeholder designs are a recorded example of what shortening degenerates
  into under retry pressure.
  
  The nine briefs are kept in full. They are real task statements from this repository, of the shape
  that produces a long spec, and they are the corpus a measurement of the design step should run
  against, which keeps that measurement free of any other project's material.
  
  Freezing them also found a false positive in the privacy guard: a bare hostname mentioned in prose was
  matched case-insensitively, so the TypeScript property access `WorkflowRun.run` inside a recorded
  design read as a domain on the `.run` TLD. A bare mention must now be lowercase, which is how
  hostnames are written; a capitalised host inside a URL or an e-mail address is still reported.

- [#45](https://github.com/E1i/mikoshi-construct/pull/45) [`87eac7b`](https://github.com/E1i/mikoshi-construct/commit/87eac7b835fe7ba299ac095d8042b5c79022485d) Thanks [@E1i](https://github.com/E1i)! - The ten frozen architect rejections are read by a test that says what they can and cannot establish,
  before anything is changed to stop them happening. Most of what they looked like they established
  turns out to belong to the log they were recorded in.
  
  All seven payloads the runtime could not parse were cut at exactly 2048 characters, which is the
  length that log keeps, while the runtime reported 3436 to 10 293 bytes for the same calls. Any pattern
  at that edge is drawn by the recording, so the field the text happens to stop inside is not evidence
  about the answer, and between 1388 and 8245 bytes of every payload — the part that would name the
  cause — is gone and cannot be recovered.
  
  What sits inside the window is evidence. Every payload begins at `{` with no fence and no prose around
  it, not one raw control character survives anywhere in what was kept, and `decision` — the long
  free-prose field that the obvious remedy would have bounded — opens the object and closes cleanly at
  1255 to 1809 characters, correctly escaped, in all seven. The malformation is therefore somewhere
  after `decision`; which of the five fields after it, and whether any of those is clean, this record
  cannot say. Every recorded completion stopped with `tool_use` rather than `max_tokens`, and the output
  sizes span more than a factor of three with no ceiling they cluster under, which counts against an
  answer that ran out of room without settling it.
  
  The three calls that passed no arguments at all are split off as their own class, because they are the
  only failure recorded whole: `{}` is the entire input the runtime received. Each spent a turn and then
  sent nothing, and each followed at least three attempts already refused, so nothing about them depends
  on how long an answer is.
  
  The consequence is an ordering. A measurement of how often the design step fails has to capture the
  whole payload, the byte offset at which parsing fails and the reason generation stopped, or it will
  reproduce the defect that cost this record its answer: twenty invocations would yield a rate and still
  not name a cause. Its first run is diagnostic, not acceptance.

## 0.3.1

### Patch Changes

- [`0070441`](https://github.com/E1i/mikoshi-construct/commit/00704415b443b3a590b6cf9da32fe256951f2a9d) Thanks [@E1i](https://github.com/E1i)! - **A green release run now has to mean the version is installable.**
  
  Publishing 0.3.0 ended green — `Successfully published`, a git tag, a GitHub release — with nothing on
  the registry. The version had gone into npm's staged-publish state, which a stage-only trusted
  publisher produces by design and which no CI token can approve; the next run exposed it with `409
  Cannot publish over previously staged version`. The pipeline had reported a success the world did not
  contain.
  
  A separate `Release verification` workflow now asks the registry about the version in `package.json`
  after every release, and can be re-run on its own once a human approves a staged version — re-running
  the release itself would only publish again and fail on the 409.
  
  It answers with three outcomes rather than a boolean, because the rule this release is built on
  applies to its own guards: `installable`, `absent`, and `unreachable` for a request that could not be
  made. A network error is never read as a missing version. And when a version is `absent` the message
  names both worlds it could mean — a staged publish awaiting approval, or a publish that failed while
  reporting success — because CI cannot tell them apart and picking one would be the same defect again.

- [#42](https://github.com/E1i/mikoshi-construct/pull/42) [`5b20037`](https://github.com/E1i/mikoshi-construct/commit/5b2003756b3396488bacad993c5fe4f0e03d1e92) Thanks [@E1i](https://github.com/E1i)! - **The documentation link comes first, where a reader on npm actually sees it.**
  
  The link to the site existed but sat below the install snippet and the version note, which on the npm
  package page is under the fold. It is now the line directly beneath the description, with the four
  destinations worth naming: the site, getting started, the development cycle and the CLI reference.
  
  A test keeps it that way and keeps it true: every `e1i.github.io` link in the README must resolve to a
  page this repository builds, and the documentation must be named before the install snippet. The
  README travels to npm, where nothing checks it and a dead link stays dead until the next release.

## 0.3.0

### Minor Changes

- [#41](https://github.com/E1i/mikoshi-construct/pull/41) [`1a20f9e`](https://github.com/E1i/mikoshi-construct/commit/1a20f9ee33a361ac9fa497d0e699772013b8adbf) Thanks [@E1i](https://github.com/E1i)! - The construct now materializes `architecture/decisions/` — a decision-record index that names the
  sections a record carries and the enforcement scale from L0 to L4 — so a generated repository has the
  directory the principles point at instead of only a claim that it does.

- [#30](https://github.com/E1i/mikoshi-construct/pull/30) [`5912518`](https://github.com/E1i/mikoshi-construct/commit/5912518c4a268fd4f40cf7546842755fc55757e7) Thanks [@E1i](https://github.com/E1i)! - `construct doctor` names the version that materialized the repository, the version reading it, and how many recorded paths a `sync` would add or update. The count is the sync engine's own classification — doctor replays and counts the paths classified `add` or `update` rather than asking the same question a second way, so the number it prints and the number `sync` acts on cannot drift apart. A replay it cannot run reads as "cannot be established" instead of as zero.
  
  It is evidence on the baseline check, not a sixth gate: no level, no part of the weakest link, no change to any exit code. A baseline that has moved on is work that became available with a release, which is also why `docs/cli.md` now says plainly that a non-zero `sync` exit after a release is not a fault and that `sync` does not belong in a quality gate.

- [#28](https://github.com/E1i/mikoshi-construct/pull/28) [`533b03e`](https://github.com/E1i/mikoshi-construct/commit/533b03ea2755ba05e46271ba27628496d8553a7a) Thanks [@E1i](https://github.com/E1i)! - Two guards against things that pass green.
  
  An acceptance test now asserts what a generated project *is*, not only that it works: `CLAUDE.md` and `AGENTS.md` carry the project name as their heading. Earlier today a change deleted that heading from the template as a side effect of something else, and nothing went red — the acceptance matrix proves a generated project installs and passes its own harness, and says nothing about what its documents contain. Where a product makes no claim there is no violation, which is the rule that protects a repository from being scolded for an unpromised improvement, read from the other side: anything asserted nowhere can be cut in silence. Removing the heading now fails the suite.
  
  And the `/plan` command, here and in the copy that ships, gains one line: a criterion is verified by what the task changes itself, and if satisfying it needs an action outside the task it belongs to that task. Twice in two days a specification, not an implementation, sent work outside its own boundary — once asking a reader for fields no writer produces, once asking a task to record a state only a later manual step creates.

- [#34](https://github.com/E1i/mikoshi-construct/pull/34) [`c5b63da`](https://github.com/E1i/mikoshi-construct/commit/c5b63da35092f753611d8d04426e8809da560cb3) Thanks [@E1i](https://github.com/E1i)! - A replay no longer demands a value the tool can establish for itself. The manifest records the owner's decisions; the detector establishes facts about the repository; a fact the manifest lacks is established at replay rather than asked for. Three real repositories could not run `sync` at all because their manifests, written by 0.1.0, carry no `compositionDir` — a directory the detector finds by looking for it. They were being told to hand-edit `construct.json`, the one action the tool's own decision record says destroys evidence of intent irrecoverably: forbidden in the documentation and required by the code.
  
  Two boundaries make the rule safe. A value the manifest already carries is never re-detected — establishing a fact fills a gap and never corrects a record, or a replay would quietly drift from what the earlier run did. And only facts about the repository are established, never facts about the machine: `nodeMajor` and `pnpmVersion` describe wherever the command happens to be running, and re-detecting them would rewrite files nobody asked to change.
  
  A fact is also only what the repository actually shows. Where the detector finds nothing, the replay stops and names the variable rather than borrowing the default `init` uses — in `init` that default is offered to the owner as they agree to materialise, and in a replay the same value would be a decision taken for them in silence.
  
  The same default was reaching `doctor` from the other side. For a manifest that never recorded the directory, the composition marker's location fell back to `architecture/composition`, so a repository keeping its models anywhere else was told that part of its discovery was not filled — an `absent` without complete scope evidence, in the release that says it no longer reports one. The marker's location is now established from the repository when the manifest did not decide it, and what the manifest did decide still wins.

- [#20](https://github.com/E1i/mikoshi-construct/pull/20) [`2006455`](https://github.com/E1i/mikoshi-construct/commit/2006455f65c0765c119673aeacbf7aad30480b7a) Thanks [@E1i](https://github.com/E1i)! - The contract for a future `construct sync`, defined and tested before any command exists. `init` skips every file that already exists, so a repository materialized by an older version never receives a changed template; sync is the operation that closes that, and this is the part of it that decides what the word "changed" means.
  
  Classification compares only what the construct owns, chosen by the target's strategy: the whole file where it writes one, the construct block with the discovery marker bodies excluded where it edits a block — excluded because the template produces a placeholder and not a body, never because of who authored it — and per key where it merges JSON. Seven classes cover the cross product of recorded, present and produced without a gap: `add`, `update`, `keep`, `conflict`, `removed`, `orphaned` and `foreign`. Where all three exist the comparison runs in a fixed order, and the order is the contract: a file that already equals what the templates produce is `keep` whatever hand made it so, so an owner who applied a change by hand is never handed a conflict with nothing left to resolve.
  
  Two limits are recorded rather than worked around. A three-way comparison for `package.json` is not reconstructible from any manifest written before sync existed — the manifest stores a hash of the merged result and never stored which keys were the construct's — so merged files are reported per key and never written, and writability is derived from the strategy so a writer reading only the class cannot get that wrong. And editing `construct.json` by hand destroys evidence of intent: a file deleted from the tree and struck from the record reads afterwards as one the construct never wrote, which decision 0010 states along with the fact that the system recovers from it in a single cycle.

- [#29](https://github.com/E1i/mikoshi-construct/pull/29) [`97af45a`](https://github.com/E1i/mikoshi-construct/commit/97af45a491b8bc7db7fd2da9cbb109107e44f01f) Thanks [@E1i](https://github.com/E1i)! - `sync` establishes which template variant produced a block before it will write one, and refuses when it cannot.
  
  A file edited by block has two possible sources: the form the construct writes when it creates the file, whose block holds the whole document, and the form it writes into a file that already existed, whose block holds one section of somebody else's. The question of which one applies is really the question of how much of that file is the construct's, and there are three sources of evidence for it. The variant `init` used, recorded in the manifest as it runs, which is exact and only helps repositories materialized from now on. Reconstruction — rendering both variants with the recorded variables and matching the recorded hash — which proves rather than guesses, and rarely matches once the templates have moved on. And the shape of the file, which is good evidence and fails silently, so it may inform what is displayed and never authorise a write.
  
  Where the variant is recorded, the record is taken; where it is provable, it is proved; where it is neither, it is `unknown`, and an unknown path is written in no mode. The report keeps `unknown` apart from `conflict` and says why, because "we cannot tell which variant made this" and "you changed this" lead to different actions, and merged into one line the second reading tells an owner they broke something they never touched.
  
  On a repository materialized before this change the variant is unknown for every block target, so `sync --apply` leaves them alone — the first live run is safe by construction rather than by care.

- [#24](https://github.com/E1i/mikoshi-construct/pull/24) [`64705a3`](https://github.com/E1i/mikoshi-construct/commit/64705a33e85c73f3b4abbe7c14ed42c8d0a5cd16) Thanks [@E1i](https://github.com/E1i)! - The replay engine for `construct sync`: given a repository and its manifest, it renders the preset's current groups through the same materializer `init` uses and classifies every path against what is recorded and what is present. It writes nothing. Replaying with a second, parallel renderer would have drifted from the first one invisibly, because both would have been ours.
  
  It renders with the variables the manifest recorded, substituting exactly one: `constructVersion` comes from the running CLI, because a replay that stamped files with the version being replaced would write the old number into the very field the version gap is read from. Everything else stays as recorded — re-detecting the environment would rewrite files like `.nvmrc` that nobody asked to change. A variable the manifest does not carry stops the replay naming every missing one and how to supply it, so a repository materialized by an older version is never left permanently unsyncable.
  
  This repository's own `construct.json`, exactly as construct 0.1.0 wrote it, is frozen as a fixture — a real record from a real older version rather than a constructed one.
  
  Alongside it, a ladder correction the first `high` run after the previous change exposed: a design step that *completed* was recorded nowhere, so a run's attempts list and its token accounting disagreed about how many agents had worked. A completed design is now an attempt like any other.

- [#26](https://github.com/E1i/mikoshi-construct/pull/26) [`a319362`](https://github.com/E1i/mikoshi-construct/commit/a319362da14859a23ad4ef5d546403ab702c5938) Thanks [@E1i](https://github.com/E1i)! - `construct sync` arrives in its reporting form: it classifies every path of a materialized repository against today's templates and prints what it found. It writes nothing — the writer is a separate change, so a person can see what would happen before anything happens.
  
  Each class is printed beside what it means, because the words are borrowed from merge tooling and read as alarm without them. Nine `conflict` entries on a mature repository are not nine problems; they are nine files the owner owns, which the report now says on the same line. Classes with no paths are left out entirely rather than printed as zeroes, so an empty class is never read as a finding. Where an append-block target would be written, the report states that the block is replaced whole and that edits between the delimiters do not survive while discovery bodies are carried over — printed from the classification itself rather than restated, so the two cannot drift apart.
  
  The report opens with the version that materialized the repository against the version reading it, and closes on what would happen. Exit code 0 when there is nothing to add or update, and a distinct code when there is; conflicts, removals and orphans never change the code by themselves, because they are not work the tool can do.

- [#27](https://github.com/E1i/mikoshi-construct/pull/27) [`b57c241`](https://github.com/E1i/mikoshi-construct/commit/b57c2411ebd2e8a380c89f5b2e3b079af203a31f) Thanks [@E1i](https://github.com/E1i)! - `construct sync --apply` writes. It writes the paths the construct can prove it owns — `add` and `update` where the strategy is `create` or `append-block` — and nothing else: no conflict, no removed path put back, no file the construct never wrote adopted, no merged `package.json`, and no deletion. There is no flag that overrides that, and none will be added.
  
  A block target is spliced rather than replaced: the produced text between `construct:begin` and `construct:end` goes in between the markers the file already carries, every byte outside them stays where it was, and a filled `construct:discover` body is carried over. The writer deliberately does not reuse the append path `init` takes on first contact, whose second-`H1` demotion would make what is written differ from what was compared — and an apply that writes something other than what it compared reports the same path as pending forever. An apply followed by a plain sync now reports nothing to add or update, which is the proof the writer is honest.
  
  Each written path is recorded in `construct.json` under `sync` with the sha of its owned view, when the run happened, the version that materialized the repository and the version that wrote. The branch `init` wrote is untouched, the record accumulates across runs, and when nothing was written the manifest is not touched at all. `doctor` still reports a rewritten file as modified: the baseline is what `init` recorded, and correcting it would erase the evidence of what `init` did.
  
  Exit code 0 when every pending path was written, 2 when one was refused because no record can prove the construct owns it — every merge-json target, whose keys are reported for you to carry across — and 1 without a `construct.json`.
  
  The `CLAUDE.md` a new repository receives no longer opens with an `H1`: it opens with `@AGENTS.md`, which imports the document that carries the project's title. Inside an existing repository's `CLAUDE.md` that heading was a second title, and sync writes the same block into both kinds of file.

### Patch Changes

- [#25](https://github.com/E1i/mikoshi-construct/pull/25) [`f44d7ed`](https://github.com/E1i/mikoshi-construct/commit/f44d7ed3e269566523d9811d83075b5dc9ede16d) Thanks [@E1i](https://github.com/E1i)! - Ownership of an append-block target is declared by its delimiters rather than inferred from a recorded hash. Replaying a manifest written by `init` classified `AGENTS.md` and `CLAUDE.md` as `conflict` — the two files carrying the construct's own markers — because the ordered comparison asked a recorded whole-file sha whether anything in the file had changed, and discovery filling the markers, which the construct asks the owner to do, made that answer false forever. `construct:begin` and `construct:end` are ownership stated outright in a file the owner reads and can delete, so for those targets the comparison now asks only whether the owned view is what the templates produce: equal is `keep`, different is `update`. A recorded file the owner stripped the delimiters from is `conflict` and never has the block put back.
  
  `merge-json` is unchanged and still never written: `package.json` carries no mark of which keys are the construct's, so there is no declaration to outrank the record. A classification for a block that will be written now carries that the block is replaced whole and that edits inside the delimiters do not survive while discovery bodies are carried over, so a report and a writer state it from one source.

- [#22](https://github.com/E1i/mikoshi-construct/pull/22) [`b14300b`](https://github.com/E1i/mikoshi-construct/commit/b14300bd3a4dfbe472334ac2d149fc56b407ab02) Thanks [@E1i](https://github.com/E1i)! - The ladder's design step lived outside the rung loop, and that single placement made three claims false at once: a run reported an effort class whose defining step had not executed, the attempts list claimed to record every failed attempt and did not, and the status reported success for a run that had silently degraded. Observed for real — an architect failed schema validation, returned nothing, and the run went on without a design, reported `high, done, one attempt, passed`, and delivered work in which a prohibition was left living in the prose of a decision record instead of in the code. A person found that by hand; nothing in the harness could have.
  
  Design is now part of a run. Its outcome is recorded in `attempts` like any other, a failed architect blocks a `high` run rather than letting it continue undesigned — `high` is chosen exactly where a green harness proves the least — a `low` or `medium` run may continue but ends as `degraded` rather than as a plain success, and the effort a run reports describes what actually executed, so a run without a design does not call itself `high`.
  
  Decision 0011 records that a retry limit of zero was and remains right: it saved a second full agent entry of about 2.6M tokens and worked as designed. What was missing was a described path for the case it creates, and an unspecified fallback is how a correct decision produces an incorrect run.
  
  The ledger reader also gains a stated invariant it previously held by accident: a line whose status or attempt outcome this version has never heard of reads as valid rather than malformed, because a newer CLI writes the ledger an older one reads.

- [#40](https://github.com/E1i/mikoshi-construct/pull/40) [`649cf1a`](https://github.com/E1i/mikoshi-construct/commit/649cf1a7aa3674c78dc1edd8db4a10b6b47d80a0) Thanks [@E1i](https://github.com/E1i)! - **Three corrections to the documentation, all of the same class.**
  
  The guide claimed a generated repository gets `architecture/decisions/`; it now does, because the
  directory ships. A page teaching the enforcement levels counted four of them above a table of five.
  And the sentence that four repositories were ones *this tool did not build* was false — all four were
  materialized by earlier versions of this same tool, by one author, in a similar style. The section
  whose subject is the difference between *verified* and *not observed* now names its own bias first,
  in the guide and in the release note.
  
  One more of the same kind, found on a third reading: the note quoted a retry's cost as a measured
  figure, where decision 0008 records it as the difference between two different runs — an estimate of
  order. It now says so.

- [#40](https://github.com/E1i/mikoshi-construct/pull/40) [`6ca56c6`](https://github.com/E1i/mikoshi-construct/commit/6ca56c6cd7beceff956e687e3e324f2e08b6e63d) Thanks [@E1i](https://github.com/E1i)! - **The documentation has a home: [e1i.github.io/mikoshi-construct](https://e1i.github.io/mikoshi-construct/).**
  
  A VitePress site built from `docs/`, deployed to GitHub Pages on every push that touches it, and
  named as the package `homepage` so npm links to it rather than to a README anchor. Five guide pages:
  getting started (empty directory and existing repository, with the rules for what is never
  overwritten), the development cycle end to end, the reasoning budget with the measured costs, the
  upgrade loop, and what the tool refuses to claim — the three states, the enforcement levels, and the
  difference between *verified* and *not observed*.
  
  The upgrade loop moved out of the CLI reference into its own page, so the reference stays a reference
  and the procedure has one home. The README now links the site and says v0.3 instead of v0.1.
  
  One guard moved with it. The privacy scanner reads the documentation source and skips what a
  documentation build produced from it, asserted by name rather than by ignoring the directory
  silently — and on its first run it caught a home-directory path in the getting-started page.
  
  The site is built with VitePress 2 alpha rather than the 1.x line, because 1.x depends on a vite
  release covered by GHSA-fx2h-pf6j-xcff, which this repository's dependency audit blocks at high
  severity. The alpha depends on the same vite major the repository already has, so there is one vite
  in the tree, no advisory, and no trust-policy exemption. It is a development dependency that produces
  static HTML and ships in no package.

- [#31](https://github.com/E1i/mikoshi-construct/pull/31) [`9c00c33`](https://github.com/E1i/mikoshi-construct/commit/9c00c33f633b09588a04fa26b215285ad43ee16f) Thanks [@E1i](https://github.com/E1i)! - The first time the tool wrote into a repository on its own judgement rather than on an explicit `init`, recorded here as the manifest's `sync` branch.
  
  The run had exactly one effect, and the interesting part is why. Both files carrying a construct block reported `unknown` — nothing records which template variant wrote them and no rendering matches the recorded hash — so sync refused to touch them, which is the rule working rather than a limitation being hit. What it did write was `tsconfig.base.json`: the file deleted from this repository by hand months of commits ago, whose removal was also struck from the manifest, so that the intent behind it no longer existed anywhere to be respected.
  
  Deleting it again closes the loop. Because the write is now recorded, the same path reads as `removed` from here on and is never offered again. The record the manual edit destroyed has been rebuilt — not the file, but the knowledge that the construct wrote it and the owner took it out.

- [#33](https://github.com/E1i/mikoshi-construct/pull/33) [`90bc936`](https://github.com/E1i/mikoshi-construct/commit/90bc936a8f139cf84f42c86933b57c3681b31402) Thanks [@E1i](https://github.com/E1i)! - Four manifests written by 0.1.0 and 0.1.1 are frozen as fixtures, with every name replaced. They are valuable precisely because they cannot be generated: today's code produces today's manifests, so every fixture written here tests the replay against records the current templates could have made. In the wild there are records made by versions that no longer exist, and now four of them are covered.
  
  What is kept is the shape — how many packages a workspace has, what roles they play, which may import which, which variables the version of the day recorded. What is replaced is every project name, scope and package name, because a repository's own names belong to its owner and one of these carried the names of other people's companies. The recorded hashes are meaningless after that replacement and the accompanying note says so, so that nobody later compares a rendering against them or edits the fixtures toward more realism.
  
  The privacy guard, which scanned `templates/`, `docs/` and `README.md`, now scans `tests/fixtures/` too — the place these records live and the one place it was not looking. A test asserts that every scope inside a frozen manifest belongs to that fixture's own invented project, so a name from somewhere else fails the suite rather than waiting to be noticed in review.

- [#39](https://github.com/E1i/mikoshi-construct/pull/39) [`ae89c3a`](https://github.com/E1i/mikoshi-construct/commit/ae89c3aef20c780353858120a8440da26cdf9f83) Thanks [@E1i](https://github.com/E1i)! - **The glossary explains every in-universe word the tool actually prints.**
  
  `sync` shipped its vocabulary — braindance, engram, relic write, blackwall — and the README table
  that exists to translate the lore did not mention any of it; `glitch` and `flatlined` had never been
  there either. All seven are now in the table, and a test reads the glossary section and requires it
  to name every word in the vocabulary the lore guard already polices. The list has one home, shared by
  both tests, so adding a word to the output makes the README fail until it is explained.

- [#38](https://github.com/E1i/mikoshi-construct/pull/38) [`ffeb069`](https://github.com/E1i/mikoshi-construct/commit/ffeb0697ebcb6c433d0f87a1e1568f4bf8da6c0a) Thanks [@E1i](https://github.com/E1i)! - **ENGRAM EXTENDED — a second `construct init` adds to the record instead of replacing it.**
  
  `files` is the protocol of what the construct has ever written into a repository, not a snapshot of
  the last run. A re-init rewrote it with only the paths that run wrote, so every path the first run
  wrote and this one skipped as "exists, review manually" silently left the record. Measured on a
  scratch tree: a manifest carrying 43 paths, re-inited, then read by `construct sync` as 4 `keep` and
  39 `conflict`, with nothing in the tree changed. Discovery provenance went the same way — the branch
  that exists to evidence authorship was replaced with ten `unknown` markers.
  
  `buildManifest` now takes `previous` as a required input. When there is one, `files` and `variants`
  merge, `construct`, `createdAt`, the discovery record and the sync record stay the earlier run's
  values, and only this run's configuration — preset, AI target, review, harness, contracts, vars —
  comes from this run, because a second `init` is how a Cursor target or code review gets added.
  
  **Both replacements are audible.** A re-init prints how many records it carried over and how many it
  added, and names every variable whose value changed with both values, because `vars` is the one
  place the merge still replaces a decision: a different `--name` moves `projectName` while the
  recorded hashes were taken with the old one. Nothing is forbidden; it is said out loud.
  
  Recorded as decision 0013, which supersedes the one sentence in 0006 that read the other way, and
  states the consequence that arrives later: after a preset change the paths the old preset wrote stay
  in `files` and read as `orphaned`, and cleaning them out would be this defect returning under a
  tidier name.

- [#32](https://github.com/E1i/mikoshi-construct/pull/32) [`3ad92ca`](https://github.com/E1i/mikoshi-construct/commit/3ad92ca05d8266df1e75b9fdb58a71fb1738d061) Thanks [@E1i](https://github.com/E1i)! - The syntax-policy test ships only where the construct wrote `eslint.config.mjs`. It had been moved into
  each preset's `baseline` so it would reach a repository that already has code, but `eslint.config.mjs`
  is `baseline` too and an existing one is never overwritten — so the test landed next to an owner's
  configuration and asserted the construct's selectors against it. Against a repository whose policy is
  deliberately narrower, every form the narrowing skips reads as a restriction that failed to fire, and
  `pnpm run quality` fails immediately after `init` on a configuration that is not wrong. No guard fixes
  that: a test deriving its expectations from the resolved selectors asserts that what is declared is
  declared, and a present-but-narrower policy is neither present-as-shipped nor absent.
  
  The test returns to `sample` in node-backend, node-frontend and monorepo, unchanged in strength, and
  node-backend's `sample` group entry is restored. A repository that keeps its own lint configuration
  hears the same thing from `doctor`, which reports `lint-policy absent` with its evidence — the one
  place that can tell the two situations apart — and `docs/cli.md` now says so and how an owner adopts
  the policy deliberately.

- [#36](https://github.com/E1i/mikoshi-construct/pull/36) [`bb85cb3`](https://github.com/E1i/mikoshi-construct/commit/bb85cb349c930e85ce9cdff3c6908339d29e3251) Thanks [@E1i](https://github.com/E1i)! - **The 0.3.0 release note is written from measurements rather than intentions.**
  
  What the first `sync` writes on a repository materialized by 0.1.x is counted across four
  repositories built before it existed, not estimated: 118 paths `keep`, 24 `update`, 54 `conflict`,
  and two offered for writing. The note names the sample's bias before its result — one author, earlier
  versions of this same tool, a similar build style — because the independence it provides is narrow
  and specific. All seven classes occurred there, `orphaned` and `removed` included —
  the two that most resembled cells invented to complete a grid.
  
  Two passages are new beside the numbers. A check that was true, ran in CI and was still beside the
  point, because a correct assertion aimed at someone else's configuration is a defect of aim rather
  than of strength. And the difference between *verified* and *not observed*: the four repositories
  ground what the note says about `sync` and cover nothing about a repository that keeps its
  composition models off the default path — there a synthetic case holds, and the note says so.

- [#35](https://github.com/E1i/mikoshi-construct/pull/35) [`7f34e2b`](https://github.com/E1i/mikoshi-construct/commit/7f34e2b80c4fd34604edd4c3fa79ec47ef2cbfd0) Thanks [@E1i](https://github.com/E1i)! - **BRAINDANCE — the sync line gets its names, and the README gets its commands.**
  
  `sync` and `--apply` are named in the README beside the commands that were already there, and a
  test reads that table and requires every entry to be a command the CLI actually defines.
  
  The report's vocabulary is settled: the replay is a braindance, a write is a relic write, a block
  whose template variant cannot be established is beyond the blackwall, and the version gap reads as
  an engram cut by one version and replayed by another. Lore only — no classification, threshold or
  exit code moves with it, `--plain` output is unchanged, and the guard for that now checks the plain
  table against an in-universe vocabulary instead of filtering out the strings where a leak would sit.

- [#37](https://github.com/E1i/mikoshi-construct/pull/37) [`6b6a80b`](https://github.com/E1i/mikoshi-construct/commit/6b6a80ba307f5e211e966ab67556641d5d46549f) Thanks [@E1i](https://github.com/E1i)! - **The docs say what a repository does when a new version lands.**
  
  `sync` is one step of four, and the CLI reference now writes the loop out: report, `--apply`, your
  own harness, `doctor`. Each step answers a different question, and the note that matters most is
  that `sync` does not answer the harness's — the construct writes what it can prove it owns, which
  is not a claim that your project still builds.
  
  Also stated: a sync never erases discovery, because the filled body of every marker is carried
  across a block replacement; what the report leaves for the owner, class by class; that the version
  in `construct.json` is frozen by design and the pending count is the number that moves; and that
  re-running `init` is not an upgrade path. That last one is measured, not asserted — a tree whose
  manifest carried 43 paths was re-`init`ed, and the next `sync` read 4 `keep` and 39 `conflict`,
  because `init` rewrites the record with only the files that run wrote.

## 0.2.0

### Minor Changes

- [#13](https://github.com/E1i/mikoshi-construct/pull/13) [`04ba003`](https://github.com/E1i/mikoshi-construct/commit/04ba0036c3f556d25ae36b3e4c78ce2720b44bdb) Thanks [@E1i](https://github.com/E1i)! - `construct cost` stops reporting two different facts as one. A missing project directory meant both "this runtime does not expose per-run usage" and "nothing has been run here yet", and the command printed the more damning reading of the two — so a Cursor user was told nothing was recorded when the truth was that their runtime never records it. Behind a `CostSource` interface, the command now resolves the runtime it is actually running under and answers `ok`, `empty`, `unsupported`, `mismatch` or `unknown`, each with its own exit code and its own line. `--json` is an object carrying the status, the runtime and the project key that was looked up. A key that misses because the repository was reached through a worktree, a symlink or another path is named as such instead of being reported as absence, and where the evidence does not settle it the answer is `unknown` rather than a guess.

- [#17](https://github.com/E1i/mikoshi-construct/pull/17) [`7e8ca83`](https://github.com/E1i/mikoshi-construct/commit/7e8ca83275f67c6362abc1d61d2cb7fffea0f561) Thanks [@E1i](https://github.com/E1i)! - Discovery fills the markers in `AGENTS.md` and the invariants table, and once filled nothing distinguished what the tool wrote from what the repository's owner stands behind. `construct.json` now records it: `discovery.baseSha`, `discovery.filledAt`, and per marker the file it lives in, who authored it and the sha256 of the body discovery wrote. The marker itself stays a document a person reads — provenance in the prose would spoil the document and would put the record in the one place most likely to be edited.
  
  Authorship by the owner is never declared, only derived: a marker whose body no longer matches its recorded sha reads as theirs, with no command to run and nothing written back. Editing it by hand is the only evidence needed. `doctor` names the markers that still read back, word for word, what the tool wrote — the places where the repository is quoting the construct at itself — and reports it without making it a gate or changing an exit code.
  
  `construct.json` also carries an integer `manifestVersion`, separate from `construct`, which is the CLI version; conflating a schema version with a product version is what makes a later migration undecidable. Manifests written by 0.1.x are normalised on read by a pure upgrade, so a repository initialised before this change gets a report instead of a crash. Their markers read as `unknown`, never as the construct's: a legacy manifest carries no provenance, and claiming otherwise would have this feature produce exactly the lie it exists to prevent.

- [#12](https://github.com/E1i/mikoshi-construct/pull/12) [`39f8569`](https://github.com/E1i/mikoshi-construct/commit/39f8569b1e3ed1c85853e71358b253a9401f90b0) Thanks [@E1i](https://github.com/E1i)! - cli: `doctor` reports an enforcement level instead of matching substrings. Five checks — `lint-policy`, `construct-tests`, `ci`, `hook`, `red-gate` — each return `{id, level, state, evidence}`, with `level` from `L0` (text, or a command nobody is obliged to run) to `L3` (CI), `state` one of `present`, `absent` or `unknown`, and evidence naming the file or key that was read. The report ends with one line naming the weakest link: the lowest level among the gates the repository claims. `--json` gains `warnings`, `checks` and `weakestLink` after the fields it already emitted, which keep their names and meaning; the exit code is unchanged, so a low level is information, not a failure.
  
  `doctor` executes nothing from the repository it inspects — no child process, no dynamic import of a path inside it, no `require` into its `node_modules`, no call into its ESLint or Vitest APIs — because it is run through `npx` in a clone nobody has decided to trust yet, and a flat ESLint config is a module. The lint policy forbids those forms under `src/**` and `tests/dependency-policy.test.ts` lints one sample per form. Because branch protection lives in the GitHub API and not in a file, `doctor` never claims `L4`, `ci` is never `absent`, and the red gate is always `unknown` and says so.

- [#15](https://github.com/E1i/mikoshi-construct/pull/15) [`26e449a`](https://github.com/E1i/mikoshi-construct/commit/26e449acbff3825c48e54a289356b7e7a06412b9) Thanks [@E1i](https://github.com/E1i)! - `construct cost` now reads the run ledger and reconciles it against what the runtime exposes, joining on the runtime's own run identifier — which the `/implement` skill step records from here on. Both directions are reported and counted: an entry whose run has no session, and a session with no entry. Neither is an error; they are the two ways a record and a reality drift apart, and seeing the drift is the point. Pairing entries to sessions by time is deliberately not done — that is a guess presented as a finding. Entries written before the key existed are counted as unjoinable, lines that do not parse or lack a declared field are reported with their line number and the exact field path, and a token value of `unknown` is never read as zero, because zero is a number and it would be a lie.
  
  The ledger's declared schema is what the writer can actually produce and no more: the workflow returns aggregate accounting for a run, never a row per agent, so no per-agent field is declared. Declaring a field nobody writes is the same defect as claiming an enforcement nobody performs. `docs/cli.md` says plainly that the ledger is written by a step of a skill and is therefore L0 — a record nobody is obliged to keep.

- [#19](https://github.com/E1i/mikoshi-construct/pull/19) [`7664355`](https://github.com/E1i/mikoshi-construct/commit/76643555bd73f9da960bf4dbabd6208ba48af2b2) Thanks [@E1i](https://github.com/E1i)! - The lint policy checks never reached a real repository. They lived in each preset's `sample` group, and a sample is materialized only into an empty directory — so `init` against a repository that already has code, the case this tool exists for, wrote the policy and skipped the test that proves it fires. `doctor` had been reporting `lint-policy L0 absent` and was right. The tests now ship in `baseline`, and arrive whether the directory is empty or not.
  
  `node-frontend` declared three restrictions and shipped no test that any of them fires; it now has one, and the restrictions cover their class — a computed member reaches the same method, and binding an element's `classList` or `style` to a local name steps around a selector matched on the member expression. Reverting any of them to its narrow form fails the new tests.
  
  `node-library` is deliberately untouched and still reports `lint-policy L0 absent`. It declares no syntax policy — its groups are the base and the harness, and the harness config carries no restriction of the construct's — so `absent` is a true reading rather than a missing file, and `docs/cli.md` now says so where the check is documented. Manufacturing a policy so that a report turns green is the defect this tool exists to find.

- [#7](https://github.com/E1i/mikoshi-construct/pull/7) [`f22bcdf`](https://github.com/E1i/mikoshi-construct/commit/f22bcdf9e2b2e62a7c68978c4e8bcc479e5bb218) Thanks [@E1i](https://github.com/E1i)! - The policies the presets ship were shape matches on one spelling each, and the same operation written another way walked past: `await import('@scope/shared')`, `const { env } = process`, `globalThis.process.env`, `const { body } = req`, and — worst of the set — ``sql.raw`select 1` ``, the tagged form that `NO_RAW_SQL`'s own message tells you to use. Each restriction in the monorepo and node-backend presets now covers its class, including binding `process` or `req` to a local name, while keeping every role's exemptions exactly as they were.
  
  The durable half is the test. `syntax-policy.test.ts` compared resolved selector strings against the same strings restated in the test — proof that a restriction is attached, never that it fires. Both presets now lint real source per role from a single per-role table: one sample per restricted form expecting a report, each role's exempt forms expecting none.
  
  Named limit: in the monorepo, a package that binds `process` to a local name and reads `.env` off it is still not reported. That restriction is env-specific by design, and widening it would change what the rule means rather than what it catches.

### Patch Changes

- [#8](https://github.com/E1i/mikoshi-construct/pull/8) [`7f07169`](https://github.com/E1i/mikoshi-construct/commit/7f07169ece912615b56fb8efe6ab8a9a915ffcbf) Thanks [@E1i](https://github.com/E1i)! - Acceptance now runs the artifact that actually ships. Each leg installs the packed tarball into a directory outside the repository and invokes the installed `construct` binary for `init` and `doctor`, instead of `node dist/cli.js` out of the working tree. That is what publishing exercises: externals tsup leaves out must resolve from the installed package's own dependencies, `files` must carry `templates/` or the first template read fails, and `bin` must point at the built entry — running from the workspace proves none of the three, which is why nine legs went red at once. A drift guard asserts no bare import under `src/` resolves to a devDependency; it is green today and stays that way on purpose.

- [#18](https://github.com/E1i/mikoshi-construct/pull/18) [`045efca`](https://github.com/E1i/mikoshi-construct/commit/045efca3f098aa81080870eb4eb619f980a5a3af) Thanks [@E1i](https://github.com/E1i)! - The README's cost paragraph is rewritten from thirteen measured runs instead of three, and it now says something different. The old text argued that the reasoning class predicts the price. It does not: nine `medium` runs spanned 847k to 5.9M. What the measurements show is that almost the entire cost of a run is each agent's entry into the repository — a fresh exploration, paid in full before anything is produced and paid again by every agent that starts. Two `low` runs cost 557k and 740k with two agents each; two `high` runs cost 14.19M and 14.14M with three. The class decides how deep an entry goes; the ladder decides how many entries there are, which is the claim the tool should be making.

- [#10](https://github.com/E1i/mikoshi-construct/pull/10) [`728efc7`](https://github.com/E1i/mikoshi-construct/commit/728efc738224845fc10bcb219ee05d7d01b109e2) Thanks [@E1i](https://github.com/E1i)! - Six fixtures for `doctor` under `tests/fixtures/doctor/`, written before the checks that will read them and asserting the wrong answer on purpose. Five repositories are objectively broken — an eslint config that never loads the construct policy, construct tests outside the runner's globs, a quality script that is red on a clean checkout, a quality script no workflow runs, a command with no hook to run it — and today `doctor` calls all five healthy. Each test says so in its title. A fixture written after the check can only confirm what the check already does; a fixture written first has to reproduce the lie. The expectations sit in one table keyed by the fixture directory, and a cross-check fails when a fixture has no row or a row has no fixture, so a check can never arrive without something that proves it can fail.

- [#14](https://github.com/E1i/mikoshi-construct/pull/14) [`21b65d3`](https://github.com/E1i/mikoshi-construct/commit/21b65d3fe277e1b5ec9f52bbb43b04ecf52b177d) Thanks [@E1i](https://github.com/E1i)! - The ladder's output contract was declared twice and the duplicate was the weaker of the two. The runtime validates against a schema; the agent files then restated the same contract in prose and closed with a fenced JSON example, which reads to an agent as "format your answer as text that looks like this" — the likely cause of a run where five answers in a row came back invalid, and a contradiction of decision 0005, which this repository had already taken. The fenced block is gone from the agent files here and in the templates; what remains is a list of the fields and what each one means. Alongside it: a schema-rejected response now retries with the validator's complaint in the prompt instead of a bare "the previous attempt failed", the retry limit is a parameter rather than a literal, and every failed attempt is recorded with a reason that tells a bad shape apart from a red harness and from a blocked report.

- [#5](https://github.com/E1i/mikoshi-construct/pull/5) [`3116836`](https://github.com/E1i/mikoshi-construct/commit/31168365a71acf32a70c7f3c2d32711540f00927) Thanks [@E1i](https://github.com/E1i)! - Black ICE on the package boundary: `pnpm run quality` now runs a privacy guard over `templates/`, `docs/` and `README.md`. Domains are permitted by an explicit allowlist — a denylist in a public repository names the very thing it hides — and any host in a URL or an email address is checked whatever its top-level domain. Home directory paths (`/Users/<name>`, `/home/<name>`, `~/<name>`) are refused outright, one such path is gone from the sample transcript in `docs/cli.md`, and a test asserts the published file list carries nothing under `.construct/`, `findings/` or `runs/`.

- [#16](https://github.com/E1i/mikoshi-construct/pull/16) [`27cf209`](https://github.com/E1i/mikoshi-construct/commit/27cf209d6d4cd6331b6a3faaac67e7ccc2712fd5) Thanks [@E1i](https://github.com/E1i)! - The ladder no longer re-asks an agent whose response the schema rejected: `retryLimit` defaults to `0`, and the run stops with the validator's error where a person can read it. This default has a measured price tag, which is rarer than it should be.
  
  A run was killed when the architect failed structured-output validation five times and hit the runtime's own retry cap. Re-running the identical task after the duplicated output contract was removed produced a valid spec on the first attempt. Comparing the two: the failed architect cost 3,658,281 billable tokens for nothing, the successful one 3,118,576 — so the four extra schema attempts inside a single call were worth about 135k each, not the millions they looked like. That cap belongs to the runtime and is not ours to set.
  
  What *is* ours is `retryLimit`, and it counts whole additional agent calls. Each one repeats the agent's exploration of the repository from scratch — about three million tokens for an architect — and it cannot fix a contradiction in the brief, because the agent is not allowed to change the brief. The first attempt already carries the runtime's five internal tries; a second full call buys a rerun of the same misunderstanding at a thousand times the price of one schema retry. Stopping and showing a human the validator's complaint costs nothing and took about a minute to act on when it happened.

- [#9](https://github.com/E1i/mikoshi-construct/pull/9) [`51921a5`](https://github.com/E1i/mikoshi-construct/commit/51921a56ed2700f928d0b8f45b50a38ef653cc5a) Thanks [@E1i](https://github.com/E1i)! - Two claims that were made but never checked are now tests. Materialization is deterministic: for every preset and every AI target, two `init` runs into empty directories with fully pinned variables produce identical file lists and identical hashes, so a future template that reaches for a `Date`, an unordered `Set` or an unsorted walk fails the gate instead of shipping. And the claim that this repository runs on its own construct is now a replay compared against the repository root, with every difference declared in `architecture/self-hosting-drift.yaml` with a reason — ten of them, measured, not assumed — failing in both directions so the list cannot rot into decoration.
  
  Deliberately not done: the replay is never compared against the sha256 map in `construct.json`. That manifest was written by 0.1.0; comparing today's templates to it compares two versions and calls the result reproducibility. Decision 0006 freezes what `init` wrote and scopes the freeze to that branch only, since provenance will write the discovery branch later. The boundary is stated in the test itself: what reproduces is materialization; discovery does not, and pretending otherwise would be the defect this work exists to catch.

- [#6](https://github.com/E1i/mikoshi-construct/pull/6) [`7cbf62d`](https://github.com/E1i/mikoshi-construct/commit/7cbf62d888f360c124accafe02a55369c09dd86d) Thanks [@E1i](https://github.com/E1i)! - The ICE was painted on, not wired: the invariant "the CLI spawns exactly one child process" was enforced by a single selector matching a static `import` of `node:child_process`, so `await import('node:child_process')` and `createRequire(target)('eslint')` walked straight through. The `spawnPolicy` block now fails the build on the whole class — any dynamic `import()` whatever its specifier, `require` calls and `require.*` access, `node:module` and `createRequire` — anywhere under `src/` except the pnpm version probe, and `tests/dependency-policy.test.ts` lints one real source sample per form instead of comparing selector strings. The invariants table now names the mechanism rather than the word `lint`.

## 0.1.3

### Patch Changes

- [#3](https://github.com/E1i/mikoshi-construct/pull/3) [`b3051b6`](https://github.com/E1i/mikoshi-construct/commit/b3051b6981139a9972b938126bcc464ce7a05b2c) Thanks [@E1i](https://github.com/E1i)! - cli: a `pnpm-workspace.yaml` or `workspaces` field counts as a monorepo only when it lists packages.
  Since pnpm 10 that file also carries settings such as `minimumReleaseAge` and `allowBuilds`, and the
  construct ships one in every preset, so a generated single-package project reported itself as a
  monorepo and a second `init` suggested the wrong preset.

## 0.1.2

### Patch Changes

- [`1cf5709`](https://github.com/E1i/mikoshi-construct/commit/1cf57095fd314087a11ec537bd4da298df09f68f) Thanks [@E1i](https://github.com/E1i)! - cli: document the commands. The README now opens with a real first run and a Usage section covering a
  new project, an existing repository, agent targets and the read-only commands; docs/cli.md is the
  full reference with every flag, worked examples and exit codes.

## 0.1.1

### Patch Changes

- [`b34f3a8`](https://github.com/E1i/mikoshi-construct/commit/b34f3a89a489764e8272e1a34d252ff36ad202f2) Thanks [@E1i](https://github.com/E1i)! - templates: gitleaks allowlists construct.json
