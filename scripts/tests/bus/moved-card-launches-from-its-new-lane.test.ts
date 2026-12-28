import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED, CARD_DEFERRED, CARD_DROPPED, CARD_MOVED, CARD_STARTED, CARD_STOPPED, LANE_ASSIGNED, PR_OBSERVED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { assignMovedLane, layLanes } from '../../nodes/launch/lane-assign.js'
import { launchCandidates } from '../../nodes/launch/launch-candidates.js'
import { busOnFakeStore, openOwnerWaitOnFakeStore } from './bus-fake.js'
import { busCardEvents } from './intake-on-fake.js'
import { LAUNCH_BUS, projectionsOnTheFake } from './merge-bench.js'

const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const openOwnerWait = openOwnerWaitOnFakeStore(Rejection)

const TS = '2026-11-06T10:00:00.000Z'
const LAUNCH_ACTOR = 'worker:launch:s1'
const HEAD = 'c'.repeat(40)
const MOVED_LANES = 2
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function cardText(id: number, touches: string, depends: readonly number[]): string {
  const after = depends.length === 0 ? '—' : depends.map(each => `#${each}`).join(', ')
  return `card: #${id} card-${id} [implement/netwatch/S/cheap/auto] · depends ${after} · blocks —\nbranch: feat/card-${id}\ntouches: ${touches}\ncontinue: stop\nwho: shift\n\nDo the thing.\n`
}

class Bench {
  readonly db: DatabaseSync
  readonly root = mkdtempSync(path.join(tmpdir(), 'intake-move-lane-'))
  private admissions = 0
  private intakeMoves = 0

  constructor(private lanes: number) {
    roots.push(this.root)
    this.db = openBus(path.join(this.root, 'bus.db'))
  }

  admit(id: number, touches: string, depends: readonly number[] = []): this {
    const text = cardText(id, touches, depends)
    this.admissions += 1
    busCardEvents(this.db, 's1')({ type: CARD_ADMITTED, cardId: id, ts: TS, dedupeKey: `admit-${id}-${this.admissions}`, payload: { card: text.split('\n')[0]!.slice('card: '.length), depends, decision: 'auto', contour: 'cheap', text, textSha: textSha(text) } })
    layLanes(LAUNCH_BUS.launches(this.db), this.lanes, TS, LAUNCH_ACTOR, id)
    reduce(this.db, 'pending', projectionsOnTheFake())
    return this
  }

  move(id: number, lane: string): this {
    busCardEvents(this.db, 's1')({ type: CARD_MOVED, cardId: id, ts: TS, dedupeKey: `${CARD_MOVED}:${id}:${lane}`, payload: { lane } })
    assignMovedLane(LAUNCH_BUS.launches(this.db), id, lane, this.lanes, TS, LAUNCH_ACTOR)
    layLanes(LAUNCH_BUS.launches(this.db), this.lanes, TS, LAUNCH_ACTOR, id)
    reduce(this.db, 'pending', projectionsOnTheFake())
    return this
  }

  moveByIntake(id: number, lane: string): this {
    this.intakeMoves += 1
    busCardEvents(this.db, 's1')({ type: CARD_MOVED, cardId: id, ts: TS, dedupeKey: `${CARD_MOVED}:${id}:${lane}:intake:${this.intakeMoves}`, payload: { lane } })
    reduce(this.db, 'pending', projectionsOnTheFake())
    return this
  }

  defer(id: number): this {
    return this.append(CARD_DEFERRED, id, null, `${CARD_DEFERRED}:${id}`, { from: null, to: path.join(this.root, 'deferred'), bodySha: 'deferred' })
  }

  start(id: number): this {
    return this.append(CARD_STARTED, id, null, `${CARD_STARTED}:${id}`, {})
  }

  stop(id: number): this {
    return this.append(CARD_STOPPED, id, null, `${CARD_STOPPED}:${id}`, { reason: 'question.agent' })
  }

  drop(id: number): this {
    return this.append(CARD_DROPPED, id, null, `${CARD_DROPPED}:${id}`, {})
  }

