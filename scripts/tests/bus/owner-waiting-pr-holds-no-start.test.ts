import type { MachineReader } from '../../nodes/launch/launch-holds.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { plannedStallLines } from '../../cli/board-warnings.js'
import { CARD_ADMITTED, CARD_STARTED, LANE_HELD, PR_OBSERVED, SESSION_HEARTBEAT } from '../../core/events.js'
import { Rejection } from '../../core/stored-event.js'
import { laneOverlapRecorder, layLanes } from '../../nodes/launch/lane-assign.js'
import { launchCandidates, startableCards } from '../../nodes/launch/launch-candidates.js'
import { holdReason, startHold } from '../../nodes/launch/launch-holds.js'
import { cardDecisionCommand } from '../../policy/shards.js'
import { BOARD_PAGE_BUS } from './board-on-fake.js'
import { busOnFakeStore, openOwnerWaitOnFakeStore, windowRequestBusOnFakeStore } from './bus-fake.js'
import { busCardEvents } from './intake-on-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, LAUNCH_BUS, projectionsOnTheFake } from './merge-bench.js'

const { board: BOARD_BUS, launch: LAUNCH_STALLS } = BOARD_PAGE_BUS
const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const openOwnerWait = openOwnerWaitOnFakeStore(Rejection)
const { closeOwnerWait } = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS }).ownerWaits

const TS = '2026-12-25T03:42:00.000Z'
const NOW_MS = Date.parse(TS)
const LANES = 4
const ACTOR = 'worker:launch:s1'
const HEAD = 'e'.repeat(40)
const WAITING_CARD = 3116
const WAITING_PR = 2613
const REVIEWED_CARD = 3203
const REVIEWED_PR = 2604
const OVERLAPPING = 3141
const SHARED_PATH = 'scripts/nodes/launch/launch-candidates.ts'
const REVIEWED_PATH = 'scripts/ci/prepush.ts'
const FREE_MACHINE: MachineReader = { free: () => LANES, held: () => null, waiting: () => [] }
const FULL_MACHINE: MachineReader = { ...FREE_MACHINE, free: () => 0 }
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function cardText(id: number, touches: readonly string[]): string {
  return `card: #${id} card-${id} [implement/netwatch/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${id}\ntouches: ${touches.join(', ')}\ncontinue: stop\nwho: shift\npriority: p1\n\nDo the thing.\n`
}

interface WaitBinding {
  card?: number
  pr?: number
  decision?: string
}

class Bench {
  readonly db: DatabaseSync

  constructor() {
    const root = mkdtempSync(path.join(tmpdir(), 'owner-waiting-pr-'))
    roots.push(root)
    this.db = openBus(path.join(root, 'bus.db'))
  }

  admit(id: number, touches: readonly string[]): this {
    const text = cardText(id, touches)
    busCardEvents(this.db, 's1')({ type: CARD_ADMITTED, cardId: id, ts: TS, dedupeKey: `admit-${id}`, payload: { card: text.split('\n')[0]!.slice('card: '.length), depends: [], decision: 'auto', contour: 'cheap', text, textSha: textSha(text) } })
    layLanes(LAUNCH_BUS.launches(this.db), LANES, TS, ACTOR, id)
    return this.reduced()
  }

  openPr(id: number, pr: number, diff: readonly string[]): this {
    return this.start(id).append(PR_OBSERVED, id, pr, { card_id: id, base: 'main', head: HEAD, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false, paths: diff, pathsTruncated: false }, HEAD)
  }

  start(id: number): this {
    return this.append(CARD_STARTED, id, null, {})
  }

  beat(id: number): this {
    return this.append(SESSION_HEARTBEAT, id, null, { step: 'answer', session: `s-${id}` })
  }

  wait(need: 'decision' | 'merge' | 'command', binding: WaitBinding): string {
    const command = need === 'merge' ? {} : { command: cardDecisionCommand(binding.card ?? WAITING_CARD) }
    const id = openOwnerWait(this.db, TS, 'policy', { need, text: `the owner is asked for a ${need}`, ...command, ...binding })
    this.reduced()
    expect(cardBusOnTheFake(this.db).openOwnerWaits().map(wait => wait.id)).toContain(id)
    return id
  }

  answer(wait: string): this {
    closeOwnerWait(this.db, TS, 'owner', wait, 'go on', 1)
    return this.reduced()
  }

  candidates(): number[] {
    return launchCandidates(LAUNCH_BUS.launches(this.db), () => false, () => NOW_MS, () => {}, [], () => LANES, FREE_MACHINE).map(candidate => candidate.cardId).sort()
  }

  holds(): Record<number, string> {
    return Object.fromEntries(startableCards(LAUNCH_BUS.launches(this.db), () => false, () => NOW_MS, [], () => LANES, FREE_MACHINE).map(card => [card.cardId, card.hold.kind]))
  }

  startHoldOf(id: number): string | null {
    const hold = startHold(LAUNCH_BUS.launches(this.db), id, LANES, FREE_MACHINE, NOW_MS, [])
    return hold === null ? null : holdReason(hold)
  }

  tick(machine: MachineReader): this {
    const launches = LAUNCH_BUS.launches(this.db)
    launchCandidates(launches, () => false, () => NOW_MS, laneOverlapRecorder(launches, TS, ACTOR), [], () => LANES, machine)
    return this.reduced()
  }

  heldReasons(id: number): unknown[] {
    return LAUNCH_BUS.slicesOf(this.db).slice(LANE_HELD, ['lane', 'card', 'hold', 'reason']).filter(row => row.card === id).map(row => row.fields.reason)
  }

  boardLines(): string[] {
    return plannedStallLines(BOARD_BUS, LAUNCH_STALLS, this.db, new Date(NOW_MS))
  }

