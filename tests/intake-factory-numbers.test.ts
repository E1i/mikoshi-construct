import type { GhResponse, GitHub, GitHubPut } from '../scripts/ports/github.js'
import type { RequestTools } from '../scripts/window/window-requests.js'
import type { IntakeOptions, IntakeResult } from '../src/commands/intake/index.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { runMain } from 'citty'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { archivePathOf } from '../scripts/core/bus-path.js'
import { appendCardEvent } from '../scripts/core/card-bodies.js'
import { SESSION_HEARTBEAT } from '../scripts/core/events.js'
import { cardBodyReadsOf } from '../scripts/core/repositories/card-body-repository.js'
import { recutRecordsOf } from '../scripts/core/repositories/pull-request-repository.js'
import { Rejection } from '../scripts/core/stored-event.js'
import * as intake from '../scripts/intake/bus-intake.js'
import { busHeldCards } from '../scripts/intake/bus-intake.js'
import { cardContract } from '../scripts/intake/card-contract.js'
import { launchWaitsOf } from '../scripts/nodes/launch/lane-assign.js'
import { RoundLimitRecutter } from '../scripts/nodes/review/pr-close.js'
import { BusDecisions } from '../scripts/policy/decisions/index.js'
import { BOARD_PAGE_BUS } from '../scripts/tests/bus/board-on-fake.js'
import { busOnFakeStore, FakeArchiveStore, intakeOnFakeStore, intakePortsOnFakeStore, recutBusOnFakeStore, windowRequestBusOnFakeStore } from '../scripts/tests/bus/bus-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, LAUNCH_BUS, projectionsOnTheFake } from '../scripts/tests/bus/merge-bench.js'
import { requestFromWindow, runRequest, WindowRequests } from '../scripts/tests/bus/window-requests-on.js'
import { parkingFileText, parseParkingFile } from '../src/card/parking.js'
import { textSha } from '../src/card/text-sha.js'
import { visualLineOf } from '../src/card/visual-only.js'
import { createMain } from '../src/command-tree.js'
import { admittedRecord, INTAKE_EXIT, runIntake } from '../src/commands/intake/index.js'
import { nextCardNumbers } from '../src/commands/intake/numbers.js'

const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const busIntakePorts = intakePortsOnFakeStore(intakeOnFakeStore(Rejection, { intake, contract: BUS_CONTRACT, cardsOf: cardBusOnTheFake }), { decisionsOf: db => new BusDecisions(db), waitsOf: db => launchWaitsOf(LAUNCH_BUS.launches(db)) })
const RECUT_BUS = recutBusOnFakeStore(Rejection, BUS_CONTRACT, cardBusOnTheFake)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })

const A_MAX = 1450
const B_MAX = 29
const B_NEXT = B_MAX + 1
const B_PR = 5
const NOW = new Date('2026-11-04T10:00:00.000Z')
const GOAL_FILE = 'src/commands/board/goal.ts'
const roots: string[] = []

function heldCards(db: DatabaseSync): ReturnType<typeof busHeldCards> {
  return busHeldCards(db, { cards: cardBusOnTheFake(db), cardIdsInEvents: () => WINDOW_REQUEST_BUS.cardIdsInEvents(db), slicesOf: RECUT_BUS.slicesOf })
}
const buses: DatabaseSync[] = []

