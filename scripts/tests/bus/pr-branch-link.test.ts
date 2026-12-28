import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { readAttachRecord } from '../../../src/commands/attach/record.js'
import { CARD_ADMITTED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { TICK_MS } from '../../core/session/cadence.js'
import { NetWatch } from '../../ports/netwatch.js'
import { requiredCheckOf } from '../../ports/snapshot.js'
import { RUN_SCRIPT } from '../../supervisor/bg.js'
import { recordProcessHeartbeatOn } from '../../supervisor/heartbeat.js'
import { watchedOn } from './bound-netwatch.js'
import { busOnFakeStore, netWatchBusOnFakeStore } from './bus-fake.js'
import { Clock, FakeGitHub } from './github-fake.js'
import { projectionsOnTheFake } from './merge-bench.js'

const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const NETWATCH_BUS = { ...netWatchBusOnFakeStore(DatabaseSync, Rejection, pullRequests), recordProcessBeat: recordProcessHeartbeatOn }

const roots: string[] = []
const MARKERLESS = 'A pull request opened by hand, with no card line.'

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

type Bus = ReturnType<typeof openBus>

function bench(): { db: Bus, gitHub: FakeGitHub, netWatch: NetWatch, clock: Clock } {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-pr-branch-link-'))
  roots.push(root)
  const db = openBus(path.join(root, 'bus.db'))
  const gitHub = new FakeGitHub()
  const clock = new Clock()
  return { db, gitHub, netWatch: new NetWatch(NETWATCH_BUS, ...watchedOn(NETWATCH_BUS, db), gitHub.client, clock.now, RUN_SCRIPT, () => requiredCheckOf(readAttachRecord)), clock }
}

function admitBody(db: Bus, cardId: number, branch: string): void {
  const text = `card: #${cardId} a-card [implement/netwatch/S/cheap/auto] · depends — · blocks —\nbranch: ${branch}\ntouches: scripts/a.ts\ncontinue: stop\nwho: shift\n\nDo it.\n`
  appendEvent(db, { ts: '2026-11-04T09:00:00.000Z', type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:body:${cardId}`, payload: { card: `#${cardId}`, lane: 'lane-1', text, textSha: textSha(text), bodySha: textSha(text).slice(0, 12) }, legacy: false })
}

function observe(db: Bus, netWatch: NetWatch): number {
  const before = reduce(db, 'pending', projectionsOnTheFake()).rejected
  netWatch.poll()
  return before + reduce(db, 'pending', projectionsOnTheFake()).rejected
}

function prCard(db: Bus, pr: number): unknown {
  return (db.prepare('SELECT card_id FROM prs WHERE pr = ?').get(pr) as { card_id: number | null } | undefined)?.card_id
}

function cardPr(db: Bus, cardId: number): unknown {
  return (db.prepare('SELECT pr FROM cards WHERE card_id = ?').get(cardId) as { pr: number | null } | undefined)?.pr ?? null
}

describe('a pull request linked by its branch', () => {
  it('marker-less PR on a card branch gets the card', () => {
    const { db, gitHub, netWatch } = bench()
    admitBody(db, 1494, 'feat/registry-sync')
    gitHub.open({ number: 16, body: MARKERLESS, ref: 'feat/registry-sync' })
    observe(db, netWatch)
    expect(prCard(db, 16)).toBe(1494)
    expect(cardPr(db, 1494)).toBe(16)
    db.close()
  })

  it('unmatched branch stays unlinked', () => {
    const { db, gitHub, netWatch } = bench()
    admitBody(db, 1494, 'feat/registry-sync')
    admitBody(db, 1500, 'feat/shared')
    admitBody(db, 1501, 'feat/shared')
    gitHub.open({ number: 16, body: MARKERLESS, ref: 'feat/nobody' })
    gitHub.open({ number: 17, body: MARKERLESS, ref: 'feat/shared' })
    observe(db, netWatch)
    expect(prCard(db, 16)).toBeNull()
    expect(prCard(db, 17)).toBeNull()
    expect([cardPr(db, 1494), cardPr(db, 1500), cardPr(db, 1501)]).toEqual([null, null, null])
    db.close()
  })

  it('a second marker-less PR on the branch of a card linked to an open PR is left unlinked, not rejected', () => {
    const { db, gitHub, netWatch, clock } = bench()
    admitBody(db, 1494, 'feat/registry-sync')
    gitHub.open({ number: 16, body: MARKERLESS, ref: 'feat/registry-sync' })
    expect(observe(db, netWatch)).toBe(0)
    clock.advance(TICK_MS)
    gitHub.open({ number: 17, body: MARKERLESS, ref: 'feat/registry-sync' })
    expect(observe(db, netWatch)).toBe(0)
    expect(prCard(db, 17)).toBeNull()
    expect(prCard(db, 16)).toBe(1494)
    expect(cardPr(db, 1494)).toBe(16)
    db.close()
  })

  it('a marker-less PR on the branch of a card linked to a merged PR is left unlinked, not rejected', () => {
    const { db, gitHub, netWatch, clock } = bench()
    admitBody(db, 1494, 'feat/registry-sync')
    gitHub.open({ number: 16, body: MARKERLESS, ref: 'feat/registry-sync' })
    expect(observe(db, netWatch)).toBe(0)
    clock.advance(TICK_MS)
    gitHub.close(16, true)
    expect(observe(db, netWatch)).toBe(0)
    clock.advance(TICK_MS)
    gitHub.open({ number: 17, body: MARKERLESS, ref: 'feat/registry-sync' })
    expect(observe(db, netWatch)).toBe(0)
    expect(prCard(db, 17)).toBeNull()
    expect(cardPr(db, 1494)).toBe(16)
    db.close()
  })

  it('marker wins over branch', () => {
    const { db, gitHub, netWatch } = bench()
    admitBody(db, 1494, 'feat/registry-sync')
    admitBody(db, 1600, 'feat/other')
    gitHub.open({ number: 16, body: '#1600 other [implement/netwatch/S/cheap/auto] · depends — · blocks —', ref: 'feat/registry-sync' })
    observe(db, netWatch)
    expect(prCard(db, 16)).toBe(1600)
    expect(cardPr(db, 1600)).toBe(16)
    expect(cardPr(db, 1494)).toBeNull()
    db.close()
  })
})
