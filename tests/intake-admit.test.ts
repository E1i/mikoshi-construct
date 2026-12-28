import type { TaskStartDeps } from '../scripts/ladder/brief-finish.js'
import type { DecisionsPort } from '../scripts/policy/decisions/decisions.js'
import type { WitnessField } from '../src/card/witness-fields.js'
import type { AdmitOptions, AdmitResult, JournalledIntake } from '../src/commands/intake/admit.js'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { runCommand, runMain } from 'citty'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cardBodyText } from '../scripts/core/card/card-bodies.js'
import { writtenBeforeHistoryEnds } from '../scripts/core/events/events.js'
import { Rejection } from '../scripts/core/events/stored-event.js'
import { BUS_DB_VARIABLE } from '../scripts/core/layout/bus-path.js'
import { cardBodyRepositoryOf } from '../scripts/core/repositories/card-body-repository.js'
import { taskStartsAt } from '../scripts/core/repositories/task-start-repository.js'
import * as intake from '../scripts/intake/bus-intake.js'
import { backfillWitnessFields, witnessFieldsOfCard } from '../scripts/intake/witness-fields-backfill.js'
import { runTaskStart } from '../scripts/ladder/task-start.js'
import { launchWaitsOf } from '../scripts/nodes/launch/lane-assign.js'
import { launchCandidates } from '../scripts/nodes/launch/launch-candidates.js'
import { decisionsOfProjection } from '../scripts/policy/decisions/decisions.js'
import { cardWitnessesOf } from '../scripts/policy/witness-denial.js'
import { BOARD_PAGE_BUS } from '../scripts/tests/bus/board-on-fake.js'
import { busOnFakeStore, decisionEventReadsOnFakeStore, intakeOnFakeStore, intakePortsOnFakeStore, runBusIntakeOnFakeStore, TASK_START_FLAGS, taskStartContractOnFakeStore } from '../scripts/tests/bus/bus-fake.js'
import { BusDecisions, recordDecision } from '../scripts/tests/bus/decisions-on.js'
import { BUS_CONTRACT, cardBusOnTheFake, LAUNCH_BUS, projectionsOnTheFake } from '../scripts/tests/bus/merge-bench.js'
import { runsFieldLine, runsFieldOf, witnessFieldsLine, witnessFieldsOf } from '../src/card/witness-fields.js'
import { createMain } from '../src/command-tree.js'
import { witnessDowngrades } from '../src/commands/intake/admit-witnesses.js'
import { AMEND_SOURCE, downgradeAction, EQUIVALENT_REPLACEMENT_ALLOWANCE, printAdmit, runAdmit } from '../src/commands/intake/admit.js'
import { bodySha, bodyShaWithoutTouches } from '../src/commands/intake/confirm.js'
import { runExport } from '../src/commands/intake/export.js'
import { HELD_FOR_CONFIRMATION, INTAKE_EXIT, runIntake } from '../src/commands/intake/index.js'
import { isWithin, parkingTree } from '../src/commands/intake/parking-tree.js'
import { IMPORTER_REASON, SHARED_REASON, TEST_SUPPORT_REASON } from '../src/commands/intake/settle-touches.js'
import { createUi } from '../src/ui/console.js'
import { resolveTheme } from '../src/ui/theme.js'

const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const TASK_START_CONTRACT = taskStartContractOnFakeStore(Rejection, { contract: BUS_CONTRACT, writtenBeforeHistoryEnds })
const INTAKE = intakeOnFakeStore(Rejection, { intake, contract: BUS_CONTRACT, cardsOf: cardBusOnTheFake })
const { busCardAdmissions, busCardEvents } = INTAKE
const busIntakePorts = intakePortsOnFakeStore(INTAKE, { decisionsOf: db => new BusDecisions(db), waitsOf: db => launchWaitsOf(LAUNCH_BUS.launches(db), Date.now) })
const runBusIntake = runBusIntakeOnFakeStore({
  ports: busIntakePorts,
  isOpen: (db, release) => intake.isOpenRelease(INTAKE.repositoryOf(db), release),
  run: (ports, rawArgs) => runMain(createMain(() => BOARD_PAGE_BUS.board, ports), { rawArgs }),
  refused: (line) => {
    process.stderr.write(`${line}\n`)
    process.exitCode = 1
  },
})

const NOW = new Date('2026-10-05T09:00:00.000Z')
const A_MINUTE_LATER = new Date(NOW.getTime() + 60_000)
const AN_HOUR_LATER = new Date(NOW.getTime() + 3_600_000)
const AFTER_THE_CUTOFF = new Date('2026-10-13T09:00:00.000Z')

function heldIn(file: string): DecisionsPort {
  return { inForce: () => decisionsOfProjection(existsSync(file) ? readFileSync(file, 'utf8') : '', AFTER_THE_CUTOFF).inForce() }
}

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

interface World { root: string, parking: string, repo: string, cards: Map<string, string> }

const WITNESS_FILES = ['a.test.ts', 'b.test.ts', 'c.test.ts', 'd.test.ts', 'old.test.ts', 'moved.test.ts', 'board/run.test.ts']

function world(): World {
  const root = mkdtempSync(path.join(tmpdir(), 'intake-admit-'))
  roots.push(root)
  const repo = path.join(root, 'repo')
  mkdirSync(path.join(repo, 'src', 'board'), { recursive: true })
  writeFileSync(path.join(repo, 'src', 'board', 'run.ts'), '')
  mkdirSync(path.join(repo, 'scripts', 'tests', 'board'), { recursive: true })
  for (const named of WITNESS_FILES)
    writeFileSync(path.join(repo, 'scripts', 'tests', named), '')
  return { root, parking: path.join(root, 'parking'), repo, cards: new Map() }
}

function park(w: World, id: number, card: string, touches = 'src/board/**', body = 'Do the thing.'): string {
  mkdirSync(w.parking, { recursive: true })
  const file = path.join(w.parking, `${id}.md`)
  writeFileSync(file, `card: ${card}\nbranch: feat/card-${id}\ntouches: ${touches}\ncontinue: stop\nwho: shift\n\n${body}\n`)
  return file
}

function mergedInBus(w: World, ...ids: string[]): void {
  for (const id of ids)
    w.cards.set(id, 'merged')
}

function queuedInBus(w: World, ...ids: string[]): void {
  for (const id of ids)
    w.cards.set(id, 'queued')
}

function recorded(card: string, fields: Partial<JournalledIntake> = {}): () => JournalledIntake {
  return () => ({ card, bodySha: undefined, confirmation: 'none', source: 'admit', ts: NOW.toISOString(), event: 1, ...fields })
}

function busOf(w: World): string {
  return path.join(w.root, 'bus.db')
}

function admit(w: World, file: string, options: Partial<AdmitOptions> = {}, at: Date = NOW): AdmitResult {
  const db = openBus(busOf(w))
  try {
    return runAdmit({ file, dir: w.repo, dryRun: false, autoConfirm: false, parkingRoot: w.parking, events: busCardEvents(db), admissions: busCardAdmissions(db), cardStates: () => w.cards, ...options }, () => at)
  }
  finally {
    db.close()
  }
}

function admitThroughBus(w: World, file: string, options: Partial<AdmitOptions> = {}): AdmitResult {
  const db = openBus(busOf(w))
  try {
    const result = runAdmit({ file, dir: w.repo, dryRun: false, autoConfirm: false, parkingRoot: w.parking, events: busCardEvents(db), admissions: busCardAdmissions(db), cardStates: () => w.cards, ...options }, () => AFTER_THE_CUTOFF)
    reduce(db, 'pending', projectionsOnTheFake())
    return result
  }
  finally {
    db.close()
  }
}

function admittedRows(w: World): { ts: string, payload: string }[] {
  const db = openBus(busOf(w))
  try {
    return db.prepare(`SELECT ts, payload FROM events WHERE type = 'card.admitted' ORDER BY id`).all() as unknown as { ts: string, payload: string }[]
  }
  finally {
    db.close()
  }
}

function admittedPayloads(w: World): Record<string, unknown>[] {
  return admittedRows(w).map(row => JSON.parse(row.payload) as Record<string, unknown>)
}

function payloadsOf(w: World, type: string): Record<string, unknown>[] {
  const db = openBus(busOf(w))
  try {
    return (db.prepare('SELECT payload FROM events WHERE type = ? ORDER BY id').all(type) as unknown as { payload: string }[]).map(row => JSON.parse(row.payload) as Record<string, unknown>)
  }
  finally {
    db.close()
  }
}

function admittedTimes(w: World): string[] {
  return admittedRows(w).map(row => row.ts)
}

function admittedEvents(w: World): number {
  const db = openBus(busOf(w))
  try {
    return Number((db.prepare(`SELECT count(*) AS n FROM events WHERE type = 'card.admitted'`).get() as { n: number }).n)
  }
  finally {
    db.close()
  }
}

function printed(result: AdmitResult): { lines: string[], exit: number } {
  const lines: string[] = []
  const exit = printAdmit(createUi(resolveTheme({ plain: true }), line => lines.push(line)), result)
  return { lines, exit }
}

function taskStart(w: World, card: string): number {
  const deps: TaskStartDeps = {
    starts: taskStartsAt(TASK_START_CONTRACT),
    flags: TASK_START_FLAGS,
    cwd: '/repo',
    git: (_cwd, args) => {
      if (args[0] === 'show-ref')
        throw new Error('no such branch')
      return args[0] === 'rev-parse' ? '/work/repo\n' : ''
    },
    install: () => undefined,
    exists: () => false,
    bus: busOf(w),
    now: () => NOW,
    session: 's1',
  }
  return runTaskStart(['feat/admitted', '--card', card], deps).exitCode
}

const CLEAN = '#80 clean-card [implement/runner/S/cheap/owner] · depends — · blocks —'
const STALE = '#81 stale-card [implement/runner/S/cheap/owner] · depends #70 · blocks #90 the board card'
const STALE_ADMITTED = '#81 stale-card [implement/runner/S/cheap/owner] · depends — · blocks #90 the board card'
const WAITING = '#82 waiting-card [implement/runner/S/cheap/owner] · depends #80 · blocks —'
const STALE_WAITING = '#83 stale-waiting-card [implement/runner/S/cheap/owner] · depends #70 #80 · blocks #90 the board card'
const STALE_WAITING_ADMITTED = '#83 stale-waiting-card [implement/runner/S/cheap/owner] · depends — · blocks #90 the board card'

function stalePark(w: World): string {
  park(w, 80, CLEAN)
  park(w, 90, CLEAN.replace('#80 clean-card', '#90 board-card'))
  return park(w, 81, STALE)
}

function mergedSeventy(w: World): void {
  mergedInBus(w, '70')
}

function latestText(w: World, file: string): string {
  const id = Number(path.basename(file, '.md'))
  const db = openBus(busOf(w))
  try {
    const row = db.prepare(`SELECT json_extract(payload, '$.text') AS text FROM events WHERE type = 'card.admitted' AND card_id = ? AND json_type(payload, '$.text') = 'text' ORDER BY id DESC LIMIT 1`).get(id) as { text: string } | undefined
    return row?.text ?? readFileSync(file, 'utf8')
  }
  finally {
    db.close()
  }
}

function admittedCardText(result: AdmitResult): string {
  if (!('card' in result))
    throw new Error(`no card in a ${result.status} result`)
  return result.card.text
}