afterEach(() => {
  for (const db of buses.splice(0))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function cardText(id: number): string {
  return parkingFileText({
    card: `#${id} a-card [implement/netwatch/M/cheap/auto] · depends — · blocks —`,
    branch: `feat/card-${id}`,
    touches: [GOAL_FILE, 'docs/cli.md'],
    continue: 'stop',
    who: 'shift',
    body: ['Make the plan line right.', '', 'Witnesses:', '- pnpm exec vitest run tests/board.test.ts'].join('\n'),
  })
}

function admitInto(db: DatabaseSync, cardId: number): void {
  const text = cardText(cardId)
  const parsed = parseParkingFile(`${cardId}.md`, text)
  if (parsed.kind === 'refused')
    throw new Error(parsed.reason)
  appendCardEvent(BUS_CONTRACT, db, 'worker:intake:test', admittedRecord({ id: cardId, file: `${cardId}.md`, line: parsed.parked.task.card.line, who: parsed.parked.who, unclear: [], corrections: [], seam: [], risk: [], slices: [], text }, 'auto', NOW))
  reduce(db, 'pending', projectionsOnTheFake())
}

function factoryBus(root: string, name: string, cardId: number): DatabaseSync {
  const db = openBus(path.join(root, name, 'bus.db'))
  buses.push(db)
  admitInto(db, cardId)
  return db
}

interface Factories { root: string, parking: string, a: DatabaseSync, b: DatabaseSync }

function twoFactoriesSideBySide(): Factories {
  const root = mkdtempSync(path.join(tmpdir(), 'intake-factory-numbers-'))
  roots.push(root)
  mkdirSync(path.join(root, 'A'))
  mkdirSync(path.join(root, 'B'))
  const parking = path.join(root, 'parking')
  mkdirSync(parking)
  writeFileSync(path.join(parking, `${A_MAX}.md`), '')
  mkdirSync(path.join(root, 'src'))
  writeFileSync(path.join(root, 'src/a.ts'), '')
  return { root, parking, a: factoryBus(root, 'A', A_MAX), b: factoryBus(root, 'B', B_MAX) }
}

function cardsIn(db: DatabaseSync): number[] {
  const rows = db.prepare('SELECT DISTINCT card_id FROM events WHERE card_id IS NOT NULL ORDER BY card_id').all() as { card_id: number }[]
  return rows.map(row => row.card_id)
}

function answered(body: unknown, status = 200): GhResponse {
  return { status, headers: {}, body }
}

function notWired(): never {
  throw new Error('recording foreign numbers needs no other tool')
}

const NO_TOOLS: RequestTools = { treeOf: notWired, exists: notWired, cutTree: notWired, dryRunOf: notWired, addDecision: notWired, causeHolds: notWired, closePr: notWired, closeDropped: () => [] }

function requests(db: DatabaseSync): WindowRequests {
  return new WindowRequests(db, () => NOW, NO_TOOLS, WINDOW_REQUEST_BUS)
}

function recordForeign(db: DatabaseSync, ids: readonly number[]): void {
  expect(runRequest(WINDOW_REQUEST_BUS, ['numbers.foreign', '--ids', ids.join(',')], db, NOW, 'test', () => {})).toBe(0)
  expect(requests(db).run()).toMatchObject([{ kind: 'done' }])
  reduce(db, 'pending', projectionsOnTheFake())
}

function eventsOfType(db: DatabaseSync, type: string): { actor: string, payload: string }[] {
  return db.prepare('SELECT actor, payload FROM events WHERE type = ?').all(type) as { actor: string, payload: string }[]
}

interface OneFactory { root: string, parking: string, db: DatabaseSync }

function busWithForeignRow(ids: readonly number[]): OneFactory {
  const { root, parking, b } = twoFactoriesSideBySide()
  for (const id of ids)
    admitInto(b, id)
  return { root, parking, db: b }
}

function admittedFrom(factory: OneFactory, taken: string): unknown {
  const draft = path.join(factory.root, 'draft.json')
  writeFileSync(draft, JSON.stringify({ choices: [], choicesChecked: 'the drafted paths were read', cards: [{ name: 'number-card', kind: 'implement', milestone: 'runner', size: 'S', contour: 'cheap', decision: 'owner', touches: ['src/a.ts'], task: 'The card takes the number of its own row.', witnesses: ['`pnpm run quality` is green'] }] }))
  const ports = busIntakePorts(factory.db, 'test')
  return runIntake({ draft, taken: '-', readStdin: () => taken, parking: factory.parking, parkingRoot: factory.parking, dir: factory.root, dryRun: false, autoConfirm: true, events: ports.cardEvents, cardStates: ports.cardStates })
}

const FOREIGN_ROW = [1451, 1452, 1453, 1454, 1455, 1456, 1457, 1458, 1459]
const OWN_MAX_OUTSIDE = 31
const OWN_NEXT = OWN_MAX_OUTSIDE + 1

describe('a recorded foreign id does not move the row of the factory', () => {
  it('a bus with a recorded foreign high id gives the next card in its own row', () => {
    const factory = busWithForeignRow(FOREIGN_ROW)
    recordForeign(factory.db, FOREIGN_ROW)

    expect(admittedFrom(factory, String(OWN_MAX_OUTSIDE))).toMatchObject({ status: 'written', cards: [{ id: OWN_NEXT }] })
  })

  it('a bus with no record keeps following its highest id', () => {
    const factory = busWithForeignRow(FOREIGN_ROW)

    expect(admittedFrom(factory, String(OWN_MAX_OUTSIDE))).toMatchObject({ status: 'written', cards: [{ id: FOREIGN_ROW.at(-1)! + 1 }] })
  })

  it('a recut in a bus with a recorded foreign high id takes the next number of its own row', () => {
    const { db } = busWithForeignRow(FOREIGN_ROW)
    recordForeign(db, FOREIGN_ROW)
    const pull = { state: 'open', head: { ref: `feat/card-${B_MAX}` }, base: { ref: 'main' }, body: `#${B_MAX} a-card [implement/netwatch/M/cheap/auto] · depends — · blocks —` }
    const gitHub: GitHub = endpoint => answered(endpoint.includes('/issues?') ? [{ number: OWN_MAX_OUTSIDE }] : pull)
    const recutter = new RoundLimitRecutter({ repository: recutRecordsOf(db, RECUT_BUS), gitHub, post: () => answered({ number: OWN_NEXT + 1 }, 201), patch: () => answered({}), clock: () => NOW, cardStates: () => heldCards(db), closedWaits: () => cardBusOnTheFake(db).closedWaitIds() })

    const outcome = recutter.recut({ cardId: B_MAX, pr: B_PR, head: 'b'.repeat(40), findings: [`${GOAL_FILE}:planLine prints the wrong count`] })

    expect(outcome).toMatchObject({ kind: 'recut', cards: [B_MAX, OWN_NEXT] })
  })

  it('the own row skips a number a recorded foreign card holds', () => {
    const factory = busWithForeignRow([OWN_NEXT, ...FOREIGN_ROW])
    recordForeign(factory.db, [OWN_NEXT, ...FOREIGN_ROW])

    expect(admittedFrom(factory, String(OWN_MAX_OUTSIDE))).toMatchObject({ status: 'written', cards: [{ id: OWN_NEXT + 1 }] })
  })

  it('a run of numbers clears a recorded foreign card whole, because a recut counts up from its first', () => {
    const { db } = busWithForeignRow([OWN_NEXT + 1])
    recordForeign(db, [OWN_NEXT + 1])

    expect(nextCardNumbers(heldCards(db), [OWN_MAX_OUTSIDE], 2)).toEqual([OWN_NEXT + 2, OWN_NEXT + 3])
  })

  it('a recorded card stays in the bus with its state', () => {
    const { db } = busWithForeignRow(FOREIGN_ROW)
    const before = new Map(heldCards(db))

    recordForeign(db, FOREIGN_ROW)

    expect(new Map(heldCards(db))).toEqual(before)
  })

  it('the request writes one event under the name of the window that asked', () => {
    const { db } = busWithForeignRow(FOREIGN_ROW)

    recordForeign(db, FOREIGN_ROW)

    expect(eventsOfType(db, 'numbers.foreign').map(event => ({ actor: event.actor, ids: (JSON.parse(event.payload) as { ids: number[] }).ids }))).toEqual([{ actor: 'worker:window:test', ids: FOREIGN_ROW }])
  })

  it.each([[[]], [['--ids']], [['--ids', 'abc']], [['--ids', '0,1451']]])('the command with %j prints the usage and writes nothing', (flags) => {
    const { db } = busWithForeignRow(FOREIGN_ROW)

    expect(runRequest(WINDOW_REQUEST_BUS, ['numbers.foreign', ...flags], db, NOW, 'test', () => {})).toBe(2)
    expect(eventsOfType(db, 'window.request')).toEqual([])
  })

  it.each([[undefined], [[]], [[0]], [['1451']], [[1.5]]])('a request naming ids %j is refused with its reason and records nothing', (ids) => {
    const { db } = busWithForeignRow(FOREIGN_ROW)
    const request = requestFromWindow(WINDOW_REQUEST_BUS, db, NOW.toISOString(), 'test', { kind: 'numbers.foreign', ids })

    expect(requests(db).run()).toEqual([{ kind: 'refused', request, detail: 'numbers.foreign needs --ids, a list of positive card numbers' }])
    expect(eventsOfType(db, 'numbers.foreign')).toEqual([])
  })
})

describe('a card number comes from the factory it is admitted into', () => {
  it('admit into B takes the max of B plus one', () => {
    const { root, parking, a, b } = twoFactoriesSideBySide()
    const draft = path.join(root, 'draft.json')
    writeFileSync(draft, JSON.stringify({ choices: [], choicesChecked: 'the drafted paths were read', cards: [{ name: 'number-card', kind: 'implement', milestone: 'runner', size: 'S', contour: 'cheap', decision: 'owner', touches: ['src/a.ts'], task: 'The card takes the number of its own factory.', witnesses: ['`pnpm run quality` is green'] }] }))
    const ports = busIntakePorts(b, 'test')

    const result = runIntake({ draft, taken: '-', readStdin: () => '1', parking, parkingRoot: parking, dir: root, dryRun: false, autoConfirm: true, events: ports.cardEvents, cardStates: ports.cardStates })

    expect(result).toMatchObject({ status: 'written', cards: [{ id: B_NEXT }] })
    expect(cardsIn(b)).toEqual([B_MAX, B_NEXT])
    expect(cardsIn(a)).toEqual([A_MAX])
  })

  it('recut into B takes the max of B plus one', () => {
    const { a, b } = twoFactoriesSideBySide()
    const head = `feat/card-${B_MAX}`
    const pull = { state: 'open', head: { ref: head }, base: { ref: 'main' }, body: `#${B_MAX} a-card [implement/netwatch/M/cheap/auto] · depends — · blocks —` }
    const gitHub: GitHub = endpoint => answered(endpoint.includes('/issues?') ? [{ number: B_PR }] : pull)
    const post: GitHubPut = () => answered({ number: B_PR + 1 }, 201)
    const patch: GitHubPut = () => answered({})
    const recutter = new RoundLimitRecutter({ repository: recutRecordsOf(b, RECUT_BUS), gitHub, post, patch, clock: () => NOW, cardStates: () => heldCards(b), closedWaits: () => cardBusOnTheFake(b).closedWaitIds() })

    const outcome = recutter.recut({ cardId: B_MAX, pr: B_PR, head: 'b'.repeat(40), findings: [`${GOAL_FILE}:planLine prints the wrong count`] })

    expect(outcome).toMatchObject({ kind: 'recut', cards: [B_MAX, B_NEXT] })
    expect(cardsIn(b)).toEqual([B_MAX, B_NEXT])
    expect(cardsIn(a)).toEqual([A_MAX])
  })
})

describe('a draft is admitted once', () => {
  const FIRST = B_NEXT
  const TASK = 'The card is admitted once.\n\nIts second paragraph belongs to the task.'
  const CARD = { name: 'once-card', kind: 'implement', milestone: 'runner', size: 'S', contour: 'cheap', decision: 'owner', who: 'shift', touches: ['src/a.ts'], task: TASK, witnesses: ['`pnpm run quality` is green'] }
  const FIELD_WITNESS = { id: 'W1', run: 'grep -q done src/a.ts', test: null, head: 'pass', base: 'fail', proves: 'the card' }

  function eventCount(db: DatabaseSync): number {
    return (db.prepare('SELECT COUNT(*) AS n FROM events').get() as { n: number }).n
  }

  function factory(): OneFactory {
    const { root, parking, b } = twoFactoriesSideBySide()
    return { root, parking, db: b }
  }

  function admitDraft({ root, parking, db }: OneFactory, cards: readonly Record<string, unknown>[], options: Partial<IntakeOptions> = {}): IntakeResult {
    const draft = path.join(root, 'draft.json')
    writeFileSync(draft, JSON.stringify({ choices: [], choicesChecked: 'the drafted paths were read', cards }))
    const ports = busIntakePorts(db, 'test')
    const result = runIntake({ draft, taken: '-', readStdin: () => '1', parking, parkingRoot: parking, dir: root, dryRun: false, autoConfirm: true, events: ports.cardEvents, cardStates: ports.cardStates, admissions: ports.cardAdmissions, ...options })
    reduce(db, 'pending', projectionsOnTheFake())
    return result
  }

  function refusalNaming(name: string, id: number, state: string): string {
    return `${name}: already admitted as #${id} (${state}) with the same task text; edit that card with pnpm bus:request amend --card ${id}`
  }

  function stateOf(db: DatabaseSync, id: number): string {
    return heldCards(db).get(String(id))!
  }

  it.each([
    ['text witnesses', CARD],
    ['witness fields', { ...CARD, witnesses: [FIELD_WITNESS] }],
    ['a runs line', { ...CARD, runs: ['tests/a.test.ts'] }],
  ])('the same draft admitted twice is refused and names the card it already is: %s', (_, card) => {
    const one = factory()
    expect(admitDraft(one, [card])).toMatchObject({ status: 'written', cards: [{ id: FIRST }] })
    const before = eventCount(one.db)

    expect(admitDraft(one, [card])).toEqual({ status: 'refused', refusal: 'invalid', detail: [refusalNaming(CARD.name, FIRST, stateOf(one.db, FIRST))] })
    expect(eventCount(one.db)).toBe(before)
  })

  it.each(['merged', 'closed', 'dropped'])('a card in state %s still refuses its draft', (state) => {
    const one = factory()
    admitDraft(one, [CARD])

    expect(admitDraft(one, [CARD], { cardStates: () => new Map([[String(FIRST), state]]) })).toEqual({ status: 'refused', refusal: 'invalid', detail: [refusalNaming(CARD.name, FIRST, state)] })
  })

  function archive(db: DatabaseSync, card: number, state: string): void {
    const twoDaysOn = Date.now() + 2 * 24 * 60 * 60_000
    expect(new FakeArchiveStore(DatabaseSync).archiveClosedCards(db, archivePathOf(db.location()!), () => [{ card, state, prs: [], openPr: false, openWait: false }], twoDaysOn)).toBe(1)
    expect(eventsOfType(db, 'card.admitted').some(event => event.payload.includes(`#${card} `))).toBe(false)
  }

  it.each(['merged', 'closed', 'dropped'])('a %s card moved to the archive still refuses its draft and keeps its number', (state) => {
    const one = factory()
    admitDraft(one, [CARD])
    archive(one.db, FIRST, state)
    const before = eventCount(one.db)

    expect(admitDraft(one, [CARD])).toEqual({ status: 'refused', refusal: 'invalid', detail: [refusalNaming(CARD.name, FIRST, state)] })
    expect(eventCount(one.db)).toBe(before)
    expect(admitDraft(one, [{ ...CARD, task: 'Another change.' }])).toMatchObject({ status: 'written', cards: [{ id: FIRST + 1 }] })
  })

  it('an archived card that keeps an event in the live journal is named with its archived state', () => {
    const one = factory()
    admitDraft(one, [CARD])
    archive(one.db, FIRST, 'merged')

    expect(admitDraft(one, [CARD], { cardStates: () => new Map([[String(FIRST), 'held']]) })).toMatchObject({ detail: [refusalNaming(CARD.name, FIRST, 'merged')] })
  })

  it('the archive is found on a Node whose database has no location()', () => {
    const one = factory()
    admitDraft(one, [CARD])
    archive(one.db, FIRST, 'merged')
    Object.defineProperty(one.db, 'location', { value: undefined })

    expect(admitDraft(one, [CARD])).toEqual({ status: 'refused', refusal: 'invalid', detail: [refusalNaming(CARD.name, FIRST, 'merged')] })
  })

  function admitAgain(db: DatabaseSync, task: string, recorded: Record<string, unknown> = {}): void {
    const text = cardText(FIRST).replace('a-card', CARD.name).replace('Make the plan line right.', task)
    const card = text.split('\n')[0]!.replace(/^card: /, '')
    appendCardEvent(BUS_CONTRACT, db, 'worker:intake:test', { type: 'card.admitted', cardId: FIRST, ts: NOW.toISOString(), dedupeKey: `again:${task}`, payload: { card, text, textSha: textSha(text), ...recorded } })
    reduce(db, 'pending', projectionsOnTheFake())
  }

  it('a card admitted again after its archive is compared by its live body, not by the archived one', () => {
    const one = factory()
    admitDraft(one, [CARD])
    archive(one.db, FIRST, 'merged')
    const amended = 'The task the card was admitted with again.'
    admitAgain(one.db, amended)

    expect(admitDraft(one, [{ ...CARD, task: amended }], { dryRun: true })).toMatchObject({ status: 'refused', detail: [refusalNaming(CARD.name, FIRST, stateOf(one.db, FIRST))] })
    expect(admitDraft(one, [CARD], { dryRun: true })).toMatchObject({ status: 'dryRun' })
  })

  it('an admission whose text is not the one its sha was taken from refuses no draft', () => {
    const one = factory()
    admitAgain(one.db, TASK, { textSha: textSha('another text') })
    expect(admitDraft(one, [CARD], { dryRun: true })).toMatchObject({ status: 'dryRun' })

    admitAgain(one.db, `${TASK}\n`)
    expect(admitDraft(one, [CARD], { dryRun: true })).toMatchObject({ status: 'refused' })
  })

  it('an archived foreign card does not move the row of the factory', () => {
    const one = busWithForeignRow(FOREIGN_ROW)
    recordForeign(one.db, FOREIGN_ROW)
    archive(one.db, FOREIGN_ROW.at(-1)!, 'merged')

    expect(admitDraft(one, [CARD])).toMatchObject({ status: 'written', cards: [{ id: B_NEXT }] })
  })

  it('the admissions of the bus are read once, however many cards it holds', () => {
    function readsOfADraft(cards: number): number {
      const one = factory()
      for (let index = 0; index < cards; index += 1)
        admitInto(one.db, FIRST + index)
      let reads = 0
      const counted = { ...BUS_CONTRACT, events: (...asked: Parameters<typeof BUS_CONTRACT.events>) => {
        reads += 1
        return BUS_CONTRACT.events(...asked)
      } }
      const admissions = intakeOnFakeStore(Rejection, { intake, contract: counted, cardsOf: cardBusOnTheFake }).busCardAdmissions(one.db)
      expect(admitDraft(one, [CARD], { admissions, dryRun: true })).toMatchObject({ status: 'dryRun' })
      return reads
    }

    expect([readsOfADraft(1), readsOfADraft(6)]).toEqual([1, 1])
  })

  it('a repeated draft is refused as admitted before any later check of the draft judges it', () => {
    const one = factory()
    admitDraft(one, [CARD])
    writeFileSync(path.join(one.root, 'construct.json'), JSON.stringify({ milestones: ['another'] }))

    expect(admitDraft(one, [{ ...CARD, task: 'Another change.' }])).toMatchObject({ status: 'refused', detail: [expect.stringContaining('milestone')] })
    expect(admitDraft(one, [CARD])).toMatchObject({ status: 'refused', detail: [refusalNaming(CARD.name, FIRST, stateOf(one.db, FIRST))] })
  })

  it('whitespace around the task does not make another draft', () => {
    const one = factory()
    admitDraft(one, [CARD])

    expect(admitDraft(one, [{ ...CARD, task: `  ${TASK}\n\n` }])).toMatchObject({ status: 'refused', detail: [refusalNaming(CARD.name, FIRST, stateOf(one.db, FIRST))] })
  })

  it.each([
    ['a witness list', 'Witnesses:\n- the old one'],
    ['witness fields', 'witnesses: [{"id":"W1"}]'],
    ['a runs line', 'runs: ["tests/a.test.ts"]'],
  ])('an admitted task that itself holds %s is not the shorter task before it', (_, quoted) => {
    const one = factory()
    const longer = { ...CARD, task: `${TASK}\n\n${quoted}` }
    admitInto(one.db, FIRST)
    const text = cardText(FIRST).replace('a-card', CARD.name).replace('Make the plan line right.', longer.task)
    const known = { id: FIRST, card: text.split('\n')[0]!.replace(/^card: /, ''), text, archived: null }
    const admissions = Object.assign(() => null, { everAdmitted: () => [known] })

    expect(admitDraft(one, [CARD], { admissions, dryRun: true })).toMatchObject({ status: 'dryRun' })
    expect(admitDraft(one, [longer], { admissions, dryRun: true })).toMatchObject({ status: 'refused', detail: [refusalNaming(CARD.name, FIRST, stateOf(one.db, FIRST))] })
  })

  it('one repeated card refuses the whole draft and a new card beside it takes no number', () => {
    const one = factory()
    admitDraft(one, [CARD])
    const before = eventCount(one.db)

    expect(admitDraft(one, [{ ...CARD, name: 'new-card', task: 'Something new.' }, CARD])).toEqual({ status: 'refused', refusal: 'invalid', detail: [refusalNaming(CARD.name, FIRST, stateOf(one.db, FIRST))] })
    expect(eventCount(one.db)).toBe(before)
  })

  it.each([
    ['the same name with another task', { ...CARD, task: 'Another change.' }],
    ['the same name with only the first paragraph of the task', { ...CARD, task: 'The card is admitted once.' }],
    ['the same name with a longer task', { ...CARD, task: `${TASK}\n\nAnd a third one.` }],
    ['the same task under another name', { ...CARD, name: 'once-card-again' }],
    ['the same task under the first word of the name', { ...CARD, name: 'once' }],
  ])('%s is a card of its own', (_, card) => {
    const one = factory()
    admitDraft(one, [CARD])

    expect(admitDraft(one, [card])).toMatchObject({ status: 'written', cards: [{ id: FIRST + 1 }] })
  })

  it('a draft whose admitted body carries the visual line intake derived is refused', () => {
    const one = factory()
    writeFileSync(path.join(one.root, 'construct.json'), JSON.stringify({ visual: { name: 'vue', styles: ['look/**'], markup: [], logic: [] } }))
    mkdirSync(path.join(one.root, 'look'), { recursive: true })
    writeFileSync(path.join(one.root, 'look/field.css'), 'a {}\n')
    const card = { ...CARD, touches: ['look/field.css'], witnesses: ['W1: `node scripts/construct/geometry-witness.mjs field` is green'] }
    expect(admitDraft(one, [card])).toMatchObject({ status: 'written', cards: [{ id: FIRST }] })
    expect(busIntakePorts(one.db, 'test').cardAdmissions(FIRST)?.text).toContain(`${TASK}\n\nvisual: vue`)
    const before = eventCount(one.db)

    expect(admitDraft(one, [card])).toEqual({ status: 'refused', refusal: 'invalid', detail: [refusalNaming(CARD.name, FIRST, stateOf(one.db, FIRST))] })
    expect(eventCount(one.db)).toBe(before)
  })

  it.each([['before', 'after'], ['after', 'before']])('a visual adapter declared only %s the admission, not %s it, does not make another draft', (declared) => {
    const one = factory()
    const config = path.join(one.root, 'construct.json')
    const declare = (): void => writeFileSync(config, JSON.stringify({ visual: { name: 'vue', styles: ['look/**'], markup: [], logic: [] } }))
    mkdirSync(path.join(one.root, 'look'), { recursive: true })
    writeFileSync(path.join(one.root, 'look/field.css'), 'a {}\n')
    const card = { ...CARD, touches: ['look/field.css'], witnesses: ['W1: `node scripts/construct/geometry-witness.mjs field` is green'] }
    if (declared === 'before')
      declare()
    expect(admitDraft(one, [card])).toMatchObject({ status: 'written', cards: [{ id: FIRST }] })
    expect(busIntakePorts(one.db, 'test').cardAdmissions(FIRST)?.text?.includes('\nvisual: vue')).toBe(declared === 'before')
    if (declared === 'before')
      rmSync(config)
    else
      declare()

    expect(admitDraft(one, [card])).toMatchObject({ status: 'refused', detail: [refusalNaming(CARD.name, FIRST, stateOf(one.db, FIRST))] })
  })

  it('a task that ends with a visual line written by hand is not the shorter task before it', () => {
    const one = factory()
    admitDraft(one, [CARD])

    expect(admitDraft(one, [{ ...CARD, task: `${TASK}\n\nvisual: written by hand` }])).toMatchObject({ status: 'written', cards: [{ id: FIRST + 1 }] })
  })

  it('a draft that already carries the derived visual line is the card admitted without it', () => {
    const one = factory()
    admitDraft(one, [CARD])
    const derived = visualLineOf({ name: 'vue', styles: ['look/**'], markup: [], logic: [] }, ['look/field.css'], ['`node scripts/construct/geometry-witness.mjs field`'])
    expect(derived).not.toBeNull()

    expect(admitDraft(one, [{ ...CARD, task: `${TASK}\n\n${derived}` }])).toMatchObject({ status: 'refused', detail: [refusalNaming(CARD.name, FIRST, stateOf(one.db, FIRST))] })
  })

  it('a draft the intake cut into slices is refused by the slices it became', () => {
    const one = factory()
    const touches = ['scripts/core/queue.ts', 'scripts/core/inbox.ts']
    mkdirSync(path.join(one.root, 'scripts/core'), { recursive: true })
    writeFileSync(path.join(one.root, touches[0]!), 'import { inboxOf } from \'./inbox.js\'\n')
    writeFileSync(path.join(one.root, touches[1]!), '')
    const card = { ...CARD, touches }
    expect(admitDraft(one, [card])).toMatchObject({ status: 'written', cards: [{ id: FIRST }, { id: FIRST + 1 }] })
    const before = eventCount(one.db)

    expect(admitDraft(one, [card])).toEqual({ status: 'refused', refusal: 'invalid', detail: [refusalNaming('once-card-slice-1', FIRST, stateOf(one.db, FIRST)), refusalNaming('once-card-slice-2', FIRST + 1, stateOf(one.db, FIRST + 1))] })
    expect(eventCount(one.db)).toBe(before)
  })

  it('with no admissions port the check is skipped', () => {
    const one = factory()
    admitDraft(one, [CARD])

    expect(admitDraft(one, [CARD], { admissions: undefined })).toMatchObject({ status: 'written', cards: [{ id: FIRST + 1 }] })
  })

  it('construct intake hands the admissions of the bus to the draft', async () => {
    const one = factory()
    admitDraft(one, [CARD])
    const before = eventCount(one.db)
    const taken = path.join(one.root, 'taken.txt')
    writeFileSync(taken, '1')
    const written: string[] = []
    const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
      written.push(String(chunk))
      return true
    })
    const previousExit = process.exitCode
    try {
      await runMain(createMain(() => BOARD_PAGE_BUS.board, busIntakePorts(one.db, 'test')), { rawArgs: ['intake', '--plain', '--draft', path.join(one.root, 'draft.json'), '--taken', taken, '--parking', one.parking, '--dir', one.root, '--autoConfirm'] })
      expect(process.exitCode).toBe(INTAKE_EXIT.refused)
    }
    finally {
      write.mockRestore()
      process.exitCode = previousExit
    }
    expect(written.join('')).toContain(refusalNaming(CARD.name, FIRST, stateOf(one.db, FIRST)))
    expect(eventCount(one.db)).toBe(before)
  })
})

