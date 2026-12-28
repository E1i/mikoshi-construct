import type { BusCard, BusFacts } from './bus.js'
import type { LaneMark } from './live-view.js'
import { PRIORITIES } from '../../card/parking.js'
import { isUnsettled, laneMark } from './live-view.js'

const DEPENDS_PART = /· depends ([^·]*)/
const CARD_NUMBER = /#(\d+)/g
const OVERLAP_REASON = /^overlap with (open PR|the session of) #(\d+) on (\S+)$/
const OPEN_PR = 'open PR'
const LAUNCH_QUEUE = 'launch'

export interface WaitedLane {
  lane: string
  cards: number[]
}

export type LaneWait
  = | { kind: 'card', card: number, file: string }
    | { kind: 'pr', pr: number, file: string }
    | { kind: 'cards', singles: number[], lanes: WaitedLane[] }
    | { kind: 'every', cards: number[] }
    | { kind: 'reason', reason: string }
    | { kind: 'behind', card: number }
    | { kind: 'unknown' }

export interface LaneRow {
  card: BusCard
  mark: LaneMark
  wait: LaneWait | null
}

export interface LaneChain {
  lane: string
  rows: LaneRow[]
  running: number
  stopped: number
  wait: LaneWait | null
}

export type LaneTail = Pick<LaneChain, 'lane' | 'rows'>

export interface LaneTree {
  releases: { title: string, left: number }[]
  left: number
  slots: { used: number, total: number | null } | null
  chains: LaneChain[]
  free: string[]
  tails: LaneTail[]
}

export interface LaneCardReads {
  priorityOf: (card: number) => string | null
  cardOfPr: (pr: number) => number | null
}

type LanedCard = BusCard & { lane: string }
type LaneFacts = Pick<BusFacts, 'cards' | 'goal' | 'slots' | 'laneHeads' | 'laneAfter' | 'startHolds'>

function priorityRank(priority: string | null): number {
  const rank = PRIORITIES.findIndex(each => each === priority)
  return rank === -1 ? PRIORITIES.length : rank
}

export function dependsOf(card: Pick<BusCard, 'line'>): number[] {
  const named = DEPENDS_PART.exec(card.line ?? '')?.[1] ?? ''
  return [...named.matchAll(CARD_NUMBER)].map(match => Number(match[1]))
}

function precedentsFirst<Key, Item>(sorted: readonly Item[], keyOf: (item: Item) => Key, precedentsOf: (item: Item) => readonly Key[]): Item[] {
  const byKey = new Map(sorted.map(item => [keyOf(item), item] as const))
  const seen = new Set<Key>()
  const placed: Item[] = []
  const place = (item: Item): void => {
    if (seen.has(keyOf(item)))
      return
    seen.add(keyOf(item))
    for (const key of precedentsOf(item)) {
      const precedent = byKey.get(key)
      if (precedent !== undefined)
        place(precedent)
    }
    placed.push(item)
  }
  sorted.forEach(place)
  return placed
}

class LaneReading {
  private readonly laned: LanedCard[]
  private readonly open: ReadonlyMap<number, BusCard>
  private readonly after: ReadonlyMap<number, readonly number[]>
  private readonly held: ReadonlyMap<number, string>
  private readonly own: ReadonlyMap<number, string>

  constructor(facts: LaneFacts, private readonly reads: LaneCardReads) {
    const open = facts.cards.filter(isUnsettled)
    this.open = new Map(open.map(card => [card.id, card] as const))
    this.laned = open.filter((card): card is LanedCard => card.lane !== null)
    this.after = new Map((facts.laneAfter ?? []).map(turn => [turn.card, turn.after] as const))
    this.held = new Map((facts.laneHeads ?? []).map(head => [head.card, head.reason] as const))
    this.own = new Map((facts.startHolds ?? []).map(hold => [hold.card, hold.reason] as const))
  }

  get size(): number {
    return this.laned.length
  }

  split(released: ReadonlySet<number> | null): Pick<LaneTree, 'chains' | 'free' | 'tails'> {
    const chains = this.chains()
    if (released === null)
      return { chains, free: [], tails: [] }
    const inView = ({ card, mark }: LaneRow): boolean => mark === 'runs' || released.has(card.id)
    const lanes = chains.map(({ lane, rows }) => ({ lane, shown: rows.filter(inView), old: rows.filter(row => !inView(row)) }))
    return {
      chains: lanes.filter(({ shown }) => shown.length > 0).map(({ lane, shown }) => this.chainOfRows(lane, shown)),
      free: lanes.filter(({ shown }) => shown.length === 0).map(({ lane }) => lane),
      tails: lanes.filter(({ old }) => old.length > 0).map(({ lane, old }) => ({ lane, rows: old })),
    }
  }

