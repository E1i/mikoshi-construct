import type { RequestTools } from '../../window/window-requests.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import * as holds from '../../core/card-hold.js'
import { BOARD_ALARM, CARD_STOPPED, MERGE_DONE, OWNER_WAIT_CLOSED, QUESTION_OWNER, REQUEST_DONE, REQUEST_REFUSED } from '../../core/events.js'
import { ANSWER_SOURCE } from '../../core/inbox.js'
import { windowWatchRepositoryOf } from '../../core/repositories/window-watch-repository.js'
import { QUEUE_ACTOR, Rejection } from '../../core/stored-event.js'
import { decisionOnAWait, sayToOwnerChannel } from '../../owner/channel.js'
import { decisionsFileOf } from '../../policy/decisions/decisions.js'
import { decisionsAdderOfBus, decisionsSettlerOfBus } from '../../policy/decisions/projection.js'
import { holdsReadBy } from '../../window/watch-holds.js'
import { ownerAnswersOfWaits } from '../../window/watch-owner-answer.js'
import * as store from '../../window/watch-store.js'
import * as watch from '../../window/watch.js'
import * as prs from '../../window/window-prs.js'
import { requestActor, requestSession } from '../../window/window-requests.js'
import { lastProcessBeatsOn } from '../bus/bound-supervisor.js'
import * as heartbeat from '../bus/bound-window.js'
import { busOnFakeStore, decisionEventReadsOnFakeStore, openBusWaitOnFakeStore, watchBusOnFakeStore, watchDepsOnFakeStore, windowRequestBusOnFakeStore } from '../bus/bus-fake.js'
import { sha } from '../bus/github-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, LAUNCH_BUS, mergeBench, projectionsOnTheFake } from '../bus/merge-bench.js'
import { requestFromWindow, WindowRequests } from '../bus/window-requests-on.js'
import { claudeClient } from '../client/claude-client.js'

