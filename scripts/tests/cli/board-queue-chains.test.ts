import type { BoardBus, BusFacts } from '../../../src/commands/board/bus.js'
import type { LaneCardReads, LaneTree } from '../../../src/commands/board/lane-chains.js'
import type { CardNaming } from '../../cli/board-page/queue-tree.js'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { boardFacts } from '../../../src/commands/board/bus.js'
import { laneTree } from '../../../src/commands/board/lane-chains.js'
import { laneMark } from '../../../src/commands/board/live-view.js'
import { queueTreeHtml } from '../../cli/board-page/queue-tree.js'
import { LANE_ASSIGNED, LANE_HELD } from '../../core/events/events.js'

const NOW = new Date('2026-12-16T10:00:00.000Z')
const SHARED_FILE = 'scripts/supervisor/composition.ts'
const [MERGE, REVIEW, REST, STORE, STORE_TAIL] = [2787, 2783, 2789, 2798, 2799]
const MERGE_PR = 2449
const NO_READS: LaneCardReads = { priorityOf: () => null, cardOfPr: () => null }

interface LaidCard { id: number, state: string, lane: string, depends?: number[], after?: number[] }
interface HeldHead { lane: string, card: number | null, reason: string | null }
interface LaidBus { cards: LaidCard[], held?: HeldHead[], launchSlots?: number }

function eventRow(id: number, type: string, card: number | null, payload: Record<string, unknown>): ReturnType<BoardBus['events']>[number] {
  return { id, ts: NOW.toISOString(), type, card_id: card, pr: null, head: null, dedupe_key: `${type}:${id}`, payload: JSON.stringify(payload), actor: 'policy', legacy: false, data: payload }
}

class LaneBus {
  readonly askedForLanes: (readonly string[])[] = []
  private readonly rows: ReturnType<BoardBus['events']>

  constructor(private readonly laid: LaidBus) {
    const laneEvents = [
      ...laid.cards.map(card => [LANE_ASSIGNED, card.id, { lane: card.lane, reason: 'chain', after: card.after ?? [], lanes: 3 }] as const),
      ...(laid.held ?? []).map(head => [LANE_HELD, head.card, { ...head, hold: 'open-pr' }] as const),
    ]
    this.rows = laneEvents.map(([type, card, payload], at) => eventRow(at + 1, type, card, payload))
  }

  facts(): BusFacts {
    const { cards, launchSlots } = this.laid
    const lineOf = ({ id, depends }: LaidCard): string => `#${id} slug-${id} [implement/construct/S/cheap/auto] · depends ${depends === undefined ? '—' : depends.map(each => `#${each}`).join(', ')} · blocks —`
    const reads: Partial<BoardBus> = {
      eitherJournal: 'either' as BoardBus['eitherJournal'],
      inOrderMark: 'snapshot',
      events: (_db, query) => {
        const types: readonly string[] = query?.types ?? []
        if (types.includes(LANE_ASSIGNED) || types.includes(LANE_HELD))
          this.askedForLanes.push(types)
        return this.rows.filter(row => types.includes(row.type))
      },
      latest: () => null,
      lastReducedCards: (_db, read) => ({ rows: read(), behind: null }),
      lastReducedOwnerWaits: () => ({ rows: [], behind: null }),
      cardsWithTheirLines: () => cards.map(card => ({ id: card.id, state: card.state, pr: null, line: lineOf(card), body: true, event_id: 0 })),
      currentLane: (_db, id) => cards.find(card => card.id === id)?.lane ?? null,
      windowRoles: () => [],
      lastObjectFieldPerCard: () => new Map(),
      lastSlotsPerQueue: () => launchSlots === undefined ? [] : [{ queue: 'launch', slots: launchSlots }] as ReturnType<BoardBus['lastSlotsPerQueue']>,
      tasksInStates: () => [],
      busPanelRow: () => ({ last: null, half_hour: '[]', through: null, ticks: '[]', recent: '[]', workers: '[]', alarm: null }),
    }
    const db = new DatabaseSync(':memory:')
    try {
      return boardFacts(reads as BoardBus, db, NOW)
    }
    finally {
      db.close()
    }
  }
}

function twoLanes(): LaneBus {
  return new LaneBus({
    launchSlots: 3,
    cards: [
      { id: REVIEW, state: 'queued', lane: 'lane-1', after: [MERGE] },
      { id: MERGE, state: 'in_review', lane: 'lane-1' },
      { id: REST, state: 'queued', lane: 'lane-1', depends: [REVIEW, MERGE] },
      { id: STORE_TAIL, state: 'queued', lane: 'lane-3', depends: [STORE] },
      { id: STORE, state: 'queued', lane: 'lane-3', depends: [REST] },
    ],
    held: [{ lane: 'lane-1', card: REVIEW, reason: `overlap with the session of #${MERGE} on ${SHARED_FILE}` }],
  })
}

