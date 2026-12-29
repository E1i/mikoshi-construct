---
"mikoshi-construct": patch
---

The prompts of a probe launch, a review and the ladder no longer write the path of a role text themselves: they ask the client adapter with `roleText`, and a client that refuses one stops the start with its reason. Claude and Codex both name the same files of the repository, so the prompts keep their text.
