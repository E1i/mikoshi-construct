# Lanes and the dispatcher

What a lane is and who decides what goes into it. This document is a contract, not a mechanism: the
mechanism lives in `scripts/` (the factory side), and `src/` is not touched by it. The dispatcher
itself is a separate MORSE card, taken after the first autonomous night
(`parking/notes/morse-dispatcher.md` in the parking area). This document does not simulate dispatching
through metadata: no field below assigns, orders or schedules a card.

## A lane serializes cards that cannot work at the same time

A lane holds the cards that cannot safely work at the same time. What makes two cards unsafe together
is an overlap of their touches; nothing else puts two cards in one lane.

Today's mechanics, as facts:

- `moveIntoLane` in `src/commands/intake/move.ts` records a `card.moved` with the lane in the bus and moves
  no file.
- The bus holds the lane of a card, and `currentLane` in `scripts/core/bus-readings.ts` reads it from the
  latest `lane.assigned`.

## Writing and review are not lane types

A lane has no type. Writing and review are not kinds of lane. Review is a separate queue on the bus,
with a bounded throughput, and a card waiting for review does not occupy a lane for it.

## MORSE decides parallelism, assignment and order

MORSE decides how many lanes run in parallel, which card goes into which lane, and the order in which
cards are launched. It weighs two things: file conflicts between cards, and the load on the review
queue.

## The minimal lane.json

A lane is described by `lane.json` with exactly these fields, and no others:

```json
{ "purpose": "…", "touches": ["…"], "createdBy": "…", "createdAt": "…", "status": "…" }
```

There is no taxonomy by contour or by kind of work: a lane is not classified as cheap or ladder,
writing or review.
