---
"mikoshi-construct": patch
---

A pack of surviving mutations carries its edits in a file beside its test, so CI also judges a mutation that came from a review and that its generator never makes. A mutation whose text left its file is closed as gone, and a merged pack without such a file no longer keeps its mutations out of later packs.