  private chains(): LaneChain[] {
    const lanes = new Map<string, LanedCard[]>()
    for (const card of this.laned)
      lanes.set(card.lane, [...lanes.get(card.lane) ?? [], card])
    const chains = [...lanes].map(([lane, cards]) => this.chainOf(lane, cards))
    const sorted = chains.sort((a, b) => Number(b.running > 0) - Number(a.running > 0) || a.lane.localeCompare(b.lane, undefined, { numeric: true }))
    return precedentsFirst(sorted, chain => chain.lane, chain => this.lanesBefore(chain))
  }

  private lanesBefore(chain: LaneChain): string[] {
    return chain.running > 0 ? [] : this.openDepends(this.headOf(chain.rows).card).flatMap(id => this.open.get(id)?.lane ?? [])
  }

  private chainOf(lane: string, cards: LanedCard[]): LaneChain {
    const rank = (card: BusCard): number => priorityRank(this.reads.priorityOf(card.id))
    const sorted = cards.sort((a, b) => Number(laneMark(b) === 'runs') - Number(laneMark(a) === 'runs') || rank(a) - rank(b) || a.id - b.id)
    const ordered = precedentsFirst(sorted, card => card.id, card => this.precedentsOf(card))
    const rows = ordered.map((card, at): LaneRow => {
      const mark = laneMark(card)
      return { card, mark, wait: mark === 'waits' ? this.waitOf(card, ordered[at - 1]) : null }
    })
    return this.chainOfRows(lane, rows)
  }

  private chainOfRows(lane: string, rows: LaneRow[]): LaneChain {
    const countOf = (mark: LaneMark): number => rows.filter(row => row.mark === mark).length
    return { lane, rows, running: countOf('runs'), stopped: countOf('stopped'), wait: this.headOf(rows).wait }
  }

  private headOf(rows: readonly LaneRow[]): LaneRow {
    return rows.find(row => this.held.has(row.card.id)) ?? rows.find(row => row.mark === 'waits') ?? rows[0]!
  }

  private openDepends(card: BusCard): number[] {
    return dependsOf(card).filter(id => id !== card.id && this.open.has(id))
  }

  private openAfter(card: BusCard): number[] {
    return (this.after.get(card.id) ?? []).filter(id => id !== card.id && this.open.has(id))
  }

  private precedentsOf(card: BusCard): number[] {
    return [...this.openDepends(card), ...this.openAfter(card)]
  }

  private waitOf(card: BusCard, previous: BusCard | undefined): LaneWait {
    const reason = this.own.get(card.id) ?? this.held.get(card.id)
    const overlap = reason === undefined ? null : this.overlapIn(reason)
    if (overlap !== null)
      return overlap
    const depends = this.openDepends(card)
    if (depends.length > 0)
      return this.waitOnCards(card, depends)
    if (reason !== undefined)
      return { kind: 'reason', reason }
    const after = this.openAfter(card)
    if (after.length > 0)
      return this.waitOnCards(card, after)
    return previous === undefined ? { kind: 'unknown' } : { kind: 'behind', card: previous.id }
  }

  private overlapIn(reason: string): LaneWait | null {
    const named = OVERLAP_REASON.exec(reason)
    if (named === null)
      return null
    const [holder, number, file] = [named[1]!, Number(named[2]), named[3]!]
    const card = holder === OPEN_PR ? this.reads.cardOfPr(number) : number
    return card === null ? { kind: 'pr', pr: number, file } : { kind: 'card', card, file }
  }

  private waitOnCards(card: BusCard, ids: readonly number[]): LaneWait {
    const cards = [...new Set(ids)]
    const others = this.laned.filter(each => each.id !== card.id)
    if (others.length > 1 && others.every(each => cards.includes(each.id)))
      return { kind: 'every', cards }
    const byLane = new Map<string | null, number[]>()
    for (const id of cards) {
      const lane = this.open.get(id)?.lane ?? null
      byLane.set(lane, [...byLane.get(lane) ?? [], id])
    }
    const lanes = [...byLane].flatMap(([lane, members]) => lane !== null && members.length > 1 ? [{ lane, cards: members }] : [])
    const grouped = new Set(lanes.flatMap(each => each.cards))
    return { kind: 'cards', singles: cards.filter(id => !grouped.has(id)), lanes }
  }
}

export function laneTree(facts: LaneFacts, reads: LaneCardReads): LaneTree {
  const reading = new LaneReading(facts, reads)
  const plans = facts.goal?.plans ?? []
  const released = plans.length === 0 ? null : new Set(plans.flatMap(plan => plan.cards.map(({ card }) => card)))
  const launch = facts.slots.find(slot => slot.queue === LAUNCH_QUEUE)
  return {
    releases: plans.map(plan => ({ title: plan.title, left: plan.remainder })),
    left: reading.size,
    slots: launch === undefined ? null : { used: launch.used, total: launch.total },
    ...reading.split(released),
  }
}
