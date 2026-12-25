import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../../src/card/text-sha.js'
import { ownerMergeQuestion } from '../../../core/bus-questions.js'
import { CARD_ADMITTED, CARD_PLANNED, CARD_STARTED, CARD_STOPPED, PLAN_OPENED, PR_OBSERVED } from '../../../core/events.js'
import { MachineSessions } from '../../../core/machine-sessions.js'
import { Rejection } from '../../../core/stored-event.js'
import { layLanes, liveLanes, OWNER_MERGE, stalledCards } from '../../../nodes/launch/lane-assign.js'
import { launchCandidates, startableCards } from '../../../nodes/launch/launch-candidates.js'
import { busOnFakeStore } from '../../bus/bus-fake.js'
import { busCardEvents } from '../../bus/intake-on-fake.js'
import { BUS_CONTRACT, LAUNCH_BUS, projectionsOnTheFake } from '../../bus/merge-bench.js'

const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)

const TS = '2026-11-29T10:00:00.000Z'
const OLD_HEAD = 'a'.repeat(40)
const HEAD = 'b'.repeat(40)
const CARD = 7
const PR = 1007
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

const RELEASE = 'factory-scope'
const LANES = 4
const BLOCKER = 3101
const RELEASE_CARD = 3102
const BACKLOG_WAITING = 3103
const BACKLOG_STARTED = 3104

class ScopeBench {
  readonly root = mkdtempSync(path.join(tmpdir(), 'launch-scope-'))
  readonly db: DatabaseSync
  private seq = 0

  constructor() {
    roots.push(this.root)
    this.db = openBus(path.join(this.root, 'bus.db'))
  }

  admit(id: number, depends: readonly number[] = []): this {
    const header = `card: #${id} card-${id} [implement/netwatch/S/cheap/auto] · depends ${depends.length === 0 ? '—' : depends.map(each => `#${each}`).join(', ')} · blocks —`
    const text = `${header}\nbranch: feat/card-${id}\ntouches: src/card-${id}.ts\ncontinue: stop\nwho: shift\n\nDo the thing.\n`
    busCardEvents(this.db, 's1')({ type: CARD_ADMITTED, cardId: id, ts: TS, dedupeKey: `admit-${id}`, payload: { card: header.slice('card: '.length), depends, decision: 'auto', contour: 'cheap', text, textSha: textSha(text) } })
    layLanes(LAUNCH_BUS.launches(this.db), LANES, TS, 'worker:launch:s1', id, [])
    return this.reduced()
  }

  start(id: number): this {
    return this.append('policy', CARD_STARTED, id, {})
  }

  openRelease(...planned: number[]): this {
    this.append('owner', PLAN_OPENED, null, { id: RELEASE, title: RELEASE, goal: 'ship the release', plan_file: `/plans/${RELEASE}.md` })
    planned.forEach(id => this.append('owner', CARD_PLANNED, id, { release: RELEASE }))
    return this
  }

  laneCards(): number[] {
    return liveLanes(LAUNCH_BUS.launches(this.db)).map(card => card.cardId).sort()
  }

  candidates(): number[] {
    return launchCandidates(LAUNCH_BUS.launches(this.db), () => false, () => Date.parse(TS), () => {}, [], () => LANES, this.machine()).map(candidate => candidate.cardId).sort()
  }

  startable(): number[] {
    return startableCards(LAUNCH_BUS.launches(this.db), () => false, () => Date.parse(TS), [], () => LANES, this.machine()).map(card => card.cardId).sort()
  }

  private machine(): MachineSessions {
    return new MachineSessions(path.join(this.root, 'machine'), () => false, 16)
  }

  private append(actor: string, type: string, cardId: number | null, payload: Record<string, unknown>): this {
    this.seq += 1
    appendEvent(this.db, { ts: TS, type, actor, cardId, pr: null, head: null, dedupeKey: `${type}:${cardId}:${this.seq}`, payload, legacy: false })
    return this.reduced()
  }

  private reduced(): this {
    reduce(this.db, 'pending', projectionsOnTheFake())
    return this
  }
}

function crowdedBench(): ScopeBench {
  return new ScopeBench().admit(BLOCKER).admit(RELEASE_CARD, [BLOCKER]).admit(BACKLOG_WAITING).admit(BACKLOG_STARTED).start(BACKLOG_STARTED)
}

describe('launch reads only the open release and what it depends on', () => {
  it('a card outside the open release is never leased by launch while a release card waits', () => {
    const bench = crowdedBench().openRelease(RELEASE_CARD)

    expect(bench.candidates()).toEqual([BLOCKER])
    expect(bench.startable()).not.toContain(BACKLOG_WAITING)
    expect(bench.laneCards()).not.toContain(BACKLOG_WAITING)
  })

  it('with no open release launch reads every queued card as before', () => {
    const bench = crowdedBench()

    expect(bench.candidates()).toEqual([BLOCKER, BACKLOG_WAITING])
    expect(bench.laneCards()).toEqual([BLOCKER, RELEASE_CARD, BACKLOG_WAITING, BACKLOG_STARTED])
  })

  it('keeps the lane of a started backlog card and drops the lane row of an unstarted one', () => {
    const bench = crowdedBench().openRelease(RELEASE_CARD)

    expect(bench.laneCards()).toEqual([BLOCKER, RELEASE_CARD, BACKLOG_STARTED])
  })
})

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const LAUNCH_DIR = 'scripts/nodes/launch/'
const TESTS_DIR = 'scripts/tests/'
const SERVING_NODES = ['answer', 'review', 'merge']
const SCOPE_MODULE = 'release-scope'

