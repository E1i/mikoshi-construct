# 0060 — The core talks to an agent client through one adapter contract

Status: accepted · 2026-11-05 · owner decision D-323, approved plan of factory-0.46.0 on card #1573

## Context

D-323: the core works with a session abstraction and names no agent client; Claude is the first adapter,
extracted one to one in behaviour and observability; client choice is configuration, added when a second adapter
needs it; the contract follows the factory's real needs, not a universal SDK. Today the bus, the ladder and the
window build `claude` argv at several points, and the same flags are written in each.

## Decision

1. The contract is `scripts/ports/client/contract.ts`; `ClientPort` in `scripts/ports/client/index.ts` picks the
   adapter the `client` record names, and Claude where there is no record. A shared SDK, a transport, a plugin
   registry, a factory model catalogue and a second auto-selection are out of scope.
2. The adapter describes invocations and does not spawn. The lifecycle stays in the core: the detached chain with
   `tree-pr`, the exit-code file, the time ceiling, the pulse.
3. `Invocation.env` is what the client adds to the environment the core prepares, not a whole environment. The
   card variable, the removal of the owner's bus path and the colour variables stay with the core.
4. `session` in a `SessionSpec` is the core's id, the one the bus and the journal see. `identity: 'assigned'`
   means the client takes that id; with `'reported'` the client names its own id in its stream, and the caller hands
   the last one recorded back as `clientSession` on a resume. With none recorded the resume is refused, and never a
   fresh session in its place.
5. `null` in a `SessionReading` means the client does not report the value, never zero.
6. An operation the client cannot do is an explicit `Refusal` with a reason. `invocation` refuses a resume of the
   interactive window, because the miko loop starts a fresh session from the handoff; only the turn of point 27 resumes. A
   ladder resume is the `tree-pr` return, the one path that resumes a ladder card today. A review resume has no
   caller today and is described with the headless flags `resumeArgv` builds.
7. The flags a role passes today differ and stay different: `SessionPolicy` carries `profile` (`sandboxed` is the
   shift settings, `client-default` none) and `mcpOff` per call, because a ladder start and a window run with
   neither today.
8. A prompt names a role text (the probe skill, the brief, scan and review roles) only through `roleText(name)` of
   the adapter, which returns the path its client reads it at or a `Refusal`. The texts have one copy, in this
   repository, so Claude and Codex return the same path; a refusal stops the start and keeps its reason.
9. The names a client puts into an environment are its own. `envPrefixes` holds them, `ownSession(env)` reads the
   id of the session a process runs in (`null` outside one), and no file outside an adapter names the variable.
   `sessionEnv` passes only the prefixes of the client it starts, so a Codex session gets `CODEX_HOME` and nothing
   of Claude. A witness and the test setup drop the prefixes of every known adapter (`isVariableOfAnyClient`).
10. An owner guard asks "am I inside an agent session?" of every known adapter (`sessionOfAnyClient`), never only
    of the recorded client: an agent of the other client would otherwise pass as the owner.
11. `compactionOverlay(root, base, size)` is what the client needs in the environment of a card session so that it
    does not compact below the line of the card. A client with no such setting returns `{}`.
12. The sandbox folder is one constant of the machine, `CLIENT_SANDBOX_DIRECTORY` in `scripts/ports/client/index.ts`,
    and not a member of the adapter: the quality lock is one queue for all clients.
13. What is ours and not the client's lies outside the adapter: the Eddies configuration in
    `scripts/ports/eddies-config.ts`, the size estimate of a prompt in `scripts/ports/prompt-size.ts`.
14. What a running or ended session used is one method, `measure(place)`: the context, the spend, the subagents,
    the stopped tasks, the last steps, the usage limit with its reset, the messages of the owner and what the
    window shows of itself. Each value is a reading or `{ unmeasured: reason }`; no zero and no empty list stands
    for a value nobody measured. A consumer that compares with a limit takes an unmeasured value as a limit not
    reached, and names it where it prints a line. Two older rules stay as they were: `miko:exit` takes an unread
    context as at the warn, and an answer round does not resume a session whose context or spend is unread.
    `reading` stays the reading of a result stream, and `null` in it keeps the meaning of point 5.
15. A transcript is looked up one way, by its session id under the client home the environment names: the one of the
    tree asked for first, else the newest. Whether it exists there for a resume, its text, its carry to another
    tree, its start overhead and its journal are the operations of `transcripts`. The spend arithmetic stays in the
    Eddies hook, and only the Claude adapter loads it. `contextSource` is a label the adapter gives, not a path.
