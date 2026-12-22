import type { DatabaseSync } from 'node:sqlite'
import type { DetectionScope, QueuedTask } from './bus-fake.js'
import { Rejection } from '../../core/stored-event.js'
import { cardClosed, probeClosingCardIds } from '../../nodes/close/close-executor.js'
import { inCloseScope } from '../../nodes/close/close-worker.js'
import { closeCandidates } from '../../supervisor/derive-queues.js'
import { answerCardBodyOf, decisionRequestsOnFakeStore, detectedOnFakeStore } from './bus-fake.js'
import { QUEUES, RULES } from './merge-detection.js'

const CLOSINGS = { eventsOf: decisionRequestsOnFakeStore(Rejection).events }

function probeClosings(db: DatabaseSync): QueuedTask[] {
  return probeClosingCardIds(CLOSINGS, db).map((cardId) => {
    const cardBody = cardClosed(CLOSINGS, db, cardId) ? answerCardBodyOf(QUEUES.withTheCardBody(db, { pr: null, card_id: cardId, head: null })) : undefined
    return cardBody === undefined ? { queue: 'close', cardId } : { queue: 'close', cardId, cardBody }
  })
}

export function detectClose(db: DatabaseSync, clock: () => Date, scope: DetectionScope = {}): void {
  const ts = clock().toISOString()
  detectedOnFakeStore(Rejection, 'close', db, ts, [...closeCandidates(db, ts, RULES), ...probeClosings(db)].filter(task => inCloseScope(task, scope)))
}
