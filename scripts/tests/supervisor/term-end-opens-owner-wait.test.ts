import type { FakeWaitLiftProduct } from '../bus/bus-fake.js'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { pathsOutsideTheBody } from '../../core/card/card-bodies.js'
import { shardRenewalCommand } from '../../core/command-registry/owner-commands.js'
import { OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, PR_OBSERVED, REVIEW_RECORDED, SHARD_EXPIRED, SHARD_ISSUED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { FACTORY_WORKERS } from '../../core/layout/factory-paths.js'
import { mergedCards, all as pullRequests } from '../../core/pr/pr-readings.js'
import { launchGenerationOf } from '../../nodes/launch/card-lives.js'
import * as shards from '../../policy/shards.js'
import { SWITCH_FLAG } from '../../ports/bus-process-flags.js'
import { PREFIX } from '../../supervisor/bg.js'
import { namesNoticeOf, namesTermEndOf, renewalOfTermEnd, SHARD_TERM_ACTOR, ShardTerm, supersededByTermEndAnswer, termEndText } from '../../supervisor/shard-term.js'
import { closeStandingWaits, WaitLifts } from '../../supervisor/wait-lifts.js'
import { DEFAULT_MODE, endedTermOf, FACTORY_MODES, MODE_WORKERS, switchDetection, switchedOn, switchMode, switchWorker, wantedLaunches } from '../../supervisor/workers.js'
import { busOnFakeStore, fakeReviewLaunch, shardReadsOnFakeStore, shardTermTickOnFakeStore, waitLiftPartsOnFakeStore } from '../bus/bus-fake.js'
import { sha } from '../bus/github-fake.js'
import { projectionsOnTheFake as busProjections, cardBusOnTheFake, eventsOf, LAUNCH_BUS } from '../bus/merge-bench.js'
import { QUEUES } from '../bus/merge-detection.js'
import * as rulesOn from '../bus/rules-on.js'

const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const RULE_READS = shardReadsOnFakeStore(Rejection)
const REVIEW_LAUNCH = fakeReviewLaunch(FACTORY_WORKERS.review, SWITCH_FLAG)
const RENEWAL = shardRenewalCommand(shards.WINDOW_SHARD_HOURS, FACTORY_MODES[1])
const LIFTS: FakeWaitLiftProduct = { cardsOf: cardBusOnTheFake, holdsOf: cardBusOnTheFake, mergedCards, decisionsAt: rulesOn.decisionsInForceAt, pathsOutsideTheBody, launchGenerationOf: (db, card) => launchGenerationOf(LAUNCH_BUS.launches(db), card) }
const SUPERVISOR = path.resolve(import.meta.dirname, '../../supervisor')

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const TERM_END = new Date('2026-12-21T20:00:00.000Z')
const BEFORE_THE_END = new Date(TERM_END.getTime() - HOUR_MS)
const SWITCHED = new Date(TERM_END.getTime() + MINUTE_MS)
const LATER = new Date(SWITCHED.getTime() + MINUTE_MS)
const RENEWED_UNTIL = new Date(TERM_END.getTime() + 6 * HOUR_MS)
const READY = [901, 902]

const cleanups: (() => void)[] = []

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: BEFORE_THE_END })
})

afterEach(() => {
  vi.useRealTimers()
  for (const cleanup of cleanups.splice(0))
    cleanup()
})

class Factory {
  readonly busDir = mkdtempSync(path.join(tmpdir(), 'term-end-'))
  readonly db = openBus(':memory:')
  private shardTerm = this.supervisorStarted()

  constructor() {
    cleanups.push(() => {
      this.db.close()
      rmSync(this.busDir, { recursive: true, force: true })
    })
  }

  issue(id: string, until: Date, scope: string = shards.DECISIONS_SCOPE): void {
    appendEvent(this.db, { ts: new Date().toISOString(), type: SHARD_ISSUED, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: `${SHARD_ISSUED}:${id}`, payload: { id, by: 'owner', run: null, window: true, scope, until: until.toISOString() }, legacy: false })
  }

  ghostProtocol(id: string, until: Date): void {
    this.issue(id, until)
    switchMode(this.busDir, FACTORY_MODES[1], until.toISOString())
  }

  readyPullRequest(pr: number, verdict: 'pass' | 'changes' = 'pass'): void {
    const head = sha(String(pr % 10))
    const fields = { ts: new Date().toISOString(), actor: 'netwatch', cardId: pr + 100, pr, head, legacy: false }
    appendEvent(this.db, { ...fields, type: PR_OBSERVED, dedupeKey: `${PR_OBSERVED}:${pr}`, payload: { head, base: 'main', ci: 'green', mergeable: 'clean', auto_merge: false, draft: false, verdict_on_head: verdict } })
    appendEvent(this.db, { ...fields, type: REVIEW_RECORDED, actor: 'worker:review:session-1', dedupeKey: `${REVIEW_RECORDED}:${pr}`, payload: { head, verdict, reviewer_session: 'session-1', findings: [] } })
  }

