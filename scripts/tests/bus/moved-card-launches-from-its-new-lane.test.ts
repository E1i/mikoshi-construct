import type { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { latestAssignment } from '../../core/bus-readings.js'
import { appendEvent, openBus } from '../../core/db.js'
import { CARD_ADMITTED, CARD_MOVED, CARD_STARTED, LANE_ASSIGNED } from '../../core/events.js'
import { reduce } from '../../core/reducer.js'
import { busCardEvents } from '../../intake/bus-intake.js'
import { currentLane, layLanes } from '../../nodes/launch/lane-assign.js'
import { launchCandidates } from '../../nodes/launch/launch-candidates.js'
import { busProjections } from '../../supervisor/composition.js'

const TS = '2026-11-30T10:00:00.000Z'
const LANES = 2
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function cardText(id: number, touches: string): string {
  return `card: #${id} card-${id} [implement/netwatch/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${id}\ntouches: ${touches}\ncontinue: stop\nwho: shift\n\nDo the thing.\n`
}

class Bench {
  readonly db: DatabaseSync
  private moves = 0

  constructor() {
    const root = mkdtempSync(path.join(tmpdir(), 'moved-card-'))
    roots.push(root)
    this.db = openBus(path.join(root, 'bus.db'))
  }

  admit(id: number, touches: string): this {
    const text = cardText(id, touches)
    busCardEvents(this.db, 's1')({ type: CARD_ADMITTED, cardId: id, ts: TS, dedupeKey: `admit-${id}`, payload: { card: text.split('\n')[0]!.slice('card: '.length), depends: [], decision: 'auto', contour: 'cheap', text, textSha: textSha(text) } })
    return this.tick()
  }

  start(id: number): this {
    appendEvent(this.db, { ts: TS, type: CARD_STARTED, actor: 'policy', cardId: id, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${id}`, payload: {}, legacy: false })
    reduce(this.db, 'pending', busProjections())
    return this
  }

  move(id: number, lane: string): this {
    this.moves += 1
    busCardEvents(this.db, 's1')({ type: CARD_MOVED, cardId: id, ts: TS, dedupeKey: `${CARD_MOVED}:${id}:${lane}:${this.moves}`, payload: { lane } })
    reduce(this.db, 'pending', busProjections())
    return this
  }

  recompute(id: number, lane: string): this {
    appendEvent(this.db, { ts: TS, type: LANE_ASSIGNED, actor: 'worker:launch:s1', cardId: id, pr: null, head: null, dedupeKey: `recompute:${id}:${lane}`, payload: { lane, reason: 'reflowed', after: [], lanes: LANES }, legacy: false })
    return this
  }

  tick(): this {
    layLanes(this.db, LANES, TS, 'worker:launch:s1')
    reduce(this.db, 'pending', busProjections())
    return this
  }

  lane(id: number): string | null {
    return currentLane(this.db, id)
  }

  reason(id: number): unknown {
    return latestAssignment(this.db, id)?.reason
  }

  launchable(): number[] {
    return launchCandidates(this.db, () => false, undefined, undefined, undefined, () => LANES).map(candidate => candidate.cardId)
  }
}

function chainedBehindARunningCard(): Bench {
  return new Bench().admit(1, 'src/a.ts').start(1).admit(5, 'src/y.ts').admit(2, 'src/b.ts')
}

describe('a card the owner moved launches from its new lane on the next tick', () => {
  it('a card behind a running card in lane-1 is no launch candidate until the owner moves it', () => {
    const bench = chainedBehindARunningCard()
    expect([bench.lane(1), bench.lane(5), bench.lane(2)]).toEqual(['lane-1', 'lane-2', 'lane-1'])
    expect(bench.launchable()).not.toContain(2)
  })

  it('card.moved {lane} alone puts the card in that lane on the next tick, and launch takes it from there', () => {
    const bench = chainedBehindARunningCard().move(2, 'lane-2').tick()
    expect([bench.lane(2), bench.reason(2)]).toEqual(['lane-2', 'moved'])
    expect(bench.launchable()).toContain(2)
  })

  it('a later recompute does not take the move away: the next tick puts the card back where the owner moved it', () => {
    const bench = chainedBehindARunningCard().move(2, 'lane-2').tick().recompute(2, 'lane-1')
    expect(bench.lane(2)).toBe('lane-1')
    bench.tick()
    expect([bench.lane(2), bench.reason(2)]).toEqual(['lane-2', 'moved'])
    expect(bench.launchable()).toContain(2)
  })

  it('the move holds across further ticks of reflow and rechain', () => {
    const bench = chainedBehindARunningCard().move(2, 'lane-2').tick().tick().tick()
    expect([bench.lane(2), bench.reason(2)]).toEqual(['lane-2', 'moved'])
  })
})
