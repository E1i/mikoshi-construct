import type { DatabaseSync } from 'node:sqlite'
import type { CloseBus } from '../../core/repositories/close-repository.js'
import type { CloseRepositories } from '../../nodes/close/close-executor.js'
import type { TaskCloseDeps } from '../../nodes/close/task-close.js'
import type { AbsorbedDenial, WitnessDenial } from '../../policy/witness-denial.js'
import type { DetectionScope, QueuedTask } from './bus-fake.js'
import { existsSync } from 'node:fs'
import { worktreeHome } from '../../../.claude/hooks/tab-window.mjs'
import { cardReadsOf } from '../../core/card/card-reads.js'
import { writtenBeforeHistoryEnds } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { headOf } from '../../core/pr/pr-readings.js'
import { answerCardReadsOf } from '../../core/repositories/answer-repository.js'
import { cardBodyReadsOf } from '../../core/repositories/card-body-repository.js'
import { closeBusFileOf, closeRepositoryOf } from '../../core/repositories/close-repository.js'
import { cardContract } from '../../intake/card-contract.js'
import { cardSessionOf } from '../../nodes/answer/answer-source.js'
import { inCloseScope } from '../../nodes/close/close-worker.js'
import { closeCandidates } from '../../supervisor/derive-queues.js'
import { answerCardBodyOf, closeBusOnFakeStore, detectedOnFakeStore, readOnlyPortOnFakeStore } from './bus-fake.js'
import { BUS_CONTRACT } from './merge-bench.js'
import { candidatesOnTheFake, QUEUES } from './merge-detection.js'
import { absorbedWitnessDenial, closeWitnessDenial } from './rules-on.js'

export const CLOSE_BUS = closeBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, readOnlyPortAt: readOnlyPortOnFakeStore(existsSync, BUS_CONTRACT.openReadOnly), worktreeHome, writtenBeforeHistoryEnds })

export function closeRepositoriesOnTheFake(bus: CloseBus, db: DatabaseSync): CloseRepositories {
  const reads = cardReadsOf(db, bus.cardJournal(db))
  return {
    closes: closeRepositoryOf(db, bus),
    cards: {
      contractOf: cardId => cardContract(cardBodyReadsOf(db), reads, cardId),
      sessionOf: cardId => cardSessionOf(answerCardReadsOf(db, bus), cardId),
      witnessDenial: (cardId, pr, head) => closeWitnessDenial(db, bus, cardId, pr, head),
    },
  }
}

export function taskCloseBusOnTheFake(bus: CloseBus, busPath: string): Pick<TaskCloseDeps, 'absorbedDenial' | 'bus' | 'busPath' | 'witnessDenial'> {
  return {
    busPath,
    bus: closeBusFileOf(bus, busPath),
    witnessDenial: (cardId, pr) => bus.readOnlyPortAt(busPath)<WitnessDenial | null>(null, db => closeWitnessDenial(db, bus, cardId, pr, headOf(db, pr))),
    absorbedDenial: (cardId, pr) => bus.readOnlyPortAt(busPath)<AbsorbedDenial | null>(null, db => absorbedWitnessDenial(db, bus, cardId, pr, headOf(db, pr))),
  }
}

function probeClosings(db: DatabaseSync): QueuedTask[] {
  const closes = closeRepositoryOf(db, CLOSE_BUS)
  return closes.probesToClose().map((cardId) => {
    const cardBody = closes.cardClosed(cardId) ? answerCardBodyOf(QUEUES.withTheCardBody(db, { pr: null, card_id: cardId, head: null })) : undefined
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
