import { CARD_WAITING, WITNESS_DOWNGRADE } from '../../scripts/core/events/events.js'

export const DOWNGRADE_WAIT_PREFIX = 'W'

const DOWNGRADE_WAIT = /^W(\d+)(?:\.(\d+))?$/

interface WaitingQuery {
  types: string[]
  ids: number[]
  legacy: 'either'
}

type WaitingReads = (query: WaitingQuery) => readonly { data: Record<string, unknown> | null }[]

export interface DowngradeAsked {
  actions: readonly string[]
  question: unknown
}

export function isDowngradeWait(id: string): boolean {
  return DOWNGRADE_WAIT.test(id)
}

export function downgradeAskedOn(events: WaitingReads, id: string): DowngradeAsked | null {
  const named = DOWNGRADE_WAIT.exec(id)
  if (named === null)
    return null
  const [waiting] = events({ types: [CARD_WAITING], ids: [Number(named[1])], legacy: 'either' })
  if (waiting?.data?.reason !== WITNESS_DOWNGRADE)
    return null
  const { actions, questions } = waiting.data
  const listed = Array.isArray(actions) ? actions.filter((action): action is string => typeof action === 'string') : []
  if (!Array.isArray(questions))
    return { actions: listed, question: null }
  const at = Number(named[2] ?? 1) - 1
  return { actions: listed.slice(at, at + 1), question: questions[at] ?? null }
}
