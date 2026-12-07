import type { Lease } from '../../../core/lease.js'
import type { AnswerTwins } from '../../../nodes/answer/answer-executor.js'
import type { Answered } from '../../../nodes/answer/answerer.js'
import type { AnswerOutcome } from '../../../nodes/answer/duties/index.js'
import type { MergeBench } from '../../bus/merge-bench.js'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../../src/card/text-sha.js'
import { appendEvent } from '../../../core/db.js'
import { CARD_ADMITTED, CARD_STARTED, CARD_STOPPED, OUTSIDE_TOUCHES, QUESTION_AGENT, QUESTION_OWNER } from '../../../core/events.js'
import { leaseNext } from '../../../core/lease.js'
import { all as pullRequests } from '../../../core/pr-readings.js'
import { queueTask } from '../../../core/queue.js'
import { AnswerExecutor } from '../../../nodes/answer/answer-executor.js'
import { cardTransitions } from '../../../supervisor/composition.js'
import { SILENT_MS } from '../../../supervisor/liveness-sites.js'
import { sha } from '../../bus/github-fake.js'
import { eventsOf, mergeBench } from '../../bus/merge-bench.js'

const TOUCHED = 'scripts/a.ts'
const FACTORY = 'contract/factory.json'
const MODULE_FILES = 'contract/module-files.json'
const SOURCE = 'scripts/core/layer-map.ts'
const SCOPE = { touches: [TOUCHED], creates: [] }

type TwinWiden = typeof import('../../../nodes/answer/twin-widen.js')

async function twinWiden(): Promise<TwinWiden> {
  return import('../../../nodes/answer/twin-widen.js')
}

describe('a registered derived twin is never a touches widen', () => {
  it('a context-warn stop on contract/factory.json alone opens no widen stop', async () => {
    const { outsideTouchesStopOf } = await twinWiden()
    expect(outsideTouchesStopOf([FACTORY])).toEqual({ kind: 'regenerate', twins: [FACTORY] })
  })

  it('a widen naming a twin and a source widens only the source', async () => {
    const { questionWidenOf } = await twinWiden()
    expect(questionWidenOf(SCOPE, [SOURCE, FACTORY])).toEqual({ uncovered: [SOURCE], widened: [SOURCE] })
  })

  it('a context-warn stop naming a twin and a source widens only the source', async () => {
    const { outsideTouchesStopOf } = await twinWiden()
    expect(outsideTouchesStopOf([SOURCE, FACTORY])).toEqual({ kind: 'widen', paths: [SOURCE] })
  })

  it('a question widen naming only twins leaves nothing uncovered and widens nothing', async () => {
    const { questionWidenOf } = await twinWiden()
    expect(questionWidenOf(SCOPE, [FACTORY, MODULE_FILES])).toEqual({ uncovered: [], widened: [] })
  })

  it('a source already in the touches is widened but not uncovered', async () => {
    const { questionWidenOf } = await twinWiden()
    expect(questionWidenOf(SCOPE, [TOUCHED, FACTORY])).toEqual({ uncovered: [], widened: [TOUCHED] })
  })

  it('with no admitted scope every source is uncovered and no twin is', async () => {
    const { questionWidenOf } = await twinWiden()
    expect(questionWidenOf(null, [SOURCE, FACTORY])).toEqual({ uncovered: [SOURCE], widened: [SOURCE] })
  })
})

const CARD = 2750
const benches: MergeBench[] = []

afterEach(() => {
  benches.splice(0).forEach(made => made.close())
})

function contextWarnAsking(question: string): Answered {
  return { session: 'answer-1', resumed: false, atContextWarn: true, before: sha('a'), after: sha('a'), owner: question }
}

const NO_TWIN_WORK: AnswerTwins = {
  tree: () => { throw new Error('the twin tree is not read on this path') },
  commit: () => { throw new Error('nothing is committed on this path') },
}

async function contextWarnStop(changed: readonly string[], question: string, admitted: boolean): Promise<{ outcome: AnswerOutcome, stop: Record<string, unknown> | undefined }> {
  const made = mergeBench()
  benches.push(made)
  const ts = made.clock.now().toISOString()
  const text = `card: #${CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${CARD}\ntouches: ${TOUCHED}\ncontinue: auto\nwho: shift\n\nDo it.\n`
  if (admitted)
    appendEvent(made.db, { ts, type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD}`, payload: { card: `#${CARD}`, lane: 'lane-1', text, textSha: textSha(text) }, legacy: false })
  appendEvent(made.db, { ts, type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${CARD}`, payload: { session: 'card-session-1', worktree: path.join(tmpdir(), `mc-${CARD}`), branch: `feat/card-${CARD}`, base: sha('1') }, legacy: false })
  made.tick()
  appendEvent(made.db, { ts, type: CARD_STOPPED, actor: 'worker:launch:launch-1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${CARD}`, payload: { reason: QUESTION_AGENT, detail: 'a question' }, legacy: false })
  made.tick()
  const stopId = Number((made.db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(CARD_STOPPED) as { id: number }).id)
  queueTask(made.db, made.clock.now().toISOString(), { queue: 'answer', cardId: CARD, stop: stopId })
  made.tick()
  const executor = new AnswerExecutor({ cards: cardTransitions(), silentMs: SILENT_MS, db: made.db, answerer: async () => contextWarnAsking(question), ownerMerges: () => '', clock: made.clock.now, trees: { home: tmpdir(), exists: () => true, branchOf: pr => `feat/card-${pr}`, recreate: () => {}, bringTo: () => {} }, dirty: () => false, liveSession: () => null, prepare: () => {}, changedInTheTree: () => [...changed], twins: NO_TWIN_WORK })
  const outcome = await executor.answer(leaseNext(made.db, pullRequests(made.db), made.clock.now().toISOString(), 'answer', 'worker:answer:worker-1') as Lease)
  made.tick()
  return { outcome, stop: eventsOf(made.db, CARD_STOPPED).slice(1).at(-1) }
}

describe('the answer executor never writes a twin into the widen of a context-warn stop', () => {
  it('a context-warn stop naming a twin and a real outside path stops for the agent widening only the real path', async () => {
    const run = await contextWarnStop([TOUCHED, SOURCE, FACTORY], `the touches do not cover ${SOURCE} or ${FACTORY}; widen them`, true)

    expect(run.outcome).toMatchObject({ kind: 'stopped', reason: QUESTION_AGENT })
    expect(run.stop).toMatchObject({ reason: QUESTION_AGENT, code: OUTSIDE_TOUCHES })
    expect(run.stop?.paths).toEqual([SOURCE])
    expect(run.stop?.widen).toEqual([SOURCE])
  })

  it('a twin-only context-warn stop with no admitted scope to regenerate under is an owner stop, not an agent stop that loops', async () => {
    const run = await contextWarnStop([TOUCHED, FACTORY], `the touches do not cover ${FACTORY}; widen them`, false)

    expect(run.outcome).toMatchObject({ kind: 'stopped', reason: QUESTION_OWNER })
    expect(run.stop).toMatchObject({ reason: QUESTION_OWNER })
    expect(run.stop).not.toHaveProperty('widen')
  })
})
