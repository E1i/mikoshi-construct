import type { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { archiveClosedCards, archivedInState } from '../../core/archive.js'
import { archivePathOf } from '../../core/bus-path.js'
import { appendEvent, openBus } from '../../core/db.js'
import { events } from '../../core/events-query.js'
import { CARD_ADMITTED, CARD_CLOSED, CARD_STARTED, CARD_STOPPED, CARD_VERIFIED } from '../../core/events.js'
import { prClosed } from '../../core/observations.js'
import { reduce } from '../../core/reducer.js'
import { replayDifferences } from '../../core/report.js'
import { prObserved } from '../../ports/netwatch.js'
import { busProjections } from '../../supervisor/composition.js'
import { cardStandings } from '../../supervisor/run.js'
import { sha } from './github-fake.js'

const ENDED_AT = '2026-11-04T10:00:00.000Z'
const CLOSED_AT = '2026-12-06T10:00:00.000Z'
const NOW_MS = Date.parse('2026-11-30T10:00:00.000Z')
const DELIVERING_CARD = 2663
const DELIVERING_PR = 2251
const STOPPED_CARD = 2727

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

function admit(db: DatabaseSync, card: number): void {
  const line = `#${card} delivered [implement/bus/S/cheap/auto] · depends — · blocks —`
  const text = `card: ${line}\nbranch: feat/${card}\ntouches: scripts/${card}/**\nwho: shift\n\ndo ${card}\n`
  appendEvent(db, { ts: ENDED_AT, type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: card, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${card}`, payload: { card: line, lane: 'lane-1', depends: [], text, textSha: textSha(text) }, legacy: false })
}

function mergedAndClosed(db: DatabaseSync, card: number, pr: number): void {
  admit(db, card)
  appendEvent(db, { ts: ENDED_AT, type: CARD_STARTED, actor: 'worker:launch:s1', cardId: card, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${card}`, payload: { session: 's1', worktree: `/trees/${card}`, branch: `feat/${card}` }, legacy: false })
  appendEvent(db, prObserved(ENDED_AT, { pr, cardId: card, base: 'main', head: hexSha(card), branch: `feat/${card}`, mergeable: 'clean', ciFields: { ci: 'green' }, verdictOnHead: null, autoMerge: false, draft: false, bodySha: sha('d') }, null))
  appendEvent(db, prClosed(ENDED_AT, { pr, cardId: card, merged: true, commit: hexSha(card * 1000), mergedBy: 'bus', mergedAt: ENDED_AT }))
  appendEvent(db, { ts: ENDED_AT, type: CARD_CLOSED, actor: 'worker:close:s1', cardId: card, pr: null, head: null, dedupeKey: `${CARD_CLOSED}:${card}`, payload: { verification: 'run' }, legacy: false })
}

function stopped(db: DatabaseSync, card: number): void {
  admit(db, card)
  appendEvent(db, { ts: ENDED_AT, type: CARD_STOPPED, actor: 'worker:shift:1', cardId: card, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${card}`, payload: { reason: 'question.owner', detail: 'which pull request' }, legacy: false })
}

const WINDOW_ACTOR = 'worker:window:requests'

function closedAsDelivered(db: DatabaseSync, card: number, pr: number, deliveringCard: number): void {
  const sharedBy = `close-delivered request 1`
  appendEvent(db, prClosed(CLOSED_AT, { pr, cardId: deliveringCard, merged: true, commit: hexSha(deliveringCard * 1000), mergedBy: 'bus', mergedAt: ENDED_AT }, 1))
  appendEvent(db, { ts: CLOSED_AT, type: CARD_VERIFIED, actor: WINDOW_ACTOR, cardId: card, pr, head: null, dedupeKey: `${CARD_VERIFIED}:close-delivered:${card}:${pr}`, payload: { pr, sharedBy, verification: 'code-reading', detail: 'delivered' }, legacy: false })
  appendEvent(db, { ts: CLOSED_AT, type: CARD_CLOSED, actor: WINDOW_ACTOR, cardId: card, pr, head: null, dedupeKey: `${CARD_CLOSED}:close-delivered:${card}`, payload: { verification: 'code-reading' }, legacy: false })
}

function busOfTheDeliveredClose(): DatabaseSync {
  const root = mkdtempSync(path.join(tmpdir(), 'replay-closed-delivered-card-'))
  roots.push(root)
  const busPath = path.join(root, 'bus.db')
  writeFileSync(busPath, '')
  const db = openBus(busPath)
  opened.push(db)
  mergedAndClosed(db, DELIVERING_CARD, DELIVERING_PR)
  stopped(db, STOPPED_CARD)
  reduce(db, 'pending', busProjections())
  expect(archiveClosedCards(db, archivePathOf(busPath), cardStandings, NOW_MS).cards).toBe(1)
  reduce(db, 'pending', busProjections())
  closedAsDelivered(db, STOPPED_CARD, DELIVERING_PR, DELIVERING_CARD)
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
