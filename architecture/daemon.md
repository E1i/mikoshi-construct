# construct daemon

The flow below is rendered from [composition/daemon.yaml](composition/daemon.yaml). Edit the model, then
run `pnpm composition:render`; `pnpm composition:check` fails when the diagram and the model drift
apart.

<!-- composition:daemon -->
`scripts/construct/daemon.workflow` is the composition root, and it only orders: every step that touches a file or runs an adapter command is a command of `scripts/construct/daemon-run.mjs`, run by a low-effort agent, because the Workflow sandbox allows no import and no filesystem. `objects` checks the adapter through `checkAdapter` of `daemon.mjs`, builds the extension and lists the objects, and names the run. The objects then go through a bounded pool, `limit` at once (2 when not given). Per object, `prepare` copies the extension to a lab copy and runs the adapter's prepare on it; a prepare that fails writes `evidence.json` as unobserved, removes its lab copy and starts no agent. An agent that returns nothing, or a `verdict` that reports nothing, is recorded through `unobserved`. `verdict` and `unobserved` remove the lab copy once the evidence is written. Otherwise one fresh agent, labelled `daemon:<run>:<object>`, reads the adapter's mechanic prompt and observes through `browser-lab.mjs` on a `--profile-from` copy of the base profile, its hands through `browser-lab.mjs hands`, and leaves the lab outputs in the object's evidence directory. The success command exits 0 for `holds`, 1 for `false` and 3 for `triage`, an object that was seen and needs a person; any other end is `unobserved`. For a `triage` object one more agent reads the evidence directory, changes nothing and returns one line, which the result lists under `triage`; the verdict stays, because a person decides. With `args.keepPreparation`, `prepare --keep` makes a profile `daemon-profile-<object>-*` in the temporary directory, readable by its owner only, from the base profile without the browser's lock files, and names it in `prepared.json` of the evidence directory. The agent works on it with `--profile` and `verdict` leaves it. With `args.preparationOf`, the id of an earlier run, `prepare --from` returns that profile, the agent is told that the state is already prepared, and `verdict` and `unobserved` remove it under the guard of the lab copy. With no kept profile the object is prepared as usual and its evidence says `preparation: fresh`. A kept profile is reusable only once its agent has returned: `verdict` marks it `ready` in `prepared.json`, `--from` takes no other, and `unobserved` removes one that no verdict marked. `--from` also clears the records an unclosed hands session of the earlier pass left in the profile. A prepare that fails with `--from` starts no agent and leaves the profile for the next pass. Both args together are refused before any agent starts, and the lab copy of the extension is new in each pass. A step has one of three roles, `command` for the steps that run one command, `object` for the agent of an object and `triage` for the agent that reads the evidence of a `triage` object. Its model is the one `models` of the adapter names, then the one `args.models` names, else that of the session; `objects` runs before the adapter is read, so it knows only `args.models`. The agent of an object is told to ask for hands with `--digest`, to read the digest and to open a raw file only when the digest does not answer. With `--digest` the hands save the raw output there and print a digest in its place: the chosen selectors, the console with counts, the dialogs and the requests to the host of the opened page. With `--evidence` a page script keeps a network journal that survives a navigation, and closing the hands writes it to `network.json`, with the length of a value in place of the value. `verdict` runs the adapter's success there and writes `.construct/daemon/<run>/<object>/evidence.json`: the object, the verdict and its line, the lab outputs, the screenshot, the console, the network journal when the lab wrote one, and the agent's label. The object's cost is read afterwards: `readDaemonObjects` reads each object's `evidence.json` and joins its agent's transcript tokens through `labelledAgentTokens`, and `costReport` puts the result into the report that `costJson` emits as the `daemon` key of `cost --json`. Each row also has `steps`, the seconds, tokens per model and dollars of each agent of the object, read by `labelledAgentCost`: the labels of `prepare`, `verdict`, `unobserved` and `triage` carry the run id as `<step>:<run>:<object>`, so two runs over one object do not mix. The last step of the workflow is `report`: it starts `construct cost --json`, keeps the rows of the run, writes them to `.construct/daemon/<run>/cost.json` and prints the sums of each verdict, which the result carries under `cost`. It names the steps it does not count: `objects`, which runs before the run id is known, and `report` itself. A cost that cannot be read leaves the run done, and the result says why.

```mermaid
flowchart LR
  subgraph b_order["Order · the workflow, no filesystem"]
    workflow["daemon.workflow · objects → bounded pool → per object"]
  end
  subgraph b_run["Run · daemon-run.mjs commands"]
    objects["objects · adapter checked, extension built, objects listed, run named"]
    check["checkAdapter · the adapter contract"]
    prepare["prepare · lab copy of the extension, the adapter's prepare on it"]
    kept["daemon-profile-<object>-* · a profile kept for a later pass, named in prepared.json"]
  end
  subgraph b_observe["Observe · one fresh agent per object"]
    mechanic["fresh agent · the adapter's mechanic prompt"]
    lab["browser-lab.mjs · --profile-from copy or the kept --profile, hands"]
  end
  subgraph b_record["Record"]
    verdict["verdict · the adapter's success on the evidence directory"]
    evidence[".construct/daemon/<run>/<object>/evidence.json"]
    triage["triage agent · reads the evidence, returns one line for the person who decides"]
    cost["readDaemonObjects · each evidence.json joined to its agent's tokens by labelledAgentTokens, emitted by costReport and costJson as the daemon key of cost --json"]
    report["report · the rows of the run in cost.json, sums per verdict"]
  end
  workflow --> objects
  objects -.-> check
  objects -->|"at most limit at once"| prepare
  prepare -->|"prepared"| mechanic
  prepare -->|"prepare failed · unobserved"| evidence
  prepare -.->|"--keep makes it · --from returns it"| kept
  verdict -.->|"removes a reused profile"| kept
  evidence -->|"verdict triage"| triage
  mechanic -.-> lab
  mechanic --> verdict
  verdict --> evidence
  evidence -.->|"agent label"| cost
  evidence -->|"every object recorded"| report
  report -.->|"construct cost --json"| cost
```
<!-- /composition:daemon -->
