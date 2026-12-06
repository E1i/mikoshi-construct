import type { Lease } from '../../../core/lease.js'
import type { AnswerTwins } from '../../../nodes/answer/answer-executor.js'
import type { DerivedReading, TwinTree } from '../../../policy/touch-scope.js'
import type { MergeBench } from '../../bus/merge-bench.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../../src/card/text-sha.js'
import { appendEvent } from '../../../core/db.js'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_STARTED, CARD_STOPPED, OUTSIDE_TOUCHES, QUESTION_AGENT } from '../../../core/events.js'
import { leaseNext } from '../../../core/lease.js'
import { all as pullRequests } from '../../../core/pr-readings.js'
import { queueTask } from '../../../core/queue.js'
import { AnswerExecutor } from '../../../nodes/answer/answer-executor.js'
import { cardTransitions } from '../../../supervisor/composition.js'
import { SILENT_MS } from '../../../supervisor/liveness-sites.js'
import { sha } from '../../bus/github-fake.js'
import { eventsOf, mergeBench } from '../../bus/merge-bench.js'

const CARD = 2738
const TOUCHED = 'scripts/a.ts'
const FACTORY = 'contract/factory.json'
const SOURCE = 'scripts/core/layer-map.ts'
const roots: string[] = []
const benches: MergeBench[] = []

afterEach(() => {
  benches.splice(0).forEach(made => made.close())
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function body(): string {
  return `card: #${CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${CARD}\ntouches: ${TOUCHED}\ncontinue: auto\nwho: shift\n\nDo it.\n`
}

function regeneratingTwins(): { twins: AnswerTwins, files: Map<string, string | null>, commits: number } {
  const base: Record<string, string> = { [FACTORY]: '{"v":1}\n' }
  const files = new Map<string, string | null>([[FACTORY, '{"v":"hand"}\n']])
  const reading: DerivedReading = {
    current: file => files.get(file) ?? null,
    base: file => base[file] ?? null,
    rerun: (_command, outputs) => ({ kind: 'ran', outputs: new Map(outputs.map(file => [file, file in base ? '{"v":2}\n' : files.get(file) ?? null])) }),
  }
  const tree: TwinTree = {
    drop: dropped => dropped.forEach(file => files.set(file, base[file] ?? null)),
    reading: () => reading,
    write: (file, text) => files.set(file, text),
  }
  const made = { twins: { tree: () => tree, commit: () => {
    made.commits += 1
    return sha('b')
  } }, files, commits: 0 }
  return made
}

interface Stopped {
  made: MergeBench
  executor: AnswerExecutor
  sessions: () => number
  twins: ReturnType<typeof regeneratingTwins>
}

function stoppedCard(stopPayload: Record<string, unknown>, owner: string | null, changed: readonly string[]): Stopped {
  const made = mergeBench()
  benches.push(made)
  const trees = mkdtempSync(path.join(tmpdir(), 'twin-widen-'))
  roots.push(trees)
  const ts = made.clock.now().toISOString()
  const text = body()
  appendEvent(made.db, { ts, type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:body:${CARD}`, payload: { card: `#${CARD}`, lane: 'lane-1', admission: 'admission-1', text, textSha: textSha(text) }, legacy: false })
  appendEvent(made.db, { ts, type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${CARD}`, payload: { session: 'card-session-1', worktree: path.join(trees, `mc-${CARD}`), branch: `feat/card-${CARD}`, base: sha('1') }, legacy: false })
  appendEvent(made.db, { ts, type: CARD_STOPPED, actor: 'worker:launch:launch-1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${CARD}`, payload: { reason: QUESTION_AGENT, detail: 'a question', ...stopPayload }, legacy: false })
  made.tick()
  const stop = Number((made.db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(CARD_STOPPED) as { id: number }).id)
  queueTask(made.db, ts, { queue: 'answer', cardId: CARD, stop })
  let sessions = 0
  const twins = regeneratingTwins()
  const executor = new AnswerExecutor({ cards: cardTransitions(), silentMs: SILENT_MS, db: made.db, answerer: async () => {
    sessions += 1
    return { session: `answer-${sessions}`, resumed: false, atContextWarn: true, before: sha('a'), after: sha('a'), owner }
  }, ownerMerges: () => '', clock: made.clock.now, trees: { home: trees, exists: () => true, branchOf: pr => `feat/card-${pr}`, recreate: () => {}, bringTo: () => {} }, dirty: () => false, liveSession: () => null, prepare: () => {}, changedInTheTree: () => [...changed], twins: twins.twins })
  return { made, executor, sessions: () => sessions, twins }
}

async function answered(stopped: Stopped): Promise<unknown> {
  return stopped.executor.answer(leaseNext(stopped.made.db, pullRequests(stopped.made.db), stopped.made.clock.now().toISOString(), 'answer', 'worker:answer:worker-1') as Lease)
}

function widenStops(made: MergeBench): unknown[] {
  return eventsOf(made.db, CARD_STOPPED).slice(1)
}

describe('a registered derived twin is never a touches widen', () => {
  it('a context-warn stop on contract/factory.json alone opens no widen stop', async () => {
    const stopped = stoppedCard({}, `the touches do not cover ${FACTORY}; widen them`, [TOUCHED, FACTORY])

    const outcome = await answered(stopped)

    expect(stopped.sessions()).toBe(1)
    expect(outcome).toMatchObject({ kind: 'answered', head: sha('b') })
    expect(widenStops(stopped.made)).toEqual([])
    expect(stopped.twins.commits).toBe(1)
    expect(stopped.twins.files.get(FACTORY)).toBe('{"v":2}\n')
    expect(eventsOf(stopped.made.db, CARD_ANSWERED)).toEqual([expect.objectContaining({ regenerated: [FACTORY] })])
  })

  it('a widen naming a twin and a source widens only the source', async () => {
    const stopped = stoppedCard({ widen: [SOURCE, FACTORY] }, null, [TOUCHED])

    const outcome = await answered(stopped)

    expect(stopped.sessions()).toBe(0)
    expect(outcome).toMatchObject({ kind: 'stopped', reason: QUESTION_AGENT })
    expect(widenStops(stopped.made)).toEqual([expect.objectContaining({ widen: [SOURCE] })])
  })

  it('a context-warn stop naming a twin and a source widens only the source', async () => {
    const stopped = stoppedCard({}, `the touches do not cover ${SOURCE} or ${FACTORY}; widen them`, [TOUCHED, SOURCE, FACTORY])

    const outcome = await answered(stopped)

    expect(outcome).toMatchObject({ kind: 'stopped', reason: QUESTION_AGENT })
    expect(widenStops(stopped.made)).toEqual([expect.objectContaining({ code: OUTSIDE_TOUCHES, paths: [SOURCE], widen: [SOURCE] })])
    expect(stopped.twins.commits).toBe(0)
  })
})
