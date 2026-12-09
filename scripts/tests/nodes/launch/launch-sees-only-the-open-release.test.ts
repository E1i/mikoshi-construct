import type { DatabaseSync } from 'node:sqlite'
import type { QueuedCard, StartedCard } from '../../../nodes/launch/launch-executor.js'
import type { SessionContinuer } from '../../../nodes/launch/launch-starter.js'
import type { ProcessTable } from '../../../nodes/restart/chain-process.js'
import type { MergeBench } from '../../bus/merge-bench.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { textSha } from '../../../../src/card/text-sha.js'
import { appendEvent } from '../../../core/db.js'
import { CARD_ADMITTED, CARD_PLANNED, MERGE_DONE, PLAN_OPENED, PR_OBSERVED } from '../../../core/events.js'
import { OWNER } from '../../../core/inbox.js'
import { reduce } from '../../../core/reducer.js'
import { busCardEvents } from '../../../intake/bus-intake.js'
import { answerCandidates } from '../../../nodes/answer/answer-candidates.js'
import { currentLane } from '../../../nodes/launch/lane-assign.js'
import { LaunchNode } from '../../../nodes/launch/launch-worker.js'
import { mergeCandidates } from '../../../nodes/merge/merge-candidates.js'
import { DISK_FLOOR_BYTES } from '../../../ports/disk.js'
import { answerParts, busProjections, candidateRules, nodeSupply, reviewCandidatesOfTheBus } from '../../../supervisor/composition.js'
import { SILENT_MS } from '../../../supervisor/liveness-sites.js'
import { sha } from '../../bus/github-fake.js'
import { liveBench, mergeBench } from '../../bus/merge-bench.js'

const RELEASE = 'factory-scope'
const BLOCKER = 3101
const RELEASE_CARD = 3102
const BACKLOG = 3103
const HEAD = 'b'.repeat(40)
const ROUNDS = 3

const benches: MergeBench[] = []

afterEach(() => {
  for (const made of benches.splice(0))
    made.close()
  vi.restoreAllMocks()
})

function now(made: MergeBench): string {
  return made.clock.now().toISOString()
}

function owner(made: MergeBench, type: string, cardId: number | null, payload: Record<string, unknown>): void {
  appendEvent(made.db, { ts: now(made), type, actor: OWNER, cardId, pr: null, head: null, dedupeKey: `${type}:${JSON.stringify(payload)}`, payload, legacy: false })
  reduce(made.db, 'pending', busProjections())
}

function openRelease(made: MergeBench, planned: readonly number[]): void {
  owner(made, PLAN_OPENED, null, { id: RELEASE, title: RELEASE, goal: 'ship the release', plan_file: '/plans/scope.md' })
  planned.forEach((cardId, request) => owner(made, CARD_PLANNED, cardId, { card: `#${cardId}`, release: RELEASE, request: request + 1 }))
}

function admit(made: MergeBench, id: number, depends: number[] = []): void {
  const after = depends.length === 0 ? '—' : depends.map(each => `#${each}`).join(', ')
  const text = `card: #${id} card-${id} [implement/netwatch/S/cheap/auto] · depends ${after} · blocks —\nbranch: feat/card-${id}\ntouches: src/card-${id}.ts\ncontinue: stop\nwho: shift\n\nDo the thing.\n`
  busCardEvents(made.db, 's1')({ type: CARD_ADMITTED, cardId: id, ts: now(made), dedupeKey: `admit-${id}`, payload: { card: text.split('\n')[0]!.slice('card: '.length), depends, decision: 'auto', contour: 'cheap', text, textSha: textSha(text) } })
  reduce(made.db, 'pending', busProjections())
}

function merged(made: MergeBench, cardId: number): void {
  const pr = cardId + 1000
  appendEvent(made.db, { ts: now(made), type: PR_OBSERVED, actor: 'policy', cardId, pr, head: HEAD, dedupeKey: `${PR_OBSERVED}:${pr}`, payload: { card_id: cardId, base: 'main', head: HEAD, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false }, legacy: false })
  appendEvent(made.db, { ts: now(made), type: MERGE_DONE, actor: 'worker:merge:worker-1', cardId, pr, head: HEAD, dedupeKey: `${MERGE_DONE}:${pr}`, payload: { commit: 'c'.repeat(40), rule: 'auto', task_key: `merge:${pr}`, lease_gen: 1 }, legacy: false })
  reduce(made.db, 'pending', busProjections())
}

