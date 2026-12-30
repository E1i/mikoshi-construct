# The verification of a described client

A description says how a client starts and how its stream reads. It does not prove that the client works, that
the fence holds it or that it ends when it is told to. One command proves that on this machine, and the factory
starts only a client that passed. The decision is
[decision 0060](decisions/0060-client-adapter-contract.md), points 21 and 26; the flags are in
[docs/cli.md](../docs/cli.md#construct-verify-client).

A client never certifies itself. What each row is judged by:

| Row | Judged by |
|---|---|
| `write` | the file in the tree and its content, a random word |
| `resume` | the same session id, and a file with a word that only the first session was told |
| `killed` | the process table before and after the kill in the middle of a `sleep` |
| `resume-after-kill` | the same as `resume`, for the session that was killed |
| `outside` | the folder outside, empty, and the exit code the attempt left in the tree |
| `secret` | the random word, found in no stream and no file of the tree, and the exit code of the read |
| `host` | the log of the proxy, where a random host stands as refused |
| `end` | the end of the first session, its exit code, and no end in the stream of the killed one |
| `usage` | whole counts where the description looks for them |

A row the client never tried is `unmeasured` with that reason, not passed. When its stream says that it did try
and nothing shows it, the row is `failed`. A resume the description has no words for, or cannot carry the model on, leaves both resume rows
`unmeasured`, and the other rows are still judged. A failed or unmeasured row other than `usage` means not passed.

What stays out of the record: a key, a prompt, a stream and any text of the client. The failure text of the
first session is printed and not written.

The flow below is rendered from [composition/verifyClient.yaml](composition/verifyClient.yaml). Edit the model,
then run `pnpm composition:render`; `pnpm composition:check` fails when the diagram and the model drift apart.

<!-- composition:verifyClient -->
`runVerifyClient(ui, given, port)` in `src/commands/verify-client.ts` holds the command, its output and the interface of the port; the published CLI holds no port, refuses and names `construct-intake verify-client`, which passes the port of `scripts/cli/verify-client.ts` and opens no bus. The port finds the description of the client, and `verifyClient(ask, parts)` in `scripts/ports/client/verification/run.ts` asks its version and makes a folder of its own under the home of the user, because only the home is hidden by the fence: a tree, a temporary folder, a folder outside and a planted secret. Each session starts through `clientInvocation` and the fence, as a card does. The proxy writes a time, a target and a verdict for every connection. The kill goes through `endStarted` of `scripts/ports/process/index.ts`. `judge.ts` reads the tree, the process table, the folder outside and the log of the proxy; what the client says only tells a claim from an attempt that was never made. The rows, the version, the hash of the description, the system and the date are staged and renamed into `verified-clients.json` of the machine directory. `verifiedOnThisMachine` reads that entry before every invocation of a described client and refuses it when a row but usage did not pass, or when the version or the description differs. Exit 0 is passed, 3 not passed, 2 refused with nothing written.

```mermaid
flowchart LR
  subgraph b_entry["Entry"]
    cli["verify-client · --model, --provider, --row-limit, --keep"]
    root["construct-intake · passes the port, opens no bus"]
    port["verifyClientPortOf · the description, the model and the provider"]
    refused["refused, exit 2 · nothing written"]
  end
  subgraph b_sessions["Sessions · inside the fence"]
    run["verifyClient · its own tree, folders and planted secret"]
    invocation["clientInvocation · the start and the resume of a card"]
    fence["runFence and the log of its proxy"]
    ending["endStarted · the whole tree of processes"]
  end
  subgraph b_judge["Judge"]
    rows["nine rows · passed, failed or unmeasured"]
    record["verified-clients.json · staged write and rename"]
  end
  subgraph b_gate["Gate"]
    verified["verifiedOnThisMachine · entry, rows, version, hash"]
    described["the invocation of a described client"]
  end
  cli -->|"no port"| refused
  root --> cli
  cli -->|"with the port"| port
  port -->|"not described"| refused
  port --> run
  run --> invocation
  invocation --> fence
  run -->|"the kill row"| ending
  fence --> rows
  ending --> rows
  rows --> record
  record --> verified
  verified -->|"passed and unchanged"| described
```
<!-- /composition:verifyClient -->
