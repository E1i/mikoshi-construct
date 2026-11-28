---
'mikoshi-construct': patch
---

The owner's word comes only from the owner. `owner:say`, `owner:answer` and `decisions:add` refuse to run from a window, card or other agent session, because such a session carries no owner identity. They exit 1 and write nothing to the owner channel or the bus, even when the session is relaying the owner's chat words. Before this change, `decisions:add` from a window session filed a window request. Now only the owner's own invocation, in the owner's own shell, records a decision. `construct say` / `miko say` refuses a window or card session the same way and exits 1; the session mark names live in one light module that the owner channel and the session port both read.
