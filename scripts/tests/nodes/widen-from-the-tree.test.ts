import type { Answered } from '../../nodes/answer/answerer-contract.js'
import type { AnswerTwins } from '../../nodes/answer/carried-tree.js'
import type { AnswerOutcome } from '../../nodes/answer/duties/index.js'
import type { SessionQuestion } from '../../policy/session-question.js'
import type { Lease } from '../bus/bus-fake.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_STARTED, CARD_STOPPED, OUTSIDE_TOUCHES, OWNER_WAIT_OPENED, QUESTION_AGENT, QUESTION_OWNER, SCOPE_WIDENED, TOUCHES_FOLLOWED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { AnswerOutsideTouches } from '../../nodes/answer/answer-tree-scope.js'
import { REGENERATED_TWIN } from '../../nodes/answer/carried-tree.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { AnswerExecutorOnTheFake as AnswerExecutor } from '../bus/answer-detection.js'
import { busOnFakeStore } from '../bus/bus-fake.js'
import { sha } from '../bus/github-fake.js'
import { cardTransitionsOnTheFake, eventsOf, mergeBench } from '../bus/merge-bench.js'
import { asking, widening } from './question-report.js'

const { appendEvent, leaseNext, queueTask } = busOnFakeStore(DatabaseSync, Rejection)

const CARD = 1870
const TOUCHED = 'scripts/nodes/answer/answer-executor.ts'
const FOREIGN = 'scripts/core/card/card-bodies.ts'
const RESERVED = 'eslint.config.mjs'
const MISSING = 'nowhere/at-all'
const EVENT_NAME = 'scope.widened'
const QUESTION_1870 = `the answer records ${EVENT_NAME} the way ${FOREIGN} does; may the touches widen to it?`
const NEXT_QUESTION = 'which of the two readers holds the admission?'
const benches: MergeBench[] = []
const roots: string[] = []

