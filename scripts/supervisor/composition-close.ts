import type { CardsSelected } from '../ci/card-automaton.js'
import type { QueueSource } from '../core/queue.js'
import type { QueueRules } from '../core/repositories/queue-repository.js'
import { candidateRepositoryOf } from '../core/repositories/queue-repository.js'
import { closeCandidates } from './derive-queues.js'

export { CLOSE_BUS } from '../core/bus-adapter.js'

export function closesDue(rules: QueueRules): Required<QueueSource>['enqueue'] {
  return (db, ts) => closeCandidates(candidateRepositoryOf(db, rules), ts)
}

export function closeCardsSelected(rules: QueueRules): CardsSelected {
  return (db, ts) => closesDue(rules)(db, ts).map(task => task.cardId)
}
