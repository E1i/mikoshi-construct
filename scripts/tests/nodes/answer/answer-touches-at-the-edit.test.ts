import type { Lease } from '../../../core/lease.js'
import type { AnswerOutcome } from '../../../nodes/answer/duties/index.js'
import type { CardTreeTools } from '../../../ports/card-tree.js'
import type { MergeBench } from '../../bus/merge-bench.js'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { textSha } from '../../../../src/card/text-sha.js'
import { PREPUSH_COMMAND } from '../../../ci/prepush.js'
import { appendEvent } from '../../../core/db.js'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_STARTED, CARD_STOPPED, GATE_RUN } from '../../../core/events.js'
import { leaseNext } from '../../../core/lease.js'
import { all as pullRequests } from '../../../core/pr-readings.js'
import { queueTask } from '../../../core/queue.js'
import { AnswerExecutor, GATE_SKIPPED, gateDecisionOfRound, ROUND_GATE_DECISION } from '../../../nodes/answer/answer-executor.js'
import { claudeAnswerer } from '../../../nodes/answer/answerer.js'
import { EditWatch } from '../../../nodes/answer/stream-edits.js'
import { cardTransitions } from '../../../supervisor/composition.js'
import { SILENT_MS } from '../../../supervisor/liveness-sites.js'
import { sha } from '../../bus/github-fake.js'
import { eventsOf, mergeBench } from '../../bus/merge-bench.js'
import { claudeClient } from '../../client/claude-client.js'

const TYPECHECK = 'pnpm typecheck'
const ROUND = sha('b')
const GATE = [TYPECHECK, `${PREPUSH_COMMAND} --round ${ROUND}`]
const TOUCHED = 'scripts/nodes/answer/answerer.ts'
const OUTSIDE = 'board-page/ui-version.json'

const FIXTURES = {
  2452: { edits: [TOUCHED], gate: GATE.map(command => ({ command, isError: false })), mode: 'green' },
  2459: { edits: [TOUCHED], gate: GATE.slice(0, 1).map(command => ({ command, isError: false })), mode: GATE_SKIPPED },
  2470: { edits: [TOUCHED, OUTSIDE], gate: GATE.map(command => ({ command, isError: false })), mode: GATE_SKIPPED },
} as const

const benches: MergeBench[] = []
const roots: string[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const made of benches.splice(0))
    made.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function toolUse(id: string, name: string, input: Record<string, unknown>): string {
  return JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } })
}

function toolResult(id: string, isError: boolean): string {
  return JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content: 'ok' }] } })
}

interface Round {
  outcome: AnswerOutcome
  published: number
  gateLinesSent: number
  aborted: boolean
  made: MergeBench
}

