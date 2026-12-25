import type { DatabaseSync } from 'node:sqlite'
import type { Answer } from '../../core/question.js'
import { OWNER_WAIT_OPENED } from '../../core/events.js'
import { ANSWER_SOURCE } from '../../core/inbox.js'
import { ANSWER_CONTRACT } from '../../core/question.js'
import { sayToOwnerChannel } from '../../owner/channel.js'
import { answerLine } from '../../window/requests/asked-question.js'

export function ownerChooses(db: DatabaseSync, channel: string, id: string, option: number, now: Date, comment: string | null = null): Record<string, unknown> {
  const opened = db.prepare('SELECT json_extract(payload, \'$.question.id\') AS question FROM events WHERE dedupe_key = ?').get(`${OWNER_WAIT_OPENED}:${id}`) as { question: string }
  const answer: Answer = { contract: ANSWER_CONTRACT, question: opened.question, option, by: 'owner', comment }
  sayToOwnerChannel(channel, answerLine(id, answer), now)
  return { kind: 'owner.answer', id, answer, from: ANSWER_SOURCE }
}
