import type { StartableHold } from '../../nodes/launch/launch-holds.js'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED, CARD_CLOSED, CARD_STARTED, PR_CLOSED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { archivePathOf } from '../../core/layout/bus-path.js'
import { MachineSessions } from '../../core/quality/machine-sessions.js'
import * as intake from '../../intake/bus-intake.js'
import { launchableCard } from '../../nodes/launch/card-lives.js'
import { laneOverlapRecorder, layLanes } from '../../nodes/launch/lane-assign.js'
import { launchCandidates, startableCards } from '../../nodes/launch/launch-candidates.js'
import { prObserved } from '../../ports/netwatch.js'
import { busOnFakeStore, FakeArchiveStore, intakeOnFakeStore } from './bus-fake.js'
import { sha } from './github-fake.js'
import { launchBusWithArchive } from './launch-detection.js'
import { BUS_CONTRACT, projectionsOnTheFake as busProjections, cardBusOnTheFake } from './merge-bench.js'
import { cardStandingsOnTheFake as cardStandings } from './run-on-fake.js'

const { appendEvent, openBus, queueTask, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const { busCardEvents } = intakeOnFakeStore(Rejection, { intake, contract: BUS_CONTRACT, cardsOf: cardBusOnTheFake })
const ARCHIVE_STORE = new FakeArchiveStore(DatabaseSync)
const LAUNCH_BUS = launchBusWithArchive(ARCHIVE_STORE.archivedInState(existsSync, archivePathOf))

const TS = '2026-11-30T07:17:57.000Z'
const NOW_MS = Date.parse(TS) + 20 * 60_000
const ENDED_AT = '2026-11-04T10:00:00.000Z'
const LANES = 4
const SHARED_PATH = 'scripts/ci/layers.ts'
const ARCHIVED_HOLDER = 1259
const PLANNED = 2506
const MERGED_CARD = 2117
const MERGED_PR = 902117
const roots: string[] = []
const opened: DatabaseSync[] = []

afterEach(() => {
  vi.restoreAllMocks()
  for (const db of opened.splice(0))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function cardText(id: number, touches: readonly string[]): string {
  return `card: #${id} card-${id} [implement/bus/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${id}\ntouches: ${touches.join(', ')}\ncontinue: stop\nwho: shift\npriority: p0\n\nDo the thing.\n`
}

function hexSha(seed: number): string {
  return seed.toString(16).padStart(40, '0')
}

class Bench {
  readonly root = mkdtempSync(path.join(tmpdir(), 'archived-card-is-no-launch-candidate-'))
  readonly busPath = path.join(this.root, 'bus.db')
  readonly db: DatabaseSync

  constructor() {
    roots.push(this.root)
    this.db = openBus(this.busPath)
    opened.push(this.db)
  }

  admit(id: number, touches: readonly string[]): this {
    const text = cardText(id, touches)
    busCardEvents(this.db, 's1')({ type: CARD_ADMITTED, cardId: id, ts: TS, dedupeKey: `admit-${id}`, payload: { card: text.split('\n')[0]!.slice('card: '.length), depends: [], decision: 'auto', contour: 'cheap', text, textSha: textSha(text) } })
    layLanes(LAUNCH_BUS.launches(this.db), LANES, TS, 'worker:launch:s1', id)
    return this.reduced()
  }

  mergedWithoutAClose(card: number, pr: number): this {
    const text = cardText(card, [`scripts/${card}/**`])
    appendEvent(this.db, { ts: ENDED_AT, type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: card, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${card}`, payload: { card: text.split('\n')[0]!.slice('card: '.length), lane: 'lane-1', depends: [], text, textSha: textSha(text) }, legacy: false })
    appendEvent(this.db, prObserved(ENDED_AT, { pr, cardId: card, base: 'main', head: hexSha(card), branch: `feat/card-${card}`, mergeable: 'clean', ciFields: { ci: 'green' }, verdictOnHead: null, autoMerge: false, draft: false, bodySha: sha('d') }, null))
    appendEvent(this.db, { ts: ENDED_AT, type: PR_CLOSED, actor: 'netwatch', cardId: card, pr, head: null, dedupeKey: `pr:${pr}:closed`, payload: { merged: true, commit: hexSha(card + 1), merged_by: 'bus', merged_at: ENDED_AT }, legacy: false })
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

  startable(): ReturnType<typeof startableCards> {
    return startableCards(LAUNCH_BUS.launches(this.db), () => false, () => NOW_MS, [], () => LANES, this.machine())
  }

  startableHoldOf(id: number): StartableHold | undefined {
    return this.startable().find(card => card.cardId === id)?.hold
  }

  archived(id: number, state: string): this {
    ARCHIVE_STORE.index(archivePathOf(this.busPath), [{ card: id, state, pr: null }], TS)
    return this
  }

  archivedByTheStore(): this {
    ARCHIVE_STORE.archiveClosedCards(this.db, archivePathOf(this.busPath), cardStandings, NOW_MS)
    return this
  }

  tick(): { started: number[], skips: string[] } {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const started = launchCandidates(LAUNCH_BUS.launches(this.db), () => false, () => NOW_MS, laneOverlapRecorder(LAUNCH_BUS.launches(this.db), TS, 'worker:launch:w1'), [], () => LANES, this.machine()).map(candidate => candidate.cardId)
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

describe('launch does not look at archived cards', () => {
  it('a merged card in the live bus is no launch candidate', () => {
    const live = new Bench().mergedWithoutAClose(MERGED_CARD, MERGED_PR)

    expect(live.startable().map(card => card.cardId)).not.toContain(MERGED_CARD)
    expect(launchableCard(LAUNCH_BUS.launches(live.db), MERGED_CARD)).toBeNull()
  })

  it('a card the archive store moved out of the live bus is not a launch candidate and gets no unfolded hold', () => {
    const live = new Bench().mergedWithoutAClose(MERGED_CARD, MERGED_PR)
    live.startable()

    live.archivedByTheStore()

    expect(ARCHIVE_STORE.archivedCards(archivePathOf(live.busPath))).toEqual([MERGED_CARD])
    expect(live.startableHoldOf(MERGED_CARD)).toBeUndefined()
    expect(launchableCard(LAUNCH_BUS.launches(live.db), MERGED_CARD)).toBeNull()
    const tick = live.tick()
    expect(tick.started).not.toContain(MERGED_CARD)
    expect(tick.skips.join('\n')).not.toContain(`#${MERGED_CARD}`)
  })
})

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

  it.each(['merged', 'closed', 'dropped'])('an archived %s card with a leftover open launch row is no startable card and has no hold at all', (state) => {
    const live = new Bench().admit(ARCHIVED_HOLDER, [SHARED_PATH]).withAnOpenLaunch(ARCHIVED_HOLDER).archived(ARCHIVED_HOLDER, state)

    expect(live.startableHoldOf(ARCHIVED_HOLDER)).toBeUndefined()
  })
})