async function roundOf(card: keyof typeof FIXTURES): Promise<Round> {
  const fixture = FIXTURES[card]
  const made = mergeBench()
  benches.push(made)
  const trees = mkdtempSync(path.join(tmpdir(), 'answer-edit-'))
  roots.push(trees)
  const worktree = path.join(trees, `mc-${card}`)
  mkdirSync(worktree)
  writeFileSync(path.join(worktree, 'construct.json'), `${JSON.stringify({ harness: { command: 'pnpm run quality' }, shift: { prepush: [TYPECHECK, PREPUSH_COMMAND] } })}\n`)
  const ts = made.clock.now().toISOString()
  const text = `card: #${card} card-${card} [implement/construct/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${card}\ntouches: ${TOUCHED}\ncontinue: stop\nwho: shift\n\nAnswer it.\n`
  appendEvent(made.db, { ts, type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: card, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:body:${card}`, payload: { card: `#${card}`, lane: 'lane-1', text, textSha: textSha(text) }, legacy: false })
  appendEvent(made.db, { ts, type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: card, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${card}`, payload: { session: 'card-session-1', worktree, branch: `feat/card-${card}`, base: sha('1') }, legacy: false })
  appendEvent(made.db, { ts, type: CARD_STOPPED, actor: 'worker:launch:launch-1', cardId: card, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${card}`, payload: { reason: 'question.agent', detail: 'a question' }, legacy: false })
  const stop = Number((made.db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(CARD_STOPPED) as { id: number }).id)
  made.tick()
  queueTask(made.db, ts, { queue: 'answer', cardId: card, stop })
  const lease = (): Lease => leaseNext(made.db, pullRequests(made.db), ts, 'answer', 'worker:answer:worker-1')!
  const written: string[] = []
  let published = 0
  let gateLinesSent = 0
  let aborted = false
  const answerer = claudeAnswerer(path.join(trees, 'answers'), {
    client: claudeClient,
    cardText: () => null,
    available: () => true,
    remoteHead: () => sha('a'),
    localHead: () => ROUND,
    pending: () => [...written],
    spawn: async (run) => {
      const lines: string[] = []
      const send = (line: string): void => {
        lines.push(line)
        run.onLine?.(line)
      }
      for (const [at, file] of fixture.edits.entries()) {
        send(toolUse(`e${at}`, 'Edit', { file_path: path.join(worktree, file) }))
        written.push(file)
        send(toolResult(`e${at}`, false))
        if (run.signal?.aborted === true) {
          aborted = true
          writeFileSync(run.stdoutPath, `${lines.join('\n')}\n`)
          return 1
        }
      }
      for (const [at, result] of fixture.gate.entries()) {
        gateLinesSent += 1
        send(toolUse(`g${at}`, 'Bash', { command: result.command }))
        send(toolResult(`g${at}`, result.isError))
      }
      writeFileSync(run.stdoutPath, `${lines.join('\n')}\n`)
      return 0
    },
    newSession: () => 'new-session-1',
    publish: () => {
      published += 1
    },
  })
  const cardTrees: CardTreeTools = { home: trees, exists: existsSync, branchOf: pr => `feat/card-${pr}`, recreate: () => {}, bringTo: () => {} }
  const executor = new AnswerExecutor({ cards: cardTransitions(), silentMs: SILENT_MS, db: made.db, answerer, ownerMerges: () => '', clock: made.clock.now, trees: cardTrees, liveSession: () => null, prepare: () => null, dirty: () => true, localHead: () => sha('a'), changedInTheTree: () => [...written] })
  return { outcome: await executor.answer(lease()), published, gateLinesSent, aborted, made }
}

function gateDecisions(made: MergeBench): Record<string, unknown>[] {
  return eventsOf(made.db, GATE_RUN).filter(payload => payload.source === ROUND_GATE_DECISION)
}

describe('an answer round checks its touches at the edit', () => {
  it('an edit outside the touches is caught at the edit and no gate runs on it', async () => {
    const { outcome, published, gateLinesSent, aborted, made } = await roundOf(2470)
    expect(aborted).toBe(true)
    expect(gateLinesSent).toBe(0)
    expect(published).toBe(0)
    expect(eventsOf(made.db, CARD_ANSWERED)).toEqual([])
    expect(outcome).not.toMatchObject({ kind: 'answered' })
    expect(JSON.stringify(outcome)).toContain(OUTSIDE)
    const inside = await roundOf(2452)
    expect(inside.aborted).toBe(false)
    expect(inside.gateLinesSent).toBe(GATE.length)
    expect(inside.published).toBe(1)
  })

  it('reads a written path from the stream only once the edit lands inside the tree', () => {
    const watch = new EditWatch('/trees/mc-1')
    expect(watch.written(toolUse('a', 'Write', { file_path: '/trees/mc-1/src/x.ts' }))).toEqual([])
    expect(watch.written(toolResult('a', false))).toEqual(['src/x.ts'])
    watch.written(toolUse('b', 'Edit', { file_path: '/trees/mc-1/src/y.ts' }))
    expect(watch.written(toolResult('b', true))).toEqual([])
    watch.written(toolUse('c', 'Write', { file_path: '/elsewhere/owner.txt' }))
    expect(watch.written(toolResult('c', false))).toEqual([])
    watch.written(toolUse('d', 'Bash', { command: 'pnpm lint' }))
    expect(watch.written(toolResult('d', false))).toEqual([])
  })
})

describe('every answer round records its gate decision', () => {
  it('every answer round records its gate decision', async () => {
    for (const card of [2452, 2459, 2470] as const) {
      const { made } = await roundOf(card)
      const decisions = gateDecisions(made)
      expect(decisions, `card #${card}`).toHaveLength(1)
      expect(decisions[0], `card #${card}`).toMatchObject({ source: ROUND_GATE_DECISION, mode: FIXTURES[card].mode, reason: expect.any(String), round: expect.any(String) })
      expect(String(decisions[0]!.reason).length).toBeGreaterThan(0)
    }
    expect(gateDecisionOfRound({ session: 's', resumed: false, before: null, after: null, owner: null, gateDecision: 'green', gate: GATE }).reason).toContain(TYPECHECK)
    expect(gateDecisionOfRound({ session: 's', resumed: false, before: null, after: null, owner: 'why', gateDecision: null })).toMatchObject({ mode: GATE_SKIPPED, reason: expect.stringContaining('asked the owner') })
    expect(gateDecisionOfRound({ kind: 'technical', reason: 'outside_touches', detail: OUTSIDE })).toMatchObject({ mode: GATE_SKIPPED, reason: expect.stringContaining(OUTSIDE) })
  })
})
