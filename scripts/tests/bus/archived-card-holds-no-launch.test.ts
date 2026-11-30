import type { DatabaseSync } from 'node:sqlite'
import type { StartableHold } from '../../nodes/launch/launch-candidates.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { ARCHIVED_CARDS } from '../../core/archive.js'
import { archivePathOf } from '../../core/bus-path.js'
import { appendEvent, openBus } from '../../core/db.js'
import { CARD_ADMITTED, CARD_CLOSED, CARD_STARTED } from '../../core/events.js'
import { MachineSessions } from '../../core/machine-sessions.js'
import { queueTask } from '../../core/queue.js'
import { reduce } from '../../core/reducer.js'
import { openDatabase } from '../../core/sqlite.js'
import { busCardEvents } from '../../intake/bus-intake.js'
import { laneOverlapRecorder, layLanes } from '../../nodes/launch/lane-assign.js'
import { launchCandidates, startableCards } from '../../nodes/launch/launch-candidates.js'
import { busProjections } from '../../supervisor/composition.js'

const TS = '2026-11-30T07:17:57.000Z'
const NOW_MS = Date.parse(TS) + 20 * 60_000
const LANES = 4
const SHARED_PATH = 'scripts/ci/layers.ts'
const ARCHIVED_HOLDER = 1259
const PLANNED = 2506
const roots: string[] = []

