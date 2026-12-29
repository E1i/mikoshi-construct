---
"mikoshi-construct": patch
---

A merged pack of surviving mutations closes the mutations it killed: CI judges each pack test on its own mutation, and the bus reads that verdict after the merge. A mutation that a merged pack left open raises an alarm and is not packed again by itself.
