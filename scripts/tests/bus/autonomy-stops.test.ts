import type { Question, QuestionKind } from '../../core/ports/question.js'
import type { MergeBench } from './merge-bench.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { RISK_LEVELS } from '../../../src/card/risk.js'
import { CARD_STOPPED, QUESTION_OWNER, SHARD_ISSUED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { OWNER_EVEN_UNDER_THE_DECISION } from '../../policy/decisions/read.js'
import { cardDecisionCommand, deciderOf, DECISIONS_SCOPE, DROPPED_WITNESS, OWNER_DECIDES, OWNERS_OF_A_STOP, OWNERS_UNDER_ANY_SHARD, RATCHET_GROWTH, STOP_KINDS, WINDOW_DECIDES, WITNESS_MOVED } from '../../policy/shards.js'
import { questionRecord } from '../nodes/question-report.js'
import { busOnFakeStore, openBusWaitOnFakeStore, windowRequestBusOnFakeStore } from './bus-fake.js'
import { BUS_CONTRACT, cardBusOnTheFake, LAUNCH_BUS, mergeBench, projectionsOnTheFake } from './merge-bench.js'
import { runRequest, WindowRequests } from './window-requests-on.js'

const openBusWait = openBusWaitOnFakeStore(Rejection)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const { appendEvent, reduce } = busOnFakeStore(DatabaseSync, Rejection)

const CARD = 1743
const KINDS = Object.entries(STOP_KINDS).map(([name, kind]) => [name as QuestionKind, kind] as const)

const rooms: { made: MergeBench, root: string }[] = []

afterEach(() => {
  for (const { made, root } of rooms.splice(0)) {
    made.close()
    rmSync(root, { recursive: true, force: true })
  }
})

function windowChoosesOn(text: string, change: Partial<Question>): { kind: string, detail: string } {
  const made = mergeBench()
  const root = mkdtempSync(path.join(tmpdir(), 'autonomy-stops-'))
  rooms.push({ made, root })
  const ts = made.clock.now().toISOString()
  appendEvent(made.db, { ts, type: SHARD_ISSUED, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: `${SHARD_ISSUED}:ws-1`, payload: { id: 'ws-1', by: 'owner', scope: DECISIONS_SCOPE, until: new Date(made.clock.now().getTime() + 3_600_000).toISOString(), window: 1 }, legacy: false })
  const wait = openBusWait(made.db, cardBusOnTheFake(made.db).closedWaitIds(), ts, 'worker:answer:s1', { need: 'decision', question: questionRecord(text, { card: CARD, ...change }), command: cardDecisionCommand(CARD), card: CARD })
  appendEvent(made.db, { ts, type: CARD_STOPPED, actor: 'worker:answer:s1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${CARD}:first`, payload: { reason: QUESTION_OWNER, detail: text }, legacy: false })
  reduce(made.db, 'pending', projectionsOnTheFake())
  const refuse = (): never => {
    throw new Error('not this request')
  }
  expect(runRequest(WINDOW_REQUEST_BUS, ['owner.wait.close', '--id', wait, '--answer', '1 go on'], made.db, made.clock.now(), 'test', () => {})).toBe(0)
  const [outcome] = new WindowRequests(made.db, made.clock.now, { treeOf: refuse, exists: refuse, cutTree: refuse, dryRunOf: refuse, addDecision: refuse, causeHolds: refuse, closePr: refuse, closeDropped: () => [] }, WINDOW_REQUEST_BUS, path.join(root, 'owner-answers')).run()
  return outcome!
}

describe('autonomy stops under a shard', () => {
  it('every stop kind has one decider under a shard in the contract table', () => {
    for (const [, kind] of KINDS) {
      expect([OWNER_DECIDES, WINDOW_DECIDES]).toContain(deciderOf(kind))
      expect(RISK_LEVELS).toContain(kind.risk)
    }
    expect(Object.values(OWNERS_OF_A_STOP).every(kind => deciderOf(kind) === OWNER_DECIDES)).toBe(true)
    expect(Object.keys(OWNERS_UNDER_ANY_SHARD).every(name => name in OWNERS_OF_A_STOP)).toBe(true)
  })

  it('a witness moved to another card is not held as a downgrade', () => {
    const words = 'may I drop the witness W2 of this card? Its law moved to card #1775.'
    expect(windowChoosesOn(words, { kind: WITNESS_MOVED }).kind).toBe('done')
    expect(windowChoosesOn(words, { kind: DROPPED_WITNESS })).toMatchObject({ kind: 'refused', detail: expect.stringContaining(`the owner decides ${DROPPED_WITNESS}, not the window`) as unknown })
  })

  it('a ratchet growth question stays with the owner under any shard', () => {
    expect(OWNERS_UNDER_ANY_SHARD).toHaveProperty(RATCHET_GROWTH)
    expect(windowChoosesOn('may this card go in?', { kind: RATCHET_GROWTH, rows: ['boundary:node-merge->decisions'] })).toMatchObject({ kind: 'refused', detail: expect.stringContaining(`the owner decides ${RATCHET_GROWTH}, not the window`) as unknown })
  })

  it('only an R1 stop waits for the owner under a shard', () => {
    for (const [name, kind] of KINDS) {
      const r1 = kind.risk === OWNER_EVEN_UNDER_THE_DECISION
      expect(deciderOf(kind)).toBe(r1 ? OWNER_DECIDES : WINDOW_DECIDES)
      const outcome = windowChoosesOn('may the card go on?', { kind: name, ...(name === RATCHET_GROWTH ? { rows: ['gate:bus'] } : {}) })
      expect(outcome.kind, `${name}: ${outcome.detail}`).toBe(r1 ? 'refused' : 'done')
      if (r1)
        expect(outcome.detail).toContain(`the owner decides ${name}, not the window`)
    }
  })

  it('a path of risk R1 in the question makes it the owner\'s, and the same path in its text does not', () => {
    const kept = 'architecture/security-invariants.md'
    expect(windowChoosesOn('may the card go on?', { paths: [kept] })).toMatchObject({ kind: 'refused', detail: expect.stringContaining(`the owner decides on ${kept}, a path of risk R1, not the window`) as unknown })
    expect(windowChoosesOn(`may the card go on beside ${kept}?`, {}).kind).toBe('done')
  })
})
