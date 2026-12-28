import type { ObstacleKind } from '../../core/events/events.js'
import type { CardObstacle } from '../../window/board.js'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { recordedFactory } from '../../contract/factory/by-concept.js'
import { cardSection } from '../../contract/factory/card.js'
import { CARD_ADMITTED, CARD_OBSTACLES, CARD_STOPPED, PR_OPENED, WAIT_LIFTERS } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { stoppedCardQuestion } from '../../core/ports/bus-questions.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { cardObstacles, readAtLine, readBoard, waitText } from '../../window/board.js'
import { stateLines } from '../../window/handoff-write.js'
import { stillSilent } from './bound-supervisor.js'
import { busOnFakeStore, IN_ORDER_MARK, reportBusOnFakeStore, watchBusOnFakeStore, windowBoardReadsOnFakeStore } from './bus-fake.js'
import { BUS_CONTRACT, LAUNCH_BUS, projectionsOnTheFake, WINDOW_BOARD_PARTS } from './merge-bench.js'

const WATCH_BUS = watchBusOnFakeStore(DatabaseSync, Rejection, existsSync)
const { CARDS, OWNER_WAITS, readCurrent } = WATCH_BUS
const { markReduced } = BUS_CONTRACT
const { ownerWait: openOwnerWait } = LAUNCH_BUS
const boardReadsOfTheBus = windowBoardReadsOnFakeStore(Rejection, { ...WINDOW_BOARD_PARTS, stillSilent: db => stillSilent(WATCH_BUS, db) })
const PROJECTIONS = projectionsOnTheFake()
const BOARD_PROJECTIONS = { ...PROJECTIONS, report: reportBusOnFakeStore(DatabaseSync, Rejection, { pullRequests, projections: PROJECTIONS }) }
const { appendEvent, openBus } = busOnFakeStore(DatabaseSync, Rejection)

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const MINUTE_MS = 60_000
const ADMITTED = '2026-11-12T08:00:00.000Z'
const LATER = '2026-11-12T08:10:00.000Z'
const NOW = new Date('2026-11-12T08:20:00.000Z')
const OWNER_CARD = 905
const STOPPED_CARD_ID = 904

const roots: string[] = []
const dbs: DatabaseSync[] = []