describe('construct intake --admit takes a card parked before the intake door', () => {
  it('writes a card.admitted for a card with nothing to correct, leaves the file as it was, and task:start takes the card', () => {
    const w = world()
    const file = park(w, 80, CLEAN)
    const before = readFileSync(file, 'utf8')
    expect(taskStart(w, CLEAN)).toBe(1)
    const result = admit(w, file)
    expect(result.status).toBe('admitted')
    expect(printed(result).exit).toBe(INTAKE_EXIT.admitted)
    expect(readFileSync(file, 'utf8')).toBe(before)
    expect(admittedPayloads(w)).toEqual([expect.objectContaining({ card: CLEAN, confirmation: 'none', corrections: [], bodySha: bodySha(before), source: 'admit' })])
    expect(admittedTimes(w)).toEqual([NOW.toISOString()])
    expect(taskStart(w, CLEAN)).toBe(0)
  })

  it('refuses a card whose milestone the repository\'s construct.json does not list, names the list and writes nothing, and admits one it lists', () => {
    const w = world()
    writeFileSync(path.join(w.repo, 'construct.json'), JSON.stringify({ manifestVersion: 6, milestones: ['ghosts', 'ice'] }))
    const outside = '#81 port-card [implement/moon/S/cheap/auto] · depends — · blocks —'
    expect(admit(w, park(w, 81, outside))).toEqual({ status: 'refused', why: `milestone 'moon' is not one of ghosts, ice` })
    expect(admit(w, park(w, 82, '#82 port-card [implement/ice/S/cheap/auto] · depends — · blocks —')).status).toBe('admitted')
  })

  it('a card with no file in the parking is admitted from its bus body', () => {
    const w = world()
    const file = park(w, 80, CLEAN)
    const text = readFileSync(file, 'utf8')
    expect(admitThroughBus(w, file).status).toBe('admitted')
    rmSync(file)

    expect(admitThroughBus(w, file)).toMatchObject({ status: 'alreadyAdmitted', card: { line: CLEAN, text } })
    expect(existsSync(file)).toBe(false)
    expect(admittedPayloads(w).map(payload => payload.text)).toEqual([text])
  })

  it('a parking file that is there wins over the bus body', () => {
    const w = world()
    const file = park(w, 80, CLEAN)
    expect(admitThroughBus(w, file).status).toBe('admitted')
    const edited = readFileSync(file, 'utf8').replace('Do the thing.', 'Do the edited thing.')
    writeFileSync(file, edited)

    expect(admitThroughBus(w, file, { autoConfirm: true })).toMatchObject({ status: 'admitted', source: 'amend', card: { text: edited } })
    expect(admittedPayloads(w).at(-1)?.text).toBe(edited)
  })

  it('a corrected admission of a card whose parking file is there leaves the file as it was, the bus carrying the corrected text', () => {
    const w = world()
    const file = stalePark(w)
    queuedInBus(w, '70')
    const written = readFileSync(file, 'utf8')
    expect(admitThroughBus(w, file, { autoConfirm: true }).status).toBe('admitted')
    mergedSeventy(w)

    const amended = admitThroughBus(w, file, { autoConfirm: true })
    expect(amended).toMatchObject({ status: 'admitted', source: 'amend', card: { line: STALE_ADMITTED } })
    expect(readFileSync(file, 'utf8')).toBe(written)
    expect(admittedPayloads(w).at(-1)?.text).toBe(admittedCardText(amended))
  })

  it('a corrected admission from the bus body writes no parking file and is carried by its card.admitted event and card_bodies alone', () => {
    const w = world()
    const file = stalePark(w)
    queuedInBus(w, '70')
    expect(admitThroughBus(w, file, { autoConfirm: true }).status).toBe('admitted')
    mergedSeventy(w)
    rmSync(file)

    const amended = admitThroughBus(w, file, { autoConfirm: true })
    expect(amended).toMatchObject({ status: 'admitted', source: 'amend', card: { line: STALE_ADMITTED } })
    const corrected = admittedCardText(amended)
    expect(existsSync(file)).toBe(false)
    expect(admittedPayloads(w).at(-1)?.text).toBe(corrected)
    const db = openBus(busOf(w))
    try {
      expect(cardBodyText(db, 81)).toBe(corrected)
    }
    finally {
      db.close()
    }
  })

  it('an admission that only drops merged depends is held behind a token', () => {
    const w = world()
    park(w, 80, CLEAN)
    park(w, 90, CLEAN.replace('#80 clean-card', '#90 board-card'))
    const file = park(w, 81, STALE)
    mergedSeventy(w)
    expect(admit(w, file).status).toBe('awaiting')
  })

  it('an amend with a correction and no --confirm is held with a token and exit 2', () => {
    const w = world()
    park(w, 80, CLEAN)
    park(w, 90, CLEAN.replace('#80 clean-card', '#90 board-card'))
    const file = park(w, 81, STALE)
    const before = readFileSync(file, 'utf8')
    mergedSeventy(w)
    const held = admit(w, file, { admissions: recorded(STALE) })
    expect(held).toMatchObject({ status: 'awaiting', stale: false })
    expect(held.status === 'awaiting' ? held.token : '').not.toBe('')
    expect(printed(held).exit).toBe(INTAKE_EXIT.awaiting)
    expect(readFileSync(file, 'utf8')).toBe(before)
  })

  it('no confirmation is recorded without --confirm', () => {
    const w = world()
    park(w, 80, CLEAN)
    park(w, 90, CLEAN.replace('#80 clean-card', '#90 board-card'))
    const file = park(w, 81, STALE)
    mergedSeventy(w)
    const held = admit(w, file)
    expect(printed(held).lines.join('\n')).not.toContain('confirmed by a person')
    const token = held.status === 'awaiting' ? held.token : ''
    expect(admit(w, file, { confirm: token }).status).toBe('admitted')
    expect(admittedPayloads(w).at(-1)).toMatchObject({ confirmation: 'person' })
  })

  it('any other correction still needs a person', () => {
    const w = world()
    park(w, 80, CLEAN)
    park(w, 90, CLEAN.replace('#80 clean-card', '#90 board-card'))
    const file = park(w, 81, STALE, 'scripts/board/run.ts')
    mergedSeventy(w)
    expect(admit(w, file).status).toBe('awaiting')
  })

  it('holds a card with a correction behind the confirmation token, and admits it once a person confirms', () => {
    const w = world()
    park(w, 80, CLEAN)
    park(w, 90, CLEAN.replace('#80 clean-card', '#90 board-card'))
    const file = park(w, 81, STALE, 'scripts/board/run.ts')
    const before = readFileSync(file, 'utf8')
    mergedSeventy(w)

    const held = admit(w, file)
    expect(held.status).toBe('awaiting')
    const { lines, exit } = printed(held)
    expect(exit).toBe(INTAKE_EXIT.awaiting)
    expect(lines.join('\n')).toContain('corrected: depends — #70 → (removed) — already merged')
    expect(readFileSync(file, 'utf8')).toBe(before)

    const token = held.status === 'awaiting' ? held.token : ''
    expect(admit(w, file, { confirm: token }).status).toBe('admitted')
    const after = latestText(w, file)
    expect(after).toBe(before.replace(STALE, STALE_ADMITTED).replace('touches: scripts/', 'touches: src/').replace('Do the thing.\n', `Do the thing.\n\ncorrected: touches — scripts/board/run.ts → src/board/run.ts — 'scripts/board/run.ts' does not exist; 'src/board/run.ts' is the only path named 'run.ts'\ncorrected: depends — #70 → (removed) — already merged\n`))
    expect(admittedPayloads(w).at(-1)).toMatchObject({ card: STALE_ADMITTED, confirmation: 'person', source: 'admit' })
    expect(taskStart(w, STALE_ADMITTED)).toBe(0)
    expect(taskStart(w, STALE)).toBe(1)
  })

  it('a card whose depends are not merged is admitted carrying them, with a waiting on #N event beside its card.admitted', () => {
    const w = world()
    park(w, 80, CLEAN)
    queuedInBus(w, '80')
    const file = park(w, 82, WAITING)
    const before = readFileSync(file, 'utf8')

    const admitted = admit(w, file)
    expect(admitted).toMatchObject({ status: 'admitted', inBus: true })
    expect(printed(admitted).exit).toBe(INTAKE_EXIT.admitted)
    expect(readFileSync(file, 'utf8')).toBe(before)
    expect(admittedPayloads(w)).toEqual([expect.objectContaining({ card: WAITING, depends: [80] })])
    expect(payloadsOf(w, 'card.waiting')).toEqual([{ depends: [80], code: 'depends', detail: expect.stringContaining('the bus lifts it by') }])

    expect(admittedEvents(w)).toBe(1)
  })

  it('a card waiting on an unmerged depends writes no card.waiting when no bus is wired, and an amend of an admitted card does not wait', () => {
    const w = world()
    park(w, 80, CLEAN)
    queuedInBus(w, '80')
    const file = park(w, 82, WAITING)
    const admitted = admit(w, file, { events: undefined })
    expect(admitted).toMatchObject({ status: 'admitted', inBus: false })
    expect(printed(admitted).lines.join('')).toContain('no bus is wired to this run, so no card.admitted was written')
    expect(payloadsOf(w, 'card.waiting')).toEqual([])

    expect(admit(w, file, { events: undefined, admissions: recorded(WAITING, { bodySha: 'an earlier body' }) }).status).toBe('admitted')
  })

  it('a corrected card that keeps an unmerged depends waits before it asks for a confirmation, and is held behind the token once the depends merges', () => {
    const w = world()
    park(w, 80, CLEAN)
    park(w, 90, CLEAN.replace('#80 clean-card', '#90 board-card'))
    queuedInBus(w, '80')
    const file = park(w, 83, STALE_WAITING, 'scripts/board/run.ts')
    const before = readFileSync(file, 'utf8')
    mergedSeventy(w)

    expect(admit(w, file)).toMatchObject({ status: 'waiting', waitingOn: [80] })
    expect(readFileSync(file, 'utf8')).toBe(before)

    mergedInBus(w, '80')
    const held = admit(w, file)
    expect(held.status).toBe('awaiting')
    const token = held.status === 'awaiting' ? held.token : ''
    expect(admit(w, file, { confirm: token })).toMatchObject({ status: 'admitted', card: { line: STALE_WAITING_ADMITTED } })
  })

  it('a depends on a card the bus does not hold is refused by name, and with no bus wired it is held as an open choice', () => {
    const w = world()
    const file = park(w, 82, WAITING.replace('depends #80', 'depends #79'))
    const refused = admit(w, file)
    expect(refused).toEqual({ status: 'refused', why: '#82 depends on #79, which the bus holds no card for, so it would wait for ever; admit #79 first, or take #79 out of its depends' })
    expect(printed(refused).exit).toBe(INTAKE_EXIT.refused)
    expect(admittedEvents(w)).toBe(0)

    expect(admit(w, file, { cardStates: undefined })).toMatchObject({ status: 'openChoices', card: { unclear: [{ field: 'depends' }] }, open: [expect.stringContaining('depends — \'#79\'')] })
    expect(admittedEvents(w)).toBe(0)
    expect(payloadsOf(w, 'card.waiting')).toEqual([])
  })

  it('an amend that adds a depends the bus does not hold is refused, and one that keeps an old one is admitted', () => {
    const w = world()
    const kept = WAITING.replace('depends #80', 'depends #79')
    const file = park(w, 82, kept)
    expect(admit(w, file, { admissions: recorded(WAITING.replace('depends #80', 'depends —'), { bodySha: 'an earlier body' }) })).toMatchObject({ status: 'refused', why: expect.stringContaining('#82 depends on #79') })
    expect(admittedEvents(w)).toBe(0)
    expect(admit(w, file, { events: undefined, admissions: recorded(kept, { bodySha: 'an earlier body' }) }).status).toBe('admitted')
  })

  it('a dry run of a first admission with an unmerged depends writes nothing', () => {
    const w = world()
    park(w, 80, CLEAN)
    queuedInBus(w, '80')
    const file = park(w, 82, WAITING)
    const before = readFileSync(file, 'utf8')
    const dry = admit(w, file, { dryRun: true })
    expect(dry).toMatchObject({ status: 'dryRun', card: { line: WAITING } })
    expect(printed(dry).exit).toBe(INTAKE_EXIT.dryRun)
    expect(readFileSync(file, 'utf8')).toBe(before)
    expect(admittedEvents(w)).toBe(0)
    expect(payloadsOf(w, 'card.waiting')).toEqual([])
  })

  it('a depends known only to the bus is carried while the bus runs it, and not once the bus ended it', () => {
    const admitWithBusState = (state: string): { result: AdmitResult, waits: Record<string, unknown>[] } => {
      const w = world()
      const result = admit(w, park(w, 82, WAITING.replace('depends #80', 'depends #77')), { cardStates: () => new Map([['77', state]]) })
      return { result, waits: payloadsOf(w, 'card.waiting') }
    }
    expect(admitWithBusState('running')).toMatchObject({ result: { status: 'admitted', card: { unclear: [] } }, waits: [{ depends: [77], code: 'depends', detail: expect.stringContaining('the bus lifts it by') }] })
    for (const ended of ['merged', 'closed'])
      expect(admitWithBusState(ended), ended).toMatchObject({ result: { status: 'awaiting', card: { unclear: [] } }, waits: [{ reason: HELD_FOR_CONFIRMATION, code: 'owner' }] })
  })

  it('a depends on a dropped card is refused by name at admission', () => {
    const w = world()
    const file = park(w, 1206, WAITING.replace('#82 waiting-card', '#1206 after-dropped').replace('depends #80', 'depends #1205'))
    const refused = admit(w, file, { cardStates: () => new Map([['1205', 'dropped']]) })
    expect(refused).toEqual({ status: 'refused', why: '#1206 depends on #1205, dropped in the bus and never merging, so it would wait for ever; take #1205 out of its depends' })
    expect(printed(refused).exit).toBe(INTAKE_EXIT.refused)
    expect(admittedEvents(w)).toBe(0)
    expect(payloadsOf(w, 'card.waiting')).toEqual([])
  })

  it('a depends on a probe clears on its card.verified with a report', () => {
    const w = world()
    const line = WAITING.replace('#82 waiting-card', '#1234 after-probe').replace('depends #80', 'depends #1233')
    mkdirSync(path.join(w.parking, 'lane-61'), { recursive: true })
    const file = path.join(w.parking, 'lane-61', '1234.md')
    writeFileSync(file, `card: ${line}\nbranch: feat/after-probe\ntouches: src/board/**\ncontinue: stop\nwho: shift\n\nDo the thing.\n`)
    expect(admitThroughBus(w, file, { cardStates: () => new Map([['1233', 'stopped']]) })).toMatchObject({ status: 'admitted', card: { line } })
    const candidates = (): number[] => {
      const db = openBus(busOf(w))
      try {
        return launchCandidates(LAUNCH_BUS.launches(db), () => false, Date.now).map(candidate => candidate.cardId)
      }
      finally {
        db.close()
      }
    }
    expect(candidates()).toEqual([])

    const db = openBus(busOf(w))
    try {
      appendEvent(db, { ts: AFTER_THE_CUTOFF.toISOString(), type: 'card.verified', actor: 'worker:task-close:window', cardId: 1233, pr: null, head: null, dedupeKey: 'card.verified:1233:probe', payload: { path: 'cheap', verification: 'measurement', report: '/probes/k-lock/report.md' }, legacy: false })
    }
    finally {
      db.close()
    }
    expect(candidates()).toEqual([1234])
  })

  it('a dry run of a corrected card with an unmerged depends exits 3 and prints no token', () => {
    const w = world()
    park(w, 80, CLEAN)
    park(w, 90, CLEAN.replace('#80 clean-card', '#90 board-card'))
    queuedInBus(w, '80')
    const file = park(w, 83, STALE_WAITING, 'scripts/board/run.ts')
    mergedSeventy(w)
    const dry = admit(w, file, { dryRun: true })
    expect(dry).toMatchObject({ status: 'waiting', waitingOn: [80], dryRun: true })
    const { lines, exit } = printed(dry)
    expect(exit).toBe(INTAKE_EXIT.waiting)
    expect(lines.join('')).not.toContain('--confirm')
  })

  it('a stale --confirm admits nothing', () => {
    const w = world()
    park(w, 90, CLEAN.replace('#80 clean-card', '#90 board-card'))
    const file = park(w, 81, STALE, 'scripts/board/run.ts')
    mergedSeventy(w)
    const held = admit(w, file, { confirm: 'not-the-token' })
    expect(held).toMatchObject({ status: 'awaiting', stale: true })
  })

  it('a second --admit of an admitted card writes no second card.admitted', () => {
    const w = world()
    const file = park(w, 80, CLEAN)
    admit(w, file)
    const again = admit(w, file)
    expect(again.status).toBe('alreadyAdmitted')
    expect(printed(again).exit).toBe(INTAKE_EXIT.alreadyAdmitted)
    expect(admittedEvents(w)).toBe(1)
  })

  it('an unchanged admitted card writes no file and no card.admitted', () => {
    const w = world()
    const file = park(w, 80, CLEAN, 'src/board/**', 'Do the thing.\n\nWitnesses:\n- `pnpm vitest run` exit 0')
    expect(admit(w, file).status).toBe('admitted')
    const before = readFileSync(file, 'utf8')
    const again = admit(w, file)
    expect(again).toMatchObject({ status: 'alreadyAdmitted', source: 'amend' })
    expect(printed(again).lines.join('\n')).toContain('Its card.admitted is in the bus')
    expect(readFileSync(file, 'utf8')).toBe(before)
    expect(admittedEvents(w)).toBe(1)
  })

  it('amends an admitted card whose task text or witnesses changed, and the unchanged amendment is then already admitted', () => {
    const w = world()
    const file = park(w, 80, CLEAN, 'src/board/**', 'Do the thing.\n\nWitnesses:\n- `pnpm vitest run` exit 0')
    admit(w, file)
    park(w, 80, CLEAN, 'src/board/**', 'Do the corrected thing.\n\nWitnesses:\n- `pnpm vitest run` exit 0')
    const amended = admit(w, file)
    expect(amended).toMatchObject({ status: 'admitted', source: 'amend' })
    const { lines, exit } = printed(amended)
    expect(exit).toBe(INTAKE_EXIT.admitted)
    expect(lines.join('\n')).toContain('80.md: #80 clean-card')
    expect(lines.join('\n')).toContain('source amend')
    expect(admittedPayloads(w).at(-1)).toMatchObject({ card: CLEAN, source: 'amend', bodySha: bodySha(readFileSync(file, 'utf8')) })

    park(w, 80, CLEAN, 'src/board/**', 'Do the corrected thing.\n\nWitnesses:\n- `pnpm vitest run` exit 0\n- `pnpm lint` exit 0')
    expect(admit(w, file)).toMatchObject({ status: 'admitted', source: 'amend' })
    expect(admittedEvents(w)).toBe(3)
    expect(admit(w, file).status).toBe('alreadyAdmitted')
    expect(admittedEvents(w)).toBe(3)
    expect(taskStart(w, CLEAN)).toBe(0)
  })

  it('amends an admitted card whose only change is its touches line, and the unchanged amendment is then already admitted', () => {
    const w = world()
    mkdirSync(path.join(w.repo, 'src', 'card'), { recursive: true })
    writeFileSync(path.join(w.repo, 'src', 'card', 'grammar.ts'), '')
    const file = park(w, 80, CLEAN)
    expect(admit(w, file).status).toBe('admitted')
    park(w, 80, CLEAN, 'src/board/**, src/card/grammar.ts')
    const amended = admit(w, file)
    expect(amended).toMatchObject({ status: 'admitted', source: 'amend' })
    expect(printed(amended).lines.join('\n')).toContain('source amend')
    const after = readFileSync(file, 'utf8')
    expect(after).toContain('touches: src/board/**, src/card/grammar.ts\n')
    expect(admittedEvents(w)).toBe(2)
    expect(admittedPayloads(w).at(-1)).toMatchObject({ card: CLEAN, source: 'amend', bodySha: bodySha(after) })
    expect(bodySha(after)).not.toBe(admittedPayloads(w)[0]!.bodySha)
    expect(admit(w, file).status).toBe('alreadyAdmitted')
    expect(admittedEvents(w)).toBe(2)
  })

  it('a card admitted when the digest left out its touches line, and unchanged since, writes no intake line', () => {
    const w = world()
    const file = park(w, 80, CLEAN)
    const text = readFileSync(file, 'utf8')
    expect(bodyShaWithoutTouches(text)).not.toBe(bodySha(text))
    const again = admit(w, file, { admissions: recorded(CLEAN, { bodySha: bodyShaWithoutTouches(text) }) })
    expect(again).toMatchObject({ status: 'alreadyAdmitted', source: 'amend' })
    expect(printed(again).lines.join('\n')).toContain('Its card.admitted is in the bus')
  })

  it('amends an admitted card through the parking grammar: a refused file writes nothing, and a correction waits for its token', () => {
    const w = world()
    const file = park(w, 80, CLEAN)
    admit(w, file)
    writeFileSync(file, `card: ${CLEAN}\nbranch: feat/card-80\ntouches: src/board/**\ncontinue: stop\n\nDo the thing.\n`)
    expect(admit(w, file).status).toBe('refused')
    park(w, 80, CLEAN, 'scripts/board/run.ts', 'Do the other thing.')
    expect(admit(w, file).status).toBe('awaiting')
    expect(admittedEvents(w)).toBe(1)
  })

  it('amends a card whose intake line recorded no body digest, since the text it admitted is unknown', () => {
    const w = world()
    const file = park(w, 80, CLEAN)
    const db = openBus(busOf(w))
    try {
      appendEvent(db, { ts: NOW.toISOString(), type: 'card.admitted', actor: 'worker:intake:s1', cardId: 80, pr: null, head: null, dedupeKey: 'card.admitted:80:no-digest', payload: { card: CLEAN, bodySha: null, source: 'admit' }, legacy: false })
    }
    finally {
      db.close()
    }
    expect(admit(w, file)).toMatchObject({ status: 'admitted', source: 'amend' })
    expect(admittedPayloads(w).at(-1)).toMatchObject({ source: 'amend', bodySha: bodySha(readFileSync(file, 'utf8')) })
  })

  it('corrects a touches entry to the only path of that name, and marks one that names no path unclear without changing who', () => {
    const w = world()
    const file = park(w, 80, CLEAN, 'scripts/board/run.ts, src/nowhere.ts')
    const result = admit(w, file, { autoConfirm: true })
    const text = result.status === 'openChoices' ? result.card.text : ''
    expect(text).toContain('touches: src/board/run.ts, src/nowhere.ts\n')
    expect(text).toContain('who: shift\n')
    expect(text).toContain('corrected: touches — scripts/board/run.ts → src/board/run.ts')
    expect(text).toContain(`unclear: touches — 'src/nowhere.ts' does not exist`)
    expect(admittedEvents(w)).toBe(0)
    park(w, 80, CLEAN, 'scripts/board/run.ts')
    expect(admit(w, file, { autoConfirm: true }).status).toBe('admitted')
    expect(admittedPayloads(w)[0]).toMatchObject({ confirmation: 'auto', source: 'admit' })
  })

  it('--dry-run prints the card it would admit and writes nothing', () => {
    const w = world()
    const file = park(w, 80, CLEAN)
    const result = admit(w, file, { dryRun: true })
    expect(result.status).toBe('dryRun')
    expect(printed(result).exit).toBe(INTAKE_EXIT.dryRun)
  })

  it('admit refuses a witness whose -t is not a regex', () => {
    const w = world()
    const witness = '`pnpm exec vitest run scripts/tests/a.test.ts -t \'a named file against tests/** is no conflict\'` exit 0'
    const file = park(w, 80, CLEAN, 'src/board/**', `Do the thing.\n\nWitnesses:\n- ${witness}`)
    const before = readFileSync(file, 'utf8')
    const result = admit(w, file)
    expect(result.status).toBe('invalidTestPattern')
    const { lines, exit } = printed(result)
    expect(exit).toBe(INTAKE_EXIT.refused)
    expect(lines.join('\n')).toContain(witness)
    expect(lines.join('\n')).toContain('Nothing to repeat')
    expect(readFileSync(file, 'utf8')).toBe(before)
  })

  it('admit takes a witness whose -t compiles', () => {
    const w = world()
    const file = park(w, 80, CLEAN, 'src/board/**', 'Do the thing.\n\nWitnesses:\n- `pnpm exec vitest run scripts/tests/a.test.ts -t \'tests/\\*\\*\'` exit 0')
    expect(admit(w, file).status).toBe('admitted')
  })

  it('refuses a file that is not a parked card, and --admit beside --draft', () => {
    const w = world()
    mkdirSync(w.parking, { recursive: true })
    const file = path.join(w.parking, '80.md')
    writeFileSync(file, 'not a card\n')
    expect(printed(admit(w, file)).exit).toBe(INTAKE_EXIT.refused)
    expect(runIntake({ admit: file, draft: 'd.json', taken: '-', parking: w.parking, dir: w.repo, dryRun: false, autoConfirm: false, readStdin: () => '' })).toMatchObject({ status: 'refused', refusal: 'admitWithDraft' })
  })
})

