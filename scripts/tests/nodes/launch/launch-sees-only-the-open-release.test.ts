import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../../src/card/text-sha.js'
import { CARD_ADMITTED, CARD_PLANNED, CARD_STARTED, PLAN_OPENED } from '../../../core/events/events.js'
import { Rejection } from '../../../core/events/stored-event.js'
import { MachineSessions } from '../../../core/quality/machine-sessions.js'
import { layLanes, liveLanes } from '../../../nodes/launch/lane-assign.js'
import { launchCandidates, startableCards } from '../../../nodes/launch/launch-candidates.js'
import { busOnFakeStore } from '../../bus/bus-fake.js'
import { busCardEvents } from '../../bus/intake-on-fake.js'
import { LAUNCH_BUS, projectionsOnTheFake } from '../../bus/merge-bench.js'

const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)

const TS = '2026-11-29T10:00:00.000Z'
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