const { appendEvent, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const WATCH_BUS = watchBusOnFakeStore(DatabaseSync, Rejection, existsSync)
const openBusWait = openBusWaitOnFakeStore(Rejection)

const PR = 1800
const CARD = PR + 100
const OWNER_TERMINAL = 'owner-terminal'
const NO_ACTION = 'not now, I will think about it'
const OUTCOMES = [REQUEST_DONE, REQUEST_REFUSED]
const OWNER_MOVES = [
  { kind: 'owner.answer', card: CARD, text: NO_ACTION, from: ANSWER_SOURCE },
  { kind: 'owner.takeover', card: CARD },
  { kind: 'owner.launch', card: CARD },
  { kind: 'owner.requeue', task_key: `launch:${CARD}` },
  { kind: 'owner.drop', card: CARD, reason: 'no longer needed' },
]

interface Room {
  bench: MergeBench
  root: string
  channel: string
}

const rooms: Room[] = []

afterEach(() => {
  for (const { bench, root } of rooms.splice(0)) {
    bench.close()
    rmSync(root, { recursive: true, force: true })
  }
})

function room(): Room {
  const bench = mergeBench()
  const root = mkdtempSync(path.join(tmpdir(), 'owner-move-wakes-'))
  const made = { bench, root, channel: path.join(root, 'owner-answers') }
  rooms.push(made)
  writeFileSync(decisionsFileOf(bench.busPath), '')
  bench.gitHub.open({ number: PR, head: sha('c'), body: `#${CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —` })
  bench.tick()
  return made
}

function now(at: Room): string {
  return at.bench.clock.now().toISOString()
}

function folded(at: Room): void {
  reduce(at.bench.db, 'pending', projectionsOnTheFake())
}

function refuse(): never {
  throw new Error('an owner answer uses no other tool')
}

function tools(at: Room): RequestTools {
  return { treeOf: refuse, exists: refuse, cutTree: refuse, dryRunOf: refuse, addDecision: decisionsAdderOfBus(at.bench.db, at.bench.busPath, at.bench.clock.now, DECISION_EVENT_READS), settleDecisions: decisionsSettlerOfBus(at.bench.db, at.bench.busPath, at.bench.clock.now, projectionsOnTheFake(), DECISION_EVENT_READS), causeHolds: refuse, closePr: refuse, closeDropped: () => [] }
}

function watching(at: Room, quiet: boolean): watch.WatchDeps {
  return watchDepsOnFakeStore(WATCH_BUS, { watch, store, holds, holdsReadBy, repositoryOf: windowWatchRepositoryOf, prs, heartbeat, lastProcessBeatsOn, ownerAnswersOfWaits, requestActor, quiet: () => quiet, env: process.env })(at.root, at.bench.busPath, claudeClient)
}

function cursorOf(at: Room): number {
  return watching(at, true).lastBusId()
}

function wokenBy(at: Room, from: number, quiet: boolean): string | null | undefined {
  return watch.selectOnce({ offset: 0, busId: from }, watching(at, quiet))?.line
}

function waitOpened(at: Room, card: number | null): string {
  const wait = openBusWait(at.bench.db, cardBusOnTheFake(at.bench.db).closedWaitIds(), now(at), 'policy', { need: 'decision', text: 'the owner decides', lift: { on: ['owner-answer'] }, ...(card === null ? { request: 1 } : { card, pr: PR }) })
  folded(at)
  return wait
}

function cardStopped(at: Room): void {
  appendEvent(at.bench.db, { ts: now(at), type: CARD_STOPPED, actor: 'worker:answer:s1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${CARD}:asks`, payload: { reason: QUESTION_OWNER, detail: 'which path does the card take?' }, legacy: false })
  folded(at)
}

function ownerClosesWait(at: Room, wait: string, answer: string): void {
  sayToOwnerChannel(at.channel, decisionOnAWait(wait, answer), at.bench.clock.now())
  requestFromWindow(WINDOW_REQUEST_BUS, at.bench.db, now(at), OWNER_TERMINAL, { kind: 'owner.wait.close', id: wait, from: ANSWER_SOURCE })
  const outcomes = new WindowRequests(at.bench.db, at.bench.clock.now, tools(at), WINDOW_REQUEST_BUS, at.channel, () => null, process.cwd(), at.bench.gitHub.client).run()
  folded(at)
  expect(outcomes.map(outcome => outcome.kind), JSON.stringify(outcomes)).toEqual(['done'])
}

function requestAnswered(at: Room, session: string, asked: Record<string, unknown>, type: string): void {
  const request = requestFromWindow(WINDOW_REQUEST_BUS, at.bench.db, now(at), session, asked)
  appendEvent(at.bench.db, { ts: now(at), type, actor: QUEUE_ACTOR, cardId: CARD, pr: null, head: null, dedupeKey: `window.request:${request}:answered`, payload: { request, kind: asked.kind, detail: 'answered' }, legacy: false })
}

function alarmsOf(at: Room): { card: number | null, reason: string, detail: string }[] {
  return (at.bench.db.prepare('SELECT card_id, payload FROM events WHERE type = ? ORDER BY id').all(BOARD_ALARM) as { card_id: number | null, payload: string }[])
    .map(row => ({ card: row.card_id, ...JSON.parse(row.payload) as { reason: string, detail: string } }))
}

describe('an owner move written into the bus wakes the window that must act on it', () => {
  it('a quiet watch wakes on every owner move the bus records', () => {
    const at = room()
    const wait = waitOpened(at, CARD)
    const beforeTheClose = cursorOf(at)
    ownerClosesWait(at, wait, 'launch it again')
    expect(wokenBy(at, beforeTheClose, true)).toMatch(new RegExp(`^bus ${OWNER_WAIT_CLOSED} card ${CARD} `))

    for (const move of OWNER_MOVES) {
      for (const type of OUTCOMES) {
        const from = cursorOf(at)
        requestAnswered(at, OWNER_TERMINAL, move, type)
        for (const quiet of [true, false])
          expect(wokenBy(at, from, quiet), `${move.kind} ${type} quiet ${quiet}`).toMatch(new RegExp(`^bus ${type} card ${CARD} .*"${move.kind}"`))
      }
    }
  })

  it('an owner answer that queues nothing on a stopped card or on no card raises one alarm for the window', () => {
    for (const card of [CARD, null]) {
      const at = room()
      if (card !== null)
        cardStopped(at)
      const wait = waitOpened(at, card)
      const from = cursorOf(at)

      ownerClosesWait(at, wait, NO_ACTION)

      const alarms = alarmsOf(at)
      expect(alarms).toEqual([{ card, reason: 'dead_end', detail: expect.stringContaining(`the owner's answer to ${wait} queues no action: "${NO_ACTION}"`) }])
      expect(alarms[0]!.detail).toContain('the window is the one to act on it')
      const quiet = watching(at, true)
      expect(quiet.busEventsAfter(from).filter(watch.quietLets(quiet)).filter(event => event.type === BOARD_ALARM)).toHaveLength(1)
    }
  })

  it('a quiet watch stays asleep on a request the window made itself and on a card event it does not hold', () => {
    const at = room()
    const from = cursorOf(at)
    const own = requestSession(claudeClient, process.env)
    for (const type of OUTCOMES) {
      for (const move of OWNER_MOVES)
        requestAnswered(at, own, move, type)
      requestAnswered(at, OWNER_TERMINAL, { kind: 'tree.cut', card: CARD }, type)
    }
    for (const type of [MERGE_DONE, CARD_STOPPED])
      appendEvent(at.bench.db, { ts: now(at), type, actor: 'worker:merge:s1', cardId: CARD, pr: PR, head: null, dedupeKey: `${type}:not-held`, payload: { reason: 'not held' }, legacy: false })

    expect(cursorOf(at)).toBeGreaterThan(from)
    expect(wokenBy(at, from, true)).toBeNull()
    expect(wokenBy(at, from, false)).toMatch(new RegExp(`^bus ${REQUEST_DONE} card ${CARD} `))
  })
})
