import type { MachineHold } from '../../scripts/core/quality/machine-sessions.js'
import type { ThermalLevel } from '../../scripts/ports/host-thermal.js'
import type { BusFacts } from '../../src/commands/board/bus.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { CARD_ADMITTED, CARD_DROPPED, CARD_FELL, CARD_START_HELD, CARD_STARTED, LANE_ASSIGNED, PR_CLOSED, PR_OBSERVED } from '../../scripts/core/events/events.js'
import { Rejection } from '../../scripts/core/events/stored-event.js'
import * as intake from '../../scripts/intake/bus-intake.js'
import { FALLS_BEFORE_CUT } from '../../scripts/nodes/launch/card-lives.js'
import { laneOverlapRecorder } from '../../scripts/nodes/launch/lane-assign.js'
import { launchCandidates } from '../../scripts/nodes/launch/launch-candidates.js'
import { FELL_TWICE } from '../../scripts/nodes/launch/launch-holds.js'
import { fixedThermal } from '../../scripts/ports/host-thermal.js'
import { BOARD_BUS } from '../../scripts/tests/bus/board-on-fake.js'
import { busOnFakeStore, intakeOnFakeStore } from '../../scripts/tests/bus/bus-fake.js'
import { BUS_CONTRACT, projectionsOnTheFake as busProjections, cardBusOnTheFake, eventsOf, LAUNCH_BUS } from '../../scripts/tests/bus/merge-bench.js'
import { textSha } from '../../src/card/text-sha.js'
import { busReaderAt } from '../../src/commands/board/bus.js'
import { laneTree } from '../../src/commands/board/lane-chains.js'
import { screenLines } from '../../src/commands/board/screens.js'
import { LORE, PLAIN_LORE } from '../../src/ui/lore/index.js'

const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const { busCardEvents } = intakeOnFakeStore(Rejection, { intake, contract: BUS_CONTRACT, cardsOf: cardBusOnTheFake })

const TS = '2026-12-29T10:00:00.000Z'
const NOW = new Date(TS)
const LANES = 3
const LANE = 'lane-1'
const PR = 1600
const PR_PATH = 'scripts/a.ts'
const [HOLDER, HEAD_CARD, BEHIND] = [2201, 2202, 2203]
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

class LaneBench {
  readonly file: string
  readonly db: DatabaseSync
  private seq = 0

  constructor() {
    const root = mkdtempSync(path.join(tmpdir(), 'overlap-hold-'))
    roots.push(root)
    this.file = path.join(root, 'bus.db')
    this.db = openBus(this.file)
  }

  admit(id: number, touches: string, depends: number[] = [], who = 'shift'): this {
    const after = depends.length === 0 ? '—' : depends.map(each => `#${each}`).join(', ')
    const body = `card: #${id} card-${id} [implement/netwatch/S/cheap/auto] · depends ${after} · blocks —\nbranch: feat/card-${id}\ntouches: ${touches}\ncontinue: stop\nwho: ${who}\n\nDo the thing.\n`
    busCardEvents(this.db, 's1')({ type: CARD_ADMITTED, cardId: id, ts: TS, dedupeKey: `admit-${id}`, payload: { card: body.split('\n')[0]!.slice('card: '.length), depends, decision: 'auto', contour: 'cheap', text: body, textSha: textSha(body) } })
    return this.append(LANE_ASSIGNED, id, { lane: LANE, reason: 'chain', after: [], lanes: LANES })
  }

  append(type: string, id: number, payload: Record<string, unknown> = {}, pr: number | null = null): this {
    this.seq += 1
    appendEvent(this.db, { ts: TS, type, actor: 'policy', cardId: id, pr, head: null, dedupeKey: `${type}:${id}:${this.seq}`, payload, legacy: false })
    return this.reduced()
  }

  openPr(id: number): this {
    return this.append(CARD_STARTED, id).append(PR_OBSERVED, id, { card_id: id, base: 'main', head: 'a'.repeat(40), mergeable: 'clean', ci: 'pending', auto_merge: false, draft: false }, PR)
  }

  tick(hold: MachineHold | null = null, thermal: ThermalLevel = 'nominal', slots = LANES): number[] {
    const launches = LAUNCH_BUS.launches(this.db)
    const machine = { free: () => hold === null ? slots : 0, held: () => hold, waiting: () => [] }
    const started = launchCandidates(launches, () => false, () => NOW.getTime(), laneOverlapRecorder(launches, TS, 'worker:launch:w1'), [], () => LANES, machine, fixedThermal(thermal))
    this.reduced()
    return started.map(candidate => candidate.cardId)
  }

  recorded(): number {
    return eventsOf(this.db, CARD_START_HELD).length
  }

  facts(): BusFacts {
    const reading = busReaderAt(this.file, () => NOW)(BOARD_BUS)
    if (reading.status !== 'read')
      throw new Error(`the bus was not read: ${JSON.stringify(reading)}`)
    return reading.facts
  }

  lineOf(id: number, lore = PLAIN_LORE): string {
    return screenLines(this.facts(), lore).filter(line => line.includes(`#${id} card-${id}`)).join('\n')
  }

  waitOf(id: number): unknown {
    return laneTree(this.facts(), { priorityOf: () => null, cardOfPr: () => null }).chains.flatMap(chain => chain.rows).find(row => row.card.id === id)?.wait
  }

