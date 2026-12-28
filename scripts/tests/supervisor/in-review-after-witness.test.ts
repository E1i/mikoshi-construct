import type { MergeBench } from '../bus/merge-bench.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parkingFileText } from '../../../src/card/parking.js'
import { textSha } from '../../../src/card/text-sha.js'
import { selectingNodes } from '../../ci/card-automaton.js'
import { WEIGHTS_PATH } from '../../ci/weights-law.js'
import { IN_REVIEW_CARD } from '../../core/card/card-automaton.js'
import { appendEvent } from '../../core/db.js'
import { CARD_ADMITTED, CARD_STARTED, OWNER_WAIT_OPENED, WITNESS_RECORDED } from '../../core/events/events.js'
import { RECOMPUTED_TABLE_DECIDED_BY_THE_WINDOW } from '../../core/ports/bus-contract.js'
import { mergeCandidateRowsWithoutPass } from '../../core/queue.js'
import { mergeRepositoryOf } from '../../core/repositories/merge-repository.js'
import { nodeCandidatesOn } from '../../core/repositories/queue-repository.js'
import { mergeCandidates } from '../../nodes/merge/merge-candidates.js'
import { recomputedTableWaitText } from '../../nodes/merge/merge-executor.js'
import { candidateRules, mergeParts, nodeCandidates } from '../../supervisor/composition.js'
import { routeOf } from '../../supervisor/route-table.js'
import { STARTER_ACTOR } from '../../window/window-prs.js'
import { cardBody, sha } from '../bus/github-fake.js'
import { eventsOf, mergeBench } from '../bus/merge-bench.js'
import { detectMerge } from '../bus/merge-detection.js'

const PR = 2324
const CARD = PR + 100
const HEAD = sha('f')
const PR_BASE = '1'.repeat(40)
const LOW_RISK = ['docs/cli.md', 'scripts/cli/board-warnings.ts']
const WITNESS = { id: 'W1', run: 'pnpm exec vitest run scripts/tests/cli/board-warnings.test.ts', test: null, head: 'pass', base: 'fail', proves: 'the warning reads' }

const benches: MergeBench[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const made of benches.splice(0))
    made.close()
})

type Decision = 'auto' | 'owner'

