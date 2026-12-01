import type { DetectionMode } from '../../../core/node.js'
import type { StoredEvent } from '../../../core/stored.js'
import type { NewBusTestFilesResult } from '../../../nodes/merge/new-bus-test-files.js'
import type { GhResponse, GitHub, GitHubPut } from '../../../ports/github.js'
import type { MergeBench } from '../../bus/merge-bench.js'
import { Buffer } from 'node:buffer'
import { afterEach, describe, expect, it } from 'vitest'
import { appendEvent } from '../../../core/db.js'
import { MERGE_DONE, PR_CLOSED } from '../../../core/events.js'
import { STORED_COLUMNS } from '../../../core/stored.js'
import { MergeNode } from '../../../nodes/merge/merge-worker.js'
import { GATE_BUS_RECORD, GATE_BUS_ROW } from '../../../policy/derived-files.js'
import { SILENT_MS } from '../../../supervisor/liveness-sites.js'
import { MAIN_2, REPO, sha } from '../../bus/github-fake.js'
import { eventsOf, liveBench, RUN } from '../../bus/merge-bench.js'

const benches: MergeBench[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
})

const ON_MAIN = 699
const RATCHET_ENDPOINT = `${REPO}/contents/${GATE_BUS_RECORD}`
const HAND_MERGED = 2600
const WITNESSES = ['scripts/tests/bus/witness-of-2600.test.ts', 'scripts/tests/bus/second-of-2600.test.ts']

function rendered(gateBus: number): string {
  return `${JSON.stringify({ 'boundary:a->b': 3, [GATE_BUS_ROW]: gateBus, 'threshold': 800 }, null, 2)}\n`
}

function ok(body: unknown, status = 200): GhResponse {
  return { status, headers: { 'x-ratelimit-remaining': '4000' }, body }
}

class MainRatchet {
  text = rendered(ON_MAIN)
  blob = 1
  writes: string[] = []
  measuredAt: string[] = []
  reads: string[] = []

  gateBus(): number {
    return (JSON.parse(this.text) as Record<string, number>)[GATE_BUS_ROW]!
  }
}

class DeliveringMergeNode extends MergeNode {
  deliverTheClose(): void {
    const closed = this.db.prepare(`SELECT ${STORED_COLUMNS} FROM events WHERE type = ? ORDER BY id DESC LIMIT 1`).get(PR_CLOSED) as unknown as StoredEvent
    this.detectOn(closed)
  }
}

function nodeOver(made: MergeBench, main: MainRatchet, mode: DetectionMode = 'live'): DeliveringMergeNode {
  const client: GitHub = (endpoint) => {
    main.reads.push(endpoint)
    if (endpoint.startsWith(`${RATCHET_ENDPOINT}?ref=`))
      return ok({ content: Buffer.from(main.text).toString('base64'), sha: `blob-${main.blob}` })
    if (endpoint.startsWith(`${REPO}/commits?path=${GATE_BUS_RECORD}&sha=main`))
      return ok(main.writes.map(message => ({ commit: { message } })))
    const response = made.gitHub.client(endpoint)
    if (!/\/pulls\/\d+\/files\?/.test(endpoint))
      return response
    return { ...response, body: (response.body as { filename: string }[]).map(file => WITNESSES.includes(file.filename) ? { ...file, status: 'added' } : file) }
  }
  const put: GitHubPut = (endpoint, fields) => {
    if (endpoint !== RATCHET_ENDPOINT)
      return made.gitHub.put(endpoint, fields)
    if (fields.sha !== `blob-${main.blob}`)
      return ok({ message: 'is at a newer sha' }, 409)
    main.text = Buffer.from(fields.content!, 'base64').toString('utf8')
    main.blob += 1
    main.writes.push(fields.message!)
    return ok({ commit: { sha: sha('e') } }, 201)
  }
  const newBusTestFiles = (commit: string): NewBusTestFilesResult => {
    main.measuredAt.push(commit)
    return { files: WITNESSES }
  }
  return new DeliveringMergeNode({ silentMs: SILENT_MS, db: made.db, gitHub: client, put, publish: made.gitHub.publish, clock: made.clock.now, session: 'hand-merge', run: RUN, overlaps: () => false, newBusTestFiles, mode, env: {} })
}

