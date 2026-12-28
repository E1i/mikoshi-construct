export interface Touching {
  touches: string[]
  body: string
}

export interface Claimant<P extends string = string> {
  cardId: number
  priority: P | null
}

export interface Holder<T extends Touching, P extends string = string> extends Claimant<P> {
  lane: string | null
  depends: number[]
  task: T | null
  ownerHeld: boolean
  waitsOn: ReadonlySet<number>
}

const UNCLEAR_LINE = /^unclear:[ \t]*(\S.*)$/m

export class HoldRule {
  constructor(private readonly order: readonly string[]) {}

  holdsAgainst<T extends Touching>(holder: Holder<T>, claimant: Claimant): boolean {
    return !this.yieldsTo(holder, claimant)
  }

  private rankOf(priority: string | null): number {
    const rank = priority === null ? -1 : this.order.indexOf(priority)
    return rank === -1 ? this.order.length : rank
  }

  private yieldsTo<T extends Touching>(holder: Holder<T>, claimant: Claimant): boolean {
    return holder.waitsOn.has(claimant.cardId) || (holder.ownerHeld && this.rankOf(claimant.priority) < this.rankOf(holder.priority))
  }
}

const NOTHING_AWAITED: ReadonlySet<number> = new Set()

export function holderOf<T extends Touching, P extends string>(card: Omit<Holder<T, P>, 'task' | 'ownerHeld' | 'waitsOn'>, task: T | null, ownerHeld: boolean, waitsOn: ReadonlySet<number> = NOTHING_AWAITED): Holder<T, P> {
  return { cardId: card.cardId, lane: card.lane, depends: card.depends, priority: card.priority, task, ownerHeld, waitsOn }
}

export function dependsReach(cardId: number, cards: ReadonlyMap<number, { depends: readonly number[] }>): Set<number> {
  const reached = new Set<number>()
  const pending = [...(cards.get(cardId)?.depends ?? [])]
  while (pending.length > 0) {
    const next = pending.pop()!
    if (reached.has(next))
      continue
    reached.add(next)
    pending.push(...(cards.get(next)?.depends ?? []))
  }
  return reached
}

export function observedDiff(payload: Record<string, unknown>): string[] | null {
  const diff = Array.isArray(payload.paths) ? payload.paths.filter((each): each is string => typeof each === 'string') : []
  return diff.length === 0 || payload.pathsTruncated === true ? null : diff
}

function withDiff<T extends Touching>(task: T | null, diff: string[] | null): T | null {
  return task === null || diff === null ? task : { ...task, touches: diff }
}

export interface PullRequestHold<T extends Touching> {
  task: T | null
  holdsLane: boolean
}

export function pullRequestHold<T extends Touching>(task: T | null, openPr: boolean, diff: string[] | null, sessionless: boolean): PullRequestHold<T> {
  const diffOnly = openPr && diff !== null
  return { task: diffOnly ? withDiff(task, diff) : task, holdsLane: !diffOnly || !sessionless }
}

export function unclearField(task: Touching | null): string | null {
  return task === null ? null : UNCLEAR_LINE.exec(task.body)?.[1]?.trim() ?? null
}

export interface ChainCard {
  cardId: number
  depends: readonly number[]
  lane: string
  planned?: boolean
  started?: boolean
  held?: boolean
}

export const outsideThePlan = (card: Omit<ChainCard, 'lane'>): boolean => card.planned !== true && card.started !== true

export const mayPrecede = (other: Omit<ChainCard, 'lane'>, card: Omit<ChainCard, 'lane'>): boolean => other.held !== true && !(card.planned === true && outsideThePlan(other))

export function releaseAfter<C extends ChainCard>(card: C, after: readonly number[], live: readonly C[], chained: (other: C) => boolean, precedes: (first: C, then: C) => boolean): number[] | null {
  const byId = new Map(live.map(other => [other.cardId, other]))
  const kept = after.filter((parent) => {
    const other = byId.get(parent)
    return (other === undefined || mayPrecede(other, card)) && (card.depends.includes(parent) || (other !== undefined && chained(other) && !precedes(card, other)))
  })
  const missing = live.filter(other => other.cardId !== card.cardId && other.lane === card.lane && !after.includes(other.cardId) && mayPrecede(other, card) && chained(other) && precedes(other, card)).map(other => other.cardId)
  return kept.length === after.length && missing.length === 0 ? null : [...kept, ...missing]
}
