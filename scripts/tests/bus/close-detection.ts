import type { DatabaseSync } from 'node:sqlite'
import type { DetectionScope, QueuedTask } from './bus-fake.js'
import { Rejection } from '../../core/stored-event.js'
import { cardClosed, probeClosingCardIds } from '../../nodes/close/close-executor.js'
import { inCloseScope } from '../../nodes/close/close-worker.js'
import { closeCandidates } from '../../supervisor/derive-queues.js'
import { answerCardBodyOf, decisionRequestsOnFakeStore, detectedOnFakeStore } from './bus-fake.js'
import { candidatesOnTheFake, QUEUES } from './merge-detection.js'

const CLOSINGS = { eventsOf: decisionRequestsOnFakeStore(Rejection).events }

function probeClosings(db: DatabaseSync): QueuedTask[] {
  return probeClosingCardIds(CLOSINGS, db).map((cardId) => {
    const cardBody = cardClosed(CLOSINGS, db, cardId) ? answerCardBodyOf(QUEUES.withTheCardBody(db, { pr: null, card_id: cardId, head: null })) : undefined
    return cardBody === undefined ? { queue: 'close', cardId } : { queue: 'close', cardId, cardBody }
  })
}

export function closeCandidatesOf(db: DatabaseSync, ts: string): ReturnType<typeof closeCandidates> {
  return closeCandidates(candidatesOnTheFake(db), ts)
}

export function detectClose(db: DatabaseSync, clock: () => Date, scope: DetectionScope = {}): void {
  const ts = clock().toISOString()
  detectedOnFakeStore(Rejection, 'close', db, ts, [...closeCandidatesOf(db, ts), ...probeClosings(db)].filter(task => inCloseScope(task, scope)))
}
