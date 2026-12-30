---
"mikoshi-construct": minor
---

`construct client` keeps the client, provider and model of a checkout in `clients.json` of this machine and no longer in the repository, so two checkouts of one repository can run on different clients. It shows what is in force, where each value comes from and what is missing here, with the next step. `init` and `attach` take `--client <id>`. The `client` branch of `construct.json` is still read; `construct client --carry-over` copies it over once. `construct doctor` names the source of the client.