afterEach(() => {
  for (const db of dbs.splice(0))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function bus(): DatabaseSync {
  const root = mkdtempSync(path.join(tmpdir(), 'card-wait-states-'))
  roots.push(root)
  const db = openBus(path.join(root, 'bus.db'))
  dbs.push(db)
  return db
}

function eventOf(db: DatabaseSync, dedupeKey: string): number {
  return Number((db.prepare('SELECT id FROM events WHERE dedupe_key = ?').get(dedupeKey) as { id: number }).id)
}

function admitted(db: DatabaseSync, card: number, lane: string, columns: { depends?: number[], state?: string | null } = {}): number {
  const key = `${CARD_ADMITTED}:${card}`
  appendEvent(db, { ts: ADMITTED, type: CARD_ADMITTED, actor: 'policy', cardId: card, pr: null, head: null, dedupeKey: key, payload: {}, legacy: false })
  const event = eventOf(db, key)
  db.prepare('INSERT INTO card_bodies (card_id, admission_event_id, text, text_sha, lane, who, priority, depends) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(card, event, `do ${card}`, 'a'.repeat(64), lane, 'shift', null, JSON.stringify(columns.depends ?? []))
  db.prepare('INSERT INTO cards (card_id, state, pr, event_id) VALUES (?, ?, NULL, ?)').run(card, columns.state ?? null, event)
  return event
}

function prOpened(db: DatabaseSync, card: number, pr: number): number {
  const key = `${PR_OPENED}:${pr}`
  appendEvent(db, { ts: LATER, type: PR_OPENED, actor: 'policy', cardId: card, pr, head: null, dedupeKey: key, payload: { pr }, legacy: false })
  const event = eventOf(db, key)
  db.prepare('INSERT INTO prs (pr, card_id, state, event_id) VALUES (?, ?, ?, ?)').run(pr, card, 'open', event)
  db.prepare('UPDATE cards SET state = ? WHERE card_id = ?').run('in_review', card)
  return event
}

function stopped(db: DatabaseSync, card: number): number {
  const key = `${CARD_STOPPED}:${card}`
  appendEvent(db, { ts: LATER, type: CARD_STOPPED, actor: 'policy', cardId: card, pr: null, head: null, dedupeKey: key, payload: { reason: 'question.agent' }, legacy: false })
  return eventOf(db, key)
}

function ownerWaitOn(db: DatabaseSync, card: number): { id: string, event: number } {
  const id = openOwnerWait(db, LATER, 'policy', { need: 'decision', question: stoppedCardQuestion(card, 'which way'), card })
  const event = eventOf(db, `owner.wait.opened:${id}`)
  db.prepare(`INSERT INTO ${OWNER_WAITS} (id, need, text, command, card_id, pr, state, answer, opened_at, event_id) VALUES (?, ?, ?, NULL, ?, NULL, 'open', NULL, ?, ?)`).run(id, 'decision', 'which way', card, LATER, event)
  return { id, event }
}

interface Standing {
  db: DatabaseSync
  events: Record<ObstacleKind, number>
  ownerWait: string
}

function standingCards(): Standing {
  const db = bus()
  const launch = admitted(db, 900, 'lane-1')
  const depends = admitted(db, 901, 'lane-2', { depends: [900] })
  admitted(db, 902, 'lane-3', { state: 'in_review' })
  const lane = prOpened(db, 902, 7002)
  admitted(db, 903, 'lane-3')
  admitted(db, STOPPED_CARD_ID, 'lane-4', { state: 'stopped' })
  const stop = stopped(db, STOPPED_CARD_ID)
  admitted(db, OWNER_CARD, 'lane-5')
  const owner = ownerWaitOn(db, OWNER_CARD)
  return { db, events: { launch, depends, lane, stopped: stop, owner: owner.event }, ownerWait: owner.id }
}

function expectedDeadline(since: string, kind: ObstacleKind): string {
  return new Date(Date.parse(since) + CARD_OBSTACLES[kind].deadlineMinutes * MINUTE_MS).toISOString()
}

function byCard(waits: readonly CardObstacle[]): Map<number, CardObstacle> {
  return new Map(waits.map(wait => [wait.card, wait]))
}

describe('card wait states', () => {
  it('every standing card has a wait kind, a lifter and a deadline from the contract', () => {
    const { db, events, ownerWait } = standingCards()
    const reading = cardObstacles(boardReadsOfTheBus(db), NOW)
    const waits = byCard(reading.waits)

    expect([...waits.keys()].sort()).toEqual([900, 901, 903, STOPPED_CARD_ID, OWNER_CARD])
    const expected: [number, ObstacleKind, string, string][] = [
      [900, 'launch', 'startable', ADMITTED],
      [901, 'depends', '#900 not merged', ADMITTED],
      [903, 'lane', 'behind #902 PR #7002', LATER],
      [STOPPED_CARD_ID, 'stopped', 'question.agent', LATER],
      [OWNER_CARD, 'owner', `${ownerWait} decision`, LATER],
    ]
    for (const [card, kind, detail, since] of expected) {
      expect(waits.get(card), `#${card}`).toMatchObject({ kind, detail, since, lifter: CARD_OBSTACLES[kind].lifter, deadline: expectedDeadline(since, kind) })
      expect(WAIT_LIFTERS).toContain(waits.get(card)!.lifter)
    }
    expect(waits.get(903)!.event).toBe(events.lane)
    expect(waits.get(STOPPED_CARD_ID)!.event).toBe(events.stopped)
    expect(waits.get(OWNER_CARD)!.event).toBe(events.owner)

    const contract = recordedFactory(REPO_ROOT) as { card: { waits: unknown } }
    expect(cardSection(REPO_ROOT).waits).toEqual(CARD_OBSTACLES)
    expect(contract.card.waits).toEqual(JSON.parse(JSON.stringify(CARD_OBSTACLES)))
    expect(Object.values(CARD_OBSTACLES).every(term => term.deadlineMinutes > 0)).toBe(true)
  })

  it('the board and the handoff print the wait the contract record holds and nothing else', () => {
    const { db } = standingCards()
    const records = byCard(cardObstacles(boardReadsOfTheBus(db), NOW).waits)
    const board = readBoard({ bus: boardReadsOfTheBus(db), now: NOW, watched: [], leaseOrders: {}, projections: BOARD_PROJECTIONS, pulls: pullRequests(db) })
    const queued = [...board.ready, ...board.waiting, ...board.blocked]

    expect(queued.map(card => Number(card.card)).sort()).toEqual([...records.keys()].sort())
    for (const card of queued) {
      expect(card.wait).toEqual(records.get(Number(card.card)))
      expect(card.reason).toBe(waitText(card.wait))
      expect(card.lane).toBe(card.wait.lane)
    }
    expect(board.ready.map(card => card.wait.kind)).toEqual(['launch'])
    expect(board.waiting.map(card => card.wait.kind).sort()).toEqual(['depends', 'lane'])
    expect(board.blocked.map(card => card.wait.kind).sort()).toEqual(['owner', 'stopped'])

    const blockedLine = stateLines(board).find(line => line.startsWith('blocked:'))!
    const printed = board.blocked.map(card => `#${card.card} ${waitText(card.wait)}`).join('; ')
    expect(blockedLine).toBe(`blocked: ${printed} (${readAtLine(board.waitsAt)})`)
    expect(blockedLine).toContain(`the window lifts it by ${records.get(STOPPED_CARD_ID)!.deadline}`)
    expect(blockedLine).toContain(`the owner lifts it by ${records.get(OWNER_CARD)!.deadline}`)
  })

  it('a reading from a copy names the event it was taken at', () => {
    const { db } = standingCards()
    const last = Number((db.prepare('SELECT max(id) AS id FROM events').get() as { id: number }).id)
    const boardAt = (): number => readBoard({ bus: boardReadsOfTheBus(db), now: NOW, watched: [], leaseOrders: {}, projections: BOARD_PROJECTIONS, pulls: pullRequests(db) }).waitsAt

    expect(readCurrent(db, [CARDS], () => 'rows').stale).toMatchObject({ through: 0 })
    expect(cardObstacles(boardReadsOfTheBus(db), NOW).at).toBe(0)
    expect(boardAt()).toBe(0)

    markReduced(db, IN_ORDER_MARK, last)
    expect(readCurrent(db, [CARDS, OWNER_WAITS], () => 'rows')).toEqual({ stale: null, rows: 'rows', at: last })
    expect(cardObstacles(boardReadsOfTheBus(db), NOW).at).toBe(last)
    expect(boardAt()).toBe(last)
    const lastOfTheCards = eventOf(db, `${CARD_ADMITTED}:${OWNER_CARD}`)
    expect(lastOfTheCards).toBeLessThan(last)
    expect(readCurrent(db, [CARDS], () => 'rows')).toEqual({ stale: null, rows: 'rows', at: lastOfTheCards })

    const board = readBoard({ bus: boardReadsOfTheBus(db), now: NOW, watched: [], leaseOrders: {}, projections: BOARD_PROJECTIONS, pulls: pullRequests(db) })
    expect(stateLines(board).find(line => line.startsWith('blocked:'))).toMatch(new RegExp(`\\(${readAtLine(last)}\\)$`))
    for (const card of [...board.ready, ...board.waiting, ...board.blocked])
      expect(card.wait.event, `#${card.card}`).toBeGreaterThan(0)
  })
})
