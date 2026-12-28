---
"mikoshi-construct": minor
---

cli: no owner wait is answered by words any more. `owner:answer Q<N> <option> [comment]` is the one form: a wait stored without a question offers two options, one that closes it and hands it to the window with a board alarm and one that keeps it open, and neither allows, merges, widens or launches anything. A card moves by one exact action, `owner:answer '#<card>' launch|takeover|stop|drop [comment]`, where a drop needs its reason; a sentence, `stop: <reason>` among them, is refused with the list of actions. `owner:answer decide ['#<card>'] "<words>"` still records a decision and moves nothing. `bus:request owner.wait.close` takes `--answer <option>` from the window under a decisions shard and refuses words and `--from answer`: the kind of the question and its paths say who decides, and its text says nothing about that.
