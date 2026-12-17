---
"mikoshi-construct": patch
---

The answer node takes the bus as a port: no file under `scripts/nodes/answer/` imports a bus-owned file. The composition root builds `ANSWER_BUS` and hands it over with the card transitions and the answer parts, and the readers of a card's session and tree take the bus as their first argument.
