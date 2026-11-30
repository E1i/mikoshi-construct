import type { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { archiveClosedCards, archivedInState } from '../../core/archive.js'
import { archivePathOf } from '../../core/bus-path.js'
import { appendEvent, openBus, openBusWait } from '../../core/db.js'
import { events } from '../../core/events-query.js'
import { CARD_ADMITTED, CARD_CLOSED, CARD_STARTED, OWNER_WAIT_CLOSED } from '../../core/events.js'
import { reduce } from '../../core/reducer.js'
import { replayDifferences, shadowReading } from '../../core/report.js'
import { recordDecision } from '../../policy/decisions/index.js'
import { prClosed, prObserved } from '../../ports/netwatch.js'
import { busProjections } from '../../supervisor/composition.js'
import { cardStandings } from '../../supervisor/run.js'
import { sha } from './github-fake.js'

const ENDED_AT = '2026-11-04T10:00:00.000Z'
const NOW_MS = Date.parse('2026-11-30T10:00:00.000Z')
const CLOSED_CARDS = [1229, 1230]
const OPEN_CARD = 2542

const roots: string[] = []
const opened: DatabaseSync[] = []

afterEach(() => {
  for (const db of opened.splice(0))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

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

function mergedCard(db: DatabaseSync, card: number): void {
  const pr = card + 100_000
  admit(db, card)
  appendEvent(db, { ts: ENDED_AT, type: CARD_STARTED, actor: 'worker:launch:s1', cardId: card, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${card}`, payload: { session: 's1', worktree: `/trees/${card}`, branch: `feat/${card}` }, legacy: false })
  appendEvent(db, prObserved(ENDED_AT, { pr, cardId: card, base: 'main', head: hexSha(card), branch: `feat/${card}`, mergeable: 'clean', ciFields: { ci: 'green' }, verdictOnHead: null, autoMerge: false, draft: false, bodySha: sha('d') }, null))
  appendEvent(db, prClosed(ENDED_AT, { pr, cardId: card, merged: true, commit: hexSha(card * 1000), mergedBy: 'bus', mergedAt: ENDED_AT }))
  appendEvent(db, { ts: ENDED_AT, type: CARD_CLOSED, actor: 'worker:close:s1', cardId: card, pr: null, head: null, dedupeKey: `${CARD_CLOSED}:${card}`, payload: { verification: 'run' }, legacy: false })
}

function archivedBus(): DatabaseSync {
  const root = mkdtempSync(path.join(tmpdir(), 'replay-after-archive-'))
  roots.push(root)
  const busPath = path.join(root, 'bus.db')
  writeFileSync(busPath, '')
  const db = openBus(busPath)
  opened.push(db)
  for (const card of CLOSED_CARDS)
    mergedCard(db, card)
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

  it('events and rows of an open card that the archive left live are replayed against the archived history', () => {
    const db = archivedBus()
    appendEvent(db, { ts: ENDED_AT, type: CARD_STARTED, actor: 'worker:launch:s2', cardId: OPEN_CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${OPEN_CARD}`, payload: { session: 's2', worktree: `/trees/${OPEN_CARD}`, branch: `feat/${OPEN_CARD}` }, legacy: false })
    reduce(db, 'pending', busProjections())

    expect(replayDifferences(db, busProjections()).differences).toEqual([])
  })
})