afterEach(() => {
  vi.restoreAllMocks()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function cardText(id: number, touches: readonly string[]): string {
  return `card: #${id} card-${id} [implement/bus/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${id}\ntouches: ${touches.join(', ')}\ncontinue: stop\nwho: shift\npriority: p0\n\nDo the thing.\n`
}

class Bench {
  readonly root = mkdtempSync(path.join(tmpdir(), 'archived-card-holds-no-launch-'))
  readonly busPath = path.join(this.root, 'bus.db')
  readonly db: DatabaseSync

  constructor() {
    roots.push(this.root)
    this.db = openBus(this.busPath)
  }

  admit(id: number, touches: readonly string[]): this {
    const text = cardText(id, touches)
    busCardEvents(this.db, 's1')({ type: CARD_ADMITTED, cardId: id, ts: TS, dedupeKey: `admit-${id}`, payload: { card: text.split('\n')[0]!.slice('card: '.length), depends: [], decision: 'auto', contour: 'cheap', text, textSha: textSha(text) } })
    layLanes(this.db, LANES, TS, 'worker:launch:s1', id)
    return this.reduced()
  }

  startedAndClosedWithATaskLeft(id: number): this {
    appendEvent(this.db, { ts: TS, type: CARD_STARTED, actor: 'policy', cardId: id, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${id}`, payload: { session: `s-${id}` }, legacy: false })
    queueTask(this.db, TS, { queue: 'launch', cardId: id, generation: `admit-${id}` })
    appendEvent(this.db, { ts: TS, type: CARD_CLOSED, actor: 'worker:close:s1', cardId: id, pr: null, head: null, dedupeKey: `${CARD_CLOSED}:${id}`, payload: { verification: 'run' }, legacy: false })
    return this.reduced()
  }

  startedAndStillRunning(id: number): this {
    appendEvent(this.db, { ts: TS, type: CARD_STARTED, actor: 'policy', cardId: id, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${id}`, payload: { session: `s-${id}` }, legacy: false })
    return this.reduced()
  }

  withAnOpenLaunch(id: number): this {
    queueTask(this.db, TS, { queue: 'launch', cardId: id, generation: `admit-${id}` })
    return this.reduced()
  }

  startableHoldOf(id: number): StartableHold | undefined {
    return startableCards(this.db, () => false, () => NOW_MS, [], () => LANES, this.machine()).find(card => card.cardId === id)?.hold
  }

  archived(id: number, state: string): this {
    const archive = openDatabase(archivePathOf(this.busPath))
    archive.exec(`CREATE TABLE IF NOT EXISTS ${ARCHIVED_CARDS} (card_id INTEGER PRIMARY KEY, state TEXT NOT NULL, pr INTEGER, events INTEGER NOT NULL, archived_at TEXT NOT NULL)`)
    archive.prepare(`INSERT INTO ${ARCHIVED_CARDS} (card_id, state, pr, events, archived_at) VALUES (?, ?, NULL, 1, ?)`).run(id, state, TS)
    archive.close()
    return this
  }

  tick(): { started: number[], skips: string[] } {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const started = launchCandidates(this.db, () => false, () => NOW_MS, laneOverlapRecorder(this.db, TS, 'worker:launch:w1'), [], () => LANES, this.machine()).map(candidate => candidate.cardId)
    const skips = log.mock.calls.map(call => String(call[0]))
    log.mockRestore()
    return { started, skips }
  }

  private machine(): MachineSessions {
    return new MachineSessions(path.join(this.root, 'machine'), () => false, 16)
  }

  private reduced(): this {
    reduce(this.db, 'pending', busProjections())
    return this
  }
}

describe('an archived card holds no launch', () => {
  it('a closed card with a leftover live task row holds its touches until it is in archived_cards', () => {
    const live = new Bench().admit(ARCHIVED_HOLDER, [SHARED_PATH]).startedAndClosedWithATaskLeft(ARCHIVED_HOLDER).admit(PLANNED, [SHARED_PATH, 'scripts/b.ts'])

    const tick = live.tick()

    expect(tick.started).not.toContain(PLANNED)
    expect(tick.skips).toContain(`[bus:launch] skip #${PLANNED}: overlap with the session of #${ARCHIVED_HOLDER} on ${SHARED_PATH}`)
  })

  it('an archived closed card with a leftover task row blocks no launch: a planned card touching the same path is startable', () => {
    const live = new Bench().admit(ARCHIVED_HOLDER, [SHARED_PATH]).startedAndClosedWithATaskLeft(ARCHIVED_HOLDER).admit(PLANNED, [SHARED_PATH, 'scripts/b.ts']).archived(ARCHIVED_HOLDER, 'closed')
    const tick = live.tick()

    expect(tick.started).toContain(PLANNED)
    expect(tick.skips.join('\n')).not.toContain(`#${ARCHIVED_HOLDER}`)
  })

  it('a started card still running holds its touches until it is in archived_cards', () => {
    const live = new Bench().admit(ARCHIVED_HOLDER, [SHARED_PATH]).startedAndStillRunning(ARCHIVED_HOLDER).admit(PLANNED, [SHARED_PATH, 'scripts/b.ts'])

    const tick = live.tick()

    expect(tick.started).not.toContain(PLANNED)
    expect(live.startableHoldOf(PLANNED)).toEqual({ kind: 'session', cardId: ARCHIVED_HOLDER, path: SHARED_PATH })
  })

  it.each(['merged', 'dropped'])('a card archived %s whose live rows still read as running blocks no launch', (state) => {
    const live = new Bench().admit(ARCHIVED_HOLDER, [SHARED_PATH]).startedAndStillRunning(ARCHIVED_HOLDER).admit(PLANNED, [SHARED_PATH, 'scripts/b.ts']).archived(ARCHIVED_HOLDER, state)

    const tick = live.tick()

    expect(tick.started).toContain(PLANNED)
    expect(tick.skips.join('\n')).not.toContain(`#${ARCHIVED_HOLDER}`)
  })

  it('an open launch row reads as a queued launch until its card is in archived_cards', () => {
    const live = new Bench().admit(ARCHIVED_HOLDER, [SHARED_PATH]).withAnOpenLaunch(ARCHIVED_HOLDER)

    expect(live.startableHoldOf(ARCHIVED_HOLDER)).toEqual({ kind: 'launching' })
  })

  it.each(['merged', 'closed', 'dropped'])('an archived %s card with a leftover open launch row is not reported as a queued launch', (state) => {
    const live = new Bench().admit(ARCHIVED_HOLDER, [SHARED_PATH]).withAnOpenLaunch(ARCHIVED_HOLDER).archived(ARCHIVED_HOLDER, state)

    const hold = live.startableHoldOf(ARCHIVED_HOLDER)

    expect(hold).toBeDefined()
    expect(hold).not.toEqual({ kind: 'launching' })
  })
})