  waitForOwnerMerge(id: number): this {
    const pr = id + 1000
    this.start(id)
    this.append(PR_OBSERVED, id, pr, `${PR_OBSERVED}:${pr}`, { card_id: id, base: 'main', head: HEAD, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false }, HEAD)
    this.stop(id)
    openOwnerWait(this.db, TS, 'policy', { need: 'merge', text: `PR #${pr} is an owner-merged kind`, card: id, pr })
    reduce(this.db, 'pending', projectionsOnTheFake())
    return this
  }

  grow(lanes: number): this {
    this.lanes = lanes
    return this
  }

  tick(): this {
    layLanes(LAUNCH_BUS.launches(this.db), this.lanes, TS, 'policy')
    return this
  }

  lane(id: number): string | null {
    return LAUNCH_BUS.currentLane(this.db, id)
  }

  reason(id: number): unknown {
    return LAUNCH_BUS.latestAssignment(this.db, id)?.reason
  }

  assignments(id: number): number {
    return LAUNCH_BUS.events(this.db, { card: id, types: [LANE_ASSIGNED] }).length
  }

  launchable(): number[] {
    return launchCandidates(LAUNCH_BUS.launches(this.db), () => false, Date.now).map(candidate => candidate.cardId)
  }

  private append(type: string, cardId: number, pr: number | null, dedupeKey: string, payload: Record<string, unknown>, head: string | null = null): this {
    appendEvent(this.db, { ts: TS, type, actor: 'policy', cardId, pr, head, dedupeKey, payload, legacy: false })
    reduce(this.db, 'pending', projectionsOnTheFake())
    return this
  }
}
function longChainBesideOneWaiting(): Bench {
  return new Bench(2).admit(1, 'src/a.ts').start(1).admit(2, 'src/z.ts').admit(3, 'src/a.ts,src/b.ts').admit(5, 'src/a.ts,src/c.ts')
}

describe('a ready part when no lane is empty', () => {
  it('a ready card overlapping only waiting cards leaves a long chain when no lane is empty', () => {
    const bench = longChainBesideOneWaiting().admit(4, 'src/b.ts')
    expect([bench.lane(1), bench.lane(2), bench.lane(3), bench.lane(5)]).toEqual(['lane-1', 'lane-2', 'lane-1', 'lane-1'])
    expect(bench.lane(4)).toBe('lane-2')
    expect(bench.reason(4)).toBe('reflowed')
  })

  it('whichever starts first holds the touches the moved card shares with the chain', () => {
    const bench = longChainBesideOneWaiting().admit(4, 'src/b.ts').drop(2)
    expect(bench.launchable()).toEqual([4])
    bench.start(4).drop(1)
    expect(bench.launchable()).not.toContain(3)
  })

  it('the moved card stays where it went on the next tick', () => {
    const bench = longChainBesideOneWaiting().admit(4, 'src/b.ts').tick().tick()
    expect([bench.lane(3), bench.lane(4), bench.lane(5)]).toEqual(['lane-1', 'lane-2', 'lane-1'])
  })

  it('the part goes to the lane holding the fewest waiting cards', () => {
    const bench = new Bench(3).admit(1, 'src/a.ts').start(1).admit(2, 'src/z.ts').admit(9, 'src/y.ts').admit(10, 'src/z.ts').admit(3, 'src/a.ts,src/b.ts').admit(5, 'src/a.ts,src/c.ts').admit(4, 'src/b.ts')
    expect([bench.lane(2), bench.lane(10), bench.lane(9)]).toEqual(['lane-2', 'lane-2', 'lane-3'])
    expect(bench.lane(4)).toBe('lane-3')
  })

  it('a part of two moves together when the gap is wider than its size', () => {
    const bench = new Bench(1).admit(1, 'src/a.ts').start(1).admit(3, 'src/a.ts,src/b.ts').admit(5, 'src/a.ts,src/d.ts').admit(6, 'src/a.ts,src/e.ts').admit(7, 'src/b.ts,src/c.ts').admit(8, 'src/c.ts')
    bench.grow(2).admit(2, 'src/z.ts')
    expect([bench.lane(2), bench.lane(7), bench.lane(8)]).toEqual(['lane-2', 'lane-2', 'lane-2'])
    expect([bench.lane(3), bench.lane(5), bench.lane(6)]).toEqual(['lane-1', 'lane-1', 'lane-1'])
  })

  it('a part stays when the gap only equals its size', () => {
    const bench = new Bench(1).admit(1, 'src/a.ts').start(1).admit(3, 'src/a.ts,src/b.ts').admit(7, 'src/b.ts,src/c.ts').admit(8, 'src/c.ts')
    bench.grow(2).admit(2, 'src/z.ts')
    expect([bench.lane(7), bench.lane(8)]).toEqual(['lane-1', 'lane-1'])
  })

  it('a card stays out of a lane holding a card it overlaps', () => {
    const bench = longChainBesideOneWaiting().admit(6, 'src/a.ts,src/d.ts').admit(4, 'src/b.ts,src/z.ts')
    expect(bench.lane(4)).toBe('lane-1')
  })

  it('a card stays out of a lane whose pull request waits for an owner merge', () => {
    const bench = new Bench(2).admit(1, 'src/a.ts').admit(2, 'src/z.ts').waitForOwnerMerge(2).start(1).admit(3, 'src/a.ts,src/b.ts').admit(5, 'src/a.ts,src/c.ts').admit(4, 'src/b.ts')
    expect(bench.lane(2)).toBe('lane-2')
    expect(bench.lane(4)).toBe('lane-1')
  })
})