describe('construct intake --admit holds an amend that lowers an admitted witness for the owner', () => {
  const ACCEPTANCE = '`pnpm exec vitest run scripts/tests/a.test.ts -t \'the change\'` exits 0; red on main'
  const INVARIANT = '`pnpm exec vitest run scripts/tests/a.test.ts -t \'the change\'` exits 0'
  const ANOTHER = '`pnpm exec vitest run scripts/tests/b.test.ts -t \'the change\'` exits 0; red on main'

  function bodyWith(...witnesses: string[]): string {
    return `Do the thing.\n\nWitnesses:\n${witnesses.map(witness => `- ${witness}`).join('\n')}`
  }

  function decisionsOf(w: World): string {
    return path.join(w.root, 'owner-decisions.md')
  }

  function ownerWaits(w: World): { id: string, need: string, text: string, card_id: number, state: string, answer: string | null }[] {
    const db = openBus(busOf(w))
    try {
      return db.prepare('SELECT id, need, text, card_id, state, answer FROM owner_waits ORDER BY id').all() as unknown as { id: string, need: string, text: string, card_id: number, state: string, answer: string | null }[]
    }
    finally {
      db.close()
    }
  }

  function ownerDecides(w: World, words: string, tail = ''): void {
    writeFileSync(decisionsOf(w), `# Owner decisions\n\n- D-7 · 2026-10-13 — [owner] ${words} · card #80 · decisions:add${tail}\n`)
  }

  function amendedProse(w: World, before: string[], after: string[]): { file: string, held: AdmitResult } {
    const file = park(w, 80, CLEAN, 'src/board/**', bodyWith(...before))
    admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) })
    park(w, 80, CLEAN, 'src/board/**', bodyWith(...after))
    return { file, held: admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) }) }
  }

  function ownerAllows(w: World, cardId: number, witness: string, admitted: string[] = [witness]): void {
    const text = `[owner] ${downgradeAction(cardId, witness, admitted)}`
    writeFileSync(decisionsOf(w), `# Owner decisions\n\n- D-7 · 2026-10-13 — ${text} · card #${cardId} · decisions:add\n`)
    const db = openBus(busOf(w))
    try {
      recordDecision(db, { ts: AFTER_THE_CUTOFF.toISOString(), decisionId: 7, text, cards: [cardId] }, DECISION_EVENT_READS)
      reduce(db, 'pending', projectionsOnTheFake())
    }
    finally {
      db.close()
    }
  }

  it('an amend that removes red on main from a witness is not admitted and opens an owner wait', () => {
    const w = world()
    const file = park(w, 80, CLEAN, 'src/board/**', bodyWith(ACCEPTANCE))
    expect(admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) })).toMatchObject({ status: 'admitted', source: 'admit' })
    park(w, 80, CLEAN, 'src/board/**', bodyWith(INVARIANT))
    const held = admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) })
    expect(held).toMatchObject({ status: 'ownerWait', downgrades: [ACCEPTANCE], inBus: true })
    const { lines, exit } = printed(held)
    expect(exit).toBe(INTAKE_EXIT.waiting)
    expect(lines.join('\n')).toContain(downgradeAction(80, ACCEPTANCE, [ACCEPTANCE]))
    expect(admittedEvents(w)).toBe(1)
    expect(ownerWaits(w)).toEqual([{ id: expect.stringMatching(/^W\d+$/), need: 'decision', text: `card #80 weakens its witness W1; old: ${ACCEPTANCE}; new: ${INVARIANT}`, card_id: 80, state: 'open', answer: null }])
    expect(admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) }).status).toBe('ownerWait')
    expect(ownerWaits(w)).toHaveLength(1)
  })

  it('an amend that deletes a witness is not admitted, and a dry run of it writes nothing', () => {
    const w = world()
    const file = park(w, 80, CLEAN, 'src/board/**', bodyWith(ACCEPTANCE, ANOTHER))
    admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) })
    park(w, 80, CLEAN, 'src/board/**', bodyWith(ANOTHER))
    expect(admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)), dryRun: true })).toMatchObject({ status: 'ownerWait', downgrades: [ACCEPTANCE], dryRun: true })
    expect(ownerWaits(w)).toEqual([])
    expect(admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) })).toMatchObject({ status: 'ownerWait', downgrades: [ACCEPTANCE] })
    expect(ownerWaits(w)).toHaveLength(1)
  })

  it('an amend whose witness downgrade the owner allowed is admitted', () => {
    const w = world()
    const file = park(w, 80, CLEAN, 'src/board/**', bodyWith(ACCEPTANCE))
    admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) })
    park(w, 80, CLEAN, 'src/board/**', bodyWith(INVARIANT))
    expect(admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) }).status).toBe('ownerWait')
    ownerAllows(w, 80, ACCEPTANCE)
    expect(ownerWaits(w)).toMatchObject([{ state: 'open', answer: null }])
    expect(admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) })).toMatchObject({ status: 'admitted', source: 'amend' })
    expect(admittedEvents(w)).toBe(2)
  })

  it('an allowance names the witness it lowers: another downgrade of the same card still waits', () => {
    const w = world()
    const file = park(w, 80, CLEAN, 'src/board/**', bodyWith(ACCEPTANCE, ANOTHER))
    admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) })
    ownerAllows(w, 80, ACCEPTANCE, [ACCEPTANCE, ANOTHER])
    park(w, 80, CLEAN, 'src/board/**', bodyWith(INVARIANT))
    expect(admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) })).toMatchObject({ status: 'ownerWait', downgrades: [ACCEPTANCE, ANOTHER] })
  })

  it('a decision naming the position of a prose witness lifts its downgrade wait', () => {
    const w = world()
    const { file, held } = amendedProse(w, [ACCEPTANCE, ANOTHER], [ACCEPTANCE])
    expect(held).toMatchObject({ status: 'ownerWait', downgrades: [ANOTHER], actions: ['разрешить понижение свидетеля #80 W2'] })
    const { lines } = printed(held)
    expect(lines.join('\n')).toContain('разрешить понижение свидетеля #80 W2')
    expect(lines.join('\n')).not.toContain(ANOTHER)
    ownerDecides(w, 'разрешить понижение свидетеля #80 W2')
    expect(admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) })).toMatchObject({ status: 'admitted', source: 'amend' })
  })

  it('a decision naming a prose witness by its text still lifts its downgrade wait', () => {
    const w = world()
    const { file } = amendedProse(w, [ACCEPTANCE, ANOTHER], [ACCEPTANCE])
    ownerDecides(w, `разрешить понижение свидетеля ${ANOTHER} у #80`)
    expect(admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) })).toMatchObject({ status: 'admitted', source: 'amend' })
  })

  it('one decision listing several witnesses lifts those it names and leaves the card refused for the rest', () => {
    const THIRD = '`pnpm exec vitest run scripts/tests/c.test.ts -t \'the change\'` exits 0; red on main'
    const w = world()
    const { file, held } = amendedProse(w, [ACCEPTANCE, ANOTHER, THIRD], [INVARIANT])
    expect(held).toMatchObject({ status: 'ownerWait', actions: ['разрешить понижение свидетеля #80 W1', 'разрешить понижение свидетеля #80 W2', 'разрешить понижение свидетеля #80 W3'] })
    ownerDecides(w, 'разрешить понижение свидетелей #80 W1 W2: они устарели')
    expect(admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) }).status).toBe('ownerWait')
    ownerDecides(w, 'разрешить понижение свидетелей #80 W1 W2 W3: они устарели')
    expect(admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) })).toMatchObject({ status: 'admitted', source: 'amend' })
  })

  it('a prose witness stays refused under another card\'s id, a longer id, a word that continues the list, or a superseded decision', () => {
    const refused: [string, string?][] = [
      ['разрешить понижение свидетеля #81 W2'],
      ['разрешить понижение свидетеля #80 W21'],
      ['разрешить понижение свидетелей #81 W2'],
      ['разрешить понижение свидетелей #801 W2'],
      ['разрешить понижение свидетелей #80 W21'],
      ['разрешить понижение свидетелей #80 W1 W2x'],
      ['разрешить понижение свидетелей #80 W1'],
      ['разрешить понижение свидетелей #80 W2', ' · superseded-by D-9'],
    ]
    for (const [words, tail] of refused) {
      const w = world()
      const { file } = amendedProse(w, [ACCEPTANCE, ANOTHER], [ACCEPTANCE])
      ownerDecides(w, words, tail)
      expect(admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) }), words).toMatchObject({ status: 'ownerWait' })
    }
  })

  it('an amend that adds a witness is admitted at once', () => {
    const w = world()
    const file = park(w, 80, CLEAN, 'src/board/**', bodyWith(INVARIANT))
    admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) })
    park(w, 80, CLEAN, 'src/board/**', bodyWith(ACCEPTANCE, ANOTHER))
    expect(admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) })).toMatchObject({ status: 'admitted', source: 'amend' })
    expect(ownerWaits(w)).toEqual([])
  })

  it('a negated witness with the inverted exit is not a downgrade', () => {
    const run = `pnpm exec vitest run scripts/tests/a.test.ts -t 'the thing'`
    const w = world()
    const file = park(w, 80, CLEAN, 'src/board/**', bodyWith(`\`${run}\` exits 1 on head and 0 on base`))
    admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) })
    park(w, 80, CLEAN, 'src/board/**', bodyWith(`\`! ${run}\` exits 0 on head and fails on base`))
    expect(admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) })).toMatchObject({ status: 'admitted', source: 'amend' })
    expect(ownerWaits(w)).toEqual([])
  })

  it('a new card with no previous body opens no owner wait', () => {
    const w = world()
    const file = park(w, 80, CLEAN, 'src/board/**', bodyWith(INVARIANT))
    expect(admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) })).toMatchObject({ status: 'admitted', source: 'admit' })
    expect(ownerWaits(w)).toEqual([])
  })
})

