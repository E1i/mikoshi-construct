import type { AnswerRun } from '../../../nodes/answer/answer-worker.js'
import type { NodeOnBothBuses } from './shared.js'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import { NOT_MINE, notMine } from '../../../core/card/card-automaton.js'
import { bodyNotFoldedYet } from '../../../core/card/card-bodies.js'
import { openBus } from '../../../core/db.js'
import { EITHER_JOURNAL, events } from '../../../core/events-query.js'
import { NODE_DETECTED, NODE_EQUIVALENCE } from '../../../core/events/events.js'
import * as leaseModule from '../../../core/lease.js'
import { headOf, all as pullRequests } from '../../../core/pr/pr-readings.js'
import * as queueModule from '../../../core/queue.js'
import { keyOf } from '../../../core/queue.js'
import { cardBodyReadsOf } from '../../../core/repositories/card-body-repository.js'
import { nodeRepositoryOf } from '../../../core/repositories/node-repository.js'
import { Rejection } from '../../../core/stored.js'
import { cardContract } from '../../../intake/card-contract.js'
import { answerNodeOf } from '../../../nodes/answer/answer-root.js'
import { answerSourceOf } from '../../../nodes/answer/answer-source.js'
import { AMEND_NOT_FOLDED, answerLeaseOrderAmong, answerScopeOf, answerStepLine, STALE_ANSWER_HEAD, VERDICT_NOT_RECORDED } from '../../../nodes/answer/answer-worker.js'
import { ANSWER_NODE } from '../../../nodes/node-rows.js'
import { roleStampOf } from '../../../policy/role-contract.js'
import { cardAllowancesIn } from '../../../policy/touch-scope.js'
import { promptsDirOf } from '../../../ports/prompt-store.js'
import { factoryText } from '../../../ports/repository-text.js'
import { windowDecisionOfTheCard } from '../../../supervisor/card-waits.js'
import { ANSWER_BUS, composeBus, nodeSupply } from '../../../supervisor/composition.js'
import { AnswerNode } from '../../nodes/nodes-over-their-bus.js'
import { ANSWER_QUEUE_SOURCE, answerCandidatesOf, AnswerExecutorOnTheFake as AnswerExecutor } from '../answer-detection.js'
import { busSessionPulseOn } from '../bound-supervisor.js'
import * as fakeModule from '../bus-fake.js'
import { BusDecisions } from '../decisions-on.js'
import { cardBusOnTheFake, cardTransitionsOnTheFake, BUS_CONTRACT as FAKE_CONTRACT } from '../merge-bench.js'
import { ACTOR, at, benchesClosedAfterEach, benchOfEveryNode, BODY, CARD, CARDS, HANDED, identityOf, NOW, onPr, onTheFixedTime, scratchHome, seeded, SILENT_MS, storedEvents, task, UNKNOWN_PID } from './shared.js'

