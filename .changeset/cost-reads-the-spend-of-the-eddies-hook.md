---
'mikoshi-construct': minor
---

`construct cost` reads what the eddies hook writes, `.construct/eddies.jsonl` and `.construct/eddies.d/`, so a repository with no `.construct/runs.jsonl` sees its spend. The report shows the token total over the measured transcripts and each session past the spend warning at its latest line; `--json` carries them as `eddies`. The hook counts no output tokens, so these figures are never added to the run totals.