afterEach(() => {
  benches.splice(0).forEach(made => made.close())
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

interface Bench {
  made: MergeBench
  executor: AnswerExecutor
  sessions: () => number
}

interface BenchStop {
  widen?: readonly string[]
  admitted?: boolean
}

function stopOnTheCard(made: MergeBench, widen: readonly string[] = []): void {
  const ts = made.clock.now().toISOString()
  appendEvent(made.db, { ts, type: CARD_STOPPED, actor: 'worker:launch:launch-1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${CARD}:${ts}`, payload: { reason: QUESTION_AGENT, detail: 'a question', ...(widen.length === 0 ? {} : { widen }) }, legacy: false })
  made.tick()
}

function queueAnswerOnTheLatestStop(made: MergeBench): void {
  const stop = Number((made.db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(CARD_STOPPED) as { id: number }).id)
  queueTask(made.db, made.clock.now().toISOString(), { queue: 'answer', cardId: CARD, stop })
  made.tick()
}

function bench(changed: readonly string[], replies: readonly Answered[], stop: BenchStop = {}): Bench {
  const made = mergeBench()
  benches.push(made)
  const trees = mkdtempSync(path.join(tmpdir(), 'widen-tree-'))
  roots.push(trees)
  const ts = made.clock.now().toISOString()
  const text = `card: #${CARD} a-card [implement/construct/M/cheap/owner] · depends — · blocks —\nbranch: feat/card-${CARD}\ntouches: ${TOUCHED}\ncontinue: auto\nwho: shift\n\nDo it.\n`
  if (stop.admitted !== false)
    appendEvent(made.db, { ts, type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:body:${CARD}`, payload: { card: `#${CARD}`, lane: 'lane-1', text, textSha: textSha(text) }, legacy: false })
  appendEvent(made.db, { ts, type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${CARD}`, payload: { session: 'card-session-1', worktree: path.join(trees, `mc-${CARD}`), branch: `feat/card-${CARD}`, base: sha('1') }, legacy: false })
  made.tick()
  stopOnTheCard(made, stop.widen)
  queueAnswerOnTheLatestStop(made)
  let sessions = 0
  const executor = new AnswerExecutor({ cards: cardTransitionsOnTheFake(), silentMs: SILENT_MS, db: made.db, answerer: async () => {
    sessions += 1
    return replies[Math.min(sessions, replies.length) - 1]!
  }, ownerMerges: () => '', clock: made.clock.now, trees: { home: trees, exists: () => true, branchOf: pr => `feat/card-${pr}`, recreate: () => {}, bringTo: () => {} }, dirty: () => false, liveSession: () => null, prepare: () => {}, changedInTheTree: () => [...changed] })
  return { made, executor, sessions: () => sessions }
}

async function answerOnce(run: Bench): Promise<void> {
  await run.executor.answer(leaseNext(run.made.db, pullRequests(run.made.db), run.made.clock.now().toISOString(), 'answer', 'worker:answer:worker-1') as Lease)
  run.made.tick()
}

function contextWarnAsking(question: SessionQuestion): Answered {
  return { session: 'answer-1', resumed: false, atContextWarn: true, before: sha('a'), after: sha('a'), owner: question }
}

const ASKS_AGAIN: Answered = { session: 'answer-2', resumed: false, atContextWarn: false, before: sha('a'), after: sha('a'), owner: asking(NEXT_QUESTION) }

describe('the widen list of an answer stop comes from the paths of the record', () => {
  it('a question of another kind that names a file of another route opens no widening wait', async () => {
    const run = bench([TOUCHED], [contextWarnAsking(asking(QUESTION_1870, { paths: [FOREIGN] })), ASKS_AGAIN])

    await answerOnce(run)

    const stops = eventsOf(run.made.db, CARD_STOPPED)
    expect(stops.at(-1)).not.toHaveProperty('widen')
    expect(stops.at(-1)).not.toMatchObject({ code: OUTSIDE_TOUCHES })

    queueAnswerOnTheLatestStop(run.made)
    await answerOnce(run)

    expect(run.sessions()).toBe(2)
  })

  it('a widen stop on a reserved path holds the next round', async () => {
    const run = bench([TOUCHED, RESERVED], [ASKS_AGAIN], { widen: [RESERVED] })

    await answerOnce(run)

    expect(run.sessions()).toBe(0)
    expect(eventsOf(run.made.db, CARD_STOPPED).at(-1)).toEqual(expect.objectContaining({ widen: [RESERVED] }))
  })

  it('a path the tree does not have opens the widening wait', async () => {
    const run = bench([TOUCHED], [contextWarnAsking(widening('may the card go there?', MISSING)), ASKS_AGAIN])

    await answerOnce(run)

    expect(eventsOf(run.made.db, CARD_STOPPED).at(-1)).toEqual(expect.objectContaining({ reason: QUESTION_AGENT, code: OUTSIDE_TOUCHES, paths: [MISSING], widen: [MISSING] }))
    expect(run.sessions()).toBe(1)
  })

  it('a path of risk R1 at the context warn is the owner\'s, with nothing to widen', async () => {
    const run = bench([TOUCHED, RESERVED], [contextWarnAsking(widening('may the card go there?', RESERVED)), ASKS_AGAIN])

    await answerOnce(run)

    expect(eventsOf(run.made.db, CARD_STOPPED).at(-1)).toMatchObject({ reason: QUESTION_OWNER })
    expect(eventsOf(run.made.db, CARD_STOPPED).at(-1)).not.toHaveProperty('widen')
    expect(eventsOf(run.made.db, OWNER_WAIT_OPENED)).toHaveLength(1)
  })
})

const FACTORY = 'contract/factory.json'
const RATCHET = 'contract/ratchet.json'

interface TwinBench {
  run: Bench
  files: Map<string, string | null>
  commits: () => number
}

function twinBench(refused: readonly string[], changed: readonly string[], base: Record<string, string>, left: Record<string, string>, generated: (run: number) => string, pushed: string | null = sha('b'), reply: Answered | null = null): TwinBench {
  const files = new Map<string, string | null>(Object.entries({ ...base, ...left }))
  let runs = 0
  let commits = 0
  const twins: AnswerTwins = {
    tree: () => ({
      drop: dropped => dropped.forEach(file => files.set(file, base[file] ?? null)),
      reading: () => ({
        current: file => files.get(file) ?? null,
        base: file => base[file] ?? null,
        rerun: (_command, outputs) => {
          runs += 1
          return { kind: 'ran', outputs: new Map(outputs.map(file => [file, file in base ? generated(runs) : files.get(file) ?? null])) }
        },
      }),
      write: (file, text) => files.set(file, text),
    }),
    commit: () => {
      commits += 1
      return pushed
    },
  }
  const run = bench(changed, [])
  const executor = new AnswerExecutor({ cards: cardTransitionsOnTheFake(), silentMs: SILENT_MS, db: run.made.db, answerer: async (request) => {
    if (reply !== null)
      return reply
    throw new AnswerOutsideTouches(request.lease, refused)
  }, ownerMerges: () => '', clock: run.made.clock.now, trees: { home: tmpdir(), exists: () => true, branchOf: pr => `feat/card-${pr}`, recreate: () => {}, bringTo: () => {} }, dirty: () => false, liveSession: () => null, prepare: () => {}, changedInTheTree: () => [...changed], twins })
  return { run: { ...run, executor }, files, commits: () => commits }
}

async function twinOutcome(twin: TwinBench): Promise<AnswerOutcome> {
  const made = twin.run.made
  return twin.run.executor.answer(leaseNext(made.db, pullRequests(made.db), made.clock.now().toISOString(), 'answer', 'worker:answer:worker-1') as Lease)
}

function stopsAfterTheFirst(made: MergeBench): Record<string, unknown>[] {
  return eventsOf(made.db, CARD_STOPPED).slice(1)
}

describe('the answer node answers a refused generated twin itself', () => {
  it('a refused contract/factory.json is regenerated, committed and followed with no owner wait', async () => {
    const twin = twinBench([FACTORY], [TOUCHED, FACTORY], { [FACTORY]: '{"v":1}\n' }, { [FACTORY]: '{"v":"hand"}\n' }, () => '{"v":2}\n')

    expect(await twinOutcome(twin)).toMatchObject({ kind: 'answered', head: sha('b') })

    expect(stopsAfterTheFirst(twin.run.made)).toEqual([])
    expect(eventsOf(twin.run.made.db, OWNER_WAIT_OPENED)).toEqual([])
    expect(twin.files.get(FACTORY)).toBe('{"v":2}\n')
    expect(twin.commits()).toBe(1)
    expect(eventsOf(twin.run.made.db, TOUCHES_FOLLOWED).at(-1)).toMatchObject({ paths: [FACTORY] })
    expect(eventsOf(twin.run.made.db, CARD_ANSWERED).at(-1)).toMatchObject({ source: REGENERATED_TWIN, to: sha('b'), regenerated: [FACTORY] })
  })

  it('an unconverged twin stops for the window with the source outside the touches', async () => {
    const twin = twinBench([FACTORY], [TOUCHED, FOREIGN, FACTORY], { [FACTORY]: '{"v":1}\n' }, { [FACTORY]: '{"v":"hand"}\n' }, run => `{"v":${run}}\n`)

    await answerOnce(twin.run)

    const stops = stopsAfterTheFirst(twin.run.made)
    expect(stops).toHaveLength(1)
    expect(stops[0]).toMatchObject({ reason: QUESTION_AGENT, widen: [FOREIGN] })
    expect(twin.commits()).toBe(0)
  })

  it('a grown ratchet keeps the owner stop and the tree untouched', async () => {
    const twin = twinBench([RATCHET], [TOUCHED, RATCHET], { [RATCHET]: '{"lines:x":1}\n' }, { [RATCHET]: '{"lines:x":2}\n' }, () => '{"lines:x":2}\n')

    await answerOnce(twin.run)

    const stops = stopsAfterTheFirst(twin.run.made)
    expect(stops).toHaveLength(1)
    expect(stops[0]).toMatchObject({ reason: 'question.owner' })
    expect(twin.commits()).toBe(0)
    expect(twin.files.get(RATCHET)).toBe('{"lines:x":2}\n')
  })

  it('a regenerated twin that cannot be committed and pushed is a technical denial, not an answer', async () => {
    const twin = twinBench([FACTORY], [TOUCHED, FACTORY], { [FACTORY]: '{"v":1}\n' }, { [FACTORY]: '{"v":"hand"}\n' }, () => '{"v":2}\n', null)

    expect(await twinOutcome(twin)).toMatchObject({ kind: 'denied', denial: { reason: 'answer_failed' } })
    expect(eventsOf(twin.run.made.db, CARD_ANSWERED)).toEqual([])
  })

  it('a refusal naming a twin and another path regenerates the twin and stops only for the other path', async () => {
    const twin = twinBench([FACTORY, FOREIGN], [TOUCHED, FOREIGN, FACTORY], { [FACTORY]: '{"v":1}\n' }, { [FACTORY]: '{"v":"hand"}\n' }, () => '{"v":2}\n')

    await answerOnce(twin.run)

    const stops = stopsAfterTheFirst(twin.run.made)
    expect(stops).toHaveLength(1)
    expect(stops[0]).toMatchObject({ reason: 'question.owner', widen: [FOREIGN] })
    expect(twin.files.get(FACTORY)).toBe('{"v":2}\n')
    expect(twin.commits()).toBe(0)
  })

  it('a context-warn stop on a twin alone drops and regenerates it, with no widen stop and no owner wait', async () => {
    const twin = twinBench([], [TOUCHED, FACTORY], { [FACTORY]: '{"v":1}\n' }, { [FACTORY]: '{"v":"hand"}\n' }, () => '{"v":2}\n', sha('b'), contextWarnAsking(widening('may the card go there?', FACTORY)))

    expect(await twinOutcome(twin)).toMatchObject({ kind: 'answered', head: sha('b') })

    expect(stopsAfterTheFirst(twin.run.made)).toEqual([])
    expect(eventsOf(twin.run.made.db, OWNER_WAIT_OPENED)).toEqual([])
    expect(twin.files.get(FACTORY)).toBe('{"v":2}\n')
    expect(twin.commits()).toBe(1)
    expect(eventsOf(twin.run.made.db, CARD_ANSWERED).at(-1)).toMatchObject({ source: REGENERATED_TWIN, regenerated: [FACTORY] })
  })

  it('a context-warn stop naming a twin and a real outside path stops for the agent widening only the real path', async () => {
    const twin = twinBench([], [TOUCHED, FOREIGN, FACTORY], { [FACTORY]: '{"v":1}\n' }, { [FACTORY]: '{"v":"hand"}\n' }, () => '{"v":2}\n', sha('b'), contextWarnAsking(widening('may the card go there?', FOREIGN, FACTORY)))

    expect(await twinOutcome(twin)).toMatchObject({ kind: 'stopped', reason: QUESTION_AGENT })

    const stops = stopsAfterTheFirst(twin.run.made)
    expect(stops).toHaveLength(1)
    expect(stops[0]).toMatchObject({ reason: QUESTION_AGENT, code: OUTSIDE_TOUCHES })
    expect(stops[0]!.paths).toEqual([FOREIGN])
    expect(stops[0]!.widen).toEqual([FOREIGN])
    expect(twin.commits()).toBe(0)
  })

  it('a twin-only context-warn stop with no admitted scope to regenerate under is an owner stop, not an agent stop that loops', async () => {
    const run = bench([TOUCHED, FACTORY], [contextWarnAsking(widening('may the card go there?', FACTORY))], { admitted: false })

    expect(await run.executor.answer(leaseNext(run.made.db, pullRequests(run.made.db), run.made.clock.now().toISOString(), 'answer', 'worker:answer:worker-1') as Lease)).toMatchObject({ kind: 'stopped', reason: QUESTION_OWNER })
    run.made.tick()

    const stops = stopsAfterTheFirst(run.made)
    expect(stops).toHaveLength(1)
    expect(stops[0]).toMatchObject({ reason: QUESTION_OWNER })
    expect(stops[0]).not.toHaveProperty('widen')
  })
})

describe('a question stop whose widen names a registered twin', () => {
  it('a widen naming only a twin runs the answer, opens no stop and records no scope.widened', async () => {
    const run = bench([TOUCHED], [ASKS_AGAIN], { widen: [FACTORY] })

    await answerOnce(run)

    expect(run.sessions()).toBe(1)
    expect(eventsOf(run.made.db, SCOPE_WIDENED)).toEqual([])
    expect(eventsOf(run.made.db, CARD_STOPPED).filter(stop => Array.isArray(stop.widen))).toEqual([expect.objectContaining({ widen: [FACTORY] })])
  })

  it('a widen naming a twin and a path the touches already cover widens only that path, with no stop', async () => {
    const run = bench([TOUCHED], [ASKS_AGAIN], { widen: [TOUCHED, FACTORY] })

    await answerOnce(run)

    expect(run.sessions()).toBe(1)
    expect(eventsOf(run.made.db, SCOPE_WIDENED)).toEqual([expect.objectContaining({ paths: [TOUCHED] })])
  })

  it('with no admitted scope a widen naming only a twin opens no stop with nothing to widen', async () => {
    const run = bench([TOUCHED], [ASKS_AGAIN], { widen: [FACTORY], admitted: false })

    await answerOnce(run)

    expect(run.sessions()).toBe(1)
    expect(eventsOf(run.made.db, CARD_STOPPED).filter(stop => Array.isArray(stop.widen) && stop.widen.length === 0)).toEqual([])
  })
})
