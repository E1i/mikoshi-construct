import type { ComposedTick } from '../../supervisor/run.js'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ANSWER_SOURCE } from '../../core/decisions/inbox.js'
import { DECISIONS_IMPORTED, REQUEST_DONE, REQUEST_REFUSED, WINDOW_REQUEST } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { busDirOf, machineBusPath, repoHome } from '../../core/layout/bus-path.js'
import { FACTORY_WORKERS } from '../../core/layout/factory-paths.js'
import { TICK_MS } from '../../core/session/cadence.js'
import { OWNER_WORD_NOT_FOUND, ownerChannelOf, ownerChannelOfBus, sayToOwnerChannel } from '../../owner/channel.js'
import { decisionsFileOf } from '../../policy/decisions/decisions.js'
import { liveDecisionOf } from '../../policy/live-decision.js'
import { LIVE_FLAG, SWITCH_FLAG } from '../../ports/bus-process-flags.js'
import { composeBusTick } from '../../supervisor/run.js'
import { startingMode, wantedLaunches } from '../../supervisor/workers.js'
import { busOnFakeStore, decisionEventReadsOnFakeStore, fakeReviewLaunch, windowRequestBusOnFakeStore } from '../bus/bus-fake.js'
import { inForceDecisions, recordDecision } from '../bus/decisions-on.js'
import { Clock, FakeGitHub } from '../bus/github-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, LAUNCH_BUS } from '../bus/merge-bench.js'
import { requestFromWindow } from '../bus/window-requests-on.js'

const { openBus } = busOnFakeStore(DatabaseSync, Rejection)
const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })

const ALLOW_LIVE_WORDS = '[owner] allow-live launch'
const ALLOW_LIVE_LAUNCH = `- D-1 · 2026-10-26 — ${ALLOW_LIVE_WORDS} · decisions:add`
const OTHER_REPO = 'E1i--other'

interface Bus {
  path: string
  db: DatabaseSync
  composed: ComposedTick
}

const roots: string[] = []
const opened: DatabaseSync[] = []

beforeEach(() => {
  vi.stubEnv('BUS_RERUN', '')
})

afterEach(() => {
  for (const db of opened.splice(0))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function newHome(): string {
  const home = mkdtempSync(path.join(tmpdir(), 'decisions-per-bus-'))
  roots.push(home)
  return home
}

function busAt(home: string, busPath: string, clock: Clock): Bus {
  mkdirSync(path.dirname(busPath), { recursive: true })
  writeFileSync(decisionsFileOf(busPath), '# Owner decisions\n\n')
  const db = openBus(busPath)
  opened.push(db)
  return { path: busPath, db, composed: composeBusTick(db, busPath, new FakeGitHub().client, () => ({ status: 201, headers: {}, body: null }), clock.now, home, {}) }
}

function twoBuses(): { home: string, clock: Clock, machine: Bus, repository: Bus } {
  const home = newHome()
  const clock = new Clock()
  return { home, clock, machine: busAt(home, machineBusPath(home), clock), repository: busAt(home, path.join(repoHome(home, OTHER_REPO), 'bus.db'), clock) }
}

function importedTexts(db: DatabaseSync): string[] {
  const rows = db.prepare('SELECT payload FROM events WHERE type = ?').all(DECISIONS_IMPORTED) as { payload: string }[]
  return rows.flatMap(row => (JSON.parse(row.payload) as { decisions: { text: string }[] }).decisions.map(decision => decision.text))
}

function answerOf(db: DatabaseSync, request: number): { type: string, detail: string } {
  const row = db.prepare('SELECT type, payload FROM events WHERE dedupe_key = ?').get(`${WINDOW_REQUEST}:${request}:answered`) as { type: string, payload: string }
  return { type: row.type, detail: (JSON.parse(row.payload) as { detail: string }).detail }
}

function liveLaunches(bus: Bus, decisions = inForceDecisions(bus.db)): string[] {
  startingMode(busDirOf(bus.path))
  return wantedLaunches(busDirOf(bus.path), fakeReviewLaunch(FACTORY_WORKERS.review, SWITCH_FLAG), decisions, new Date()).filter(launch => launch.args.includes(LIVE_FLAG)).map(launch => launch.script)
}

describe('owner decisions belong to the bus of their repository', () => {
  it('names owner-decisions.md beside each bus, the machine bus keeping the machine file', () => {
    const home = newHome()
    expect(decisionsFileOf(machineBusPath(home))).toBe(path.join(home, '.construct', 'owner-decisions.md'))
    expect(decisionsFileOf(path.join(repoHome(home, OTHER_REPO), 'bus.db'))).toBe(path.join(home, '.construct', OTHER_REPO, 'owner-decisions.md'))
    expect(ownerChannelOfBus(home, machineBusPath(home))).toBe(ownerChannelOf(home))
    expect(ownerChannelOfBus(home, path.join(repoHome(home, OTHER_REPO), 'bus.db'))).toBe(path.join(ownerChannelOf(home), OTHER_REPO))
  })

  it('a decision written into the first bus\'s file never appears in a decisions.imported event of either bus', () => {
    const { machine, repository } = twoBuses()
    writeFileSync(decisionsFileOf(machine.path), `# Owner decisions\n\n${ALLOW_LIVE_LAUNCH}\n`)

    expect(machine.composed.busTick.run()?.poll.kind).toBe('ticked')
    expect(repository.composed.busTick.run()?.poll.kind).toBe('ticked')

    expect(importedTexts(machine.db)).toEqual([])
    expect(importedTexts(repository.db)).toEqual([])
  })

  it('an allow-live launch decision of the first bus adds no --live node to the second beyond its own set', () => {
    const { clock, machine, repository } = twoBuses()
    recordDecision(machine.db, { ts: clock.now().toISOString(), decisionId: 1, text: ALLOW_LIVE_WORDS, cards: [] }, DECISION_EVENT_READS)
    machine.composed.busTick.run()
    repository.composed.busTick.run()

    expect(liveLaunches(machine)).not.toEqual([])
    expect(liveDecisionOf(inForceDecisions(repository.db), 'launch')).toBeNull()
    expect(liveLaunches(repository)).toEqual(liveLaunches(repository, []))
  })

  it('an owner word said for the first repository does not confirm decisions:add on the second', () => {
    const { home, clock, machine, repository } = twoBuses()
    const words = 'allow-live launch'
    sayToOwnerChannel(ownerChannelOfBus(home, machine.path), words, clock.now())
    const request = requestFromWindow(WINDOW_REQUEST_BUS, repository.db, clock.now().toISOString(), 'window-1', { kind: 'decisions:add', from: ANSWER_SOURCE, text: `[owner] ${words}` })

    repository.composed.busTick.run()

    expect(answerOf(repository.db, request)).toEqual({ type: REQUEST_REFUSED, detail: OWNER_WORD_NOT_FOUND })

    clock.advance(TICK_MS)
    sayToOwnerChannel(ownerChannelOfBus(home, repository.path), words, clock.now())
    const own = requestFromWindow(WINDOW_REQUEST_BUS, repository.db, clock.now().toISOString(), 'window-1', { kind: 'decisions:add', from: ANSWER_SOURCE, text: `[owner] ${words}`, standing: true })
    expect(repository.composed.busTick.run()?.poll.kind).toBe('ticked')

    expect(answerOf(repository.db, own).type).toBe(REQUEST_DONE)
    expect(readFileSync(decisionsFileOf(repository.path), 'utf8')).toContain(`[owner] ${words}`)
    expect(readFileSync(decisionsFileOf(machine.path), 'utf8')).not.toContain(words)
  })
})