const OUTSIDE_RED = 'outside the change: a/b.test.ts > holds — Test timed out in 5000ms.; CI judges'
const GATES = ['', OUTSIDE_RED, `- ${OUTSIDE_RED}\noutside the change: a/c.test.ts > holds — EPERM: operation not permitted; CI judges`, `${OUTSIDE_RED}\nfailed: a/c.test.ts > holds — AssertionError`]
const QUESTIONS_ON_A_RED = ['', 'a/b.test.ts timed out under load', 'b: timeout; may the bus push?', `b is red in the sandbox\nno PR\nverification: run`, 'may the bus push?', 'a/b.test.ts and a/d.test.ts timed out', 'b timed out; does the owner want the flag renamed?', 'b timed out, and does the owner want the flag renamed?', 'may I b a flag?', 'b a timeout test?', 'PR #2540 changes b; which should hold?', 'b: timeout\naction: may I delete it?', 'b timed out and the witnesses are red', `${OUTSIDE_RED}\nmay the bus push the tree anyway?`, 'таймаут под нагрузкой: a/b.test.ts, свидетели зелёные']
const NOT_ONLY_ABOUT_THE_RED: readonly (readonly [string, string])[] = [
  ['check-matrix', 'PR #2540 changes the same function; which of the two should hold?'],
  ['check-matrix', 'no PR yet: does the owner want the flag renamed?'],
  ['check-matrix', 'action: may I delete the released decisions?'],
  ['check-matrix', 'check-matrix timed out, and does the owner want the flag renamed?'],
  ['check-matrix', 'check-matrix timed out. Should the package be published without a changeset?'],
  ['check-matrix', 'check-matrix timed out and W2 fails on its assertion; may the bus push?'],
  ['check-matrix', 'check-matrix timed out; may the bus push?\nPR #2540 changes the same function and the owner has to choose which of the two holds.'],
  ['check-matrix', 'check-matrix timed out; may the bus push?\naction: delete the released decisions before the push'],
  ['check-matrix', 'check-matrix timed out; may the bus push?\ncontract: the /v1 field is removed, the owner has to accept the break'],
  ['check-matrix', 'check-matrix timed out; may the bus push?\nno PR until the owner names the flag.'],
  ['check-matrix', 'check-matrix timed out; may the bus push?\nexpect: the owner renames the flag'],
  ['check-matrix', 'check-matrix timed out; may the bus push?\nresult: half of the migration is written'],
  ['check-matrix', 'check-matrix timed out; may the bus push?\nverification: the owner opens the page'],
  ['gate', 'gate: may the bus push?'],
  ['pre-push', 'may the bus push the tree under a pre-push timeout?'],
  ['add', 'May I add a new runtime dependency?'],
  ['select', 'Which option should the owner select for the flag name?'],
]
const REFUSED_RED = 'outside the change: scripts/tests/ci/check-matrix.test.ts > holds — Error: EPERM: operation not permitted, mkdir; CI judges'
const ONLY_ABOUT_THE_RED = [
  'check-matrix is red on EPERM: operation not permitted, mkdir',
  'check-matrix is red, outside the touches',
  'check-matrix is red, outside the change of this card',
  'check-matrix is red; the witnesses are green',
  'check-matrix is red; all witnesses stay green',
  'check-matrix is red; CI judges',
  'check-matrix timed out at 600 s',
]

export function answerSourceOnTheFake(): typeof ANSWER_QUEUE_SOURCE {
  return ANSWER_QUEUE_SOURCE
}

export function answerNodes(): NodeOnBothBuses {
  return { real: AnswerNode, fake: fakeModule.AnswerNodeOnFakeStore }
}

