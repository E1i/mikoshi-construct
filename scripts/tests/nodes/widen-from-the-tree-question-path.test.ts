import type { WaitGround, WindowDecisionOf } from '../../core/ports/bus-contract.js'
import type { Answered } from '../../nodes/answer/answerer-contract.js'
import type { SessionQuestion } from '../../policy/session-question.js'
import type { Lease } from '../bus/bus-fake.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED, CARD_STARTED, CARD_STOPPED, OWNER_WAIT_OPENED, QUESTION_AGENT, QUESTION_OWNER, SHARD_ISSUED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { wideningAsked } from '../../nodes/answer/answer-questions.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { AnswerExecutorOnTheFake as AnswerExecutor } from '../bus/answer-detection.js'
import { busOnFakeStore } from '../bus/bus-fake.js'
import { sha } from '../bus/github-fake.js'
import { cardTransitionsOnTheFake, eventsOf, mergeBench } from '../bus/merge-bench.js'
import { asking, questionRecord, widening } from './question-report.js'

const { appendEvent, leaseNext, queueTask } = busOnFakeStore(DatabaseSync, Rejection)

const CARD = 1881
const TOUCHED = 'scripts/nodes/answer/answer-executor.ts'
const CHANGED_OUTSIDE = 'scripts/core/card/card-bodies.ts'
const NOT_CHANGED = 'scripts/nodes/answer/answerer.ts'
const FACTORY = 'contract/factory.json'
const WINDOW_DECISION = 'D-441'
const WORDS = `may the touches widen to ${CHANGED_OUTSIDE} and ${NOT_CHANGED}?`
const WIDENS = widening(WORDS, CHANGED_OUTSIDE, NOT_CHANGED)
const WIDENS_NOTHING = asking(WORDS, { paths: [CHANGED_OUTSIDE] })
const benches: MergeBench[] = []
const roots: string[] = []

afterEach(() => {
  benches.splice(0).forEach(made => made.close())
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function eventOf(made: MergeBench, type: string, payload: Record<string, unknown>, key: string): void {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type, actor: 'worker:launch:launch-1', cardId: CARD, pr: null, head: null, dedupeKey: key, payload, legacy: false })
}

async function ownersStopWith(owner: SessionQuestion, windowDecision?: WindowDecisionOf): Promise<Record<string, unknown> | undefined> {
  const made = mergeBench()
  benches.push(made)
  const trees = mkdtempSync(path.join(tmpdir(), 'widen-question-'))
  roots.push(trees)
  const text = `card: #${CARD} a-card [implement/construct/XS/cheap/auto] · depends — · blocks —\nbranch: feat/card-${CARD}\ntouches: ${TOUCHED}\ncontinue: auto\nwho: shift\n\nDo it.\n`
  eventOf(made, SHARD_ISSUED, { id: `shard-${CARD}`, under: null }, `${SHARD_ISSUED}:${CARD}`)
  eventOf(made, CARD_ADMITTED, { card: `#${CARD}`, lane: 'lane-1', text, textSha: textSha(text) }, `${CARD_ADMITTED}:body:${CARD}`)
  eventOf(made, CARD_STARTED, { session: 'card-session-1', worktree: path.join(trees, `mc-${CARD}`), branch: `feat/card-${CARD}`, base: sha('1') }, `${CARD_STARTED}:${CARD}`)
  made.tick()
  eventOf(made, CARD_STOPPED, { reason: QUESTION_AGENT, detail: 'a question' }, `${CARD_STOPPED}:${CARD}`)
  made.tick()
  const stop = Number((made.db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(CARD_STOPPED) as { id: number }).id)
  queueTask(made.db, made.clock.now().toISOString(), { queue: 'answer', cardId: CARD, stop })
  made.tick()
  const answered: Answered = { session: 'answer-1', resumed: false, atContextWarn: false, before: sha('a'), after: sha('a'), owner, noViolationFreePath: true }
  const executor = new AnswerExecutor({ cards: cardTransitionsOnTheFake(), silentMs: SILENT_MS, db: made.db, answerer: async () => answered, ownerMerges: () => '', clock: made.clock.now, trees: { home: trees, exists: () => true, branchOf: pr => `feat/card-${pr}`, recreate: () => {}, bringTo: () => {} }, dirty: () => false, liveSession: () => null, prepare: () => {}, changedInTheTree: () => [TOUCHED, CHANGED_OUTSIDE], ...(windowDecision === undefined ? {} : { windowDecision }) })
  await executor.answer(leaseNext(made.db, pullRequests(made.db), made.clock.now().toISOString(), 'answer', 'worker:answer:worker-1') as Lease)
  return eventsOf(made.db, CARD_STOPPED).at(-1)
}

describe('under a shard the widen a scope question asks for comes from the paths of its record', () => {
  it('every path of the record is widened, changed in the tree or not', async () => {
    const stop = await ownersStopWith(WIDENS)

    expect(stop).toEqual(expect.objectContaining({ reason: QUESTION_OWNER, widen: [CHANGED_OUTSIDE, NOT_CHANGED] }))
  })

  it('a question of another kind widens nothing, whatever its words and its paths', async () => {
    const stop = await ownersStopWith(WIDENS_NOTHING)

    expect(stop).toEqual(expect.objectContaining({ reason: QUESTION_OWNER }))
    expect(stop).not.toHaveProperty('widen')
  })

  it('the wait of a widen carries the decision the one rule names for its paths, so it opens for the window', async () => {
    const grounds: WaitGround[] = []
    await ownersStopWith(WIDENS, (ground) => {
      grounds.push(ground)
      return WINDOW_DECISION
    })

    expect(grounds).toEqual([{ kind: 'widen', paths: [CHANGED_OUTSIDE, NOT_CHANGED] }])
    expect(eventsOf(benches.at(-1)!.db, OWNER_WAIT_OPENED)).toEqual([expect.objectContaining({ need: 'decision', card: CARD, decision: WINDOW_DECISION })])
  })

  it('a question that widens nothing asks the rule nothing and opens its wait for the owner', async () => {
    const grounds: WaitGround[] = []
    await ownersStopWith(WIDENS_NOTHING, (ground) => {
      grounds.push(ground)
      return WINDOW_DECISION
    })

    expect(grounds).toEqual([])
    expect(eventsOf(benches.at(-1)!.db, OWNER_WAIT_OPENED)).toEqual([expect.not.objectContaining({ decision: WINDOW_DECISION })])
  })

  it('the scope a question asks to widen leaves out the paths the touches cover and every registered twin', () => {
    const scope = { admission: 1, touches: [TOUCHED], creates: [] }

    const asked = questionRecord(WORDS, { kind: 'outside-touches', paths: [CHANGED_OUTSIDE, TOUCHED, FACTORY, NOT_CHANGED] })
    expect(wideningAsked(asked, scope, () => [])).toEqual([CHANGED_OUTSIDE, NOT_CHANGED])
    expect(wideningAsked(asked, scope, paths => paths.filter(file => file === NOT_CHANGED))).toEqual([NOT_CHANGED])
    expect(wideningAsked({ ...asked, kind: 'agent-question' }, scope, () => [])).toEqual([])
  })
})
