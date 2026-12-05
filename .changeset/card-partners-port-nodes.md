---
'mikoshi-construct': patch
---

The nodes importers of the card partners pass the bus port bound at a node root instead of a bare database or bus path. `composition.ts` makes `cardTransitions()` carry the hold port (`busOf: cardBusOfTheBus`). It binds the card-body reader to a read-only bus (`cardBodiesAt`) and hands the nobody-holds port to the answer source. `answer-worker.ts` and `merge-worker.ts` pass `{ ...suppliedCards, busOf: cardBusOfTheBus }` to their executors. Those executors read the hold through `cardHoldOn`, `answersWithdrawnByAClosedHoldOn` and `queueAgainOn` on that port. `answer-source.ts` `ownerHoldOf` takes the port, `strandedAnswers` takes the nobody-holds port, and the answer, launch and review roots read card bodies through `cardBodiesAt`.
