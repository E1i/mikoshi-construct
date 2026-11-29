import type { RequestOutcome, RequestTools } from '../../window/window-requests.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, describe, expect, it } from 'vitest'
import { downgradeAction, ownerAllowed } from '../../../src/commands/intake/admit.js'
import { openWaitsOfCard } from '../../core/card-readings.js'
import { appendEvent } from '../../core/db.js'
import { events } from '../../core/events-query.js'
import { CARD_WAITING, WITNESS_DOWNGRADE } from '../../core/events.js'
import { reduce } from '../../core/reducer.js'
import { runOwnerAnswer } from '../../owner/answer.js'
import { decisionsFileOf } from '../../policy/decisions/decisions.js'
import { BusDecisions } from '../../policy/decisions/index.js'
import { decisionsAdderOfBus, decisionsSettlerOfBus } from '../../policy/decisions/projection.js'
import { downgradeWaitId } from '../../supervisor/card-waits.js'
import { busProjections, DECISION_EVENT_READS } from '../../supervisor/composition.js'
import { requestFromWindow, WindowRequests } from '../../window/window-requests.js'
import { liveBench } from '../bus/merge-bench.js'

interface Room {
  bench: MergeBench
  channel: string
}

const CARD = 2468
const WITNESS = 'the owner allows lowering this witness'
const ADMITTED = [WITNESS]
const rooms: { bench: MergeBench, root: string }[] = []

afterEach(() => {
  for (const { bench, root } of rooms.splice(0)) {
    bench.close()
    rmSync(root, { recursive: true, force: true })
  }
})

function room(): Room {
  const bench = liveBench()
  const root = mkdtempSync(path.join(tmpdir(), 'downgrade-answer-'))
  rooms.push({ bench, root })
  writeFileSync(decisionsFileOf(bench.busPath), '')
  return { bench, channel: path.join(root, 'owner-answers') }
}

function downgradeWait(at: Room): string {
  const actions = [downgradeAction(CARD, WITNESS, ADMITTED)]
  appendEvent(at.bench.db, { ts: at.bench.clock.now().toISOString(), type: CARD_WAITING, actor: 'worker:intake:s1', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_WAITING}:${WITNESS_DOWNGRADE}:${CARD}:sha`, payload: { reason: WITNESS_DOWNGRADE, witnesses: [WITNESS], actions, bodySha: 'sha' }, legacy: false })
  reduce(at.bench.db, 'pending', busProjections())
  const [waiting] = events(at.bench.db, { types: [CARD_WAITING], card: CARD })
  const [open] = openWaitsOfCard(at.bench.db, CARD)
  expect(open?.id).toBe(downgradeWaitId(waiting!.id))
  return open!.id
}

function refuse(): never {
  throw new Error('an answer uses no other tool')
}

function tools(at: Room): RequestTools {
  return { treeOf: refuse, exists: refuse, cutTree: refuse, dryRunOf: refuse, addDecision: decisionsAdderOfBus(at.bench.db, at.bench.busPath, at.bench.clock.now, DECISION_EVENT_READS), settleDecisions: decisionsSettlerOfBus(at.bench.db, at.bench.busPath, at.bench.clock.now, busProjections(), DECISION_EVENT_READS), causeHolds: refuse, closePr: refuse, closeDropped: () => [] }
}

function answer(at: Room, words: string): RequestOutcome {
  expect(runOwnerAnswer([`#${CARD}`, words], at.bench.db, at.channel, at.bench.clock.now(), () => {}, requestFromWindow)).toBe(0)
  reduce(at.bench.db, 'pending', busProjections())
  const [outcome] = new WindowRequests(at.bench.db, at.bench.clock.now, tools(at), at.channel, () => null, process.cwd(), at.bench.gitHub.client).run()
  reduce(at.bench.db, 'pending', busProjections())
  return outcome!
}

function stateOf(at: Room, wait: string): string {
  return (at.bench.db.prepare('SELECT state FROM owner_waits WHERE id = ?').get(wait) as { state: string }).state
}

function allowed(at: Room): boolean {
  return ownerAllowed(new BusDecisions(at.bench.db), CARD, [WITNESS], ADMITTED)
}

function decisionWords(at: Room): string[] {
  return new BusDecisions(at.bench.db).inForce().filter(decision => decision.cards.includes(CARD)).map(decision => decision.words)
}

describe('an owner answer to a witness-downgrade wait', () => {
  it('an owner yes in free words on a downgrade wait lets the same admit through', () => {
    const at = room()
    const wait = downgradeWait(at)
    expect(stateOf(at, wait)).toBe('open')
    expect(allowed(at)).toBe(false)

    const outcome = answer(at, 'да, можно')

    expect(outcome, outcome.detail).toMatchObject({ kind: 'done' })
    expect(stateOf(at, wait)).toBe('closed')
    expect(allowed(at)).toBe(true)
    expect(decisionWords(at)).toEqual([expect.stringContaining('да, можно')])
    expect(decisionWords(at)[0]).toContain(downgradeAction(CARD, WITNESS, ADMITTED))
  })

  it.each(['нет', 'no, keep the witness', 'не разрешаю'])('an owner no (%s) closes the wait and lifts nothing', (words) => {
    const at = room()
    const wait = downgradeWait(at)

    expect(answer(at, words).kind).toBe('done')

    expect(stateOf(at, wait)).toBe('closed')
    expect(allowed(at)).toBe(false)
    expect(decisionWords(at)).toEqual([`${wait}: ${words}`])
  })

  it('an owner answer that already carries the allowance is recorded as said', () => {
    const at = room()
    const wait = downgradeWait(at)
    const said = downgradeAction(CARD, WITNESS, ADMITTED)

    expect(answer(at, said).kind).toBe('done')

    expect(allowed(at)).toBe(true)
    expect(decisionWords(at)).toEqual([`${wait}: ${said}`])
  })
})
