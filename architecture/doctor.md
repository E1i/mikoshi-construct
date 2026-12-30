# construct doctor

The flow below is rendered from [composition/doctor.yaml](composition/doctor.yaml). Edit the model,
then run `pnpm composition:render`; `pnpm composition:check` fails when the diagram and the model
drift apart.

<!-- composition:doctor -->
`runDoctor(root)` in `src/commands/doctor/index.ts` is the composition root, and it reads two separate authorities. From `construct.json`, through `upgradeManifest`, come the provenance verdicts — baseline files, discovery markers, marker provenance, the harness script steps and contract paths, the construct's own recorded paths that a report fact's surface subtracts, the recorded tests the recorded runner config does not collect, and the version gap, which replays today's templates through the sync engine's own classification and counts the paths a sync would add or update. From `construct.model.json` comes the knowledge family: every verdict renders a claim's enforcement, every hypothesis is read back against the facts named under it, and where the chain stops is the model's own `selectPath`, so `doctor` derives no state of its own and holds none. `doctor` is the only reader that passes the recorded paths into the derivation, so it alone reads a runner's report, and `harness.state` is the projection of the verification stage of the claim `harness-covers-target`. A repository with no model gets no verdicts rather than an error. `clientOfTheMachine` names the client this checkout runs on and its source, read by `clientHere` of `construct client`; it is a fact of the machine, so it gates nothing. Both families fan into `printDoctor`, which states the boundary — nothing from the inspected repository is executed, so nothing is said about whether the harness passes — and ends with one you-are-here line. Provenance readings, the version gap and the knowledge family are reported, never gated: none sets an exit code, and a replay that cannot run leaves the count unestablished rather than failing the command. `doctor` executes nothing from the repository it inspects and writes nothing, including the manifest it just normalised. `doctor --factory` takes the other branch at the entry: `factoryChecklist(root, liveness)` reads the factory files, the hooks in `.claude/settings.json`, the pinned pnpm and `.gitignore` through `FileReadings`, the window heartbeat through `factoryLiveness` — the one liveness function the board reads too, given the `LivenessBus` port `src/program.ts` injects (`LIVENESS_BUS`), so the SQL stays in the bus — and the `allow-live merge` and `allow-live update` decisions in force beside the bus, and `printFactoryChecklist` says goes or does not go for each, a red one with the command that turns it green; the exit code is red while any item is.

```mermaid
flowchart LR
  subgraph b_entry["Entry"]
    cli["construct doctor (citty)"]
    run["runDoctor"]
  end
  subgraph b_evidence["Sources · file reads only"]
    manifest["readManifest → construct.json · upgradeManifest normalises a 0.1.x manifest on read"]
    model["readModel → construct.model.json · the authority for repository knowledge"]
    liveness["factoryLiveness · the newest window heartbeat on the bus"]
    livenessBus["LIVENESS_BUS · the LivenessBus port src/program.ts injects; the bus keeps its SQL"]
  end
  subgraph b_checks["Verdicts"]
    files["baseline files · missing / modified (sha256)"]
    markers["discovery markers · placeholder or filled"]
    provenance["marker provenance · recorded sha vs the body today → construct / owner / unknown"]
    harness["harness.state from harness-covers-target's verification · quality script steps · contract paths"]
    versionGap["version gap · materialized by / read by · sync classification counts add + update"]
    uncollected["uncollected tests · recorded tests outside the include of the recorded runner config"]
    projection["knowledge · one verdict per rendered claim and one reading per hypothesis, state from the facts each stands on"]
    youAreHere["selectPath · where the chain stops, decided by the model contract"]
    factory["factoryChecklist · PARITY and ONEWORD items, goes or does not go, a ready command per red one"]
  end
  subgraph b_report["Report"]
    print["printDoctor · verdicts, the stated boundary, one you-are-here line, exit code"]
    printFactory["printFactoryChecklist · one line per item, the command under a red one, exit code"]
  end
  cli -->|"--factory"| factory
  liveness -->|"fan-in"| factory
  livenessBus -.->|"LivenessBus"| liveness
  factory --> printFactory
  cli --> run
  run --> manifest
  run --> model
  manifest -->|"fan-out"| files
  manifest -->|"fan-out"| markers
  manifest -->|"fan-out"| provenance
  manifest -->|"fan-out"| harness
  manifest -->|"fan-out"| versionGap
  manifest -->|"fan-out"| uncollected
  model -->|"fan-out"| projection
  manifest -->|"recorded paths"| projection
  projection -->|"harness-covers-target verification → harness.state"| harness
  model -->|"fan-out"| youAreHere
  files -->|"fan-in"| print
  markers -->|"fan-in"| print
  provenance -->|"fan-in"| print
  harness -->|"fan-in"| print
  versionGap -->|"fan-in"| print
  uncollected -->|"fan-in"| print
  projection -->|"fan-in"| print
  youAreHere -->|"fan-in"| print
```
<!-- /composition:doctor -->

## What decides the exit code

Only missing baseline files and harness problems make `doctor` exit 1. Modified baseline files are
expected once a project evolves and are reported as a count. Unfilled discovery markers are named as
`GLITCH` lines but do not fail the command: discovery is the agent's job, and the harness must stay
usable before it runs. Marker provenance is reported on the same terms — the markers still reading
back word for word what discovery wrote are named, and naming them changes no exit code. It is a
sixth thing doctor says, never a sixth gate.