describe('construct intake --admit takes an equivalent witness replacement under a standing owner decision', () => {
  const run = (file: string, name = 'the thing'): string => `pnpm exec vitest run ${file} -t '${name}'`
  const IN_A = `\`${run('scripts/tests/a.test.ts')}\` exits 0 on head and fails on base`
  const MOVED_TO_B = `\`${run('scripts/tests/b.test.ts')}\` exits 0 on head and fails on base`
  const BY_EXIT = `\`${run('scripts/tests/c.test.ts', 'the other')}\` exits 1 on head and 0 on base`
  const NEGATED = `\`! ${run('scripts/tests/c.test.ts', 'the other')}\` exits 0 on head and fails on base`
  const KEPT = '`pnpm exec vitest run scripts/tests/d.test.ts` exits 0'
  const STANDING = `[owner] ${EQUIVALENT_REPLACEMENT_ALLOWANCE} a witness moved to another file or negated keeps its fact`

  function bodyWith(...witnesses: string[]): string {
    return `Do the thing.\n\nWitnesses:\n${witnesses.map(witness => `- ${witness}`).join('\n')}`
  }

  function decisions(w: World, ...lines: string[]): string {
    const file = path.join(w.root, 'owner-decisions.md')
    writeFileSync(file, `# Owner decisions\n\n${lines.join('\n')}\n`)
    return file
  }

  function amended(w: World, decisionsFile: string, before: readonly string[], after: readonly string[]): AdmitResult {
    const file = park(w, 80, CLEAN, 'src/board/**', bodyWith(...before))
    admitThroughBus(w, file, { decisions: heldIn(decisionsFile) })
    park(w, 80, CLEAN, 'src/board/**', bodyWith(...after))
    return admitThroughBus(w, file, { decisions: heldIn(decisionsFile) })
  }

  it('a standing replacement decision in force admits a witness moved to another file and a negated witness', () => {
    const w = world()
    const standing = decisions(w, `- D-7 · 2026-10-12 — ${STANDING} · decisions:add`)
    expect(amended(w, standing, [IN_A, BY_EXIT, KEPT], [MOVED_TO_B, NEGATED, KEPT])).toMatchObject({ status: 'admitted', source: 'amend' })
  })

  it('the same replacement waits for the owner without a standing decision, after its until, and under a decision of another kind', () => {
    const none = world()
    expect(amended(none, path.join(none.root, 'owner-decisions.md'), [IN_A], [MOVED_TO_B])).toMatchObject({ status: 'ownerWait', downgrades: [IN_A] })
    const lapsed = world()
    expect(amended(lapsed, decisions(lapsed, `- D-7 · 2026-10-12 — ${STANDING} · until 2026-10-13T08:00Z · decisions:add`), [IN_A], [MOVED_TO_B])).toMatchObject({ status: 'ownerWait', downgrades: [IN_A] })
    const otherKind = world()
    expect(amended(otherKind, decisions(otherKind, `- D-7 · 2026-10-12 — [owner] keep the witnesses; not ${EQUIVALENT_REPLACEMENT_ALLOWANCE} anything · decisions:add`), [IN_A], [MOVED_TO_B])).toMatchObject({ status: 'ownerWait', downgrades: [IN_A] })
  })

  it('a superseded standing replacement decision authorises nothing', () => {
    const w = world()
    const superseded = decisions(w, `- D-7 · 2026-10-12 — ${STANDING} · decisions:add · superseded-by D-8`, '- D-8 · 2026-10-12 — [owner] every witness replacement goes to the owner again · supersedes D-7 · decisions:add')
    expect(amended(w, superseded, [IN_A], [MOVED_TO_B])).toMatchObject({ status: 'ownerWait', downgrades: [IN_A] })
  })

  it('a standing replacement decision bound to another card authorises nothing here, and one bound to this card does', () => {
    const other = world()
    expect(amended(other, decisions(other, `- D-7 · 2026-10-12 — ${STANDING} · card #81 · decisions:add`), [IN_A], [MOVED_TO_B])).toMatchObject({ status: 'ownerWait', downgrades: [IN_A] })
    const own = world()
    expect(amended(own, decisions(own, `- D-7 · 2026-10-12 — ${STANDING} · card #80 · decisions:add`), [IN_A], [MOVED_TO_B])).toMatchObject({ status: 'admitted', source: 'amend' })
  })

  it('a replacement that changes the checked fact waits for the owner under a standing decision', () => {
    const renamed = world()
    const renamedTo = `\`${run('scripts/tests/b.test.ts', 'another thing')}\` exits 0 on head and fails on base`
    expect(amended(renamed, decisions(renamed, `- D-7 · 2026-10-12 — ${STANDING} · decisions:add`), [IN_A], [renamedTo])).toMatchObject({ status: 'ownerWait', downgrades: [IN_A] })
    const inverted = world()
    const invertedTo = `\`${run('scripts/tests/b.test.ts')}\` exits 1 on head and 0 on base`
    expect(amended(inverted, decisions(inverted, `- D-7 · 2026-10-12 — ${STANDING} · decisions:add`), [IN_A], [invertedTo])).toMatchObject({ status: 'ownerWait', downgrades: [IN_A] })
  })

  it('a removed witness without a replacement waits for the owner under a standing decision', () => {
    const w = world()
    expect(amended(w, decisions(w, `- D-7 · 2026-10-12 — ${STANDING} · decisions:add`), [IN_A, KEPT], [KEPT])).toMatchObject({ status: 'ownerWait', downgrades: [IN_A] })
  })
})