  switchAt(now: Date): void {
    vi.setSystemTime(now)
    wantedLaunches(this.busDir, REVIEW_LAUNCH, [], now)
  }

  restart(): void {
    this.shardTerm = this.supervisorStarted()
  }

  tick(now: Date): string[] {
    this.switchAt(now)
    reduce(this.db, 'pending', busProjections())
    const lines = [...this.shardTerm.step(), ...this.lifts(now).step()]
    reduce(this.db, 'pending', busProjections())
    return lines
  }

  ownerCloses(id: string): void {
    appendEvent(this.db, { ts: new Date().toISOString(), type: OWNER_WAIT_CLOSED, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: `${OWNER_WAIT_CLOSED}:${id}:owner`, payload: { id, answer: 'seen' }, legacy: false })
  }

  waits(): Record<string, unknown>[] {
    return eventsOf(this.db, OWNER_WAIT_OPENED)
  }

  openWaits(): Record<string, unknown>[] {
    const closed = eventsOf(this.db, OWNER_WAIT_CLOSED).map(each => each.id)
    return this.waits().filter(wait => !closed.includes(wait.id))
  }

  private lifts(now: Date): WaitLifts {
    return new WaitLifts(() => now, { ...waitLiftPartsOnFakeStore(Rejection, this.db, () => now, LIFTS), liveShards: () => rulesOn.activeWindowShards(this.db, RULE_READS, now) })
  }

  private supervisorStarted(): { step: () => string[] } {
    return shardTermTickOnFakeStore(Rejection, this.db, {
      term: ShardTerm,
      namesNoticeOf,
      shards: { ...rulesOn, windowShardEnded: shards.windowShardEnded },
      actor: SHARD_TERM_ACTOR,
      noticeHours: shards.SHARD_NOTICE_HOURS,
      renewal: RENEWAL,
      prefix: PREFIX,
      termEnd: { ended: () => endedTermOf(this.busDir), ready: () => QUEUES.mergeCandidateRows(this.db, pullRequests(this.db), mergedCards(this.db)).length, namesTermEndOf, closeStandingWaits },
    })
  }
}

const TERM_END_WAIT = { need: 'command', command: RENEWAL, text: termEndText(SWITCHED.toISOString(), READY.length, RENEWAL) }