function htmlOf(tree: LaneTree, openerOf: CardNaming['openerOf'] = () => ''): string {
  return queueTreeHtml(tree, { slugOf: card => `slug-${card.id}`, openerOf })
}

function laneHtml(html: string, lane: string): string {
  return html.split('<li data-lane="').find(part => part.startsWith(`${lane}"`))!
}

function words(html: string): string {
  return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
}

function treeOf(laid: LaidBus, reads: LaneCardReads = NO_READS): LaneTree {
  return laneTree(new LaneBus(laid).facts(), reads)
}

describe('the QUEUE tree', () => {
  it('shows two lanes in launch order with the card and the file each waiting card waits for, both open', () => {
    const tree = laneTree(twoLanes().facts(), NO_READS)
    expect(tree.chains.map(chain => [chain.lane, chain.rows.map(row => row.card.id)])).toEqual([['lane-1', [MERGE, REVIEW, REST]], ['lane-3', [STORE, STORE_TAIL]]])

    const html = htmlOf(tree)
    const [first, third] = [laneHtml(html, 'lane-1'), laneHtml(html, 'lane-3')]
    expect(first).toContain('data-tree="lane:lane-1" open>')
    expect(words(first.slice(first.indexOf('<summary>')))).toBe(`lane-1 · 3 ▶ running 1 ● #${MERGE} slug-${MERGE} review ○ #${REVIEW} slug-${REVIEW} waits #${MERGE} · composition.ts ○ #${REST} slug-${REST} waits lane-1 ×2`)
    expect(first).toContain(`title="waits #${MERGE} · ${SHARED_FILE}"`)
    expect(first).toContain(`title="waits #${REVIEW}, #${MERGE}"`)
    expect(third).toContain('data-tree="lane:lane-3" open><summary>')
    expect(words(third.slice(third.indexOf('<summary>'), third.indexOf('</summary>')))).toBe(`lane-3 · 2 waits #${REST}`)
    expect(words(html)).toMatch(/^5 left slots 0\/3 lane-1/)
  })

  it('an open release splits the lanes into its cards, the free lanes and the tails, and no order or reason moves', () => {
    const facts = twoLanes().facts()
    const releaseOf = (...cards: number[]): BusFacts['goal'] => ({ backlog: 0, plans: [{ title: 'the release', remainder: cards.length, cards: cards.map(card => ({ card, mark: 'queued' })) }] }) as unknown as BusFacts['goal']
    const idsOf = (lanes: readonly Pick<LaneTree['chains'][number], 'lane' | 'rows'>[]): [string, number[]][] => lanes.map(({ lane, rows }) => [lane, rows.map(row => row.card.id)])
    const whole = laneTree(facts, NO_READS)
    const rowsOf = (tree: LaneTree): LaneTree['chains'][number]['rows'] => [...tree.chains, ...tree.tails].flatMap(({ rows }) => rows)

    const first = laneTree({ ...facts, goal: releaseOf(REST) }, NO_READS)
    expect([idsOf(first.chains), first.free, idsOf(first.tails)]).toEqual([[['lane-1', [MERGE, REST]]], ['lane-3'], [['lane-1', [REVIEW]], ['lane-3', [STORE, STORE_TAIL]]]])
    expect(words(htmlOf(first))).toContain(`free: lane-3 old tails, not in a release · 3 lane-1 ○ #${REVIEW}`)

    const second = laneTree({ ...facts, goal: releaseOf(STORE_TAIL) }, NO_READS)
    expect([idsOf(second.chains), second.free]).toEqual([[['lane-1', [MERGE]], ['lane-3', [STORE_TAIL]]], []])
    expect(second.chains[1]!.wait).toEqual({ kind: 'cards', singles: [STORE], lanes: [] })
    for (const tree of [first, second])
      expect(new Map(rowsOf(tree).map(row => [row.card.id, row]))).toEqual(new Map(rowsOf(whole).map(row => [row.card.id, row])))
  })

  it('the counts of a lane are the counts of the cards it shows', () => {
    const facts = new LaneBus({ cards: [{ id: 1, state: 'stopped', lane: 'lane-1' }, { id: 2, state: 'queued', lane: 'lane-1' }] }).facts()
    const goal = { backlog: 0, plans: [{ title: 'the release', remainder: 1, cards: [{ card: 2, mark: 'queued' }] }] } as unknown as BusFacts['goal']
    const [lane] = laneTree({ ...facts, goal }, NO_READS).chains
    expect([lane!.rows.length, lane!.stopped, lane!.wait]).toEqual([1, 0, { kind: 'behind', card: 1 }])
  })

  it('reads both lane events with the one event query the board already makes', () => {
    const bus = twoLanes()
    bus.facts()
    expect(bus.askedForLanes).toHaveLength(1)
    expect(bus.askedForLanes[0]).toEqual(expect.arrayContaining([LANE_ASSIGNED, LANE_HELD]))
  })

  it('names the card of an open PR that holds the file, and the PR itself when no card is known for it', () => {
    const laid: LaidBus = { cards: [{ id: 1, state: 'queued', lane: 'lane-1' }], held: [{ lane: 'lane-1', card: 1, reason: `overlap with open PR #${MERGE_PR} on ${SHARED_FILE}` }] }
    expect(treeOf(laid, { ...NO_READS, cardOfPr: pr => pr === MERGE_PR ? MERGE : null }).chains[0]!.wait).toEqual({ kind: 'card', card: MERGE, file: SHARED_FILE })
    const unknown = treeOf(laid)
    expect(unknown.chains[0]!.wait).toEqual({ kind: 'pr', pr: MERGE_PR, file: SHARED_FILE })
    expect(words(htmlOf(unknown))).toContain(`waits PR #${MERGE_PR} · composition.ts`)
  })

  it('a card that depends on every other card of the queue waits for all of them, and its lane comes last', () => {
    const tree = treeOf({ cards: [{ id: 9, state: 'queued', lane: 'lane-1', depends: [1, 2, 3] }, { id: 1, state: 'queued', lane: 'lane-2' }, { id: 2, state: 'queued', lane: 'lane-3' }, { id: 3, state: 'queued', lane: 'lane-3' }] })
    expect(tree.chains.map(chain => chain.lane)).toEqual(['lane-2', 'lane-3', 'lane-1'])
    expect(words(laneHtml(htmlOf(tree), 'lane-1'))).toContain('lane-1 · #9 slug-9 waits all 3')
  })

  it('a running lane stands first whatever its name', () => {
    const tree = treeOf({ cards: [{ id: 1, state: 'queued', lane: 'lane-1' }, { id: 2, state: 'running', lane: 'lane-2' }] })
    expect(tree.chains.map(chain => [chain.lane, chain.running])).toEqual([['lane-2', 1], ['lane-1', 0]])
  })

  it('a running lane stays above a folded lane its own waiting card depends on', () => {
    const tree = treeOf({ cards: [{ id: 1, state: 'running', lane: 'lane-1' }, { id: 2, state: 'queued', lane: 'lane-1', depends: [3] }, { id: 3, state: 'queued', lane: 'lane-2' }] })
    expect(tree.chains.map(chain => [chain.lane, chain.running])).toEqual([['lane-1', 1], ['lane-2', 0]])
  })

  it('lanes nothing else orders stand by their number, so lane-2 comes before lane-10', () => {
    const tree = treeOf({ cards: [{ id: 1, state: 'queued', lane: 'lane-10' }, { id: 2, state: 'queued', lane: 'lane-2' }] })
    expect(tree.chains.map(chain => chain.lane)).toEqual(['lane-2', 'lane-10'])
  })

  it('an open depends is named before a recorded hold that names no file', () => {
    const tree = treeOf({ cards: [{ id: 1, state: 'queued', lane: 'lane-1', depends: [2] }, { id: 2, state: 'queued', lane: 'lane-2' }], held: [{ lane: 'lane-1', card: 1, reason: 'its dependency #2 is not merged yet' }] })
    expect(tree.chains.find(chain => chain.lane === 'lane-1')!.wait).toEqual({ kind: 'cards', singles: [2], lanes: [] })
  })

  it.each([
    ['planned', 'waits'],
    ['queue', 'waits'],
    ['in work', 'runs'],
    ['review', 'runs'],
    ['answer/changes', 'runs'],
    ['ready', 'runs'],
    ['stopped', 'stopped'],
  ] as const)('a card at %s is marked %s', (stage, mark) => {
    expect(laneMark({ stage })).toBe(mark)
  })

  it('a wait that mixes cards names the lane with its count and the single card beside it', () => {
    const tree = treeOf({ cards: [{ id: 1, state: 'queued', lane: 'lane-1' }, { id: 2, state: 'queued', lane: 'lane-1' }, { id: 3, state: 'queued', lane: 'lane-2' }, { id: 4, state: 'queued', lane: 'lane-3', depends: [1, 2, 3] }, { id: 5, state: 'queued', lane: 'lane-4' }] })
    expect(words(laneHtml(htmlOf(tree), 'lane-3'))).toContain('waits lane-1 ×2, #3')
  })

  it('a settled dependency is no reason, and priority then the card number order cards nothing else orders', () => {
    const priorities = new Map([[3, 'p0'], [2, 'p1']])
    const tree = treeOf({ cards: [{ id: 1, state: 'queued', lane: 'lane-1' }, { id: 2, state: 'queued', lane: 'lane-1', depends: [8] }, { id: 3, state: 'queued', lane: 'lane-1' }, { id: 8, state: 'merged', lane: 'lane-1' }] }, { ...NO_READS, priorityOf: card => priorities.get(card) ?? null })
    expect(tree.chains[0]!.rows.map(row => [row.card.id, row.wait])).toEqual([[3, { kind: 'unknown' }], [2, { kind: 'behind', card: 3 }], [1, { kind: 'behind', card: 2 }]])
    expect(words(htmlOf(tree))).toContain('#3 slug-3 no blocker recorded ○ #2 slug-2 next after #3')
  })

  it('lane.assigned after is the reason of a card with no depends and no hold, and a depends loop still shows each card once', () => {
    const chained = treeOf({ cards: [{ id: 1, state: 'queued', lane: 'lane-1', after: [2] }, { id: 2, state: 'queued', lane: 'lane-1' }] })
    expect(chained.chains[0]!.rows.map(row => [row.card.id, row.wait])).toEqual([[2, { kind: 'unknown' }], [1, { kind: 'cards', singles: [2], lanes: [] }]])
    const loop = treeOf({ cards: [{ id: 1, state: 'queued', lane: 'lane-1', depends: [2] }, { id: 2, state: 'queued', lane: 'lane-1', depends: [1] }] })
    expect(loop.chains[0]!.rows.map(row => row.card.id).sort()).toEqual([1, 2])
  })

  it('a hold that names no file prints its own reason, escaped, and stands for its folded lane', () => {
    const tree = treeOf({ cards: [{ id: 1, state: 'queued', lane: 'lane-1' }, { id: 2, state: 'queued', lane: 'lane-1' }], held: [{ lane: 'lane-1', card: 2, reason: 'every <slot> is taken' }] })
    expect(tree.chains[0]!.wait).toEqual({ kind: 'reason', reason: 'every <slot> is taken' })
    expect(htmlOf(tree)).toContain('title="every &lt;slot&gt; is taken">every &lt;slot&gt; is taken</span>')
  })

  it('a stopped card is marked, and its folded lane says so beside the reason of the next card', () => {
    const tree = treeOf({ cards: [{ id: 1, state: 'stopped', lane: 'lane-1' }, { id: 2, state: 'queued', lane: 'lane-1', depends: [1] }] })
    const html = htmlOf(tree)
    expect(html).toContain('data-tree="lane:lane-1" open><summary>')
    expect(words(html)).toContain('lane-1 · 2 ✕ stopped 1 waits #1 ✕ #1 slug-1 stopped ○ #2 slug-2 waits #1')
  })

  it('the line over the lanes names each open release with what is left of it, and an empty queue says so', () => {
    const facts = new LaneBus({ cards: [] }).facts()
    expect(words(htmlOf(laneTree(facts, NO_READS)))).toBe('0 left no open card has a launch lane')
    const goal = { backlog: 0, plans: [{ title: 'factory 0.50.0', remainder: 19, cards: [] }, { title: 'next <one>', remainder: 2, cards: [] }] } as unknown as BusFacts['goal']
    expect(words(htmlOf(laneTree({ ...facts, goal, slots: [{ queue: 'launch', used: 3, total: null }] }, NO_READS)))).toBe('factory 0.50.0 · 19 left · next &lt;one&gt; · 2 left slots 3 no open card has a launch lane')
  })

  it('a card row carries the opener the page gives that card, and no other row does', () => {
    const html = htmlOf(laneTree(twoLanes().facts(), NO_READS), card => card.id === MERGE ? ` data-open="card-${MERGE}"` : '')
    expect(html.match(/<div class="q-row"[^>]* data-open="[^"]*">/g)).toEqual([`<div class="q-row" data-mark="runs" data-open="card-${MERGE}">`])
  })
})
