import type { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { archiveClosedCards, archivedEventsOf, archivedInState } from '../../core/archive.js'
import { appendEvent, openBus, openWordedWait as openBusWait } from '../../core/db.js'
import { events } from '../../core/events-query.js'
import { CARD_ADMITTED, CARD_CLOSED, CARD_STARTED, CARD_STOPPED, CARD_VERIFIED, OWNER_WAIT_CLOSED, TASK_ENQUEUED } from '../../core/events/events.js'
import { archivePathOf } from '../../core/layout/bus-path.js'
import { prClosed } from '../../core/observations.js'
import { reduce } from '../../core/reducer.js'
import { replayDifferences, shadowReading } from '../../core/session/report.js'
import { prObserved } from '../../ports/netwatch.js'
import { busProjections, DECISION_EVENT_READS } from '../../supervisor/composition.js'
import { cardStandings } from '../../supervisor/run.js'
import { recordDecision as recordDecisionWith } from './decisions-on.js'
import { sha } from './github-fake.js'

const ENDED_AT = '2026-11-04T10:00:00.000Z'
const NOW_MS = Date.parse('2026-11-30T10:00:00.000Z')
const CLOSED_CARD = 1229
const CLOSED_CARDS = [CLOSED_CARD, 1230]
const OPEN_CARD = 2550
const SHARED_KEY = `${CARD_STARTED}:${CLOSED_CARD}`

const roots: string[] = []
const opened: DatabaseSync[] = []

afterEach(() => {
  for (const db of opened.splice(0))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function recordDecision(db: DatabaseSync, decision: Parameters<typeof recordDecisionWith>[1]): void {
  recordDecisionWith(db, decision, DECISION_EVENT_READS)
}

function hexSha(seed: number): string {
  return seed.toString(16).padStart(40, '0')
}

function lineOf(card: number): string {
  return `#${card} replay [implement/bus/S/cheap/auto] · depends — · blocks —`
}

function admit(db: DatabaseSync, card: number): void {
  const text = `card: ${lineOf(card)}\nbranch: feat/${card}\ntouches: scripts/${card}/**\nwho: shift\n\ndo ${card}\n`
  appendEvent(db, { ts: ENDED_AT, type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: card, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${card}`, payload: { card: lineOf(card), lane: 'lane-1', depends: [], text, textSha: textSha(text) }, legacy: false })
}

function start(db: DatabaseSync, card: number, dedupeKey: string): void {
  appendEvent(db, { ts: ENDED_AT, type: CARD_STARTED, actor: 'worker:launch:s1', cardId: card, pr: null, head: null, dedupeKey, payload: { session: 's1', worktree: `/trees/${card}`, branch: `feat/${card}` }, legacy: false })
}

function mergedCard(db: DatabaseSync, card: number, startKey: string): void {
  const pr = card + 100_000
  admit(db, card)
  start(db, card, startKey)
  appendEvent(db, prObserved(ENDED_AT, { pr, cardId: card, base: 'main', head: hexSha(card), branch: `feat/${card}`, mergeable: 'clean', ciFields: { ci: 'green' }, verdictOnHead: null, autoMerge: false, draft: false, bodySha: sha('d') }, null))
  appendEvent(db, prClosed(ENDED_AT, { pr, cardId: card, merged: true, commit: hexSha(card * 1000), mergedBy: 'bus', mergedAt: ENDED_AT }))
  appendEvent(db, { ts: ENDED_AT, type: CARD_CLOSED, actor: 'worker:close:s1', cardId: card, pr: null, head: null, dedupeKey: `${CARD_CLOSED}:${card}`, payload: { verification: 'run' }, legacy: false })
}

function emptyBus(): { db: DatabaseSync, busPath: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'replay-shared-dedupe-key-'))
  roots.push(root)
  const busPath = path.join(root, 'bus.db')
  writeFileSync(busPath, '')
  const db = openBus(busPath)
  opened.push(db)
  return { db, busPath }
}

function busWithSharedKey(): DatabaseSync {
  const { db, busPath } = emptyBus()
  mergedCard(db, CLOSED_CARD, SHARED_KEY)
  recordDecision(db, { ts: ENDED_AT, decisionId: 9101, text: 'about the closed card', cards: [CLOSED_CARD] })
  admit(db, OPEN_CARD)
  reduce(db, 'pending', busProjections())
  expect(archiveClosedCards(db, archivePathOf(busPath), cardStandings, NOW_MS).cards).toBe(1)
  start(db, OPEN_CARD, SHARED_KEY)
  reduce(db, 'pending', busProjections())
  expect(archivedEventsOf(archivePathOf(busPath), CLOSED_CARD).map(row => row.dedupe_key)).toContain(SHARED_KEY)
  expect(events(db, { card: OPEN_CARD }).map(row => row.dedupe_key)).toContain(SHARED_KEY)
  return db
}

function archivedBus(): DatabaseSync {
  const { db, busPath } = emptyBus()
  for (const card of CLOSED_CARDS)
    mergedCard(db, card, `${CARD_STARTED}:${card}`)
  const waitId = openBusWait(db, [], ENDED_AT, 'owner', { need: 'decision', text: 'about 1229', card: CLOSED_CARDS[0]!, request: 1 })
  appendEvent(db, { ts: ENDED_AT, type: OWNER_WAIT_CLOSED, actor: 'owner', cardId: CLOSED_CARDS[0]!, pr: null, head: null, dedupeKey: `${OWNER_WAIT_CLOSED}:${waitId}`, payload: { id: waitId, by: 'owner' }, legacy: false })
  recordDecision(db, { ts: ENDED_AT, decisionId: 9001, text: 'about 1230', cards: [CLOSED_CARDS[1]!] })
  admit(db, OPEN_CARD)
  reduce(db, 'pending', busProjections())
  expect(replayDifferences(db, busProjections()).differences).toEqual([])
  expect(archiveClosedCards(db, archivePathOf(busPath), cardStandings, NOW_MS).cards).toBe(CLOSED_CARDS.length)
  reduce(db, 'pending', busProjections())
  return db
}

describe('a dedupe_key the live bus accepted again after the archive took it', () => {
  it('replays without a UNIQUE failure and with no byte-diff', () => {
    const db = busWithSharedKey()

    expect(replayDifferences(db, busProjections()).differences).toEqual([])
  })

  it('replays the start the live row carries, not the archived row of the closed card', () => {
    const db = busWithSharedKey()
    db.exec(`UPDATE cards SET state = 'queued' WHERE card_id = ${OPEN_CARD}`)

    expect(replayDifferences(db, busProjections()).differences.map(difference => difference.line)).toEqual([`cards ${OPEN_CARD}: state live "queued", replay "running"`])
  })
})

describe('the replay check after the archive moved closed cards', () => {
  it('a bus after archiving starts review with no byte-diff', () => {
    const db = archivedBus()

    expect(events(db, { card: CLOSED_CARDS[0]! }).length).toBeGreaterThan(0)
    expect(archivedInState(db).sort((a, b) => a - b)).toEqual(CLOSED_CARDS)
    expect(archivedInState(db, 'dropped')).toEqual([])
    expect(replayDifferences(db, busProjections()).differences).toEqual([])
    expect(shadowReading(db, busProjections()).problems).toEqual([])
  })

  it('a difference in an open card still shows after archiving', () => {
    const db = archivedBus()
    db.exec(`UPDATE cards SET state = 'merged' WHERE card_id = ${OPEN_CARD}`)

    expect(replayDifferences(db, busProjections()).differences.map(difference => difference.line)).toEqual([expect.stringMatching(new RegExp(`^cards ${OPEN_CARD}: state live "merged", replay `))])
  })

  it('a row of a table keyed by two columns is named by both, not lost in one byte offset', () => {
    const db = archivedBus()
    const eventId = events(db, { card: OPEN_CARD })[0]!.id
    db.exec(`INSERT INTO plan_items (plan_id, item_id, title, cards, event_id) VALUES ('p1', 'i1', 'one', '[]', ${eventId}), ('p1', 'i2', 'two', '[]', ${eventId})`)

    expect(replayDifferences(db, busProjections()).differences.map(difference => difference.line)).toEqual(['plan_items p1, i1: live only', 'plan_items p1, i2: live only'])
  })

  it('events and rows of an open card that the archive left live replay with no byte-diff', () => {
    const db = archivedBus()
    start(db, OPEN_CARD, `${CARD_STARTED}:${OPEN_CARD}`)
    reduce(db, 'pending', busProjections())

    expect(replayDifferences(db, busProjections()).differences).toEqual([])
  })

  it('a row that names an archived card in its card list is the archive\'s history and is not compared', () => {
    const db = archivedBus()
    const eventId = events(db, { card: OPEN_CARD })[0]!.id
    db.exec(`INSERT INTO plan_items (plan_id, item_id, title, cards, event_id) VALUES ('p1', 'i1', 'one', '[${CLOSED_CARDS[0]}, ${OPEN_CARD}]', ${eventId})`)

    expect(replayDifferences(db, busProjections()).differences).toEqual([])
  })

  it('a replay row whose key the live bus holds under an archived card is not compared', () => {
    const db = archivedBus()
    recordDecision(db, { ts: ENDED_AT, decisionId: 9004, text: 'about the open card', cards: [OPEN_CARD] })
    reduce(db, 'pending', busProjections())
    db.exec(`UPDATE decisions SET scope = '[${CLOSED_CARDS[1]}, ${OPEN_CARD}]' WHERE decision_id = 9004`)

    expect(replayDifferences(db, busProjections()).differences).toEqual([])
  })

  it('a decision about an open card whose text names a pull request numbered like an archived card is still compared', () => {
    const db = archivedBus()
    recordDecision(db, { ts: ENDED_AT, decisionId: 9005, text: `after PR #${CLOSED_CARDS[1]} and #${CLOSED_CARDS[0]}`, cards: [OPEN_CARD] })
    reduce(db, 'pending', busProjections())
    db.exec(`UPDATE decisions SET source = 'by hand' WHERE decision_id = 9005`)

    expect(replayDifferences(db, busProjections()).differences.map(difference => difference.line)).toEqual(['decisions 9005: source live "by hand", replay "owner"'])
  })

  it('the events of archived cards still in the live log are not replayed', () => {
    const db = archivedBus()
    const archived = CLOSED_CARDS.join(', ')
    const all = (db.prepare('SELECT count(*) AS n FROM events').get() as { n: number }).n
    const open = (db.prepare(`SELECT count(*) AS n FROM events WHERE card_id IS NULL OR card_id NOT IN (${archived})`).get() as { n: number }).n

    expect(open).toBeLessThan(all)
    expect(replayDifferences(db, busProjections()).replayed).toBe(open)
  })

  it('a live event past the reduced cursor that is not folded on append is not replayed', () => {
    const db = archivedBus()
    const archived = CLOSED_CARDS.join(', ')
    const reducedOpen = (db.prepare(`SELECT count(*) AS n FROM events WHERE card_id IS NULL OR card_id NOT IN (${archived})`).get() as { n: number }).n
    start(db, OPEN_CARD, `${CARD_STARTED}:${OPEN_CARD}`)

    const replay = replayDifferences(db, busProjections())

    expect(replay.replayed).toBe(reducedOpen)
    expect(replay.differences).toEqual([])
  })

  it('a decision that names only open cards is still compared', () => {
    const db = archivedBus()
    recordDecision(db, { ts: ENDED_AT, decisionId: 9003, text: `about #${OPEN_CARD}`, cards: [OPEN_CARD] })
    reduce(db, 'pending', busProjections())
    db.exec(`UPDATE decisions SET source = 'by hand' WHERE decision_id = 9003`)

    expect(replayDifferences(db, busProjections()).differences.map(difference => difference.line)).toEqual(['decisions 9003: source live "by hand", replay "owner"'])
  })

  it('a task id the archive renumbered is not a difference, a task state still is', () => {
    const db = archivedBus()
    const taskKey = `launch:${OPEN_CARD}:-:-`
    appendEvent(db, { ts: ENDED_AT, type: TASK_ENQUEUED, actor: 'policy', cardId: OPEN_CARD, pr: null, head: null, dedupeKey: `${TASK_ENQUEUED}:${taskKey}`, payload: { task_key: taskKey, queue: 'launch' }, legacy: false })
    reduce(db, 'pending', busProjections())
    db.prepare('UPDATE tasks SET id = id + 1000 WHERE task_key = ?').run(taskKey)

    expect(replayDifferences(db, busProjections()).differences).toEqual([])

    db.prepare(`UPDATE tasks SET state = 'withdrawn' WHERE task_key = ?`).run(taskKey)

    expect(replayDifferences(db, busProjections()).differences.map(difference => difference.line)).toEqual([expect.stringMatching(new RegExp(`^tasks ${taskKey}: state live "withdrawn", replay `))])
  })
})

const CLOSED_AT = '2026-12-06T10:00:00.000Z'
const DELIVERING_CARD = 2663
const DELIVERING_PR = DELIVERING_CARD + 100_000
const STOPPED_CARD = 2727
const WINDOW_ACTOR = 'worker:window:requests'

function closedAsDelivered(db: DatabaseSync): void {
  appendEvent(db, prClosed(CLOSED_AT, { pr: DELIVERING_PR, cardId: DELIVERING_CARD, merged: true, commit: hexSha(DELIVERING_CARD * 1000), mergedBy: 'bus', mergedAt: ENDED_AT }, 1))
  appendEvent(db, { ts: CLOSED_AT, type: CARD_VERIFIED, actor: WINDOW_ACTOR, cardId: STOPPED_CARD, pr: DELIVERING_PR, head: null, dedupeKey: `${CARD_VERIFIED}:close-delivered:${STOPPED_CARD}:${DELIVERING_PR}`, payload: { pr: DELIVERING_PR, sharedBy: 'close-delivered request 1', verification: 'code-reading', detail: 'delivered' }, legacy: false })
  appendEvent(db, { ts: CLOSED_AT, type: CARD_CLOSED, actor: WINDOW_ACTOR, cardId: STOPPED_CARD, pr: DELIVERING_PR, head: null, dedupeKey: `${CARD_CLOSED}:close-delivered:${STOPPED_CARD}`, payload: { verification: 'code-reading' }, legacy: false })
}

function busOfTheDeliveredClose(): DatabaseSync {
  const { db, busPath } = emptyBus()
  mergedCard(db, DELIVERING_CARD, `${CARD_STARTED}:${DELIVERING_CARD}`)
  admit(db, STOPPED_CARD)
  appendEvent(db, { ts: ENDED_AT, type: CARD_STOPPED, actor: 'worker:shift:1', cardId: STOPPED_CARD, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${STOPPED_CARD}`, payload: { reason: 'question.owner', detail: 'which pull request' }, legacy: false })
  reduce(db, 'pending', busProjections())
  expect(archiveClosedCards(db, archivePathOf(busPath), cardStandings, NOW_MS).cards).toBe(1)
  reduce(db, 'pending', busProjections())
  closedAsDelivered(db)
  reduce(db, 'pending', busProjections())
  return db
}

function liveStateOf(db: DatabaseSync, card: number): string | null {
  return (db.prepare('SELECT state FROM cards WHERE card_id = ?').get(card) as { state: string | null } | undefined)?.state ?? null
}

describe('a card closed as delivered by the merged PR of an archived card', () => {
  it('a replay of a card closed as delivered by the merged PR of another card gives closed', () => {
    const db = busOfTheDeliveredClose()

    expect(archivedInState(db)).toEqual([DELIVERING_CARD])
    expect(events(db, { card: DELIVERING_CARD }).every(row => row.type !== CARD_ADMITTED)).toBe(true)
    expect(liveStateOf(db, STOPPED_CARD)).toBe('closed')
    expect(replayDifferences(db, busProjections()).differences.filter(difference => difference.line.startsWith(`cards ${STOPPED_CARD}:`))).toEqual([])
  })

  it('replayDifferences is empty after a close-delivered of a stopped card', () => {
    const db = busOfTheDeliveredClose()

    expect(replayDifferences(db, busProjections()).differences).toEqual([])
  })

  it('a stopped card whose replay drifts from the live bus still shows after the delivered close', () => {
    const db = busOfTheDeliveredClose()
    db.exec(`UPDATE cards SET state = 'stopped' WHERE card_id = ${STOPPED_CARD}`)

    expect(replayDifferences(db, busProjections()).differences.map(difference => difference.line)).toEqual([`cards ${STOPPED_CARD}: state live "stopped", replay "closed"`])
  })
})