describe('the end of the mode term reaches the owner as one wait', () => {
  it('the term end opens one owner wait naming the time, the ready PRs and the renew command', () => {
    const factory = new Factory()
    factory.ghostProtocol('shard-1', TERM_END)
    READY.forEach(pr => factory.readyPullRequest(pr))
    factory.readyPullRequest(903, 'changes')

    const lines = factory.tick(SWITCHED)

    expect(switchedOn(factory.busDir)).toEqual(MODE_WORKERS[DEFAULT_MODE])
    expect(factory.waits()).toEqual([expect.objectContaining(TERM_END_WAIT)])
    expect(TERM_END_WAIT.text).toBe(`merge off since ${shards.printedTerm(SWITCHED.toISOString())}, 2 PRs ready, renew: ${RENEWAL}`)
    expect(lines).toEqual([`${PREFIX}owner wait Q1: ${TERM_END_WAIT.text}`])
    expect(eventsOf(factory.db, SHARD_EXPIRED).map(expired => expired.id)).toEqual(['shard-1'])
  })

  it('a second tick after the term end opens no second wait and older shard waits are closed', () => {
    const factory = new Factory()
    factory.ghostProtocol('shard-1', TERM_END)
    READY.forEach(pr => factory.readyPullRequest(pr))
    factory.tick(BEFORE_THE_END)
    expect(factory.openWaits().map(wait => wait.id)).toEqual(['Q1'])

    factory.tick(SWITCHED)
    factory.readyPullRequest(904)

    expect(factory.tick(LATER)).toEqual([])
    expect(factory.waits()).toHaveLength(2)
    expect(factory.openWaits()).toEqual([expect.objectContaining({ id: 'Q2', ...TERM_END_WAIT })])
    expect(eventsOf(factory.db, OWNER_WAIT_CLOSED)).toEqual([expect.objectContaining({ id: 'Q1', answer: supersededByTermEndAnswer(SWITCHED.toISOString()) })])
  })

  it('a term that ended while the supervisor was down is asked on its first tick, and a restart asks nothing again', () => {
    const factory = new Factory()
    factory.ghostProtocol('shard-1', TERM_END)
    READY.forEach(pr => factory.readyPullRequest(pr))
    factory.switchAt(SWITCHED)

    factory.restart()
    factory.tick(LATER)
    factory.restart()
    factory.tick(new Date(LATER.getTime() + MINUTE_MS))

    expect(factory.waits()).toEqual([expect.objectContaining(TERM_END_WAIT)])
  })

  it('the wait the owner closed is not opened again for the same term end', () => {
    const factory = new Factory()
    factory.ghostProtocol('shard-1', TERM_END)
    factory.tick(SWITCHED)
    factory.ownerCloses('Q1')

    factory.restart()
    factory.tick(LATER)

    expect(factory.waits()).toHaveLength(1)
    expect(factory.openWaits()).toEqual([])
  })

  it('a window shard already live at the switch leaves the wait open, and the renewal closes it', () => {
    const factory = new Factory()
    factory.issue('standing', RENEWED_UNTIL)
    factory.ghostProtocol('shard-1', TERM_END)
    factory.tick(SWITCHED)
    factory.tick(LATER)
    expect(factory.openWaits()).toHaveLength(1)

    factory.ghostProtocol('renewed', RENEWED_UNTIL)
    factory.tick(new Date(LATER.getTime() + MINUTE_MS))

    expect(endedTermOf(factory.busDir)).toBeNull()
    expect(factory.openWaits()).toEqual([])
    expect(eventsOf(factory.db, OWNER_WAIT_CLOSED)).toEqual([expect.objectContaining({ id: 'Q1', answer: expect.stringContaining('the window shard renewed ') })])
    expect(factory.waits()).toHaveLength(1)
  })

  it('a wait that named the term end in UTC before the update is not opened a second time', () => {
    const factory = new Factory()
    factory.ghostProtocol('shard-1', TERM_END)
    const text = `merge off since ${SWITCHED.toISOString()}, 0 PRs ready, renew: ${RENEWAL}`
    appendEvent(factory.db, { ts: SWITCHED.toISOString(), type: OWNER_WAIT_OPENED, actor: SHARD_TERM_ACTOR, cardId: null, pr: null, head: null, dedupeKey: `${OWNER_WAIT_OPENED}:Q1`, payload: { id: 'Q1', need: 'command', text, command: RENEWAL }, legacy: false })

    factory.tick(SWITCHED)

    expect(factory.waits()).toEqual([expect.objectContaining({ id: 'Q1', text })])
  })

  it('a factory whose term has not ended opens no such wait', () => {
    const factory = new Factory()
    factory.issue('standing', RENEWED_UNTIL)
    switchMode(factory.busDir, DEFAULT_MODE)

    factory.tick(SWITCHED)

    expect(endedTermOf(factory.busDir)).toBeNull()
    expect(factory.waits()).toEqual([])
  })
})

describe('the record of the ended term', () => {
  it('survives a worker switch and ends with the next mode switch', () => {
    const { busDir, ...factory } = new Factory()
    switchMode(busDir, FACTORY_MODES[1], TERM_END.toISOString())
    expect(factory.db.isOpen).toBe(true)
    wantedLaunches(busDir, REVIEW_LAUNCH, [], SWITCHED)

    switchWorker(busDir, 'close', true)
    switchDetection(busDir, 'close', true)
    expect(endedTermOf(busDir)).toBe(SWITCHED.toISOString())

    switchMode(busDir, DEFAULT_MODE)
    expect(endedTermOf(busDir)).toBeNull()
  })
})

describe('what renews the merge that is off', () => {
  const text = termEndText(SWITCHED.toISOString(), 1, RENEWAL)
  const shard = { id: 'next', scope: shards.DECISIONS_SCOPE, until: RENEWED_UNTIL.toISOString() }

  it('is a shard that covers merge and ends after the switch, for a wait that names a term end', () => {
    expect(renewalOfTermEnd(text, [shard])).toEqual(shard)
    expect(renewalOfTermEnd(text, [{ ...shard, scope: 'decisions' }])).toBeNull()
    expect(renewalOfTermEnd(text, [{ ...shard, until: SWITCHED.toISOString() }])).toBeNull()
    expect(renewalOfTermEnd('no term end named here', [shard])).toBeNull()
  })
})

describe('the running supervisor wires the ended term', () => {
  it('the supervisor hands the term it reads from the bus directory to the shard term tick', () => {
    const supervisor = readFileSync(path.join(SUPERVISOR, 'supervisor.ts'), 'utf8')
    const composition = readFileSync(path.join(SUPERVISOR, 'composition.ts'), 'utf8')

    expect(supervisor).toContain('order: orderAndShardTermTicks(db, cwd, () => endedTermOf(busDir)),')
    expect(composition).toContain('shardTermTick(db, endedTerm)')
    expect(composition).toContain('termEnd: { ended, asked: since => ')
    expect(composition).toContain('ready: () => mergeCandidateRows(db, prs.all(db), prs.mergedCards(db)).length }')
    expect(composition).toContain('closeStandingWaits(waitsOfTheBus(db), now, SHARD_TERM_ACTOR, closingOlder)')
  })
})