describe('construct intake --admit reads the witness fields', () => {
  const run = 'pnpm exec vitest run src/board/run.ts'
  const field = (change: Partial<WitnessField> = {}): WitnessField => ({ id: 'W1', run, test: 'the thing', head: 'pass', base: 'fail', proves: 'the thing is done', ...change })
  const bodyWith = (...fields: WitnessField[]): string => `Do the thing.\n\n${witnessFieldsLine(fields)}`

  function decisionsOf(w: World): string {
    return path.join(w.root, 'owner-decisions.md')
  }

  function amended(w: World, before: WitnessField[], after: WitnessField[]): AdmitResult {
    const file = park(w, 80, CLEAN, 'src/board/**', bodyWith(...before))
    expect(admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) })).toMatchObject({ status: 'admitted', source: 'admit' })
    park(w, 80, CLEAN, 'src/board/**', bodyWith(...after))
    return admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) })
  }

  it('narrowing -t of a witness field is admitted with no decision', () => {
    expect(amended(world(), [field()], [field({ test: 'the thing exactly' })])).toMatchObject({ status: 'admitted', source: 'amend' })
    expect(amended(world(), [field({ test: null })], [field()])).toMatchObject({ status: 'admitted', source: 'amend' })
    expect(amended(world(), [field({ test: 'the.thing [needs ps]' })], [field({ test: 'the.thing [needs ps] exactly' })])).toMatchObject({ status: 'admitted', source: 'amend' })
    expect(amended(world(), [field({ test: null, base: 'pass' })], [field()])).toMatchObject({ status: 'admitted', source: 'amend' })
  })

  it('a title is matched literally, so a dot in the old title does not cover a space in the new one', () => {
    expect(amended(world(), [field({ test: 'the.thing' })], [field({ test: 'the thing' })])).toMatchObject({ status: 'ownerWait' })
  })

  it('a moved field and a negated field with the opposite expectation are admitted with no decision', () => {
    expect(amended(world(), [field({ run: 'pnpm exec vitest run scripts/tests/old.test.ts' })], [field({ run: 'pnpm exec vitest run scripts/tests/moved.test.ts' })])).toMatchObject({ status: 'admitted', source: 'amend' })
    const negatedBefore = field({ test: null, run: 'test -f src/board/run.ts', head: 'fail', base: 'pass' })
    expect(amended(world(), [negatedBefore], [field({ test: null, run: '! test -f src/board/run.ts' })])).toMatchObject({ status: 'admitted', source: 'amend' })
  })

  it('a field that proves less still waits for the owner', () => {
    expect(amended(world(), [field()], [field({ test: 'another thing' })])).toMatchObject({ status: 'ownerWait' })
    expect(amended(world(), [field({ test: 'the thing exactly' })], [field()])).toMatchObject({ status: 'ownerWait' })
    expect(amended(world(), [field()], [field({ base: 'pass' })])).toMatchObject({ status: 'ownerWait' })
    expect(amended(world(), [field()], [field({ test: 'the thing exactly', head: 'exit:1' })])).toMatchObject({ status: 'ownerWait' })
    expect(amended(world(), [field({ test: 'the thing', id: 'W1' }), field({ test: 'the thing exactly', id: 'W2' })], [field({ test: 'the thing exactly', id: 'W2' })])).toMatchObject({ status: 'ownerWait' })
  })

  it('a decision naming the card and W1 admits the downgrade and leaves its wait open', () => {
    const w = world()
    const file = park(w, 80, CLEAN, 'src/board/**', bodyWith(field()))
    admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) })
    park(w, 80, CLEAN, 'src/board/**', bodyWith(field({ test: 'another thing' })))
    const held = admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) })
    expect(held).toMatchObject({ status: 'ownerWait' })
    const text = '[owner] разрешить понижение свидетеля #80 W1'
    expect(printed(held).lines.join('\n')).toContain('разрешить понижение свидетеля #80 W1')
    writeFileSync(decisionsOf(w), `# Owner decisions\n\n- D-7 · 2026-10-13 — ${text} · card #80 · decisions:add\n`)
    const db = openBus(busOf(w))
    try {
      recordDecision(db, { ts: AFTER_THE_CUTOFF.toISOString(), decisionId: 7, text, cards: [80] }, DECISION_EVENT_READS)
      reduce(db, 'pending', projectionsOnTheFake())
      expect(db.prepare('SELECT state, answer FROM owner_waits').all()).toMatchObject([{ state: 'open', answer: null }])
    }
    finally {
      db.close()
    }
    expect(admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) })).toMatchObject({ status: 'admitted', source: 'amend' })
  })

  it('a decision naming W1 of another card, or W11 of this one, lifts nothing', () => {
    for (const named of ['#81 W1', '#80 W11']) {
      const w = world()
      const file = park(w, 80, CLEAN, 'src/board/**', bodyWith(field()))
      admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) })
      writeFileSync(decisionsOf(w), `# Owner decisions\n\n- D-7 · 2026-10-13 — [owner] разрешить понижение свидетеля ${named} · card #80 · decisions:add\n`)
      park(w, 80, CLEAN, 'src/board/**', bodyWith(field({ test: 'another thing' })))
      expect(admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) })).toMatchObject({ status: 'ownerWait' })
    }
  })

  it('a list naming every lowered field lifts the wait, and a list naming some leaves the card refused', () => {
    const second = field({ id: 'W2', test: 'the second thing' })
    const w = world()
    const file = park(w, 80, CLEAN, 'src/board/**', bodyWith(field(), second))
    admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) })
    park(w, 80, CLEAN, 'src/board/**', bodyWith(field({ test: 'another thing' }), field({ id: 'W2', test: 'yet another thing' })))
    const allowing = (ids: string): void => writeFileSync(decisionsOf(w), `# Owner decisions\n\n- D-7 · 2026-10-13 — [owner] разрешить понижение свидетелей #80 ${ids} · card #80 · decisions:add\n`)
    allowing('W2')
    expect(admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) })).toMatchObject({ status: 'ownerWait' })
    allowing('W1 W2')
    expect(admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) })).toMatchObject({ status: 'admitted', source: 'amend' })
  })

  it('export then admit keeps the witness fields', () => {
    const w = world()
    const fields = [field(), field({ id: 'W2', run: 'test -f src/board/run.ts', test: null, head: 'pass', base: 'pass', proves: 'the file stays' })]
    const runs = ['tests/board/**', 'scripts/tests/bus/card.test.ts']
    const file = park(w, 80, CLEAN, 'src/board/**', `Do the thing.\n\n${runsFieldLine(runs)}\n${witnessFieldsLine(fields)}`)
    expect(admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) })).toMatchObject({ status: 'admitted', source: 'admit' })
    const db = openBus(busOf(w))
    const exported = runExport({ card: '#80', admissions: busCardAdmissions(db) })
    db.close()
    expect(exported.status).toBe('exported')
    const { text } = exported as Extract<typeof exported, { status: 'exported' }>
    expect(witnessFieldsOf(text)).toEqual(fields)
    expect(runsFieldOf(text)).toEqual(runs)
    const body = text.replace('Do the thing.', 'Do the thing better.')
    expect(admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)), body })).toMatchObject({ status: 'admitted', source: 'amend' })
    const readmitted = latestText(w, file)
    expect(readmitted).toContain('Do the thing better.')
    expect(witnessFieldsOf(readmitted)).toEqual(fields)
    expect(runsFieldOf(readmitted)).toEqual(runs)

    const noRuns = park(w, 81, CLEAN.replace('#80', '#81'), 'src/board/**', `Do the thing.\n\n${witnessFieldsLine(fields)}`)
    expect(admitThroughBus(w, noRuns, { decisions: heldIn(decisionsOf(w)) })).toMatchObject({ status: 'admitted', source: 'admit' })
    const noRunsDb = openBus(busOf(w))
    const noRunsExported = runExport({ card: '#81', admissions: busCardAdmissions(noRunsDb) })
    noRunsDb.close()
    const noRunsBody = (noRunsExported as Extract<typeof noRunsExported, { status: 'exported' }>).text.replace('Do the thing.', 'Do the thing better.')
    expect(admitThroughBus(w, noRuns, { decisions: heldIn(decisionsOf(w)), body: noRunsBody })).toMatchObject({ status: 'admitted', source: 'amend' })
    expect(witnessFieldsOf(latestText(w, noRuns))).toEqual(fields)
    expect(runsFieldOf(latestText(w, noRuns))).toEqual([])

    const prose = 'Do the thing.\n\nRuns: tests/board/**\n\nWitnesses:\n- `pnpm exec vitest run scripts/tests/board/run.test.ts -t \'the board runs\'` exits 0; red on main'
    const backfilled = park(w, 82, CLEAN.replace('#80', '#82'), 'src/board/**', prose)
    expect(admitThroughBus(w, backfilled, { decisions: heldIn(decisionsOf(w)) })).toMatchObject({ status: 'admitted', source: 'admit' })
    const db2 = openBus(busOf(w))
    reduce(db2, 'pending', projectionsOnTheFake())
    const backfill = backfillWitnessFields(cardBodyRepositoryOf(db2, { ...INTAKE.bus, ofPr: () => [] }), '2026-11-04T12:00:00.000Z').backfill
    const shownBefore = witnessFieldsOfCard({ id: 82, witnessFields: [], runs: [], text: latestText(w, backfilled) }, backfill)
    expect(shownBefore).toMatchObject({ witnesses: [{ id: 'W1', run: 'pnpm exec vitest run scripts/tests/board/run.test.ts', test: 'the board runs' }], runs: ['tests/board/**'] })
    const backfilledExport = runExport({ card: '#82', admissions: busCardAdmissions(db2) })
    db2.close()
    const backfilledBody = (backfilledExport as Extract<typeof backfilledExport, { status: 'exported' }>).text.replace('Do the thing.', 'Do the thing better.')
    expect(admitThroughBus(w, backfilled, { decisions: heldIn(decisionsOf(w)), body: backfilledBody })).toMatchObject({ status: 'admitted', source: 'amend' })
    const shownAfter = witnessFieldsOfCard({ id: 82, witnessFields: [], runs: [], text: latestText(w, backfilled) }, backfill)
    expect(latestText(w, backfilled)).toContain('Do the thing better.')
    expect(shownAfter).toEqual(shownBefore)
  })

  it('a field witness with no run is refused at admission', () => {
    const w = world()
    const { run: _run, ...withoutRun } = field()
    const file = park(w, 80, CLEAN, 'src/board/**', `Do the thing.\n\n${witnessFieldsLine([withoutRun])}`)
    expect(admitThroughBus(w, file, { decisions: heldIn(decisionsOf(w)) })).toMatchObject({ status: 'refused', why: expect.stringContaining('has no run') })
  })

  it('a card in the old prose format still passes beside a card with fields', () => {
    const w = world()
    const prose = 'Do the thing.\n\nWitnesses:\n- `pnpm exec vitest run src/board/run.ts` exits 0; red on main'
    expect(admitThroughBus(w, park(w, 80, CLEAN, 'src/board/**', prose), { decisions: heldIn(decisionsOf(w)) })).toMatchObject({ status: 'admitted', source: 'admit' })
    expect(admitThroughBus(w, park(w, 81, CLEAN.replace('#80', '#81'), 'src/board/**', bodyWith(field())), { decisions: heldIn(decisionsOf(w)) })).toMatchObject({ status: 'admitted', source: 'admit' })
    expect(cardWitnessesOf(prose).acceptance).toEqual([{ criterion: '`pnpm exec vitest run src/board/run.ts` exits 0; red on main', command: 'pnpm exec vitest run src/board/run.ts' }])
    expect(witnessDowngrades(['`a` exits 0; red on main'], ['`a` exits 0'])).toEqual(['`a` exits 0; red on main'])
  })
})

