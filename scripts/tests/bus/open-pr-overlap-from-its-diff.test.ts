import type { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { appendEvent, openBus } from '../../core/db.js'
import { CARD_ADMITTED, CARD_STARTED, PR_OBSERVED, SESSION_HEARTBEAT } from '../../core/events.js'
import { MachineSessions } from '../../core/machine-sessions.js'
import { reduce } from '../../core/reducer.js'
import { busCardEvents } from '../../intake/bus-intake.js'
import { layLanes } from '../../nodes/launch/lane-assign.js'
import { launchCandidates } from '../../nodes/launch/launch-candidates.js'
import { busProjections } from '../../supervisor/composition.js'

const TS = '2026-12-07T08:00:00.000Z'
const HEAD = 'd'.repeat(40)
const LANES = 4
const MACHINE_CORES = 16
const PR_OFFSET = 1000
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

class PrBench {
  readonly root = mkdtempSync(path.join(tmpdir(), 'open-pr-overlap-'))
  readonly db: DatabaseSync
  private observations = 0

  constructor() {
    roots.push(this.root)
    this.db = openBus(path.join(this.root, 'bus.db'))
  }

  admit(id: number, touches: readonly string[]): this {
    const text = `card: #${id} card-${id} [implement/netwatch/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${id}\ntouches: ${touches.join(', ')}\ncontinue: stop\nwho: shift\npriority: p1\n\nDo the thing.\n`
    busCardEvents(this.db, 's1')({ type: CARD_ADMITTED, cardId: id, ts: TS, dedupeKey: `admit-${id}`, payload: { card: text.split('\n')[0]!.slice('card: '.length), depends: [], decision: 'auto', contour: 'cheap', text, textSha: textSha(text) } })
    layLanes(this.db, LANES, TS, 'worker:launch:s1', id)
    return this.reduced()
  }

  start(id: number): this {
    return this.append(CARD_STARTED, id, null, `${CARD_STARTED}:${id}`, {})
  }

  beat(id: number): this {
    return this.append(SESSION_HEARTBEAT, id, null, `${SESSION_HEARTBEAT}:${id}`, { step: 'answer', session: `s-${id}` })
  }

  observe(id: number, diff: readonly string[], truncated = false): this {
    const pr = id + PR_OFFSET
    this.observations += 1
    return this.append(PR_OBSERVED, id, pr, `${PR_OBSERVED}:${pr}:${this.observations}`, { card_id: id, base: 'main', head: HEAD, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false, paths: diff, pathsTruncated: truncated }, HEAD)
  }

  candidates(): number[] {
    return launchCandidates(this.db, () => false, () => Date.parse(TS), () => {}, [], () => LANES, new MachineSessions(path.join(this.root, 'machine'), () => false, MACHINE_CORES)).map(candidate => candidate.cardId)
  }

  private append(type: string, cardId: number, pr: number | null, dedupeKey: string, payload: Record<string, unknown>, head: string | null = null): this {
    appendEvent(this.db, { ts: TS, type, actor: 'policy', cardId, pr, head, dedupeKey, payload, legacy: false })
    return this.reduced()
  }

  private reduced(): this {
    reduce(this.db, 'pending', busProjections())
    return this
  }
}

describe('an open pull request holds the files its latest observation names', () => {
  it('a card with an open pull request and a live session holds only the files of its diff', () => {
    const bench = new PrBench().admit(1, ['scripts/a.ts', 'scripts/b.ts']).start(1).observe(1, ['scripts/b.ts']).beat(1).admit(2, ['scripts/a.ts']).admit(3, ['scripts/b.ts'])

    expect(bench.candidates()).toContain(2)
    expect(bench.candidates()).not.toContain(3)
  })

  it('a truncated observation after a full one holds the card touches, not the earlier diff', () => {
    const bench = new PrBench().admit(1, ['scripts/a.ts', 'scripts/b.ts']).start(1).observe(1, ['scripts/b.ts']).observe(1, ['scripts/b.ts'], true).admit(2, ['scripts/a.ts'])

    expect(bench.candidates()).not.toContain(2)
  })

  it('a later full observation replaces the earlier diff', () => {
    const bench = new PrBench().admit(1, ['scripts/a.ts', 'scripts/b.ts']).start(1).observe(1, ['scripts/a.ts']).observe(1, ['scripts/b.ts']).admit(2, ['scripts/a.ts']).admit(3, ['scripts/b.ts'])

    expect(bench.candidates()).toContain(2)
    expect(bench.candidates()).not.toContain(3)
  })
})