describe('what holds a card in its lane', () => {
  it('a card overlapping a running card stays where it is', () => {
    const bench = longChainBesideOneWaiting().admit(4, 'src/a.ts,src/e.ts')
    expect(bench.lane(4)).toBe('lane-1')
    expect(bench.reason(4)).toBe('chain')
  })

  it('a card overlapping a started card that stopped stays where it is', () => {
    const bench = new Bench(2).admit(1, 'src/a.ts').start(1).stop(1).admit(2, 'src/z.ts').admit(3, 'src/a.ts').admit(5, 'src/a.ts', [2]).admit(6, 'src/a.ts', [2])
    expect([bench.lane(3), bench.lane(5), bench.lane(6)]).toEqual(['lane-1', 'lane-1', 'lane-1'])
    expect(bench.reason(3)).toBe('chain')
  })

  it('a card a waiting card depends on stays in its chain', () => {
    const bench = new Bench(1).admit(1, 'src/a.ts').start(1).admit(6, 'src/a.ts,src/b.ts').admit(7, 'src/a.ts,src/e.ts').admit(8, 'src/a.ts,src/f.ts').admit(3, 'src/b.ts').admit(4, 'src/d.ts', [3])
    bench.grow(2).admit(2, 'src/z.ts')
    expect([bench.lane(2), bench.lane(3), bench.lane(4)]).toEqual(['lane-2', 'lane-1', 'lane-1'])
  })

  it('a card the owner moved stays where the owner put it', () => {
    const bench = new Bench(1).admit(1, 'src/a.ts').start(1).admit(3, 'src/a.ts,src/b.ts').admit(5, 'src/a.ts,src/c.ts').admit(4, 'src/b.ts').move(4, 'lane-1')
    bench.grow(2).admit(2, 'src/z.ts')
    expect([bench.lane(4), bench.reason(4)]).toEqual(['lane-1', 'moved'])
  })
})

function chainedBehindARunningHead(): Bench {
  return new Bench(2).admit(1, 'src/a.ts').start(1).admit(3, 'src/z.ts').start(3).admit(2, 'src/a.ts,src/b.ts')
}

describe('intake --move and the bus lane', () => {
  it('a card moved into another lane by intake takes that lane in the bus', () => {
    const bench = chainedBehindARunningHead()
    expect([bench.lane(2), bench.reason(2)]).toEqual(['lane-1', 'chain'])
    bench.moveByIntake(2, 'lane-2').tick()
    expect([bench.lane(2), bench.reason(2)]).toEqual(['lane-2', 'moved'])
  })

  it('the moved card stays in the lane intake named on the next ticks', () => {
    const bench = chainedBehindARunningHead().moveByIntake(2, 'lane-2').tick().tick()
    expect([bench.lane(2), bench.reason(2)]).toEqual(['lane-2', 'moved'])
  })

  it('a move on a card deferred after it is not applied until a later move releases the card', () => {
    const bench = chainedBehindARunningHead().moveByIntake(2, 'lane-2').defer(2)
    const recorded = bench.assignments(2)
    bench.tick().tick()
    expect([bench.lane(2), bench.reason(2), bench.assignments(2)]).toEqual(['lane-1', 'chain', recorded])
    bench.moveByIntake(2, 'lane-2').tick()
    expect([bench.lane(2), bench.reason(2)]).toEqual(['lane-2', 'moved'])
  })

  it('a move into a lane past the lane count leaves the card where it is', () => {
    const bench = chainedBehindARunningHead().moveByIntake(2, 'lane-5').tick()
    expect([bench.lane(2), bench.reason(2)]).toEqual(['lane-1', 'chain'])
  })
})

