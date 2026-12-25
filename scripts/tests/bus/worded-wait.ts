import type { DatabaseSync } from 'node:sqlite'
import type { BusWaitAsk } from '../../core/bus-contract.js'
import type { WordedAsk } from '../../core/bus-questions.js'
import { windowQuestion } from '../../core/bus-questions.js'
import { openOwnerWait } from '../../core/db.js'

function askedOf(ask: BusWaitAsk | WordedAsk): BusWaitAsk {
  if (!('text' in ask))
    return ask
  const { text, ...named } = ask
  return { ...named, question: windowQuestion({ need: ask.need, text, card: ask.card ?? null, pr: ask.pr ?? null }) }
}

export function openOwnerWaitInWords(db: DatabaseSync, ts: string, actor: string, ask: BusWaitAsk | WordedAsk, closedWaits: readonly string[] | null = null): string {
  return openOwnerWait(db, ts, actor, askedOf(ask), closedWaits)
}
