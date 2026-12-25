import type { DatabaseSync } from 'node:sqlite'
import type { WindowRequestBus } from '../../window/requests/context.js'
import { ownerAnswerRepositoryOf } from '../../core/repositories/owner-answer-repository.js'
import { runOwnerAnswer as answerOverABus } from '../../owner/answer-process.js'
import { optionSaid, requestFromWindow } from '../../window/window-requests.js'
import { cardBusOnTheFake } from '../bus/merge-bench.js'
import { requestRepositoryOn } from '../bus/window-requests-on.js'

export function runOwnerAnswer(args: readonly string[], db: DatabaseSync, channel: string, now: Date, out: (line: string) => void, bus: WindowRequestBus): number {
  const requests = requestRepositoryOn(db, bus)
  return answerOverABus(args, {
    answers: ownerAnswerRepositoryOf(db, { cardBusOf: cardBusOnTheFake, prs: { mergedAt: () => [] } }),
    toWindow: (ts, session, request) => requestFromWindow(requests, ts, session, request),
    optionSaid: (id, option, comment) => optionSaid(requests, id, option, comment),
  }, channel, now, out)
}
