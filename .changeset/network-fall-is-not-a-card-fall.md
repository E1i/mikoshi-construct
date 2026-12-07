---
"mikoshi-construct": patch
---

A ladder stop caused by the network or the host is no longer a card's fall. When the session's report shows that a fetch or push could not reach GitHub, or that the host itself failed, the supervisor writes no `card.fell` for that stop, so it does not count towards cutting the card. Every other stop that is not `done` or `base moved` still records `ladder-not-done`.
