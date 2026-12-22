---
"mikoshi-construct": patch
---

`intake` refuses a card whose `depends` names a card the bus does not hold, and the line names the card and the parent. The refusal covers `--draft`, `--admit` and a parent an amend adds; another card of the same draft and an archived card are still accepted, and intake with no bus keeps marking the field unclear. A card admitted earlier with such a parent now raises one `dependency_absent` board alarm on the next launch pass, with the amend that repairs it.