  private reduced(): this {
    reduce(this.db, 'pending', busProjections())
    return this
  }
}

function heldBehindTheHead(): LaneBench {
  const bench = new LaneBench()
    .admit(HOLDER, PR_PATH)
    .openPr(HOLDER)
    .admit(HEAD_CARD, PR_PATH)
    .admit(BEHIND, `${PR_PATH}, scripts/b.ts`)
  bench.tick()
  return bench
}

function inTwoLanes(): LaneBench {
  return new LaneBench()
    .admit(HEAD_CARD, PR_PATH)
    .admit(BEHIND, 'scripts/b.ts')
    .append(LANE_ASSIGNED, BEHIND, { lane: 'lane-2', reason: 'chain', after: [], lanes: LANES })
}

describe('the board names what holds a queued card, whether or not it heads its lane', () => {
  it('a queued card behind its lane head shows the open PR and the path that hold it', () => {
    const bench = heldBehindTheHead()

    expect(bench.facts().laneHeads?.map(head => head.card)).toEqual([HEAD_CARD])
    expect(bench.lineOf(BEHIND)).toContain(`waits: overlap with open PR #${PR} on ${PR_PATH}`)
    expect(bench.lineOf(BEHIND, LORE)).toBe(bench.lineOf(BEHIND))
    expect(bench.waitOf(BEHIND)).toEqual({ kind: 'pr', pr: PR, file: PR_PATH })
  })

  it('a hold is recorded once while it stands, and cleared when the card starts', () => {
    const bench = heldBehindTheHead()
    const once = bench.recorded()
    bench.tick()
    expect(once).toBe(2)
    expect(bench.recorded()).toBe(once)

    bench.append(PR_CLOSED, HOLDER, { merged: true }, PR)
    expect(bench.tick()).toContain(HEAD_CARD)
    expect(bench.facts().startHolds?.map(hold => hold.card) ?? []).not.toContain(HEAD_CARD)
  })

  it('a machine hold whose numbers move writes no second event', () => {
    const bench = new LaneBench().admit(HEAD_CARD, PR_PATH)
    bench.tick({ live: 5, limit: 5 })
    bench.tick({ live: 6, limit: 5 })

    expect(eventsOf(bench.db, CARD_START_HELD)).toEqual([{ hold: 'machine', reason: expect.stringContaining('5 of 5 live sessions') }])
  })

  it('a card that only the thermal level holds back names the thermal pressure, not taken slots', () => {
    const bench = inTwoLanes()
    expect(bench.tick(null, 'moderate', 1)).toEqual([])

    for (const card of [HEAD_CARD, BEHIND]) {
      expect(bench.lineOf(card)).toContain('waits: thermal pressure moderate keeps the free session slots of the machine back')
      expect(bench.waitOf(card)).toEqual({ kind: 'reason', reason: expect.stringContaining('thermal pressure moderate') })
    }
    expect(eventsOf(bench.db, CARD_START_HELD).map(held => held.hold)).toEqual(['thermal', 'thermal'])
  })

  it('a card left over by the thermal half of the slots names the thermal pressure, and one left over by a full machine names the slots', () => {
    const leftOver = (thermal: ThermalLevel, slots: number): unknown[] => {
      const bench = inTwoLanes()
      expect(bench.tick(null, thermal, slots)).toHaveLength(1)
      return eventsOf(bench.db, CARD_START_HELD).map(held => held.hold)
    }

    expect(leftOver('moderate', 2)).toEqual(['thermal'])
    expect(leftOver('nominal', 1)).toEqual(['slots'])
  })

  it('a card at its fall limit names the cut, and a card that fell once does not', () => {
    const bench = new LaneBench().admit(HEAD_CARD, PR_PATH).admit(BEHIND, 'scripts/b.ts')
    for (let fall = 0; fall < FALLS_BEFORE_CUT; fall += 1)
      bench.append(CARD_FELL, BEHIND, { kind: 'fault' })
    bench.append(CARD_FELL, HEAD_CARD, { kind: 'fault' })
    bench.tick()

    expect(bench.lineOf(BEHIND)).toContain(`waits: ${FELL_TWICE}`)
    expect(bench.waitOf(BEHIND)).toEqual({ kind: 'reason', reason: FELL_TWICE })
    expect(bench.lineOf(HEAD_CARD)).not.toContain('fell twice')
  })

  it('a card whose dependency is dropped names it behind the head too', () => {
    const bench = new LaneBench().admit(HOLDER, PR_PATH).openPr(HOLDER).admit(HEAD_CARD, PR_PATH).admit(9, 'scripts/c.ts').admit(BEHIND, 'scripts/d.ts', [9]).append(CARD_DROPPED, 9)
    bench.tick()

    expect(bench.lineOf(BEHIND)).toContain('waits: its dependency #9 is dropped')
  })

  it('a card the window starts names the window', () => {
    const bench = new LaneBench().admit(HOLDER, PR_PATH).openPr(HOLDER).admit(HEAD_CARD, PR_PATH).admit(BEHIND, 'scripts/b.ts', [], 'window')
    bench.tick()

    expect(bench.lineOf(BEHIND)).toContain('waits: who: window, so the shift does not take it')
  })
})