function sourcesUnder(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.ts'))
    .map(entry => path.relative(ROOT, path.join(entry.parentPath, entry.name)))
}

function importsTheScope(file: string): boolean {
  return readFileSync(path.join(ROOT, file), 'utf8').includes(`/${SCOPE_MODULE}.js'`)
}

describe('the launch scope narrows launch only', () => {
  it('a backlog card with a live pull request is still served by answer, review and merge', () => {
    const serving = SERVING_NODES.flatMap(node => sourcesUnder(`scripts/nodes/${node}`))
    expect(serving.length).toBeGreaterThan(0)
    expect(serving.filter(importsTheScope)).toEqual([])
    expect(sourcesUnder('scripts').filter(file => !file.startsWith(TESTS_DIR)).filter(importsTheScope).filter(file => !file.startsWith(LAUNCH_DIR))).toEqual([])
  })
})

type Ci = 'green' | 'pending' | 'red'

interface Observation { head: string, ci: Ci, stamped?: boolean }

class Bench {
  readonly db: DatabaseSync
  private seq = 0

  constructor() {
    const root = mkdtempSync(path.join(tmpdir(), 'owner-merge-stall-'))
    roots.push(root)
    this.db = openBus(path.join(root, 'bus.db'))
    const text = `card: #${CARD} card-${CARD} [implement/netwatch/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${CARD}\ntouches: src/a.ts\ncontinue: stop\nwho: shift\n\nDo the thing.\n`
    busCardEvents(this.db, 's1')({ type: CARD_ADMITTED, cardId: CARD, ts: TS, dedupeKey: `admit-${CARD}`, payload: { card: text.split('\n')[0]!.slice('card: '.length), depends: [], decision: 'auto', contour: 'cheap', text, textSha: textSha(text) } })
    this.append(CARD_STARTED, null, {}, null)
  }

  observe(...observations: Observation[]): this {
    for (const { head, ci, stamped = true } of observations)
      this.append(PR_OBSERVED, PR, { card_id: CARD, base: 'main', head, mergeable: 'blocked', ci, auto_merge: false, draft: false }, stamped ? head : null)
    return this
  }

  waitForOwnerMerge(): this {
    this.append(CARD_STOPPED, null, { reason: 'merge.owner' }, null)
    BUS_CONTRACT.openOwnerWait(this.db, [], TS, 'policy', { need: 'merge', question: ownerMergeQuestion(CARD, PR, `PR #${PR} is an owner-merged kind`), card: CARD, pr: PR })
    reduce(this.db, 'pending', projectionsOnTheFake())
    return this
  }

  stalls(): ReturnType<typeof stalledCards> {
    return stalledCards(LAUNCH_BUS.launches(this.db))
  }

  private append(type: string, pr: number | null, payload: Record<string, unknown>, head: string | null): void {
    this.seq += 1
    appendEvent(this.db, { ts: TS, type, actor: 'policy', cardId: CARD, pr, head, dedupeKey: `${type}:${this.seq}`, payload, legacy: false })
    reduce(this.db, 'pending', projectionsOnTheFake())
  }
}

const NOT_STALLED: Record<string, Observation[]> = {
  'ci pending on the head': [{ head: HEAD, ci: 'pending' }],
  'ci red on the head': [{ head: HEAD, ci: 'red' }],
  'green only on an older head, pending on the current one': [{ head: OLD_HEAD, ci: 'green' }, { head: HEAD, ci: 'pending' }],
  'green, then pending again on the same head': [{ head: HEAD, ci: 'green' }, { head: HEAD, ci: 'pending' }],
  'no pr.observed carries the current head': [{ head: OLD_HEAD, ci: 'green' }, { head: HEAD, ci: 'green', stamped: false }],
}

describe('an owner_merge stall waits for green CI on the current head', () => {
  it('names the PR when the latest pr.observed on its head reports ci green', () => {
    const stalls = new Bench().observe({ head: HEAD, ci: 'pending' }, { head: HEAD, ci: 'green' }).waitForOwnerMerge().stalls()
    expect(stalls).toEqual([{ cardId: CARD, pr: PR, head: HEAD, cause: OWNER_MERGE, detail: `PR #${PR} waits for the owner to merge it` }])
  })

  for (const [name, observations] of Object.entries(NOT_STALLED)) {
    it(`does not name the PR with ${name}`, () => {
      expect(new Bench().observe(...observations).waitForOwnerMerge().stalls()).toEqual([])
    })
  }
})
