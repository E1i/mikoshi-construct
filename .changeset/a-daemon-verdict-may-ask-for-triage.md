---
"mikoshi-construct": minor
---

The success command of a daemon adapter may exit 3 for an object that was seen and needs a person: its verdict is `triage`, one agent reads the evidence and returns a line for whoever decides, and the workflow lists these objects under `triage`. An adapter may name that agent's model in `models.triage`. Every other exit but 0 and 1 stays `unobserved`. A second pass can start from the browser state of the first: `args.keepPreparation` keeps a profile per object, and `args.preparationOf` with that run's id works on the kept profile and removes it after the verdict. An object with no kept profile is prepared as usual and its `evidence.json` says `preparation: fresh`. A kept profile holds the login of the base profile and stays in the temporary directory, readable by its owner only, until a later pass uses it.
