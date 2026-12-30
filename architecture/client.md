# The client of a checkout

`construct.json` is shared by everybody who clones the repository, so it keeps only what is true for
everybody. Which client a checkout runs on, its provider, its model and the home folder of the client are
true for one machine. They stand in `clients.json` of the machine directory, keyed by the real absolute path
of the main checkout. The decision and the order of the sources are in
[decision 0060](decisions/0060-client-adapter-contract.md), point 19 and its section on the selection of the
client; the flags are in [docs/cli.md](../docs/cli.md#construct-client).

What stays out of it:

- The operating system is not recorded: the process knows it, and a second source could only be wrong.
- The file holds no key, login or token. A provider names the environment variable that holds its key.
- The `client` branch of `construct.json` is still read, so a checkout with no entry does not change. Nothing
  writes that branch any more.

The flow below is rendered from [composition/client.yaml](composition/client.yaml). Edit the model, then run
`pnpm composition:render`; `pnpm composition:check` fails when the diagram and the model drift apart.

<!-- composition:client -->
`runClient(dir, given, place)` in `src/commands/client.ts` shows which client this checkout runs on and writes that choice. It reads `clients.json` in the machine directory through `machineClientsIn` in `src/client-record.ts`, the one check of its shape, and the `client` branch of `construct.json` through `repositoryClientIn` in `src/manifest.ts`. `clientInForce` joins them for one role: the entry of this checkout, then that branch, then the default. A session asks the same function through `clientConfigIn` in `scripts/window/loop.ts`, so the command shows what a session gets. With no flag nothing is written. With one, the new entry is checked, staged and renamed over the file, and entries of other checkouts, clients and providers survive. `--carry-over` copies the branch where the checkout has no entry yet and leaves `construct.json` as it is. `init` and `attach` reach the same write through `withClientChoice` and only with `--client`: the choice is checked before they write anything and written after they are done. `accessGaps` in `src/commands/client-access.ts` reads the configuration files of git and gh and runs neither; it names what is missing under this HOME. A malformed file or value is refused by its path and field, exit 2, and nothing is written.

```mermaid
flowchart LR
  subgraph b_entry["Entry"]
    cli["construct client · --id, --provider, --model, --role, --home, --carry-over"]
    others["init and attach --client · withClientChoice"]
    session["clientConfigIn · every session of the factory"]
  end
  subgraph b_sources["Sources · read only"]
    machine["clients.json of the machine · machineClientsIn"]
    repository["client branch of construct.json · repositoryClientIn"]
  end
  subgraph b_choice["Choice"]
    inforce["clientInForce · entry, then construct.json, then the default"]
    write["staged write and rename · foreign entries survive"]
  end
  subgraph b_report["Report"]
    gaps["accessGaps · git name and email, gh login"]
    print["printClient · each value with its source, each gap with its step"]
    refused["refused by path and field, exit 2"]
  end
  cli --> machine
  others --> machine
  session --> machine
  machine -->|"malformed"| refused
  machine --> repository
  repository --> inforce
  inforce -->|"a flag is given"| write
  inforce -->|"no flag"| gaps
  write --> gaps
  gaps --> print
```
<!-- /composition:client -->
