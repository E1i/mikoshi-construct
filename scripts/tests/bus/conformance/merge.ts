import type { DatabaseSync } from 'node:sqlite'
import type { MergeNodeParts } from '../../../nodes/merge/merge-worker.js'
import { describe, expect, it, vi } from 'vitest'
import { readAttachRecord } from '../../../../src/commands/attach/record.js'
import { TICK_MS } from '../../../core/cadence.js'
import { appendEvent } from '../../../core/db.js'
import { events } from '../../../core/events-query.js'
import { BOARD_ALARM, MERGE_DONE, NODE_DETECTED, POLICY_DENIED, REVIEW_RECORDED } from '../../../core/events.js'
import { firstLiveVerdict, noLiveVerdictLine } from '../../../core/pr-live-verdict.js'
import { all as pullRequests } from '../../../core/pr-readings.js'
import { Rejection } from '../../../core/stored.js'
import { mergeCandidates, mergeSource } from '../../../nodes/merge/merge-candidates.js'
import { MergeExecutor } from '../../../nodes/merge/merge-executor.js'
import { MergeNode } from '../../../nodes/merge/merge-root.js'
import { mergeScopeOf } from '../../../nodes/merge/merge-worker.js'
import { REPOSITORY_OF_THE_CHECKOUT, statusesPath, VERSION_SMOKE_DUTY, VersionHeadWatch, VersionSmoke } from '../../../nodes/merge/version-smoke.js'
import { driftLine } from '../../../nodes/merge/weights-drift.js'
import { MERGE_NODE } from '../../../nodes/node-rows.js'
import { requiredCheckOf } from '../../../ports/snapshot.js'
import { windowDecisionOfTheCard } from '../../../supervisor/card-waits.js'
import * as fakeModule from '../bus-fake.js'
import { sha } from '../github-fake.js'
import { benchOverlaps, cardTransitionsOnTheFake, BUS_CONTRACT as FAKE_CONTRACT, mergeBench } from '../merge-bench.js'
import { RULES as FAKE_RULES } from '../merge-detection.js'
import { event, NODE_RUNS, onTheFixedTime, SILENT_MS } from './shared.js'

export function mergeCandidatesOnTheFake(db: DatabaseSync, ts: string): ReturnType<typeof mergeCandidates> {
  return mergeCandidates(db, ts, FAKE_RULES)
}

export function mergeSourceOnTheFake(): ReturnType<typeof mergeSource> {
  return mergeSource({ rules: FAKE_RULES, laterShards: fakeModule.FAKE_LATER_SHARDS })
}

export function mergeCases(): void {
  describe('the node, review, answerer and report parts of the fake answer as the real ones', () => {
    onTheFixedTime()

    const VERSION_PR = 2114
    const VERSION_HEAD = sha('f')
    type SmokedNode = (parts: MergeNodeParts) => Pick<MergeNode, 'run'>
    const MERGE_CARDS = cardTransitionsOnTheFake()
    const FAKE_MERGE: SmokedNode = parts => new fakeModule.MergeNodeOnFakeStore({
      rejection: Rejection,
      supply: fakeModule.nodeSupplyOnFakeStore(MERGE_CARDS, pullRequests),
      verdict: { read: firstLiveVerdict, absent: noLiveVerdictLine },
      declared: MERGE_NODE,
      scopeOf: mergeScopeOf,
      candidates: (db, ts) => mergeCandidates(db, ts, FAKE_RULES),
      executor: MergeExecutor,
      bus: FAKE_CONTRACT,
      cards: MERGE_CARDS,
      rules: FAKE_RULES,
      overlaps: benchOverlaps,
      requiredCheck: () => requiredCheckOf(readAttachRecord),
      windowDecision: windowDecisionOfTheCard,
      versionHeads: { watch: VersionHeadWatch, duty: VERSION_SMOKE_DUTY },
      driftLine,
    }, parts)

    async function mergedBy(built: SmokedNode, over: Partial<MergeNodeParts> = {}): Promise<{ written: unknown, puts: unknown, weights: string[] }> {
      const said: string[] = []
      vi.spyOn(console, 'log').mockImplementation(line => void said.push(String(line)))
      const bench = mergeBench()
      appendEvent(bench.db, event({ ts: bench.clock.now().toISOString(), type: REVIEW_RECORDED, actor: 'worker:review:reviewer-1', dedupeKey: 'reviewed', cardId: 1070, pr: 970, head: sha('a'), payload: { head: sha('a'), verdict: 'pass', reviewer_session: 'reviewer-1', findings: [] } }))
      bench.gitHub.open({ number: 970, review: 'success' })
      bench.gitHub.open({ number: VERSION_PR, head: VERSION_HEAD, ref: 'changeset-release/main', body: 'Version Packages', required: 'pending' })
      bench.tick()
      const gitHub: MergeNodeParts['gitHub'] = endpoint => endpoint === statusesPath(REPOSITORY_OF_THE_CHECKOUT, VERSION_HEAD) ? { status: 200, headers: {}, body: [] } : bench.gitHub.client(endpoint)
      const versionSmoke = new VersionSmoke({ setting: () => ({ kind: 'unset', file: '/machine/smoke.json', absent: true, missing: [] }), post: () => {}, start: () => {}, rerun: () => {}, now: () => bench.clock.ms })
      const node = built({ silentMs: SILENT_MS, db: bench.db, gitHub, put: bench.gitHub.put, publish: bench.gitHub.publish, clock: bench.clock.now, session: 'node-1', run: null, mode: 'live', env: {}, overlaps: benchOverlaps, versionSmoke, ...over })
      for (let pass = 0; pass < NODE_RUNS; pass += 1) {
        const controller = new AbortController()
        await node.run({ pause: async () => controller.abort(), signal: controller.signal })
        bench.clock.advance(TICK_MS)
      }
      const written = [NODE_DETECTED, BOARD_ALARM, MERGE_DONE, POLICY_DENIED].map(type => events(bench.db, { types: [type] }).map(({ actor, card_id: card, pr, head, dedupe_key: key, data }) => ({ actor, card, pr, head, key, data: { ...data, event_id: undefined } })))
      const { puts } = bench.gitHub
      bench.close()
      return { written, puts, weights: said.filter(line => line.includes('test weights')) }
    }

    it('the merge node merges a pass and raises one alarm for a version head it cannot smoke, as the real one does', async () => {
      const real = await mergedBy(parts => new MergeNode(parts))
      expect(await mergedBy(FAKE_MERGE)).toEqual(real)
      expect(real).toMatchObject({ written: [[{ pr: 970 }], [{ pr: VERSION_PR, data: { reason: VERSION_SMOKE_DUTY } }], [{ pr: 970 }], []] })
    })

    it.each<[string, NonNullable<MergeNodeParts['weights']>['watch'], string]>([
      ['answers', () => ({ kind: 'no-run' }), 'test weights: no successful CI run on main yet'],
      ['throws', () => {
        throw new Error('no table')
      }, 'test weights: nothing admitted: no table'],
    ])('the merge node says once after a merge what the weights watch left, as the real one does: it %s', async (_name, watch, line) => {
      const real = await mergedBy(parts => new MergeNode(parts), { weights: { watch } })
      expect(await mergedBy(FAKE_MERGE, { weights: { watch } })).toEqual(real)
      expect(real.weights).toEqual([expect.stringContaining(line)])
    })
  })
}
