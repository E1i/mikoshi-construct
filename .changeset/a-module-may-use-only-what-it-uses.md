---
'mikoshi-construct': patch
---

Factory: a module of the factory graph may use only the modules it uses. The table in `scripts/contract/factory/modules.ts` names them for each module, 236 permissions in place of 437, and the layers stay the outer bound. A new dependency between modules now adds a name to that table, and a permission no import uses fails the check with its module and its name.