  private append(type: string, cardId: number, pr: number | null, payload: Record<string, unknown>, head: string | null = null): this {
    appendEvent(this.db, { ts: TS, type, actor: 'policy', cardId, pr, head, dedupeKey: `${type}:${cardId}`, payload, legacy: false })
    return this.reduced()
  }

  private reduced(): this {
    reduce(this.db, 'pending', projectionsOnTheFake())
    return this
  }
}

function withOpenPr(): Bench {
  return new Bench().admit(WAITING_CARD, [SHARED_PATH]).openPr(WAITING_CARD, WAITING_PR, [SHARED_PATH]).admit(OVERLAPPING, [SHARED_PATH])
}

function waitingLine(id: number, wait: string): string {
  return `#${id} overlaps #${WAITING_CARD} on ${SHARED_PATH}: open PR #${WAITING_PR} waits for the owner on ${wait} and does not hold the start`
}

describe('an open pull request that waits for the owner holds no start', () => {
  it('a card that overlaps an open pull request starts while that pull request waits for an answer of the owner', () => {
    const bench = withOpenPr()
    expect(bench.candidates()).toEqual([])

    bench.wait('decision', { card: WAITING_CARD })

    expect(bench.candidates()).toEqual([OVERLAPPING])
    expect(bench.holds()).toEqual({ [OVERLAPPING]: 'none' })
    expect(bench.startHoldOf(OVERLAPPING)).toBeNull()
  })

  it('a card that overlaps an open pull request starts while that pull request waits for a merge by the owner', () => {
    const bench = withOpenPr()
    expect(bench.candidates()).toEqual([])

    bench.wait('merge', { pr: WAITING_PR })

    expect(bench.candidates()).toEqual([OVERLAPPING])
  })

  it('a pull request in review or in fixes holds its files while the one beside it that waits for the owner does not', () => {
    const bench = withOpenPr()
      .admit(REVIEWED_CARD, [REVIEWED_PATH])
      .openPr(REVIEWED_CARD, REVIEWED_PR, [REVIEWED_PATH])
      .admit(3150, [REVIEWED_PATH])
    bench.wait('decision', { card: WAITING_CARD })

    expect(bench.candidates()).toEqual([OVERLAPPING])
    expect(bench.holds()).toEqual({ [OVERLAPPING]: 'none', 3150: 'open-pr' })
  })

  it('after the answer the hold is back for a card that has not started, and a card started during the wait goes on', () => {
    const bench = withOpenPr().admit(3150, [SHARED_PATH, 'scripts/other.ts'])
    const wait = bench.wait('decision', { card: WAITING_CARD })
    expect(bench.candidates()).toEqual([OVERLAPPING])

    bench.start(OVERLAPPING).answer(wait)

    expect(bench.candidates()).toEqual([])
    expect(bench.holds()).toEqual({ 3150: 'open-pr' })
    expect(cardBusOnTheFake(bench.db).cardsWithAState().get(OVERLAPPING)).toBe('running')
  })

  it('lane.held and the board name the pull request that waits for the owner and does not hold the start', () => {
    const bench = withOpenPr()
    const wait = bench.wait('decision', { card: WAITING_CARD })
    const line = waitingLine(OVERLAPPING, wait)

    bench.tick(FULL_MACHINE)

    expect(bench.heldReasons(OVERLAPPING)).toEqual([`every session slot of the machine is taken; beside it, ${line}`])
    expect(bench.boardLines()).toContain(line)
    expect(bench.answer(wait).boardLines().join('\n')).not.toContain('waits for the owner')
  })

  it('a waiting card with a live session keeps its files', () => {
    const bench = withOpenPr().beat(WAITING_CARD)
    bench.wait('decision', { card: WAITING_CARD })

    expect(bench.candidates()).toEqual([])
    expect(bench.boardLines().join('\n')).not.toContain('waits for the owner')
  })

  it.each([
    ['a wait whose decision is recorded', 'decision', { card: WAITING_CARD, decision: 'D-441' }],
    ['a wait of another need', 'command', { card: WAITING_CARD }],
    ['a merge wait of another pull request of the card', 'merge', { card: WAITING_CARD, pr: REVIEWED_PR }],
    ['a wait of another card', 'decision', { card: OVERLAPPING }],
  ] as const)('%s releases nothing', (_name, need, binding) => {
    const bench = withOpenPr()
    bench.wait(need, binding)

    expect(bench.candidates()).toEqual([])
  })

  it('a waiting card that runs with no open pull request keeps its files', () => {
    const bench = new Bench().admit(WAITING_CARD, [SHARED_PATH]).start(WAITING_CARD).admit(OVERLAPPING, [SHARED_PATH])
    bench.wait('decision', { card: WAITING_CARD })

    expect(bench.candidates()).toEqual([])
  })

  it('a lane held by the machine is recorded again only when the note on the waiting pull request changes', () => {
    const machineHolds = (live: number): MachineReader => ({ ...FULL_MACHINE, held: () => ({ live, limit: LANES }) })
    const bench = withOpenPr()
    const wait = bench.wait('decision', { card: WAITING_CARD })
    bench.tick(machineHolds(LANES)).tick(machineHolds(LANES + 1))
    expect(bench.heldReasons(OVERLAPPING)).toEqual([expect.stringContaining(waitingLine(OVERLAPPING, wait))])

    const second = bench.wait('merge', { card: WAITING_CARD, pr: WAITING_PR })
    bench.tick(machineHolds(LANES + 1))

    expect(bench.heldReasons(OVERLAPPING)).toHaveLength(2)
    expect(bench.heldReasons(OVERLAPPING)[1]).toContain(`on ${wait}, ${second} and does not hold the start`)
  })
})
