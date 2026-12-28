---
"mikoshi-construct": minor
---

A daemon adapter may name the model of each role in an optional `models` object: `command` for the steps that run one command, `object` for the agent of an object. The workflow takes the model from the adapter, then from `args.models`, and passes none when neither names one, so an adapter without `models` runs as before. The agent of an object now asks the browser lab for a digest and opens a raw output file only when the digest does not answer. `evidence.json` names `network.json` under `network` when the lab wrote it.