16. Codex measures its context from the rollout. Its spend has no basis in the Eddies arithmetic and is unmeasured
    with that reason. Its usage limit stands in the result stream, so `reading` carries it as `usageLimit` and
    `measure` says so. The reset is read in the time zone of the machine; a date that cannot be read is a limit with
    an unknown reset, never a guess. Launch, answer and review wait for the reset, or look again after an hour where
    none is known, and count no failure. Several sessions append to one launch log, so the starter writes a line that
    names each session before its client runs, and the limit is read from that line on (`stdoutFrom`).
    The usage of a resumed Codex thread is the total of the thread (`usageAfterResume`), so an answer round takes the
    last total of a thread and does not sum its steps. The recorded streams show it: the resumed turn adds 25552 input
    tokens to the 37861 before it, and a turn of the same shape costs 25401 in the thread resumed after a kill.
17. What the window reads of its client comes from the adapter: `projectRoot(env)`, `isHeadless(env)`, the mark that
    a session is no tab window, and `wakeWords`, the tools a window sets its own wake-up with. A client that states
    none returns `null` or `false`. A question with no client at hand asks every known adapter, as in point 10.
18. Codex writes a tree only inside our fence, with its own sandbox off: a session of the `sandboxed` profile whose
    start site wraps it. There the fence stands in for the command allowlist: it limits what a session writes, reads
    and reaches, not which commands it runs, so the `allowlist` guarantee of Codex stays false and an ask for it
    outside the fence is refused. MCP off is kept by reading `config.toml` of the client home: a config that names a
    server, or cannot be read, is refused. A review keeps the read-only sandbox of Codex, is never resumed, and gives
    its verdict as its last message (`readOnlyVerdict`), because it can write no file. What a session wrote is read
    from the tree and not from the stream.
19. The home folder of a client is a fact of one machine, so it stands neither in `construct.json` nor in the
    repository. The Codex adapter resolves it in one function: `CODEX_HOME` of the environment, then `clients.json` in
    the machine directory, beside `limit.json`, of the shape `{ "codex": { "home": "<absolute folder>" } }` keyed by
    the adapter id, then the default folder of Codex. An entry may stand without a home. The invocation, the fence
    and the measure take the same folder. The client, the provider and the model of a checkout are facts of one
    machine too, so the same file holds two branches beside the clients: `checkouts`, keyed by the real absolute path
    of the main checkout, each with `id`, `provider`, `model` and `roles`; and `providers`, each with `host` and
    `keyVariable`, the name of an environment variable. No client id may be `checkouts` or `providers`. The file
    holds no key, login or token: a field the reader does not know, and any malformed one, is a refusal with the path
    of the file and the name of the field, never the default client. The names and the check of the shape live in
    `src/client-record.ts`; `scripts/ports/machine-client-file.ts` reads through it and names no client. The operating
    system is not recorded: the process knows it.
20. A client joins by a description, which is data, and one generic adapter carries out the contract from it
    (`scripts/ports/client/described/`). A description may say: its id; the bare name of its program; the words of a
    start and of a resume with the places `{tree}`, `{provider}`, `{model}`, `{session}` and `{prompt}`; the words
    that print its version and those that switch its own sandbox off; its folder with the variables that move it, each
    with its subfolder; its hosts; the prefixes of its variables; and how its stream reads, by field paths and
    equal-to conditions, with no expression and no regular expression. A word that holds the model stands in a group,
    a nested list, which is left out when no model is named. A value it does not give is unmeasured, and a start that
    needs one is refused by its name. Any other field, a word with a shell character, a path or a shell for a program
    and a folder that leaves its place are refused by the name of the field.
21. What stays with the core: the fence, which holds every described client in every role; the lifecycle; the end of
    the process tree, which is the duty of the port and no line of a description; the time a client may be silent;
    the bounds of one start; and whether a client is verified on this machine, without which no start is made. The
    fence stands in for the command allowlist, as in point 18, and for MCP off: a server the client starts is held
    by the same fence, so both guarantees stay false and neither ask is refused. A described client reports its
    session id and is assigned none, opens no window and runs no ladder. A review runs in a tree the fence keeps
    from writing, with the verdict as its one file.
22. A client that needs code of its own is a limit to report. The generic adapter gets no branch for one client and
    the schema gets no field that only one client reads: such a client keeps an adapter written in code, or waits.