function launchNode(made: MergeBench, started: number[]): LaunchNode {
  const starter: SessionContinuer & { start: (card: QueuedCard) => { kind: 'started', card: StartedCard }, stop: () => void } = {
    start: (card) => {
      started.push(card.cardId)
      return { kind: 'started', card: { session: `s-${card.cardId}`, worktree: `/trees/mc-${card.cardId}`, branch: `feat/card-${card.cardId}`, base: 'f'.repeat(40), pid: 4242, pgid: 4242, contour: 'cheap' } }
    },
    stop: () => {},
    continueFrom: (_card, from) => ({ kind: 'started', card: from }),
  }
  const exited: ProcessTable = { commandLine: () => null, signalGroup: () => {} }
  return new LaunchNode({ silentMs: SILENT_MS, db: made.db, starter, continuer: starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes: exited, resulted: () => true, handedOff: () => true, atContextLine: () => false, collected: () => null, reportOf: () => null, buildHandoff: () => {}, disk: () => ({ bavail: 1, bsize: DISK_FLOOR_BYTES }), isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }) })
}

async function rounds(made: MergeBench, node: LaunchNode): Promise<void> {
  for (let round = 0; round < ROUNDS; round += 1) {
    const controller = new AbortController()
    await node.run({ pause: async () => controller.abort(), signal: controller.signal, supply: nodeSupply() })
    made.tick()
  }
}

function launchTasksOf(db: DatabaseSync, cardId: number): unknown[] {
  return db.prepare(`SELECT task_key FROM tasks WHERE queue = 'launch' AND card_id = ?`).all(cardId)
}

describe('launch reads only the open release and what it depends on', () => {
  it('a card outside the open release is never leased by launch while a release card waits', async () => {
    const made = mergeBench()
    benches.push(made)
    openRelease(made, [RELEASE_CARD])
    admit(made, BLOCKER)
    admit(made, RELEASE_CARD, [BLOCKER])
    admit(made, BACKLOG)
    made.tick()
    const started: number[] = []
    const node = launchNode(made, started)

    await rounds(made, node)
    expect(started).toEqual([BLOCKER])

    merged(made, BLOCKER)
    await rounds(made, node)
    expect(started).toEqual([BLOCKER, RELEASE_CARD])

    expect(currentLane(made.db, BACKLOG)).toBeNull()
    expect(launchTasksOf(made.db, BACKLOG)).toEqual([])
  })
})

const ANSWER_PR = 3201
const REVIEW_PR = 3202
const MERGE_PR = 3203
const PLANNED_ELSEWHERE = 3299

function servedBench(): MergeBench {
  const made = liveBench()
  benches.push(made)
  vi.spyOn(console, 'log').mockImplementation(() => {})
  openRelease(made, [PLANNED_ELSEWHERE])
  made.gitHub.open({ number: ANSWER_PR, head: sha('a'), required: 'failure', failed: ['lint'], files: ['scripts/a.ts'] })
  made.gitHub.open({ number: REVIEW_PR, head: sha('b'), required: 'success' })
  made.gitHub.open({ number: MERGE_PR, head: sha('c'), review: 'success' })
  made.tick()
  made.tick()
  return made
}

function prsOf(tasks: readonly { pr?: number | null }[]): (number | null | undefined)[] {
  return tasks.map(task => task.pr)
}

describe('the launch scope narrows launch only', () => {
  it('a backlog card with a live pull request is still served by answer, review and merge', () => {
    const made = servedBench()
    expect(prsOf(answerCandidates(made.db, now(made), answerParts()))).toContain(ANSWER_PR)
    expect(prsOf(reviewCandidatesOfTheBus(made.db, now(made)))).toContain(REVIEW_PR)
    expect(prsOf(mergeCandidates(made.db, now(made), candidateRules()))).toContain(MERGE_PR)
  })
})