function closedByHand(merged: boolean): MergeBench {
  const made = liveBench()
  benches.push(made)
  made.gitHub.open({ number: HAND_MERGED, head: sha('d'), review: 'success', files: WITNESSES, body: 'a change the owner merges by hand' })
  made.tick()
  made.gitHub.close(HAND_MERGED, merged)
  made.tick()
  return made
}

function mergedByHand(): { made: MergeBench, main: MainRatchet } {
  const made = closedByHand(true)
  expect(eventsOf(made.db, PR_CLOSED)).toEqual([expect.objectContaining({ merged: true, commit: MAIN_2 })])
  return { made, main: new MainRatchet() }
}

function closedWith(payload: { merged: boolean, commit: string }): { made: MergeBench, main: MainRatchet } {
  const made = liveBench()
  benches.push(made)
  made.gitHub.open({ number: HAND_MERGED, head: sha('d'), review: 'success', files: WITNESSES, body: 'a change the owner merges by hand' })
  made.tick()
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: PR_CLOSED, actor: 'netwatch', cardId: null, pr: HAND_MERGED, head: null, dedupeKey: `${PR_CLOSED}:${HAND_MERGED}`, payload, legacy: false })
  return { made, main: new MainRatchet() }
}

function nothingWritten(main: MainRatchet): void {
  expect(main.measuredAt).toEqual([])
  expect(main.writes).toEqual([])
  expect(main.gateBus()).toBe(ON_MAIN)
}

describe('gate:bus is raised on every merge into main, the owner\'s merge by hand too (Q925)', () => {
  it('a pull request merged outside the bus gets gate:bus raised by the bus witness files it added, measured at the merge commit', () => {
    const { made, main } = mergedByHand()
    nodeOver(made, main).deliverTheClose()
    expect(main.measuredAt).toEqual([MAIN_2])
    expect(main.gateBus()).toBe(ON_MAIN + WITNESSES.length)
    expect(main.writes).toEqual([expect.stringContaining(`${GATE_BUS_ROW} 699 → 701 at the merge of #${HAND_MERGED} under D-883`)])
  })

  it('a second delivery of the same pr.closed writes nothing', () => {
    const { made, main } = mergedByHand()
    nodeOver(made, main).deliverTheClose()
    nodeOver(made, main).deliverTheClose()
    expect(main.writes).toHaveLength(1)
    expect(main.gateBus()).toBe(ON_MAIN + WITNESSES.length)
  })

  it('a pull request the bus merged itself is not raised again on its pr.closed', () => {
    const { made, main } = mergedByHand()
    appendEvent(made.db, { ts: made.clock.now().toISOString(), type: MERGE_DONE, actor: 'worker:merge:worker-1', cardId: null, pr: HAND_MERGED, head: sha('d'), dedupeKey: `${MERGE_DONE}:hand-${HAND_MERGED}`, payload: { commit: MAIN_2, rule: 'owner_under_shard', task_key: `merge:${HAND_MERGED}`, lease_gen: 1 }, legacy: false })
    nodeOver(made, main).deliverTheClose()
    nothingWritten(main)
  })

  it('a node in shadow mode measures and writes nothing for a pull request merged outside the bus', () => {
    const { made, main } = mergedByHand()
    nodeOver(made, main, 'shadow').deliverTheClose()
    nothingWritten(main)
  })

  it('a pull request closed without a merge is neither measured nor raised', () => {
    const made = closedByHand(false)
    const main = new MainRatchet()
    expect(eventsOf(made.db, PR_CLOSED)).toEqual([expect.objectContaining({ merged: false })])
    nodeOver(made, main).deliverTheClose()
    nothingWritten(main)
  })

  it('a pr.closed not merged is neither measured nor raised even when it carries a full sha', () => {
    const { made, main } = closedWith({ merged: false, commit: MAIN_2 })
    nodeOver(made, main).deliverTheClose()
    nothingWritten(main)
  })

  it('a merged pr.closed whose commit is not a full sha is neither measured nor raised', () => {
    const { made, main } = closedWith({ merged: true, commit: 'abc1234' })
    nodeOver(made, main).deliverTheClose()
    nothingWritten(main)
  })

  it('one node reads a pr.closed once across its ticks', () => {
    const { made, main } = mergedByHand()
    const node = nodeOver(made, main)
    node.deliverTheClose()
    const readsOfTheFirstTick = main.reads.length
    node.deliverTheClose()
    expect(main.reads).toHaveLength(readsOfTheFirstTick)
    expect(main.measuredAt).toEqual([MAIN_2])
    expect(main.writes).toHaveLength(1)
  })
})