describe('an amend and the lane of the card it overlapped', () => {
  it('an amend that removes the overlap that chained a card frees it from the lane of the card it overlapped', () => {
    const bench = chainedBehindARunningHead()
    expect([bench.lane(2), bench.reason(2)]).toEqual(['lane-1', 'chain'])
    bench.admit(2, 'src/b.ts')
    expect(bench.lane(2)).toBe('lane-2')
  })

  it('an unchaining amend takes the least loaded of the other lanes, not the lowest numbered one', () => {
    const bench = new Bench(3).admit(1, 'src/a.ts').start(1).admit(5, 'src/y.ts').start(5).admit(6, 'src/y.ts,src/w.ts').start(6).admit(9, 'src/y.ts,src/v.ts').start(9).admit(7, 'src/q.ts').start(7).admit(8, 'src/q.ts,src/r.ts').start(8).admit(2, 'src/a.ts,src/b.ts')
    expect([bench.lane(1), bench.lane(5), bench.lane(6), bench.lane(9), bench.lane(7), bench.lane(8), bench.lane(2)]).toEqual(['lane-1', 'lane-2', 'lane-2', 'lane-2', 'lane-3', 'lane-3', 'lane-1'])
    bench.admit(2, 'src/b.ts')
    expect([bench.lane(2), bench.reason(2)]).toEqual(['lane-3', 'least-loaded'])
  })

  it('an unchaining amend stays out of a lane whose occupant waits on an owner merge, though that lane is emptier', () => {
    const bench = new Bench(3).admit(1, 'src/a.ts').start(1).admit(4, 'src/m.ts').waitForOwnerMerge(4).admit(7, 'src/q.ts').start(7).admit(8, 'src/q.ts,src/r.ts').start(8).admit(2, 'src/a.ts,src/b.ts')
    expect([bench.lane(1), bench.lane(4), bench.lane(7), bench.lane(8), bench.lane(2)]).toEqual(['lane-1', 'lane-2', 'lane-3', 'lane-3', 'lane-1'])
    bench.admit(2, 'src/b.ts')
    expect([bench.lane(2), bench.reason(2)]).toEqual(['lane-3', 'least-loaded'])
  })

  it('an amend that keeps the overlap leaves the card chained in its lane', () => {
    const bench = chainedBehindARunningHead().admit(2, 'src/a.ts,src/c.ts')
    expect([bench.lane(2), bench.reason(2)]).toEqual(['lane-1', 'chain'])
  })
})