describe('witnessDowngrades', () => {
  it('names a removed witness and one that lost red on main, and not one that gained it or kept it', () => {
    expect(witnessDowngrades(['a; red on main', 'b', 'c; red on main', 'd'], ['a', 'b; red on main', 'c; red on main'])).toEqual(['a; red on main', 'd'])
  })

  it('rewording a witness into the red on main form is not a downgrade', () => {
    const before = '`pnpm exec vitest run scripts/tests/a.test.ts -t \'x\'` exits 0; non-zero on main'
    expect(witnessDowngrades([before], ['`pnpm exec vitest run scripts/tests/a.test.ts -t \'x\'` exits 0 — red on main'])).toEqual([])
    expect(witnessDowngrades([before], ['`pnpm exec vitest run scripts/tests/a.test.ts -t \'x\'` exits 0, red on main'])).toEqual([])
  })

  it('the negation of the same command with the inverted exit is the same fact, and an inverted expectation is not', () => {
    const run = '`pnpm exec vitest run scripts/tests/a.test.ts -t \'x\'`'
    const negated = '`! pnpm exec vitest run scripts/tests/a.test.ts -t \'x\'`'
    expect(witnessDowngrades([`${run} exits 1 on head and 0 on base`], [`${negated} exits 0 on head and fails on base`])).toEqual([])
    expect(witnessDowngrades([`${negated} exits 0 on head and fails on base`], [`${run} exits 1 on head and 0 on base`])).toEqual([])
    expect(witnessDowngrades([`${run} exits 0; red on main`], [`${negated} exits 1 on head and 0 on base`])).toEqual([])
    expect(witnessDowngrades([`${run} exits 1 on head and 0 on base`], [`${negated} exits 0`])).toEqual([`${run} exits 1 on head and 0 on base`])
    expect(witnessDowngrades([`${run} exits 1 on head and 0 on base`], [`${run} exits 0 on head and fails on base`])).toEqual([`${run} exits 1 on head and 0 on base`])
  })

  it('rewording a red on main witness into the non-zero on main form is a downgrade', () => {
    const before = '`pnpm exec vitest run scripts/tests/a.test.ts` exits 0 — red on main'
    expect(witnessDowngrades([before], ['`pnpm exec vitest run scripts/tests/a.test.ts` exits 0; non-zero on main'])).toEqual([before])
  })
})

describe('construct intake --admit says whether task:start will take the card', () => {
  it('names the bus when the port wrote card.admitted, and task:start takes the card', () => {
    const w = world()
    const file = park(w, 80, CLEAN)
    expect(printed(admit(w, file)).lines[0]).toBe(`[ok] Admitted ${file}: ${CLEAN}. Its card.admitted is in the bus, so task:start and the shift take it.\n`)
    expect(taskStart(w, CLEAN)).toBe(0)
  })

  it('says only what it wrote when no bus is wired: the journal line and no card.admitted, which this repository\'s task:start then refuses', () => {
    const w = world()
    const file = park(w, 80, CLEAN)
    expect(printed(admit(w, file, { events: undefined })).lines[0]).toBe(`[ok] Admitted ${file}: ${CLEAN}. Its intake line is in the journal; no bus is wired to this run, so no card.admitted was written.\n`)
    expect(taskStart(w, CLEAN)).toBe(1)
  })

  it('a bus-wired --admit after an unwired run writes its card.admitted, the unwired run wrote nothing, and task:start takes the card', () => {
    const w = world()
    const file = park(w, 80, CLEAN)
    admit(w, file, { events: undefined })
    const again = admit(w, file)
    expect(again.status).toBe('admitted')
    expect(printed(again).lines[0]).toBe(`[ok] Admitted ${file}: ${CLEAN}. Its card.admitted is in the bus, so task:start and the shift take it.\n`)
    expect(admittedEvents(w)).toBe(1)
    expect(taskStart(w, CLEAN)).toBe(0)
  })

  it('a repeated bus-wired --admit of an admitted card leaves one card.admitted in the bus', () => {
    const w = world()
    const file = park(w, 80, CLEAN)
    admit(w, file)
    admit(w, file, {}, A_MINUTE_LATER)
    admit(w, file, {}, AN_HOUR_LATER)
    expect(admittedEvents(w)).toBe(1)
  })

  it('a repeated bus-wired --admit keeps the first card.admitted ts, source and confirmation', () => {
    const w = world()
    const file = park(w, 80, CLEAN)
    admit(w, file, { autoConfirm: true })
    admit(w, file, {}, AN_HOUR_LATER)
    expect(admittedPayloads(w)).toEqual([expect.objectContaining({ source: 'admit', confirmation: 'auto' })])
    expect(admittedTimes(w)).toEqual([NOW.toISOString()])
  })

  it('an unwired --admit of a card the bus admitted says nothing was written', () => {
    const w = world()
    const file = park(w, 80, CLEAN)
    admit(w, file)
    expect(printed(admit(w, file, { events: undefined })).lines[0]).toBe(`[ok] Already admitted ${file}: ${CLEAN}. The journal holds its intake line; no bus is wired to this run, so nothing was written.\n`)
  })

  it('a dry run of an admitted card writes no card.admitted', () => {
    const w = world()
    const file = park(w, 80, CLEAN)
    admit(w, file, { events: undefined })
    admit(w, file, { dryRun: true })
    expect(admittedEvents(w)).toBe(0)
  })
})

describe('construct intake --admit reports ok only once its card.admitted is in the journal', () => {
  const LOST_WRITE = (): void => undefined

  function journalledId(w: World, cardId: number): number {
    const db = openBus(busOf(w))
    try {
      return Number((db.prepare(`SELECT max(id) AS id FROM events WHERE type = 'card.admitted' AND card_id = ?`).get(cardId) as { id: number }).id)
    }
    finally {
      db.close()
    }
  }

  it('a lost bus write leaves no card.admitted: admit exits non-zero, prints no ok and names the card', () => {
    const w = world()
    const file = park(w, 80, CLEAN)
    const result = admit(w, file, { events: LOST_WRITE })
    expect(result.status).toBe('refused')
    const { lines, exit } = printed(result)
    expect(exit).toBe(INTAKE_EXIT.refused)
    expect(exit).not.toBe(0)
    expect(lines.join('')).not.toContain('[ok]')
    expect(lines.join('')).toContain('#80 is not admitted')
    expect(admittedEvents(w)).toBe(0)
  })

  it('a lost amend leaves no card.admitted with the new text, although an earlier admission is there, and exits non-zero', () => {
    const w = world()
    const file = park(w, 80, CLEAN)
    expect(admit(w, file).status).toBe('admitted')
    park(w, 80, CLEAN, 'src/board/**', 'Do the corrected thing.')
    const result = admit(w, file, { events: LOST_WRITE })
    expect(result.status).toBe('refused')
    expect(printed(result).exit).not.toBe(0)
    expect(admittedEvents(w)).toBe(1)
  })

  it('a lost admission writes no card.waiting beside it', () => {
    const w = world()
    park(w, 80, CLEAN)
    queuedInBus(w, '80')
    const written: string[] = []
    const result = admit(w, park(w, 82, WAITING), { events: event => written.push(event.type), autoConfirm: true })
    expect(result.status).toBe('refused')
    expect(written).toEqual(['card.admitted'])
  })

  it('the ok of an admission names the id of its card.admitted, and a repeated admit names the same id', () => {
    const w = world()
    const file = park(w, 80, CLEAN)
    const first = admit(w, file)
    const id = journalledId(w, 80)
    expect(first).toMatchObject({ status: 'admitted', event: id })
    expect(printed(first).lines[1]).toBe(`  card.admitted event ${id}\n`)
    const again = admit(w, file)
    expect(again).toMatchObject({ status: 'alreadyAdmitted', event: id })
    expect(printed(again).lines[1]).toBe(`  card.admitted event ${id}\n`)
  })

  it('a decisions:add just before the first admit of a card leaves its card.admitted in the journal', async () => {
    const w = world()
    const file = park(w, 80, CLEAN)
    const db = openBus(busOf(w))
    const written: string[] = []
    const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
      written.push(String(chunk))
      return true
    })
    const previousExit = process.exitCode
    try {
      recordDecision(db, { ts: NOW.toISOString(), decisionId: 7, text: '[owner] admit the card', cards: [80] }, DECISION_EVENT_READS)
      reduce(db, 'pending', projectionsOnTheFake())
      await runBusIntake(db, ['--plain', '--admit', file, '--dir', w.repo, '--parking', w.parking], 's1')
      expect(process.exitCode ?? 0).toBe(0)
    }
    finally {
      write.mockRestore()
      process.exitCode = previousExit
      db.close()
    }
    const id = journalledId(w, 80)
    expect(id).toBeGreaterThan(0)
    expect(written.join('')).toContain(`card.admitted event ${id}`)
  })
})

