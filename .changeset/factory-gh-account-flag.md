---
"mikoshi-construct": minor
---

`construct-factory --gh-account <login>` chooses the GitHub account the `gh` calls of the factory and the sessions it starts run under (resumed card sessions and `git` pushes still follow the active one), in any repository including the factory's own checkout, whichever account is active; `--gh-account none` clears the choice. The choice is kept in the keep-alive agent, and reinstalling the owner's agent with `pnpm bus:agent --apply` keeps it. Without the flag the factory uses the active `gh` account: it no longer picks one by itself from the access to `origin`. An account an earlier version recorded by itself stays until `--gh-account none` clears it. When `gh` holds no token of the chosen account, the call fails with a line that names it, and a write GitHub answers with 404 names the account it ran under and the flag.