describe('what a move or an amend leaves in place', () => {
  it('a later assignment overrides an applied move, and the next ticks neither drag the card back nor record it again', () => {
    const bench = chainedBehindARunningHead().moveByIntake(2, 'lane-2').tick().admit(2, 'src/a.ts,src/d.ts')
    expect([bench.lane(2), bench.reason(2)]).toEqual(['lane-1', 'chain'])
    const recorded = bench.assignments(2)
    bench.tick().tick()
    expect([bench.lane(2), bench.reason(2), bench.assignments(2)]).toEqual(['lane-1', 'chain', recorded])
  })

  it('a card the owner moved with intake --move stays there after an amend that binds nothing', () => {
    const bench = chainedBehindARunningHead().moveByIntake(2, 'lane-2').tick().admit(2, 'src/b.ts')
    expect([bench.lane(2), bench.reason(2)]).toEqual(['lane-2', 'moved'])
  })

  it('an amend that keeps the depends that chained a card leaves it beside the card it depends on', () => {
    const bench = new Bench(2).admit(1, 'src/a.ts').start(1).admit(3, 'src/z.ts').start(3).admit(5, 'src/a.ts,src/c.ts').admit(2, 'src/m.ts', [5])
    expect([bench.lane(2), bench.reason(2)]).toEqual(['lane-1', 'chain'])
    bench.admit(2, 'src/n.ts', [5])
    expect(bench.lane(2)).toBe('lane-1')
  })

  it('an unchaining amend with a single lane keeps the card in it', () => {
    const bench = new Bench(1).admit(1, 'src/a.ts').start(1).admit(2, 'src/a.ts,src/b.ts')
    expect([bench.lane(2), bench.reason(2)]).toEqual(['lane-1', 'chain'])
    bench.admit(2, 'src/b.ts')
    expect(bench.lane(2)).toBe('lane-1')
  })

  it('an unchaining amend takes the lane its new depends chains it to over a less loaded one', () => {
    const bench = new Bench(3).admit(1, 'src/a.ts').start(1).admit(5, 'src/y.ts').start(5).admit(6, 'src/y.ts,src/w.ts').admit(7, 'src/q.ts').start(7).admit(2, 'src/a.ts,src/b.ts')
    expect([bench.lane(1), bench.lane(5), bench.lane(6), bench.lane(7), bench.lane(2)]).toEqual(['lane-1', 'lane-2', 'lane-2', 'lane-3', 'lane-1'])
    bench.admit(2, 'src/b.ts', [5])
    expect([bench.lane(2), bench.reason(2)]).toEqual(['lane-2', 'chain'])
  })
})

class OwnerMoves {
  readonly db: DatabaseSync
  private moves = 0

  constructor() {
    const root = mkdtempSync(path.join(tmpdir(), 'moved-card-'))
    roots.push(root)
    this.db = openBus(path.join(root, 'bus.db'))
  }

  admit(id: number, touches: string): this {
    const text = cardText(id, touches, [])
    busCardEvents(this.db, 's1')({ type: CARD_ADMITTED, cardId: id, ts: TS, dedupeKey: `admit-${id}`, payload: { card: text.split('\n')[0]!.slice('card: '.length), depends: [], decision: 'auto', contour: 'cheap', text, textSha: textSha(text) } })
    return this.tick()
  }

  start(id: number): this {
    appendEvent(this.db, { ts: TS, type: CARD_STARTED, actor: 'policy', cardId: id, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${id}`, payload: {}, legacy: false })
    reduce(this.db, 'pending', projectionsOnTheFake())
    return this
  }

  move(id: number, lane: string): this {
    this.moves += 1
    busCardEvents(this.db, 's1')({ type: CARD_MOVED, cardId: id, ts: TS, dedupeKey: `${CARD_MOVED}:${id}:${lane}:${this.moves}`, payload: { lane } })
    reduce(this.db, 'pending', projectionsOnTheFake())
    return this
  }

  recompute(id: number, lane: string): this {
    appendEvent(this.db, { ts: TS, type: LANE_ASSIGNED, actor: 'worker:launch:s1', cardId: id, pr: null, head: null, dedupeKey: `recompute:${id}:${lane}`, payload: { lane, reason: 'reflowed', after: [], lanes: MOVED_LANES }, legacy: false })
    return this
  }

  tick(): this {
    layLanes(LAUNCH_BUS.launches(this.db), MOVED_LANES, TS, 'worker:launch:s1')
    reduce(this.db, 'pending', projectionsOnTheFake())
    return this
  }

  lane(id: number): string | null {
    return LAUNCH_BUS.currentLane(this.db, id)
  }

  reason(id: number): unknown {
    return LAUNCH_BUS.latestAssignment(this.db, id)?.reason
  }

  launchable(): number[] {
    return launchCandidates(LAUNCH_BUS.launches(this.db), () => false, Date.now, undefined, undefined, () => MOVED_LANES).map(candidate => candidate.cardId)
  }
}

function chainedBehindARunningCard(): OwnerMoves {
  return new OwnerMoves().admit(1, 'src/a.ts').start(1).admit(5, 'src/y.ts').admit(2, 'src/b.ts')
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