describe('construct intake --admit and package.json', () => {
  it('adds the script companions to a card that touches package.json, with no person to confirm', () => {
    const w = world()
    mkdirSync(path.join(w.repo, 'tests'))
    for (const existing of ['package.json', 'CONTRIBUTING.md', 'tests/harness-membership.test.ts'])
      writeFileSync(path.join(w.repo, existing), '')
    const file = park(w, 80, CLEAN, 'package.json, src/board/**')
    expect(admit(w, file).status).toBe('admitted')
    const text = latestText(w, file)
    expect(text).toContain('touches: package.json, src/board/**, CONTRIBUTING.md, tests/harness-membership.test.ts\n')
    expect(text).toContain('corrected: touches — (absent) → tests/harness-membership.test.ts — every change of this kind carries it')
    expect(text).toContain('corrected: touches — (absent) → CONTRIBUTING.md')
    expect(text).not.toContain('unclear:')
    expect(admittedPayloads(w).at(-1)).toMatchObject({ confirmation: 'none' })
    expect(admit(w, file).status).toBe('alreadyAdmitted')
  })

  it('adds only the companion a card that touches package.json is missing', () => {
    const w = world()
    mkdirSync(path.join(w.repo, 'tests'))
    for (const existing of ['package.json', 'CONTRIBUTING.md', 'tests/harness-membership.test.ts'])
      writeFileSync(path.join(w.repo, existing), '')
    const file = park(w, 80, CLEAN, 'package.json, CONTRIBUTING.md')
    expect(admit(w, file).status).toBe('admitted')
    expect(latestText(w, file)).toContain('touches: package.json, CONTRIBUTING.md, tests/harness-membership.test.ts\n')
  })

  it('adds no companion to a card that does not touch package.json', () => {
    const w = world()
    const file = park(w, 80, CLEAN)
    admit(w, file)
    expect(latestText(w, file)).not.toContain('CONTRIBUTING.md')
  })
})

describe('construct intake --admit and the creates line', () => {
  it('admit keeps the creates line and marks no created path unclear', () => {
    const w = world()
    mkdirSync(w.parking, { recursive: true })
    const file = path.join(w.parking, '80.md')
    writeFileSync(file, `card: ${CLEAN}\nbranch: feat/card-80\ntouches: src/board/fresh.ts\ncreates: src/board/fresh.ts\ncontinue: stop\nwho: shift\n\nDo the thing.\n`)
    const result = admit(w, file)
    expect(result.status).toBe('admitted')
    expect(latestText(w, file)).not.toContain('unclear: touches')
    expect(latestText(w, file)).toContain('creates: src/board/fresh.ts')
  })

  it('admit reads a creates entry with its kind as the path it creates', () => {
    const w = world()
    mkdirSync(w.parking, { recursive: true })
    const file = path.join(w.parking, '80.md')
    writeFileSync(file, `card: ${CLEAN}\nbranch: feat/card-80\ntouches: src/board/fresh.ts\ncreates: src/board/fresh.ts (plain)\ncontinue: stop\nwho: shift\n\nDo the thing.\n`)
    expect(admit(w, file).status).toBe('admitted')
    expect(latestText(w, file)).not.toContain('unclear:')
    expect(latestText(w, file)).toContain('creates: src/board/fresh.ts (plain)')
  })

  it('admit marks a creates entry with a kind outside the list unclear', () => {
    const w = world()
    mkdirSync(w.parking, { recursive: true })
    const file = path.join(w.parking, '80.md')
    writeFileSync(file, `card: ${CLEAN}\nbranch: feat/card-80\ntouches: src/board/fresh.ts\ncreates: src/board/fresh.ts (bogus)\ncontinue: stop\nwho: shift\n\nDo the thing.\n`)
    const held = admit(w, file)
    expect(held.status === 'openChoices' ? held.open : []).toContain(`creates — creates entry 'src/board/fresh.ts (bogus)' names kind 'bogus', not one of ghosts, plain`)
  })

  it('a parked card without a creates line parses as before', () => {
    const w = world()
    const file = park(w, 80, CLEAN, 'src/board/fresh.ts')
    expect(admit(w, file)).toMatchObject({ status: 'openChoices', card: { unclear: [{ field: 'touches' }] } })
  })
})

describe('construct intake --admit across the folders of the parking', () => {
  function parkIn(w: World, folder: string, id: number, card: string): string {
    const dir = path.join(w.parking, folder)
    mkdirSync(dir, { recursive: true })
    const file = path.join(dir, `${id}.md`)
    writeFileSync(file, `card: ${card}\nbranch: feat/card-${id}\ntouches: src/board/**\ncontinue: stop\nwho: shift\n\nDo the thing.\n`)
    return file
  }

  it('a depends on a card parked in another folder is not unclear', () => {
    const w = world()
    parkIn(w, 'later', 53, '#53 first [implement/runner/S/cheap/owner] · depends — · blocks —')
    parkIn(w, 'later', 43, '#43 other [implement/runner/S/cheap/owner] · depends — · blocks —')
    const line = '#58 second [implement/runner/S/cheap/owner] · depends #53 · blocks #43'
    const file = parkIn(w, 'notes', 58, line)
    queuedInBus(w, '53')
    expect(admit(w, file)).toMatchObject({ status: 'admitted', card: { line, unclear: [] } })
    expect(payloadsOf(w, 'card.waiting')).toEqual([{ depends: [53], code: 'depends', detail: expect.stringContaining('the bus lifts it by') }])
    expect(latestText(w, file)).not.toContain('unclear:')
  })

  it('a depends on a card parked under another parking root stays unclear when no bus is wired', () => {
    const w = world()
    parkIn(w, 'later', 53, '#53 first [implement/runner/S/cheap/owner] · depends — · blocks —')
    const file = parkIn(w, 'notes', 58, '#58 second [implement/runner/S/cheap/owner] · depends #53 · blocks —')
    const result = admit(w, file, { parkingRoot: path.join(w.root, 'elsewhere'), cardStates: undefined })
    expect(result).toMatchObject({ status: 'openChoices', card: { unclear: [{ field: 'depends' }] } })
    expect(admittedEvents(w)).toBe(0)
  })

  it('a card sliced through the bus carries no lane and lays no lane directory in the parking', () => {
    const w = world()
    mkdirSync(path.join(w.repo, 'src', 'atlas'), { recursive: true })
    writeFileSync(path.join(w.repo, 'src', 'atlas', 'map.ts'), '')
    mkdirSync(path.join(w.repo, '.changeset'))
    const card = (name: string, touches: string[]): Record<string, unknown> => ({ name, kind: 'implement', milestone: 'runner', size: 'S', contour: 'cheap', decision: 'auto', who: 'shift', touches, task: `Do the thing in ${name}.`, witnesses: ['`pnpm run quality` is green'] })
    const draft = path.join(w.root, 'draft.json')
    writeFileSync(draft, JSON.stringify({ choices: [], choicesChecked: 'the drafted paths were read', cards: [card('board-run', ['src/board/run.ts', '.changeset/**']), card('atlas-map', ['src/atlas/map.ts', '.changeset/**']), card('board-all', ['src/board/**'])] }))
    const db = openBus(busOf(w))
    const result = (() => {
      try {
        return runIntake({ draft, taken: '-', readStdin: () => '1', parking: w.parking, parkingRoot: w.parking, dir: w.repo, dryRun: false, autoConfirm: true, events: busCardEvents(db) })
      }
      finally {
        db.close()
      }
    })()
    expect(result).toMatchObject({ status: 'written', cards: [{ file: '2.md' }, { file: '3.md' }, { file: '4.md' }] })
    expect(admittedPayloads(w).map(payload => 'lane' in payload)).toEqual([false, false, false])
    expect(existsSync(w.parking)).toBe(false)
  })
})

describe('the parking tree draft and admit both read', () => {
  it('lists the root and every folder under it, nested folders included, and never enters a lane folder', () => {
    const w = world()
    mkdirSync(path.join(w.parking, 'notes', 'nested'), { recursive: true })
    mkdirSync(path.join(w.parking, 'later'), { recursive: true })
    mkdirSync(path.join(w.parking, 'lane-2', 'nested'), { recursive: true })
    writeFileSync(path.join(w.parking, 'lane-2', '58.md'), '')
    expect(parkingTree(w.parking).sort()).toEqual([
      w.parking,
      path.join(w.parking, 'later'),
      path.join(w.parking, 'notes'),
      path.join(w.parking, 'notes', 'nested'),
    ])
  })

  it('is empty for a parking root that does not exist', () => {
    expect(parkingTree(path.join(world().root, 'missing'))).toEqual([])
  })

  it('holds the root and its lanes within, and a sibling sharing its prefix outside', () => {
    const w = world()
    expect(isWithin(w.parking, w.parking)).toBe(true)
    expect(isWithin(w.parking, path.join(w.parking, 'lane-1'))).toBe(true)
    expect(isWithin(w.parking, `${w.parking}-other`)).toBe(false)
    expect(isWithin(w.parking, w.root)).toBe(false)
  })
})

describe('construct intake --admit through the CLI entry', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  async function admitThroughEntry(w: World, file: string, extra: string[] = []): Promise<{ exit: typeof process.exitCode, output: string }> {
    const written: string[] = []
    const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
      written.push(String(chunk))
      return true
    })
    const previousExit = process.exitCode
    try {
      await runCommand(createMain(() => BOARD_PAGE_BUS.board), { rawArgs: ['intake', '--plain', '--admit', file, '--dir', w.repo, '--parking', w.parking, ...extra] })
      return { exit: process.exitCode, output: written.join('') }
    }
    finally {
      write.mockRestore()
      process.exitCode = previousExit
    }
  }

  it('intake --admit through the CLI entry either writes card.admitted to the bus as pnpm intake does or refuses and names construct-intake --admit, and never admits silently without the bus event', async () => {
    const w = world()
    const file = park(w, 80, CLEAN)
    openBus(busOf(w)).close()
    vi.stubEnv(BUS_DB_VARIABLE, busOf(w))
    const { exit, output } = await admitThroughEntry(w, file)
    const inBus = admittedEvents(w) > 0
    const refusedAndNamed = exit === INTAKE_EXIT.refused && output.includes('construct-intake --admit')
    expect(inBus || refusedAndNamed).toBe(true)
  })

  it('intake --admit --dry-run through the CLI entry beside a bus is refused like the write and writes nothing', async () => {
    const w = world()
    const file = park(w, 80, CLEAN)
    openBus(busOf(w)).close()
    vi.stubEnv(BUS_DB_VARIABLE, busOf(w))
    const { exit, output } = await admitThroughEntry(w, file, ['--dry-run'])
    expect(exit).toBe(INTAKE_EXIT.refused)
    expect(output).toContain('construct-intake --admit instead')
    expect(admittedEvents(w)).toBe(0)
  })

  it('intake --admit through the CLI entry on a machine with no bus admits the card and creates no bus', async () => {
    const w = world()
    const file = park(w, 80, CLEAN)
    vi.stubEnv(BUS_DB_VARIABLE, busOf(w))
    const { exit } = await admitThroughEntry(w, file)
    expect(exit).not.toBe(INTAKE_EXIT.refused)
    expect(existsSync(busOf(w))).toBe(false)
    expect(readFileSync(file, 'utf8')).toContain('card: ')
  })
})