export function answerCases(): void {
  describe('the answer, launch and board readings of the fake answer as the real ones', () => {
    it('a question with any matter beside the red outside the change is not about the red alone, on the real bus and on the fake', () => {
      const dropped = NOT_ONLY_ABOUT_THE_RED.flatMap(([test, question]) => [CARDS.bus, cardTransitionsOnTheFake().bus].map(bus => ({ question, dropped: bus.timeoutUnderLoadOutside(question, paths => paths, OUTSIDE_RED.replace('a/b.test.ts', `scripts/tests/ci/${test}.test.ts`)) })))
      expect(dropped.filter(each => each.dropped)).toEqual([])
    })

    it('a question that says only what the gate says of its red is about the red alone, on the real bus and on the fake', () => {
      const asked = ONLY_ABOUT_THE_RED.flatMap(question => [CARDS.bus, cardTransitionsOnTheFake().bus].filter(bus => !bus.timeoutUnderLoadOutside(question, paths => paths, REFUSED_RED)).map(() => question))
      expect(asked).toEqual([])
    })

    it('the answer bus reads the stops, releases, answers and bodies of a card', () => {
      const db = seeded()
      const lease = leaseModule.leaseQueued(db, at(2), keyOf(task('answer', CARD, { stop: 1 })), ACTOR)!
      leaseModule.supersedeLease(db, CARDS, at(3), lease)
      const read = (bus: Pick<ReturnType<typeof cardTransitionsOnTheFake>['bus'], 'latestWidenStopOf' | 'latestReleaseOf' | 'latestAnswerOf' | 'supersededAnswerWithinItsLease' | 'answerOnAnOldCardBody' | 'decisionOfKey' | 'timeoutUnderLoadOutside'>): unknown => [
        [CARD, 8, 9].map(card => [bus.latestWidenStopOf(db, card), bus.latestReleaseOf(db, card), bus.latestAnswerOf(db, card)?.task_key, bus.supersededAnswerWithinItsLease(db, card, at(4)), bus.supersededAnswerWithinItsLease(db, card, at(60))]),
        [BODY, BODY.replace('a', 'b'), undefined].map(cardBody => bus.answerOnAnOldCardBody(db, { taskKey: keyOf(onPr('answer', CARD, 40, { cardBody })), cardId: CARD })),
        ['answer:7:-:-:decision-12', 'answer:7:-:-', 5].map(key => bus.decisionOfKey(key)),
        GATES.map(gate => QUESTIONS_ON_A_RED.map(question => [(paths: readonly string[]) => paths, () => []].map(outside => bus.timeoutUnderLoadOutside(question, outside, gate)))),
      ]
      expect(read(cardTransitionsOnTheFake().bus)).toEqual(read(CARDS.bus))
      expect(QUESTIONS_ON_A_RED.map(question => CARDS.bus.timeoutUnderLoadOutside(question, paths => paths, OUTSIDE_RED))).toEqual([true, true, true, true, false, false, false, false, false, false, false, false, false, true, true])
      expect(cardTransitionsOnTheFake().bus.latestWidenStopOf(db, CARD)?.widen).toEqual(['a.ts'])
      db.close()
    })
  })

  describe('the node, review, answerer and report parts of the fake answer as the real ones', () => {
    onTheFixedTime()
    const scratch = scratchHome('bus-fake-parts-')
    const FAKE_ANSWERER = fakeModule.answererBusOnFakeStore(DatabaseSync, Rejection, cardTransitionsOnTheFake().bus)

    it('the queued answer cards are the ones the real bus names', () => {
      const db = openBus(':memory:')
      const tasks = [task('answer', 9, { stop: 1 }), task('answer', 8, { stop: 2 }), task('answer', 9, { stop: 3 }), onPr('merge', CARD, 40)]
      for (const each of tasks)
        queueModule.queueTask(db, NOW, each)
      leaseModule.leaseQueued(db, at(1), keyOf(tasks[1]!), ACTOR)
      const real = ANSWER_BUS.queuedAnswerCards(db)
      expect([...fakeModule.queuedAnswerCardsOnFakeStore(db)].sort()).toEqual([...real].sort())
      expect(real).toEqual([9])
      db.close()
    })

    it('the answerer bus beats the lease, logs the child and words an overload as the real one does', () => {
      const answer = task('answer', CARD, { stop: 1 })
      const beaten = (bus: Pick<typeof FAKE_ANSWERER, 'open' | 'childLog' | 'heartbeats' | 'machineOverloadedLine'>): { beats: string[], children: boolean[], line: string, leases: unknown[], events: unknown[] } => {
        const file = path.join(scratch(), 'bus.db')
        const db = bus.open(file)
        queueModule.queueTask(db, NOW, answer)
        const lease = leaseModule.leaseQueued(db, at(1), keyOf(answer), 'worker:answer:w1')!
        const leases = (): unknown => db.prepare('SELECT lease_gen, lease_until FROM tasks').get()
        const pulse = busSessionPulseOn(bus.heartbeats, file, () => new Date(at(5)), () => ({}))
        const stamp = roleStampOf('answer', factoryText)
        const before = leases()
        const beats = [pulse(lease, 's1', stamp)]
        const after = leases()
        beats.push(pulse(lease, 's1', stamp), pulse({ ...lease, leaseGen: 2 }, 's2', stamp))
        const children = bus.childLog(file, identityOf, HANDED)
        const run = { actor: 'worker:answer:w1', taskKey: lease.taskKey, kind: 'answer', tree: null }
        const logged = [children.started(run, 21), children.started(run, UNKNOWN_PID)]
        const read = { beats, children: logged, line: GATES.map(gate => bus.machineOverloadedLine(CARD, 'a/b.test.ts timed out', gate)).join('\n'), leases: [before, after, leases()], events: storedEvents(db) }
        db.close()
        return read
      }
      const real = beaten(ANSWER_BUS)
      expect(beaten(FAKE_ANSWERER)).toEqual(real)
      expect(real.leases[1]).not.toEqual(real.leases[0])
      expect(real.leases[2]).toEqual(real.leases[1])
      expect(real.children).toEqual([true, false])
    })
  })

  describe('the wiring the tests of root names group 11 build on the fake answers as the roots do', () => {
    onTheFixedTime()
    const scratch = scratchHome('bus-fake-roots-')
    const benches = benchesClosedAfterEach()

    it('the real answer node finds only the candidates of the card or the pull request its scope names', () => {
      class ScopedAnswerNode extends AnswerNode {
        cardsIn(scope: Parameters<AnswerNode['candidates']>[0]): number[] {
          return this.candidates(scope).map(found => found.cardId)
        }
      }
      const bench = benchOfEveryNode(benches)
      const node = new ScopedAnswerNode({ liveSession: () => null, silentMs: SILENT_MS, db: composeBus(bench.db), answerer: async () => {
        throw new Error('the scope is read without an answer')
      }, ownerMerges: () => '', clock: bench.clock.now, session: 'w1', cardText: () => null, mode: 'shadow', env: {} })
      expect(node.cardsIn({})).toEqual(expect.arrayContaining([5, 142]))
      expect(node.cardsIn({ cardId: 5 })).toEqual([5])
      expect(node.cardsIn({ pr: 42 })).toEqual([142])
    })

    it('the answer node a run builds detects as the one the real run builds', async () => {
      vi.spyOn(console, 'log').mockImplementation(() => {})
      const cards = cardTransitionsOnTheFake()
      const fakeNodeOf = fakeModule.answerNodeOfOnFakeStore({
        node: {
          rejection: Rejection,
          supply: fakeModule.nodeSupplyOnFakeStore(cards, pullRequests),
          declared: ANSWER_NODE,
          scopeOf: answerScopeOf,
          candidates: (db, ts) => answerCandidatesOf(db, ts),
          executor: AnswerExecutor,
          cards,
          contract: FAKE_CONTRACT,
          notMine: (db, cardId) => notMine(cardContract(cardBodyReadsOf(db), cardBusOnTheFake(db), cardId), 'answer'),
          headOf,
          bodyNotFoldedYet,
          sourceOf: answerSourceOf,
          leaseOrder: answerLeaseOrderAmong,
          lineOf: answerStepLine,
          reasons: { notMine: NOT_MINE, staleHead: STALE_ANSWER_HEAD, verdictNotRecorded: VERDICT_NOT_RECORDED, amendNotFolded: AMEND_NOT_FOLDED },
        },
        compose: db => db,
        silentMs: SILENT_MS,
        promptsDirOf,
        allowances: db => cardId => cardAllowancesIn(new BusDecisions(db), cardId),
        windowDecision: windowDecisionOfTheCard,
      }, process.env)
      const run = { busPath: path.join(scratch(), 'bus.db'), answerer: {}, ownerMerges: () => '', cardText: () => null, session: 'w1', pause: async () => {}, isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }), liveSession: () => null } as unknown as AnswerRun
      const detected = async (turn: (db: DatabaseSync, pause: () => Promise<void>, signal: AbortSignal) => { state: () => object, ran: Promise<void> }): Promise<unknown> => {
        const bench = benchOfEveryNode(benches)
        const controller = new AbortController()
        const { state, ran } = turn(composeBus(bench.db), async () => controller.abort(), controller.signal)
        await ran
        return { state: state(), events: events(bench.db, { types: [NODE_DETECTED, NODE_EQUIVALENCE], legacy: EITHER_JOURNAL }) }
      }
      const real = await detected((db, pause, signal) => {
        const node = answerNodeOf(run, db, 'shadow', nodeRepositoryOf(db))
        return { state: () => node.getState(), ran: node.run({ pause, signal, supply: nodeSupply() }) }
      })
      expect(await detected((db, pause, signal) => {
        const node = fakeNodeOf(run, db, 'shadow')
        return { state: () => node.getState(), ran: node.run({ pause, signal }) }
      })).toEqual(real)
      expect(real).toMatchObject({ state: { kind: 'answer', mode: 'shadow', actor: 'worker:answer:w1' }, events: expect.arrayContaining([expect.objectContaining({ type: NODE_DETECTED, card_id: 5 })]) as unknown })
    })
  })
}
