---
"mikoshi-construct": patch
---

ports: two cards that each add rows to one file of `declarations/modules` or `declarations/may-use` no longer wait for each other at launch; the merge of main keeps the rows of both sides, and a field changed differently on both sides stays a conflict.
