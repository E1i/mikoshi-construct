---
"mikoshi-construct": patch
---

The user-facing strings now live split under `src/ui/lore/`: the `Lore` shape, `LORE`, `PLAIN_LORE`, what both registers share and the forecast lines each in a file of their own, none over 800 lines, with `src/ui/lore/index.ts` the one entry. `src/ui/lore.ts` and `src/ui/expect-lore.ts` are gone, and the `lines:src/ui/lore.ts` row leaves the ratchet. No output changes.
