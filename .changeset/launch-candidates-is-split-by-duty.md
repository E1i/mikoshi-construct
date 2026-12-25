---
'mikoshi-construct': patch
---

Factory: the list of cards the launch node may start is split by duty. What the life of a card is and what holds it each have a file of their own, `scripts/nodes/launch/card-lives.ts` and `scripts/nodes/launch/launch-holds.ts`, beside `scripts/nodes/launch/launch-candidates.ts`, which keeps the list itself. Nothing changes in which card starts, in what order, or in the holds and their reasons.
