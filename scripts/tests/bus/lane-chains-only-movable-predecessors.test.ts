import type { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { appendEvent, openBus } from '../../core/db.js'
import { latest } from '../../core/events-query.js'
import { CARD_ADMITTED, CARD_HELD, CARD_PLANNED, CARD_RELEASED, LANE_ASSIGNED, PLAN_OPENED } from '../../core/events.js'
import { OWNER } from '../../core/inbox.js'
import { reduce } from '../../core/reducer.js'
import { busCardEvents } from '../../intake/bus-intake.js'
import { currentLane, layLanes } from '../../nodes/launch/lane-assign.js'
import { busProjections } from '../../supervisor/composition.js'

const FIRST_TICK = '2026-12-06T09:00:00.000Z'
const NEXT_TICK = '2026-12-06T09:01:00.000Z'
const LAUNCH_ACTOR = 'worker:launch:s1'
const LANES = 3
const RELEASE = 'factory-0.48.9'
const HELD = 1791
const UNPLANNED = 2326
const MOVABLE = 2695
const LATE = 2512
const SHARED_TOUCH = 'scripts/shared.ts'
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function cardText(id: number, touches: string, depends: readonly number[]): string {
  const dependsOn = depends.length === 0 ? '—' : depends.map(parent => `#${parent}`).join(', ')
  return `card: #${id} card-${id} [implement/construct/S/cheap/auto] · depends ${dependsOn} · blocks —\nbranch: feat/card-${id}\ntouches: ${touches}\ncontinue: stop\nwho: shift\n\nDo the thing.\n`
}

class Factory {
  readonly db: DatabaseSync
  readonly root = mkdtempSync(path.join(tmpdir(), 'lane-movable-'))

  constructor() {
    roots.push(this.root)
    this.db = openBus(path.join(this.root, 'bus.db'))
    this.owner(PLAN_OPENED, null, { id: RELEASE, title: 'Factory 0.48.9', goal: 'only movable cards chain', plan_file: '/plans/0.48.9.md' })
  }

  plan(id: number): this {
    return this.owner(CARD_PLANNED, id, { release: RELEASE })
  }

  admit(id: number, touches: string, depends: readonly number[] = []): this {
    const text = cardText(id, touches, depends)
    busCardEvents(this.db, 's1')({ type: CARD_ADMITTED, cardId: id, ts: FIRST_TICK, dedupeKey: `admit-${id}`, payload: { card: text.split('\n')[0]!.slice('card: '.length), depends, decision: 'auto', contour: 'cheap', text, textSha: textSha(text) } })
    reduce(this.db, 'pending', busProjections())
    return this.lay(FIRST_TICK, id)
  }

  hold(id: number): this {
    return this.owner(CARD_HELD, id, { request: 1, reason: 'held until the owner decides' })
  }

  release(id: number): this {
    return this.owner(CARD_RELEASED, id, { request: 2 })
  }

  lay(ts: string, amended: number | null = null): this {
    layLanes(this.db, LANES, ts, LAUNCH_ACTOR, amended, [], () => 0)
    reduce(this.db, 'pending', busProjections())
    return this
  }

  lane(id: number): string | null {
    return currentLane(this.db, id)
  }

  after(id: number): unknown {
    return latest(this.db, { card: id, types: [LANE_ASSIGNED] })?.data?.after
  }

  private owner(type: string, cardId: number | null, payload: Record<string, unknown>): this {
    appendEvent(this.db, { ts: FIRST_TICK, type, actor: OWNER, cardId, pr: null, head: null, dedupeKey: `${type}:${cardId}:${JSON.stringify(payload)}`, payload, legacy: false })
    reduce(this.db, 'pending', busProjections())
    return this
  }
}

describe('a held or unplanned card is never in the after list of a chained card', () => {
  it('a planned card overlapping a held planned card is not chained behind it', () => {
    const factory = new Factory().plan(HELD).admit(HELD, SHARED_TOUCH).hold(HELD).plan(LATE).admit(LATE, SHARED_TOUCH)
    expect(factory.after(LATE)).toEqual([])
    expect(factory.lane(LATE)).not.toBe(factory.lane(HELD))
  })

  it('a planned card depending on a card outside the plan does not wait behind it in its lane', () => {
    const factory = new Factory().admit(UNPLANNED, 'scripts/other.ts').plan(LATE).admit(LATE, SHARED_TOUCH, [UNPLANNED])
    expect(factory.after(LATE)).toEqual([])
  })

  it('a card already chained behind a card that is then held leaves that chain on the next lay', () => {
    const factory = new Factory().plan(HELD).admit(HELD, SHARED_TOUCH).plan(LATE).admit(LATE, SHARED_TOUCH)
    expect(factory.after(LATE)).toEqual([HELD])
    factory.hold(HELD).lay(NEXT_TICK)
    expect(factory.after(LATE)).toEqual([])
    expect(factory.lane(LATE)).not.toBe(factory.lane(HELD))
  })

  it('the incident lane: held, unplanned and movable cards ahead leave only the movable one in the after list', () => {
    const factory = new Factory().plan(HELD).admit(HELD, SHARED_TOUCH).hold(HELD).admit(UNPLANNED, 'scripts/other.ts').plan(MOVABLE).admit(MOVABLE, 'scripts/third.ts').plan(LATE).admit(LATE, `${SHARED_TOUCH}, scripts/third.ts`, [UNPLANNED, MOVABLE])
    expect(factory.after(LATE)).toEqual([MOVABLE])
    expect(factory.lane(LATE)).toBe(factory.lane(MOVABLE))
  })

  it('a planned card still chains behind a planned card that can move', () => {
    const factory = new Factory().plan(MOVABLE).admit(MOVABLE, SHARED_TOUCH).plan(LATE).admit(LATE, SHARED_TOUCH)
    expect(factory.after(LATE)).toEqual([MOVABLE])
    expect(factory.lane(LATE)).toBe(factory.lane(MOVABLE))
  })

  it('a released card chains its followers again', () => {
    const factory = new Factory().plan(HELD).admit(HELD, SHARED_TOUCH).hold(HELD).release(HELD).plan(LATE).admit(LATE, SHARED_TOUCH)
    expect(factory.after(LATE)).toEqual([HELD])
  })
})
