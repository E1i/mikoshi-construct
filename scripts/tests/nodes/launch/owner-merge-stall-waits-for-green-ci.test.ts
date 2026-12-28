import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../../src/card/text-sha.js'
import { CARD_ADMITTED, CARD_STARTED, CARD_STOPPED, PR_OBSERVED } from '../../../core/events/events.js'
import { Rejection } from '../../../core/events/stored-event.js'
import { ownerMergeQuestion } from '../../../core/ports/bus-questions.js'
import { OWNER_MERGE, stalledCards } from '../../../nodes/launch/lane-assign.js'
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
