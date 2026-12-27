import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runAdmit } from '../../../src/commands/intake/admit.js'
import { runAmend } from '../../../src/commands/intake/amend.js'
import { runMove } from '../../../src/commands/intake/move.js'
import { realDeps } from '../../cli/task-start.js'
import { BUS_DB_VARIABLE } from '../../core/bus-path.js'
import { busAdmittedBodies } from '../../core/card-bodies.js'
import { CARD_STARTED, CARD_STOPPED, writtenBeforeHistoryEnds } from '../../core/events.js'
import { cardBodiesOn } from '../../core/repositories/card-body-repository.js'
import { Rejection } from '../../core/stored-event.js'
import * as intake from '../../intake/bus-intake.js'
import { cardBodyReaderOf, parkedDependsOf } from '../../intake/parking-reads.js'
import { realAnswererTools } from '../../nodes/answer/answerer-tools.js'
import { launchWaitsOf } from '../../nodes/launch/lane-assign.js'
import { launchTasks } from '../../nodes/launch/launch-candidates.js'
import { catalogOfTheBus, gitDepthSources } from '../../nodes/review/depth-sources.js'
import { InMemoryProcessTable } from '../../ports/process-table.js'
import { claudeClient } from '../client/claude-client.js'
import { answererBusOnFakeStore, busOnFakeStore, cardTreeOf, intakeOnFakeStore, intakePortsOnFakeStore, readOnlyPortOnFakeStore, TASK_START_FLAGS, taskStartContractOnFakeStore } from './bus-fake.js'
import { BusDecisions } from './decisions-on.js'
import { BUS_CONTRACT, projectionsOnTheFake as busProjections, cardBusOnTheFake, cardTransitionsOnTheFake, LAUNCH_BUS } from './merge-bench.js'

