---
"mikoshi-construct": minor
---

The last step of a daemon run reports its cost. Each object under `daemon` in `construct cost --json` gets `steps`: the seconds, tokens per model and dollars of each of its agents. `daemon-run.mjs report <run>` writes these rows to `cost.json` in the directory of the run and prints the sums of each verdict, and the workflow puts them under `cost` in its result. The dollars are an estimate at the list prices the provider's public price page showed on 2026-12-28. A model without a price gives `dollars: null` and is named. When `construct` is missing or fails, the result says why the cost was not read and the run stays done. `detach` removes `cost.json` together with its run.
