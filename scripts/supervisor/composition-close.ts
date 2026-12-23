import type { CardsSelected } from '../ci/card-automaton.js'
import type { QueueSource } from '../core/queue.js'
import type { QueueRules } from './derive-queues.js'
import { closeCandidates } from './derive-queues.js'

export { CLOSE_BUS } from '../core/bus-adapter.js'

export function closesDue(rules: QueueRules): Required<QueueSource>['enqueue'] {
  return (db, ts) => closeCandidates(db, ts, rules)
}

export function closeCardsSelected(rules: QueueRules): CardsSelected {
  return (db, ts) => closeCandidates(db, ts, rules).map(task => task.cardId)
}