describe('admission settles the touches before launch', () => {
  const SEAM_TOUCHES = ['src/a/x.ts', 'src/b/x.ts', 'scripts/c/x.ts', 'scripts/d/x.ts', 'scripts/e/x.ts']

  function withImporter(w: World): void {
    writeFileSync(path.join(w.repo, 'src', 'board', 'view.ts'), 'import { run } from \'./run.js\'\n')
  }

  function settle(w: World, file: string, options: Partial<AdmitOptions> = {}): AdmitResult {
    return runAdmit({ file, dir: w.repo, dryRun: true, autoConfirm: true, parkingRoot: w.parking, cardStates: () => w.cards, ...options }, () => NOW)
  }

  function dryRunText(result: AdmitResult): string {
    if (result.status !== 'dryRun')
      throw new Error(`expected a dry run, got ${result.status}`)
    return result.card.text
  }

  function withHelper(w: World): void {
    mkdirSync(path.join(w.repo, 'tests'), { recursive: true })
    writeFileSync(path.join(w.repo, 'tests', 'board-run.test.ts'), 'import { run } from \'../src/board/run.js\'\nimport { bench } from \'./board-helper.js\'\n')
    writeFileSync(path.join(w.repo, 'tests', 'board-helper.ts'), 'export const bench = 1\n')
  }

  function touchesOf(text: string): string {
    return text.split('\n').find(line => line.startsWith('touches: '))!
  }

  it('adds neither a file beside a touched file that imports it nor a helper of a covering test', () => {
    const w = world()
    withImporter(w)
    withHelper(w)
    const result = settle(w, park(w, 80, CLEAN, 'src/board/run.ts'))
    expect(dryRunText(result)).toContain('touches: src/board/run.ts\n')
    expect(result.status === 'dryRun' ? result.card.corrections : null).toEqual([])
  })

  it('holds a widened card for a person when nobody confirmed the corrections', () => {
    const w = world()
    withImporter(w)
    expect(settle(w, park(w, 80, CLEAN, 'src/board/run.ts', 'Move the reads onto src/board/view.ts.'), { dryRun: false, autoConfirm: false }).status).toBe('awaiting')
  })

  it('two amends in a row with no new file leave the touches as they were', () => {
    const w = world()
    withImporter(w)
    withHelper(w)
    const file = park(w, 80, CLEAN, 'src/board/run.ts')
    expect(admit(w, file, { autoConfirm: true }).status).toBe('admitted')
    const first = latestText(w, file)
    expect(touchesOf(first)).toBe('touches: src/board/run.ts')
    for (const round of [1, 2]) {
      const amended = admit(w, file, { autoConfirm: true, source: AMEND_SOURCE, body: `${latestText(w, file)}Round ${round}.\n` })
      expect(amended.status).toBe('admitted')
      expect(touchesOf(admittedCardText(amended))).toBe('touches: src/board/run.ts')
      expect(admittedCardText(amended)).not.toContain('corrected: ')
    }
  })

  it('a second admission of a card swollen with importers and test helpers keeps only the paths written into it', () => {
    const w = world()
    withImporter(w)
    withHelper(w)
    const file = park(w, 80, CLEAN, 'src/board/run.ts')
    expect(admit(w, file, { autoConfirm: true }).status).toBe('admitted')
    const first = latestText(w, file)
    const swollen = [
      first.replace('touches: src/board/run.ts\n', 'touches: src/board/run.ts, src/board/view.ts, tests/board-helper.ts\n'),
      `corrected: touches — (absent) → src/board/view.ts — ${IMPORTER_REASON}`,
      `corrected: touches — (absent) → tests/board-helper.ts — ${TEST_SUPPORT_REASON}`,
      '',
    ].join('\n')
    const again = admit(w, file, { autoConfirm: true, source: AMEND_SOURCE, body: swollen })
    expect(again.status).toBe('admitted')
    expect(admittedCardText(again)).toBe(first)
    expect(again.status === 'admitted' ? again.card.corrections : null).toEqual([])
  })

  it('a second admission of a swollen card names no retired path as shared with the live card that touches it', () => {
    const w = world()
    withImporter(w)
    parkLive(w, 95, 'src/board/run.ts, src/board/view.ts')
    const file = park(w, 80, CLEAN, 'src/board/run.ts')
    expect(admit(w, file, { autoConfirm: true }).status).toBe('admitted')
    const first = latestText(w, file)
    const swollen = `${first.replace('touches: src/board/run.ts\n', 'touches: src/board/run.ts, src/board/view.ts\n')}corrected: touches — (absent) → src/board/view.ts — ${IMPORTER_REASON}\n`
    const again = admit(w, file, { autoConfirm: true, source: AMEND_SOURCE, body: swollen })
    expect(again.status).toBe('admitted')
    expect(admittedCardText(again)).toBe(first)
    expect(admittedCardText(again)).toContain(sharedNote('src/board/run.ts', '#95'))
    expect(JSON.stringify(admittedPayloads(w).at(-1))).not.toContain('src/board/view.ts')
  })

  it('a second admission keeps a touch whose retired widening line is only quoted', () => {
    const w = world()
    withImporter(w)
    const quoted = `A person quotes corrected: touches — (absent) → src/board/view.ts — ${IMPORTER_REASON}`
    const result = settle(w, park(w, 80, CLEAN, 'src/board/run.ts, src/board/view.ts', `Do the thing.\n${quoted}`))
    expect(touchesOf(dryRunText(result))).toBe('touches: src/board/run.ts, src/board/view.ts')
    expect(dryRunText(result)).toContain(`${quoted}\n`)
  })

  for (const [ending, end] of [['a trailing space', ' '], ['a carriage return', '\r']]) {
    it(`a retired widening line that ends the body with ${ending} is no whole line: its path and the line stay`, () => {
      const w = world()
      withImporter(w)
      const resembling = `corrected: touches — (absent) → src/board/view.ts — ${IMPORTER_REASON}${end}`
      const text = dryRunText(settle(w, park(w, 80, CLEAN, 'src/board/run.ts, src/board/view.ts', `Do the thing.\n${resembling}`)))
      expect(touchesOf(text)).toBe('touches: src/board/run.ts, src/board/view.ts')
      expect(text).toContain(`${resembling}\n`)
    })
  }

  it('refuses a first admission whose touches cross the seam, and names the cut', () => {
    const w = world()
    const result = settle(w, park(w, 80, CLEAN, SEAM_TOUCHES.join(', ')))
    expect(result).toEqual({ status: 'refused', why: expect.stringContaining('#80 crosses the seam: its touches reach 5 code areas') })
  })

  it('names a file the card shares with a live card as a touches correction in the admitted text', () => {
    const w = world()
    w.cards.set('95', 'queued')
    w.cards.set('96', 'merged')
    const other = (id: number): string => `card: #${id} live-card [implement/runner/S/cheap/owner] · depends — · blocks —\nbranch: feat/live-${id}\ntouches: src/board/run.ts\ncontinue: stop\nwho: shift\n\nLive work.\n`
    const result = settle(w, park(w, 80, CLEAN, 'src/board/run.ts'), { admissions: id => (id === 95 || id === 96 ? recorded(`#${id} live-card`, { text: other(id) })() : null) })
    expect(dryRunText(result)).toContain(`corrected: touches — src/board/run.ts → src/board/run.ts — shared with #95: ${SHARED_REASON}\n`)
  })

  it('admits a card that only shares a file with a live card without holding it for a person', () => {
    const w = world()
    expect(admit(w, park(w, 95, '#95 live-card [implement/runner/S/cheap/owner] · depends — · blocks —', 'src/board/run.ts')).status).toBe('admitted')
    w.cards.set('95', 'queued')
    const result = admit(w, park(w, 80, CLEAN, 'src/board/run.ts'))
    expect(result.status).toBe('admitted')
    expect(admittedPayloads(w).at(-1)).toMatchObject({ card: CLEAN, confirmation: 'none' })
    expect(latestText(w, path.join(w.parking, '80.md'))).toContain(`shared with #95: ${SHARED_REASON}`)
  })

  function sharedNote(file: string, cards: string): string {
    return `corrected: touches — ${file} → ${file} — shared with ${cards}: ${SHARED_REASON}`
  }

  function parkLive(w: World, id: number, touches: string): void {
    expect(admit(w, park(w, id, `#${id} live-card [implement/runner/S/cheap/owner] · depends — · blocks —`, touches), { autoConfirm: true }).status).toBe('admitted')
    w.cards.set(String(id), 'queued')
  }

  it('an amend replaces the shared notes of the earlier admission instead of adding a second set', () => {
    const w = world()
    withImporter(w)
    parkLive(w, 95, 'src/board/run.ts')
    const file = park(w, 80, CLEAN, 'src/board/run.ts')
    expect(admit(w, file, { autoConfirm: true }).status).toBe('admitted')
    const first = latestText(w, file)
    const shared = (cards: string): string => sharedNote('src/board/run.ts', cards)
    expect(first.endsWith(`Do the thing.\n\n${shared('#95')}\n`)).toBe(true)
    expect(admit(w, file, { autoConfirm: true, body: first }).status).toBe('alreadyAdmitted')

    parkLive(w, 96, 'src/board/run.ts')
    const amended = admit(w, file, { autoConfirm: true, body: first })
    expect(amended.status).toBe('admitted')
    expect(admittedCardText(amended)).toBe(first.replaceAll('shared with #95:', 'shared with #95, #96:'))

    w.cards.set('95', 'merged')
    w.cards.set('96', 'merged')
    const alone = admit(w, file, { autoConfirm: true, body: `${latestText(w, file)}\n${shared('#95')}\n` })
    expect(admittedCardText(alone)).toBe(first.replace(`\n\n${shared('#95')}\n`, '\n'))
  })

  it('an amend removes no line that only resembles a shared note', () => {
    const w = world()
    const note = sharedNote('src/board/run.ts', '#95')
    const written = [
      `A person quotes ${note}`,
      `${note} and adds a word`,
      `corrected: touches — src/board/old.ts → src/board/run.ts — shared with #95: ${SHARED_REASON}`,
      'corrected: touches — src/board/run.ts → src/board/run.ts — shared with #95: a person keeps it',
    ]
    const result = settle(w, park(w, 80, CLEAN, 'src/board/run.ts', ['Do the thing.', ...written, note, 'The last word.'].join('\n')))
    expect(dryRunText(result).endsWith(`\n\n${['Do the thing.', ...written, 'The last word.'].join('\n')}\n`)).toBe(true)
  })

  it('a shared test helper stays in the corrections of the event and out of the body', () => {
    const w = world()
    const helper = 'scripts/tests/board/bench.ts'
    writeFileSync(path.join(w.repo, helper), '')
    parkLive(w, 95, `src/board/run.ts, ${helper}`)
    const file = park(w, 80, CLEAN, `src/board/run.ts, ${helper}`)
    const result = admit(w, file)
    expect(result.status).toBe('admitted')
    expect(printed(result).lines.join('\n')).toContain(sharedNote(helper, '#95'))
    expect(JSON.stringify(admittedPayloads(w).at(-1)?.corrections)).toContain(`${helper} → ${helper} — shared with #95: ${SHARED_REASON}`)
    const body = latestText(w, file)
    expect(body).toContain(`${sharedNote('src/board/run.ts', '#95')}\n`)
    expect(body).not.toContain(`corrected: touches — ${helper}`)
  })

  it('a correction that moves a touch under a test root stays in the body', () => {
    const w = world()
    const result = settle(w, park(w, 80, CLEAN, 'src/board/run.test.ts'))
    expect(dryRunText(result)).toContain('corrected: touches — src/board/run.test.ts → scripts/tests/board/run.test.ts — ')
  })

  it('leaves an amend whose touches cross the seam to the window that chose them', () => {
    const w = world()
    const result = settle(w, park(w, 80, CLEAN, SEAM_TOUCHES.join(', ')), { admissions: id => (id === 80 ? recorded(CLEAN)() : null) })
    expect(result.status === 'refused' && result.why.includes('crosses the seam')).toBe(false)
  })
})
