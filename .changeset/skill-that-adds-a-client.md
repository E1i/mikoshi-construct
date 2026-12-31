---
"mikoshi-construct": minor
---

templates: `init` and `attach` write the skill `add-client`, which leads your agent through adding another coding agent as a client of the factory: it reads that client's documentation, writes `construct.clients/<id>.json` and runs `construct-intake verify-client`, with no code. `detach` removes it with the other carriers. docs/cli.md now lists every field of a client description.