const { appendEvent, openBus, queueTask, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const busPortAt = readOnlyPortOnFakeStore(existsSync, BUS_CONTRACT.openReadOnly)
const ANSWER_BUS = answererBusOnFakeStore(DatabaseSync, Rejection, cardTransitionsOnTheFake().bus)
const TASK_START_BUS = { ...taskStartContractOnFakeStore(Rejection, { contract: BUS_CONTRACT, writtenBeforeHistoryEnds }), cardTree: cardTreeOf }
const busIntakePorts = intakePortsOnFakeStore(intakeOnFakeStore(Rejection, { intake, contract: BUS_CONTRACT, cardsOf: cardBusOnTheFake }), { decisionsOf: db => new BusDecisions(db), waitsOf: db => launchWaitsOf(LAUNCH_BUS.launches(db), Date.now) })

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const RUNTIME_ROOTS = ['scripts', 'src']
const TESTS_ROOT = 'scripts/tests'

const INTAKE_SIDE = new Set([
  'src/command-tree.ts',
  'src/commands/intake/index.ts',
  'src/commands/intake/admit.ts',
  'src/commands/intake/admit-text.ts',
  'src/commands/intake/move.ts',
  'scripts/intake/intake.ts',
  'scripts/intake/admissions.ts',
  'scripts/intake/card-archive.ts',
  'scripts/nodes/close/close-worker.ts',
  'scripts/intake/import.ts',
])

const PARKING_DIRECTORY_READS = [
  /\bdefaultParking\(/,
  /['"]\.construct['"],\s*['"]parking['"]/,
  /constructDir\(\s*['"]parking['"]\s*\)/,
  /\bparkedCardFile\(/,
  /['"]--parking['"]/,
  /\bPARKING_FLAG\b/,
]

const LANE_FOLDER_HANDLING = [
  /\bparkingLane\b/,
  /\bLaneOnDisk\b/,
  /\bremoveEmptyLane\b/,
  /\b(?:read|write)LaneJson\b/,
  /\bisLane\(/,
  /\badmitFromJournal\b/,
  /\bparkedAcrossLanes\b/,
  /\bmovedLane\(/,
  /\bparkedText\(/,
  /\bparking\w*,\s*['"`]lane-/,
]

const CARD = '#90 port-card [implement/netwatch/S/cheap/auto] · depends — · blocks —'
const TEXT = `card: ${CARD}\nbranch: feat/port-card\ntouches: src/a.ts\ncontinue: stop\nwho: shift\n\nDo the thing.\n`
const ADMITTED_AT = new Date('2026-10-13T09:00:00.000Z')
const MOVED_AT = new Date('2026-10-13T09:05:00.000Z')
const AMENDED_NOTE = 'The amended line.'
const roots: string[] = []
const locked: string[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  for (const target of locked.splice(0).reverse())
    chmodSync(target, 0o700)
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function runtimeModules(dir: string): string[] {
  return readdirSync(path.join(REPO_ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const relative = path.posix.join(dir, entry.name)
    if (entry.isDirectory())
      return relative === TESTS_ROOT || entry.name === 'node_modules' ? [] : runtimeModules(relative)
    return /\.(?:ts|mjs)$/.test(entry.name) ? [relative] : []
  })
}

interface World { root: string, parking: string, repo: string, bus: string }

function world(name: string): World {
  const root = mkdtempSync(path.join(tmpdir(), `no-parking-reads-${name}-`))
  roots.push(root)
  const repo = path.join(root, 'repo')
  mkdirSync(path.join(repo, 'src'), { recursive: true })
  writeFileSync(path.join(repo, 'src', 'a.ts'), '')
  const parking = path.join(root, 'parking')
  mkdirSync(parking, { recursive: true })
  writeFileSync(path.join(parking, '90.md'), TEXT)
  return { root, parking, repo, bus: path.join(root, 'bus.db') }
}

function admitAndMove(w: World, between: () => void = () => {}): void {
  const db = openBus(w.bus)
  try {
    const ports = busIntakePorts(db, 's1')
    expect(runAdmit({ file: path.join(w.parking, '90.md'), dir: w.repo, dryRun: false, autoConfirm: false, parkingRoot: w.parking, events: ports.cardEvents, cardStates: ports.cardStates, admissions: ports.cardAdmissions }, () => ADMITTED_AT).status).toBe('admitted')
    reduce(db, 'pending', busProjections())
    between()
    expect(runMove({ move: '#90', to: 'lane-2', draft: undefined, taken: undefined, admit: undefined, parking: w.parking, events: ports.cardEvents }, () => MOVED_AT).status).toBe('moved')
    reduce(db, 'pending', busProjections())
  }
  finally {
    db.close()
  }
}

function unreadable(file: string): void {
  for (const target of [file, path.dirname(file)]) {
    chmodSync(target, 0o000)
    locked.push(target)
  }
}

function tasksDump(bus: string): string {
  const db = openBus(bus)
  try {
    for (const task of launchTasks(LAUNCH_BUS.launches(db), Date.now))
      queueTask(db, MOVED_AT.toISOString(), { ...task, queue: 'launch' })
    reduce(db, 'pending', busProjections())
    return JSON.stringify(db.prepare('SELECT * FROM tasks ORDER BY task_key').all())
  }
  finally {
    db.close()
  }
}

describe('no runtime reader opens the parking directory; the card body comes from the bus', () => {
  it('no runtime module outside intake reads the parking directory', () => {
    const readers = RUNTIME_ROOTS.flatMap(runtimeModules)
      .filter(file => !INTAKE_SIDE.has(file))
      .filter((file) => {
        const source = readFileSync(path.join(REPO_ROOT, file), 'utf8')
        return PARKING_DIRECTORY_READS.some(pattern => pattern.test(source))
      })
    expect(readers).toEqual([])
    for (const file of INTAKE_SIDE)
      expect(statSync(path.join(REPO_ROOT, file)).isFile()).toBe(true)
  })

  it('no runtime module under src/ or scripts/ creates, lists, renames into or deletes a parking lane folder', () => {
    const offenders = RUNTIME_ROOTS.flatMap(runtimeModules).flatMap((file) => {
      const text = readFileSync(path.join(REPO_ROOT, file), 'utf8')
      return LANE_FOLDER_HANDLING.filter(pattern => pattern.test(text)).map(pattern => `${file}: ${pattern.source}`)
    })
    expect(offenders).toEqual([])
  })

  it('a card moved to another lane mid-session does not stop the card and no reader opened its file', () => {
    const w = world('moved')
    admitAndMove(w, () => {
      const db = openBus(w.bus)
      try {
        appendEvent(db, { ts: ADMITTED_AT.toISOString(), type: CARD_STARTED, actor: 'policy', cardId: 90, pr: null, head: null, dedupeKey: `${CARD_STARTED}:90`, payload: {}, legacy: false })
        reduce(db, 'pending', busProjections())
      }
      finally {
        db.close()
      }
    })
    unreadable(path.join(w.parking, '90.md'))

    expect(cardBodyReaderOf(cardBodiesOn(busPortAt(w.bus)))(90)).toBe(TEXT)
    expect(realAnswererTools(ANSWER_BUS, claudeClient, w.bus, cardBodyReaderOf(cardBodiesOn(busPortAt(w.bus))), {}, new InMemoryProcessTable({}), () => new Date()).cardText(90)).toBe(TEXT)
    expect(gitDepthSources(w.repo, path.join(w.root, 'morse.jsonl'), cardBodyReaderOf(cardBodiesOn(busPortAt(w.bus))), catalogOfTheBus(BUS_CONTRACT)).scope(90)).toMatchObject({ touches: ['src/a.ts'] })
    expect(parkedDependsOf(cardBodiesOn(busPortAt(w.bus))).get(90)).toEqual([])
    const db = openBus(w.bus)
    try {
      expect(db.prepare('SELECT COUNT(*) AS stops FROM events WHERE type = ? AND card_id = 90').get(CARD_STOPPED)).toEqual({ stops: 0 })
      expect((db.prepare('SELECT state FROM cards WHERE card_id = 90').get() as { state: string }).state).not.toBe('stopped')
    }
    finally {
      db.close()
    }
  })

  it('task start reads the amended body from card.* events while the parking file holds another body and cannot be opened', () => {
    const w = world('amended')
    const db = openBus(w.bus)
    try {
      const ports = busIntakePorts(db, 's1')
      const intake = { dir: w.repo, dryRun: false, autoConfirm: false, parkingRoot: w.parking, events: ports.cardEvents, cardStates: ports.cardStates, admissions: ports.cardAdmissions }
      expect(runAdmit({ ...intake, file: path.join(w.parking, '90.md') }, () => ADMITTED_AT).status).toBe('admitted')
      reduce(db, 'pending', busProjections())
      expect(runAmend({ ...intake, card: '#90', flags: { note: AMENDED_NOTE } }, () => MOVED_AT).status).toBe('admitted')
    }
    finally {
      db.close()
    }
    const parked = path.join(w.parking, '90.md')
    writeFileSync(parked, TEXT.replace('Do the thing.', 'A parking body nobody admitted.'))
    unreadable(parked)
    vi.stubEnv(BUS_DB_VARIABLE, w.bus)
    const body = realDeps(TASK_START_BUS, TASK_START_FLAGS, claudeClient).cardBody!(90)
    expect(body).toContain(AMENDED_NOTE)
    expect(body).not.toContain('A parking body nobody admitted.')
    expect(body).toBe(busAdmittedBodies(BUS_CONTRACT, w.bus)(90))
  })

  it('replaying the log in a copy of the repository at another path dumps byte-identical tasks', () => {
    const [first, second] = [world('first'), world('second')]
    expect(first.root).not.toBe(second.root)
    admitAndMove(first)
    admitAndMove(second)
    const dump = tasksDump(first.bus)
    expect(dump).toContain('launch:90:')
    expect(dump).not.toContain(first.root)
    expect(tasksDump(second.bus)).toBe(dump)
  })
})