function cheapCardAfterItsWitness(decision: Decision, mergeable: string, files: readonly string[] = LOW_RISK, unpatched: readonly string[] = []): MergeBench {
  const made = mergeBench()
  benches.push(made)
  const ts = made.clock.now().toISOString()
  const text = parkingFileText({ card: `#${CARD} a-card [implement/construct/M/cheap/${decision}] · depends — · blocks —`, branch: `feat/card-${CARD}`, touches: [...files], continue: 'stop', who: 'shift', body: `Warn on the board.\n\nwitnesses: ${JSON.stringify([WITNESS])}` })
  const bodySha = textSha(text).slice(0, 12)
  appendEvent(made.db, { ts, type: CARD_ADMITTED, actor: 'worker:intake:fixture', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD}`, payload: { card: `#${CARD}`, lane: 'lane-1', decision, contour: 'cheap', depends: [], text, textSha: textSha(text), bodySha }, legacy: false })
  appendEvent(made.db, { ts, type: CARD_STARTED, actor: `${STARTER_ACTOR}window-session`, cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${CARD}`, payload: { path: 'cheap', worktree: `/trees/${CARD}`, branch: `feat/card-${CARD}` }, legacy: false })
  made.tick()
  made.gitHub.open({ number: PR, head: HEAD, baseSha: PR_BASE, mergeable_state: 'clean', required: 'success', files: [...files], unpatched: [...unpatched], body: cardBody(PR, decision) })
  made.tick()
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: WITNESS_RECORDED, actor: 'worker:witness:fixture', cardId: CARD, pr: PR, head: HEAD, dedupeKey: `${WITNESS_RECORDED}:${CARD}:${HEAD}`, payload: { head: HEAD, base: PR_BASE, cardBody: bodySha, verdict: 'green', detail: `every card witness red on the base ${PR_BASE} and green on ${HEAD}` }, legacy: false })
  made.gitHub.open({ ...made.gitHub.pulls.get(PR)!, mergeable_state: mergeable })
  made.tick()
  made.tick()
  return made
}

function stateOf(made: MergeBench): string | null {
  return (made.db.prepare('SELECT state FROM cards WHERE card_id = ?').get(CARD) as { state: string } | undefined)?.state ?? null
}

function mergedPrs(made: MergeBench): (number | undefined)[] {
  return mergeCandidates(mergeRepositoryOf(made.db, mergeParts()), made.clock.now().toISOString()).filter(task => task.cardId === CARD).map(task => task.pr)
}

describe('a cheap card in_review after its witness on a green head has exactly one next mover', () => {
  it('an auto cheap card in_review after its witness on a green clean head is a merge candidate', () => {
    const made = cheapCardAfterItsWitness('auto', 'behind')

    expect(stateOf(made)).toBe(IN_REVIEW_CARD)
    expect(routeOf(IN_REVIEW_CARD, 'fast-lane-witness-green', 'auto')).toBe('merge')
    expect(mergedPrs(made)).toEqual([PR])
    expect(selectingNodes(nodeCandidatesOn(made.db, nodeCandidates()), made.clock.now().toISOString(), CARD)).toContain('merge')
    detectMerge(made)
    const lease = made.lease()!
    expect(lease.cardId).toBe(CARD)
    expect(made.merge(lease)).toMatchObject({ kind: 'merged' })
  })

  it('an owner cheap card in_review after its witness on a green head opens an owner merge wait', () => {
    const made = cheapCardAfterItsWitness('owner', 'behind')

    expect(stateOf(made)).toBe(IN_REVIEW_CARD)
    expect(routeOf(IN_REVIEW_CARD, 'fast-lane-witness-green', 'owner')).toBe('owner')
    expect(mergedPrs(made)).toEqual([PR])
    detectMerge(made)
    const lease = made.lease()!
    expect(made.merge(lease)).toMatchObject({ kind: 'denied', denial: { kind: 'authority' } })
    expect(made.gitHub.puts).toEqual([])
    expect(eventsOf(made.db, OWNER_WAIT_OPENED).filter(wait => wait.card === CARD && wait.need === 'merge')).toEqual([expect.objectContaining({ pr: PR, lift: { on: ['pr-merged'] } })])
  })

  it.each([
    [WEIGHTS_PATH, { decision: RECOMPUTED_TABLE_DECIDED_BY_THE_WINDOW, text: recomputedTableWaitText(PR, WEIGHTS_PATH, RECOMPUTED_TABLE_DECIDED_BY_THE_WINDOW), lift: { on: ['new-head', 'pr-merged'] } }],
    [LOW_RISK[1]!, { lift: { on: ['pr-merged'] } }],
  ])('a merge held on %s, which GitHub gives no patch for, opens its wait for the window only when the file is the table the bus recomputes', (unpatched, wait) => {
    const made = cheapCardAfterItsWitness('auto', 'clean', [...LOW_RISK, WEIGHTS_PATH], [unpatched])
    detectMerge(made)

    expect(made.merge(made.lease()!)).toMatchObject({ kind: 'denied', denial: { kind: 'authority', rule: 'unsandboxed_command' } })
    expect(made.gitHub.puts).toEqual([])
    const waits = eventsOf(made.db, OWNER_WAIT_OPENED).filter(opened => opened.card === CARD && opened.need === 'merge')
    expect(waits).toEqual([expect.objectContaining({ pr: PR, ...wait })])
    expect(waits.map(opened => opened.decision ?? null)).toEqual(['decision' in wait ? wait.decision : null])
  })

  it.each(['clean', 'blocked', 'behind'])('a fast-lane pull request %s on a green head is a candidate with no review pass', (mergeable) => {
    const made = cheapCardAfterItsWitness('auto', mergeable)
    const rows = mergeCandidateRowsWithoutPass(made.db, candidateRules().prs(made.db), [])

    expect(rows.map(row => row.pr)).toEqual([PR])
  })

  it('a dirty pull request is no merge candidate: its next node is the update', () => {
    const made = cheapCardAfterItsWitness('auto', 'dirty')

    expect(mergedPrs(made)).toEqual([])
    expect(routeOf(IN_REVIEW_CARD, 'pr-dirty')).toBe('update')
  })
})
