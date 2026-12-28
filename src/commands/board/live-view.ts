import type { Lore } from '../../ui/lore/index.js'

export const LIVE_STATES = ['queued', 'running', 'changes', 'in_review', 'ready', 'stopped']
export const CARD_STAGES = ['planned', 'queue', 'in work', 'review', 'answer/changes', 'ready', 'merged', 'stopped', 'dropped'] as const

export type CardStage = typeof CARD_STAGES[number]

export const FLOW_STAGES: readonly (readonly CardStage[])[] = [['planned'], ['in work', 'answer/changes'], ['review'], ['ready']]
export const LIVE_STAGES: readonly CardStage[] = FLOW_STAGES.flat()

const RUNNING_STAGES: readonly CardStage[] = ['in work', 'answer/changes', 'review', 'ready']
const SETTLED_STAGES: readonly CardStage[] = ['merged', 'dropped']

export interface LiveViewCard {
  id: number
  state: string | null
  stage: CardStage
  body: boolean
  closed: boolean
}

export interface CardStanding {
  releases: ReadonlyMap<number, string>
  held: ReadonlyMap<number, string>
}

export function isLive(card: LiveViewCard): boolean {
  return card.body && !card.closed && LIVE_STAGES.includes(card.stage) && LIVE_STATES.includes(card.state ?? '')
}

export function isRunning(card: LiveViewCard): boolean {
  return isLive(card) && RUNNING_STAGES.includes(card.stage)
}

export type LaneMark = 'runs' | 'waits' | 'stopped'

export function laneMark(card: Pick<LiveViewCard, 'stage'>): LaneMark {
  if (card.stage === 'stopped')
    return 'stopped'
  return RUNNING_STAGES.includes(card.stage) ? 'runs' : 'waits'
}

export function isUnsettled(card: LiveViewCard): boolean {
  return !card.closed && !SETTLED_STAGES.includes(card.stage)
}

export function inLiveView(card: LiveViewCard, standing: CardStanding): boolean {
  return isLive(card) || (isUnsettled(card) && standing.releases.has(card.id))
}

export function flowColumn<T extends LiveViewCard>(cards: readonly T[], column: number): T[] {
  return cards.filter(card => isLive(card) && FLOW_STAGES[column]!.includes(card.stage))
}

export function heldLine(card: LiveViewCard, standing: CardStanding, lore: Lore): string | null {
  const held = standing.held.get(card.id)
  return held === undefined ? null : lore.boardCardHeld(held)
}