describe('the held cards and the card contract read the card asked for', () => {
  const BEATEN = B_MAX + 1
  const ONLY_IN_EVENTS = B_MAX + 7

  function sessionBeat(db: DatabaseSync, cardId: number, ms: number, session: string): void {
    appendEvent(db, { ts: new Date(NOW.getTime() + ms).toISOString(), type: SESSION_HEARTBEAT, actor: 'worker:launch:test', cardId, pr: null, head: null, dedupeKey: `${SESSION_HEARTBEAT}:${cardId}:${session}`, payload: { step: 'launch', session }, legacy: false })
  }

  it('a card with a bus state keeps that state, and a card seen only in events is held without one', () => {
    const { b } = twoFactoriesSideBySide()
    const state = (b.prepare('SELECT state FROM cards WHERE card_id = ?').get(B_MAX) as { state: string | null }).state
    sessionBeat(b, ONLY_IN_EVENTS, 0, 'session-only')

    expect(state).toEqual(expect.any(String))
    expect(state).not.toBe('held')
    expect(heldCards(b).get(String(B_MAX))).toBe(state)
    expect(heldCards(b).get(String(ONLY_IN_EVENTS))).toBe('held')
  })

  it('cardContract carries the last heartbeat of the card asked for, not of its neighbour', () => {
    const { b } = twoFactoriesSideBySide()
    admitInto(b, BEATEN)
    sessionBeat(b, B_MAX, 1_000, 'session-own')
    sessionBeat(b, BEATEN, 2_000, 'session-neighbour')

    expect(cardContract(cardBodyReadsOf(b), cardBusOnTheFake(b), B_MAX)?.lastHeartbeat).toMatchObject({ session: 'session-own', step: 'launch' })
    expect(cardContract(cardBodyReadsOf(b), cardBusOnTheFake(b), BEATEN)?.lastHeartbeat).toMatchObject({ session: 'session-neighbour' })
  })
})