23. The fence prints one fixed line into the output when it starts a described client, and the reading takes what
    stands after the last one, because such a client may have no event that begins a run and its log is appended to.
    The fence ends a client whose output did not grow for `CLIENT_SILENT_MS`, by the exit code 123 and a second fixed
    line. That is read as a limit with an unknown reset, since a refused request may give no event at all. The time
    is longer than the longest command of a session, because a client may print a command only after it ended.
    When a card returns to its session, the fence opens the launch log itself, because the step that starts it may drop
    its output. A session is looked for back through the starts of that log, since a silent one names none.
24. An error the client itself calls retryable is a dropped connection. Launch, answer and review wait for the next
    look as for a limit with no date, count no failure and say `dropped-connection`; it holds no other card. An
    error with a later end of the same start is no failure.
25. Built-in descriptions ship with the package in `described/descriptions.ts`. A person's own stand in
    `construct.clients/<id>.json` beside `construct.json` and are read from the main checkout, never from a card
    tree. None may take the id of an adapter or of a built-in one, and a malformed one is a refusal by its file and
    field that stops no other client. The questions of points 9 and 10 ask the described clients too: a variable with
    one of its prefixes marks a session, and the answer names the variable and never its value; a variable that only
    moves its folder is a setting and no mark.
26. A client never certifies itself. `construct-intake verify-client <id>` proves a described client on one machine
    by nine rows, and our harness judges them by the tree, the process table and the log of the proxy; the stream of
    the client only tells a claim from an attempt that was never made, and a row never tried is unmeasured. The
    sessions start through the same `clientInvocation` and the same fence as a card, and the kill goes through the
    process port. The run stands under the home of the user, because the fence hides only that. The result is one
    entry of `verified-clients.json` in the machine directory, with no text of the client. One gate reads it before
    the invocation of a described client: no entry, a row but usage that did not pass, another version or another
    hash of the description is a refusal with the command to run. The version is asked once per start: a call that
    only asks for the environment of a client names no tree and passes no gate. An adapter written in code is not asked.
27. A client serves the window in one of two forms: `window()`, the interactive command, or `windowTurns`, a turn the
    miko loop starts (`scripts/window/turn.ts`). Claude keeps the first, Codex gives the second, and a client with
    neither is refused with the cure. The loop owns what a hook owns on Claude. It reads the bus by the selection and
    the cursor of `miko:watch --once`, and moves the cursor once the turn that carries the event has named its session.
    A waking event or a line typed in the terminal starts a turn, and an own card with no pull request starts the next
    at once, by the rule of the turn watch. Each prompt holds the core text, the handoff and the reason. A turn resumes
    the session under the lines of `stopReasonOf`; over a line, with an unmeasured context, after a changed core or role
    text, or when the resume is refused, a new session starts from the handoff. An unmeasured spend is named and stops
    nothing. `CONTINUE` starts the next turn at once only over an own card with no pull request; with none the loop waits
    for the bus or a typed line, also after an exit the window asked for. `OWNER` waits and `DONE` ends the loop. A second turn in a row with no new handoff ends it too, but two that
    changed neither the handoff nor an event of this window make it wait, and that rule is asked first. One Ctrl+C ends
    the turn, also before the client named its session: the event then stays unsettled, its line goes into the next
    turn, and the cursor moves when that turn names its session. Two end the loop. After every turn the loop ends the whole process tree through the process port.
28. A window turn of Codex runs only inside the fence of `scripts/window/window-fence.ts`: it writes the checkout, the
    handoff folder, the bus and the card trees. The loop outside the fence follows no link a turn could plant in the
    handoff folder: the store of the cursor, its owner file and the records of the watch are neither read nor written
    through one. The streams of a turn stand in a folder of the loop that no root of the fence holds, and a handoff or a core text that is
    a link or no regular file is not read. The logins of gh and git stay closed, and `GH_TOKEN` is not passed. The
    prompt goes in by stdin. The config of the user is not loaded, so a server it names does not start and the model
    goes in by `-m`. A server named in the config of the project started neither with nor without those flags in the one
    measured run, so for it nothing is proven.
29. The laws the hooks of Claude hold for the window have a home every client meets, and
    `scripts/window/window-laws.ts` is the one table: hook, law, home, and the reason of each law that stays on Claude
    alone. A test reads `.claude/settings.json` beside it, so a hook without a row or a row without a hook is red. The
    hooks stay on Claude as a second belt. A turn past a line with no new handoff is followed by one turn of the same
    session for the handoff alone, and then by a new session. The digest that starts a new session holds the role texts
    the prompt names. A turn gets one server, `construct mcp`, whose window tools open by the marks of the loop, and its
    requests are signed by the loop, because a server does not know the session that calls it. The loop notes the client,
    the session and the checkout of the turn in a file of the handoff folder, so a handoff written through the tool
    names the stop its own client measures and not an unread one. The fence closes the
    instructions of the checkout, not those of a card tree: a change there goes into a pull request the owner merges.
    The table names five moves the bus has no request for, and one law with no holder: nothing writes the beat of a
    card session on a client without hooks. A client that comes by a description gives no window turn yet, so it opens
    no window; nothing in the loop, the table or the server names a client.

