import type { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { appendEvent, openBus } from '../../core/db.js'
import { CARD_ADMITTED, CARD_DROPPED, CARD_PLANNED, PLAN_OPENED } from '../../core/events.js'
import { reduce } from '../../core/reducer.js'
import { busCardEvents } from '../../intake/bus-intake.js'
import { layLanes } from '../../nodes/launch/lane-assign.js'
import { laneHeadHolds } from '../../nodes/launch/launch-candidates.js'
import { busProjections } from '../../supervisor/composition.js'

const TS = '2026-11-30T10:00:00.000Z'
const LANES = 1
const IDLE_MACHINE = { free: () => LANES, held: () => null, waiting: () => [] }
const EARLIER = 'factory-0.48.1'
const LATER = 'factory-0.49.0'
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function cardText(id: number, touches: string, depends: number[], priority: string | null): string {
  const after = depends.length === 0 ? '—' : depends.map(each => `#${each}`).join(', ')
  return `card: #${id} card-${id} [implement/netwatch/S/cheap/auto] · depends ${after} · blocks —\nbranch: feat/card-${id}\ntouches: ${touches}\ncontinue: stop\nwho: shift\n${priority === null ? '' : `priority: ${priority}\n`}\nDo the thing.\n`
}

class Lane {
  readonly db: DatabaseSync
  private seq = 0

  constructor() {
    const root = mkdtempSync(path.join(tmpdir(), 'lane-head-release-'))
    roots.push(root)
    this.db = openBus(path.join(root, 'bus.db'))
    for (const release of [EARLIER, LATER, 'factory-0.48.9', 'factory-0.48.10'])
      this.owner(PLAN_OPENED, null, { id: release, title: release, goal: 'ship it', plan_file: `/plans/${release}.md` })
  }

  admit(id: number, touches: string, { depends = [], priority = null, release = null }: { depends?: number[], priority?: string | null, release?: string | null } = {}): this {
    const text = cardText(id, touches, depends, priority)
    busCardEvents(this.db, 's1')({ type: CARD_ADMITTED, cardId: id, ts: TS, dedupeKey: `admit-${id}`, payload: { card: text.split('\n')[0]!.slice('card: '.length), depends, decision: 'auto', contour: 'cheap', text, textSha: textSha(text) } })
    if (release !== null)
      this.owner(CARD_PLANNED, id, { release })
    layLanes(this.db, LANES, TS, 'worker:launch:s1', id)
    reduce(this.db, 'pending', busProjections())
    return this
  }

  drop(id: number): this {
    return this.owner(CARD_DROPPED, id, {})
  }

  head(): number[] {
    return laneHeadHolds(this.db, () => false, Date.now, [], () => LANES, IDLE_MACHINE).map(head => head.cardId)
  }

  private owner(type: string, cardId: number | null, payload: Record<string, unknown>): this {
    this.seq += 1
    appendEvent(this.db, { ts: TS, type, actor: 'owner', cardId, pr: null, head: null, dedupeKey: `${type}:${cardId}:${this.seq}`, payload, legacy: false })
    reduce(this.db, 'pending', busProjections())
    return this
  }
}

describe('the head of a lane (F-lane-head-blocks-cards-of-an-earlier-release)', () => {
  it('a card of a later release never heads a lane while a card of an earlier release queues in it, whatever its priority', () => {
    const lane = new Lane().admit(3, 'src/c.ts', { priority: 'p0', release: LATER }).admit(4, 'src/d.ts', { release: EARLIER })
    expect(lane.head()).toEqual([4])
  })

  it('a card in no release ranks after every release', () => {
    const lane = new Lane().admit(5, 'src/e.ts', { priority: 'p0' }).admit(6, 'src/f.ts', { release: LATER })
    expect(lane.head()).toEqual([6])
  })

  it('releases are ordered by their version numbers, not as text', () => {
    const lane = new Lane().admit(7, 'src/g.ts', { priority: 'p0', release: 'factory-0.48.10' }).admit(8, 'src/h.ts', { release: 'factory-0.48.9' })
    expect(lane.head()).toEqual([8])
  })

  it('a held card does not head the lane in front of a card of its release that nothing holds', () => {
    const lane = new Lane().admit(1, 'src/a.ts', { release: EARLIER }).drop(1).admit(9, 'src/i.ts', { depends: [1], priority: 'p0', release: EARLIER }).admit(10, 'src/j.ts', { release: EARLIER })
    expect(lane.head()).toEqual([10])
  })
})
