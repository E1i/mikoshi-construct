import type { DatabaseSync } from 'node:sqlite'
import type { CardBusEvent } from '../../core/card/card-reads.js'
import type { AnswerJournal } from '../../core/card/recorded-answer.js'
import type { Answer } from '../../core/ports/question.js'
import { questionOfWait } from '../../core/card/recorded-answer.js'
import { ANSWER_SOURCE } from '../../core/decisions/inbox.js'
import { ANSWER_CONTRACT } from '../../core/ports/question.js'
import { sayToOwnerChannel } from '../../owner/channel.js'
import { answerLine } from '../../window/requests/asked-question.js'

function journalOf(db: DatabaseSync): AnswerJournal {
  return {
    events: ({ types = [], keys, ids }) => (db.prepare('SELECT * FROM events').all() as unknown as (CardBusEvent & { payload: string, dedupe_key: string })[])
      .filter(event => (types as readonly string[]).includes(event.type) && (keys?.includes(event.dedupe_key) ?? true) && (ids?.includes(event.id) ?? true))
      .map(event => ({ ...event, data: JSON.parse(event.payload) as Record<string, unknown> })),
  }
}

export function ownerChooses(db: DatabaseSync, channel: string, id: string, option: number, now: Date, comment: string | null = null): Record<string, unknown> {
  const question = questionOfWait(journalOf(db), id)
  if ('refused' in question)
    throw new Error(question.refused.join('; '))
  const answer: Answer = { contract: ANSWER_CONTRACT, question: question.id, option, by: 'owner', comment }
  sayToOwnerChannel(channel, answerLine(id, answer), now)
  return { kind: 'owner.answer', id, answer, from: ANSWER_SOURCE }
}