## Selection of the client and the model

Designed in 0.46, switched on in 0.47. Nothing below runs before 0.47, and 0.47 enters the bus only after 0.46.0
is out.

- The order is: the entry of this checkout in `clients.json` of the machine (point 19), then the `client` branch of
  `construct.json`, then Claude and `auto`. A role is resolved the same way. `clientInForce` in
  `src/client-record.ts` holds the order, and `clientConfigIn` in `scripts/window/loop.ts` is the one place that
  joins the sources for a session. A repository and a machine that name no client behave as before.
- `construct client` shows what is in force with its source and is the one writer of the entry; `init` and `attach`
  take `--client <id>` and write through it, and without the flag write nothing and ask nothing.
- The `client` branch of `construct.json` is `{ id, model, roles: { launch, answer, review, window } }`, a branch
  beside `sync` that `sync` does not overwrite. It is still read, so a checkout with no entry does not change, and
  nothing writes a new one. `construct client --carry-over` copies it once into the entry of this checkout and leaves
  `construct.json` as it is, because removing the branch is a commit for everybody.
- The `model` of `construct.json` goes with the client it stands beside: where the entry names another client, the
  model starts from `auto`. A `provider` stands only in the entry, needs a model, and reaches the session as
  `<provider>/<model>`, the form of point 20. Both go with the client of the entry: a role that runs another client
  takes neither.
- `auto` configures nothing: the role keeps what the model policy asks for. For Claude that is an empty pick today,
  so no `--model` flag.
- There is one model selection, in two halves. The core asks: `scripts/policy/model-policy.ts` holds, for each role,
  a strength on a closed scale (`client-default`, `light`, `standard`, `strong`) and an effort or none. The adapter
  answers: `modelFor(ask)` turns the ask into a model and an effort of its client, or refuses. The caller carries the
  ask from one to the other, and no adapter imports `scripts/policy`. Every role a process starts asks for
  `client-default` with no effort. The subagent rows repeat the frontmatter of `.claude/agents/*.md`, which stays
  what the client reads, and `inherit` is a word of those rows only.
- Configuration stands before the strength. For review the order is `CONSTRUCT_REVIEW_MODEL`, then `reviewModel` of
  `limit.json`, then the `model` of the client record; for every other role it is the `model` of the client record.
  A review setting outside the offers passes, and a recorded model outside them is refused.
- An asked strength or effort the adapter cannot carry is a refusal, never dropped. Claude documents `--effort` with
  the levels of the contract, so it carries one. `codex exec` documents no effort option and its adapter knows no
  model of a strength, so it refuses both.
- `card.started`, `card.continued`, `session.heartbeat` and `review.recorded` carry `asked_model` and `asked_effort`
  beside the role stamp, `client-default` where none was asked. The measured `model` stays a key of its own.
- `DEFAULT_REVIEW_MODEL` in `src/presets` fills the review workflow of a generated project. It does not choose the
  factory's review model and is no source of the policy.
- The model catalogue and real availability belong to the adapter, through `models()` and `modelFor()`. A list is
  not availability: `gpt-6-astra` was listed by a client and refused at launch. So a refusal is explicit, at
  `modelFor` where the adapter can tell and at the session's start where only the client can, and a card with an
  unavailable model does not start.

### The record now switches the client

Launch, answer, review, the return of a card to its session (`tree-pr`), the heartbeat, close and the bus tick get
their client only from `scripts/supervisor/composition.ts`, which reads the record through `ClientPort`.

- The record is the one of the main checkout, never the one of a card tree, which the card can edit. A node
  reads it at each lease, so a change needs no restart, and a round keeps the client it started with.
- An unknown id, a record or a machine file that cannot be read and a `client` branch that is present but malformed
  are a refusal, `client_refused`, and never a silent Claude. Launch stops the card and raises one alarm; answer and
  review release the task; the heartbeat prints one line and exits 0. `doctor` names the refusal, and else the source
  that gave the client; `sync` still reads a malformed branch as absent.
- Close and the tick have no role. They look for the processes of the default client and of every client the
  record names, and of every known client when the record is refused.
