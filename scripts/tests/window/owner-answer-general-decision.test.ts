import type { RequestOutcome, RequestTools } from '../../window/window-requests.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, describe, expect, it } from 'vitest'
import { openOwnerWait } from '../../core/db.js'
import { reduce } from '../../core/reducer.js'
import { runOwnerAnswer } from '../../owner/answer.js'
import { decisionsFileOf } from '../../policy/decisions/decisions.js'
import { decisionsAdderOfBus, decisionsSettlerOfBus } from '../../policy/decisions/projection.js'
import { decisionsInForceAt } from '../../policy/shards.js'
import { busProjections, DECISION_EVENT_READS } from '../../supervisor/composition.js'
import { requestFromWindow, WindowRequests } from '../../window/window-requests.js'
import { liveBench } from '../bus/merge-bench.js'

interface Room {
  bench: MergeBench
  channel: string
}

const WINDOW_REQUEST_ID = 17029654
const BOUND_CARD = 2768
const rooms: { bench: MergeBench, root: string }[] = []

afterEach(() => {
  for (const { bench, root } of rooms.splice(0)) {
    bench.close()
    rmSync(root, { recursive: true, force: true })
  }
})

function room(): Room {
  const bench = liveBench()
  const root = mkdtempSync(path.join(tmpdir(), 'owner-answer-general-'))
  rooms.push({ bench, root })
  writeFileSync(decisionsFileOf(bench.busPath), '')
  return { bench, channel: path.join(root, 'owner-answers') }
}

function cardlessWait(at: Room, need: 'decision' | 'command'): string {
  const asked = need === 'command' ? { command: 'rm .construct/bus.lock' } : { request: WINDOW_REQUEST_ID }
  const wait = openOwnerWait(at.bench.db, at.bench.clock.now().toISOString(), 'policy', { need, text: 'the bus asks the owner a question bound to no card', ...asked, lift: { on: ['owner-answer'] } })
  reduce(at.bench.db, 'pending', busProjections())
  expect(at.bench.db.prepare('SELECT state FROM owner_waits WHERE id = ?').get(wait)).toEqual({ state: 'open' })
  return wait
}

function refuse(): never {
  throw new Error('an answer uses no other tool')
}

function tools(at: Room): RequestTools {
  return { treeOf: refuse, exists: refuse, cutTree: refuse, dryRunOf: refuse, addDecision: decisionsAdderOfBus(at.bench.db, at.bench.busPath, at.bench.clock.now, DECISION_EVENT_READS), settleDecisions: decisionsSettlerOfBus(at.bench.db, at.bench.busPath, at.bench.clock.now, busProjections(), DECISION_EVENT_READS), causeHolds: refuse, closePr: refuse, closeDropped: () => [] }
}

function answer(at: Room, wait: string, words: string): RequestOutcome {
  expect(runOwnerAnswer([wait, words], at.bench.db, at.channel, at.bench.clock.now(), () => {}, requestFromWindow)).toBe(0)
  reduce(at.bench.db, 'pending', busProjections())
  const [outcome] = new WindowRequests(at.bench.db, at.bench.clock.now, tools(at), at.channel, () => null, process.cwd(), at.bench.gitHub.client).run()
  reduce(at.bench.db, 'pending', busProjections())
  return outcome!
}

function generalDecisions(at: Room): { cards: readonly number[], text: string }[] {
  return decisionsInForceAt(at.bench.db, at.bench.clock.now()).map(({ cards, text }) => ({ cards, text }))
}

describe('an owner answer closing a wait bound to no card writes a general decision', () => {
  it.each(['decision', 'command'] as const)('an owner answer closing a %s wait with no card writes the owner words as a general decision in force', (need) => {
    const at = room()
    const wait = cardlessWait(at, need)

    const outcome = answer(at, wait, 'keep the lock and restart the bus')

    expect(outcome.kind, outcome.detail).toBe('done')
    expect(outcome.detail).toContain(`closed ${wait}: keep the lock and restart the bus; written as a general decision`)
    expect(outcome.detail).not.toContain('bound to no card')
    expect(generalDecisions(at)).toEqual([{ cards: [], text: expect.stringContaining('keep the lock and restart the bus') }])
  })

  it('a second owner answer with the same words on another cardless wait writes no duplicate decision', () => {
    const at = room()
    const first = cardlessWait(at, 'decision')
    expect(answer(at, first, 'keep the lock and restart the bus').kind).toBe('done')
    const second = cardlessWait(at, 'decision')

    const outcome = answer(at, second, 'keep the lock and restart the bus')

    expect(outcome.kind, outcome.detail).toBe('done')
    expect(outcome.detail).toMatch(new RegExp(`closed ${second}: .*a general decision with these words is in force already as D-\\d+`))
    expect(generalDecisions(at)).toHaveLength(1)
  })

  it('a decision with the same words bound to a card does not stand in for the general decision', () => {
    const at = room()
    const added = tools(at).addDecision(['--card', `#${BOUND_CARD}`, '[owner] keep the lock and restart the bus'])
    expect(added.code, added.lines.join('\n')).toBe(0)

    const outcome = answer(at, cardlessWait(at, 'decision'), 'keep the lock and restart the bus')

    expect(outcome.kind, outcome.detail).toBe('done')
    expect(generalDecisions(at).map(decision => decision.cards)).toEqual([[BOUND_CARD], []])
  })

  it('an owner answer with other words on another cardless wait writes a second general decision', () => {
    const at = room()
    expect(answer(at, cardlessWait(at, 'decision'), 'keep the lock').kind).toBe('done')

    expect(answer(at, cardlessWait(at, 'decision'), 'drop the lock').kind).toBe('done')

    expect(generalDecisions(at).map(decision => decision.cards)).toEqual([[], []])
  })
})