- The window runs on Claude or, by turns, on Codex; `miko --tab` stays on Claude. Its roots ask `ClientPort` for the
  role `window`, and a client with neither form is refused with the cure, `construct client --role window=claude`. A root that is a hook prints the refusal and exits 0; every other
  window root exits 1.
- The ladder stays on Claude: a client whose `capabilities.ladder` is false is refused for it.
- The `model` key now reaches every role: launch, answer, review, the ladder's starter, the return of a card to its
  session, the Ghost and the window. `ClientPort` hands it on as `recordedModel` of the adapter it picks. The
  supervisor of the Ghosts is a process root that asks the composition for the role `ghost`; a refused client starts
  no Ghost and exits 1. The window's command carries the picked model, and `MIKO_CLAUDE` still replaces the whole
  command. The builders of intake, task start and task close, and the ladder's watch, start no session and still
  build Claude.

## The existing `ai` field

`ai` (`AiTarget` in `src/presets/index.ts`, recorded in `construct.json`) answers a different question: which
agent carriers `init` materialized, and it can be `both`. `client` answers which client the factory's sessions
run on, and it names one per role. So `ai` is kept and is not overloaded:

- `ai` stays what it is, the carrier record of `init`, frozen by 0006. `sync` and the template replay keep reading
  it.
- `client` is a new branch, and in the absence of `client` the sessions are Claude, whatever `ai` says. `ai`
  alone never moves a session to another client, and writing `client` does not rewrite `ai`.
- A `client.id` whose carriers `ai` did not materialize is a refusal naming both values, never a silent write of
  carriers. Which of the two changes then is the person's choice.

## Carried over to 0.47

- C12: `src/commands/attach/carriers.ts` passes `ai: 'claude'` to `planMaterialize`. That literal moves to the
  card `clientconfig` in 0.47, and it stays allow-listed by the seal until then, with every carrier under
  `templates/ai/claude`, which are Claude-adapter carriers delivered to other repositories.
- Which token, spend and context figures a client without a money cost shows, and the Codex and Cursor rows, are
  the cards of 0.47 and 0.48 and their witnesses.

## Consequences

- Until the card `clientspawn` moves the callers, the flags exist in the existing functions and in the adapter.
  The golden test keeps both equal; after the move its literal table keeps them where they were.
- Reversing the shape of the contract costs little before 0.47, when Claude is its only implementer, and more with
  each adapter after it.
- The record had to differ between clones, which is what reversed the choice in `construct.json`: it moved to the
  machine file. What would reverse that: a second adapter whose choice cannot be told per role, or a choice that one
  checkout has to share with everybody.

## Enforced at

L3: `scripts/tests/client/contract.test.ts` compares each role's invocation, as a start and as a resume, with the
argv of the existing code, and `scripts/tests/client/nodes-ask-the-recorded-client.test.ts` loads the seven roots
on a record and checks which client each one asks. `scripts/tests/client/prompts-name-the-role-text.test.ts` builds
each prompt on a client that keeps its role texts elsewhere. `scripts/tests/client/session-env-of-the-client.test.ts`
starts each owner door inside a session of either client and compares the environments of both.
`scripts/tests/client/one-measure-on-the-port.test.ts` holds each value of both adapters to a reading or a named
unmeasured, and `scripts/tests/contract/no-second-transcript-reader.test.ts` holds the closed list of files outside
the Claude adapter that read a transcript. `scripts/tests/policy/model-policy.test.ts` holds the model of each role
and compares the subagent rows with their files, and `scripts/tests/client/models.test.ts` holds the refusals of both
adapters. `scripts/tests/client/codex-writes.test.ts`, `codex-resume.test.ts` and `codex-usage-limit.test.ts` beside it
hold points 4, 16, 18 and 19 on recorded streams. `scripts/tests/client/described-client.test.ts`,
`description-schema.test.ts`, `silence-ends-the-session.test.ts` and `dropped-connection-is-retried.test.ts` beside
them hold points 20 to 25. `scripts/tests/client/verify-client.test.ts`, `verify-client-live.test.ts` and
`unverified-client-is-refused.test.ts` beside them hold point 26. `scripts/tests/miko/loop-owns-the-turn.test.ts` and
`scripts/tests/client/window-turn-on-the-port.test.ts` hold points 27 and 28. `scripts/tests/client/two-checkouts-two-clients.test.ts` holds the order of the sources and
the refusals of the machine file, and `tests/machine-client.test.ts` holds what writes it. L1 review for the rest of the selection design. The rule that a
client literal lives only in the adapter belongs to the card `clientseal`.
