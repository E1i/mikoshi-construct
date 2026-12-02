import type { GitHub } from '../../ports/github.js'
import type { MergeBench } from './merge-bench.js'
import { afterEach, describe, expect, it } from 'vitest'
import { POLICY_DENIED } from '../../core/events.js'
import { CiRerunner } from '../../nodes/review/pr-rerun.js'
import { sha } from './github-fake.js'
import { eventsOf, mergeBench } from './merge-bench.js'

const PR = 2201
const HEAD = sha('b')
const CI = 11
const PAGES = 12

interface Run {
  id: number
  run_attempt: number
  workflow_id: number
  status: 'queued' | 'in_progress' | 'completed'
  conclusion: 'cancelled' | 'failure' | 'success' | null
}

const CANCELLED_RUN: Run = { id: 46855302037, run_attempt: 1, workflow_id: CI, status: 'completed', conclusion: 'cancelled' }

const benches: MergeBench[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
})

function rerunOn(runs: Run[]): { bench: MergeBench, outcome: ReturnType<CiRerunner['rerun']> } {
  const bench = mergeBench()
  benches.push(bench)
  bench.gitHub.open({ number: PR, head: HEAD })
  bench.tick()
  const gitHub: GitHub = endpoint => endpoint.includes('/actions/runs?head_sha=')
    ? { status: 200, headers: {}, body: { workflow_runs: runs } }
    : bench.gitHub.client(endpoint)
  const outcome = new CiRerunner({ db: bench.db, gitHub, clock: bench.clock.now, pushPolicy: () => 'bus' }, bench.gitHub.post).rerun('attempt-1', PR)
  return { bench, outcome }
}

function deniedRules(bench: MergeBench): unknown[] {
  return eventsOf(bench.db, POLICY_DENIED).filter(payload => payload.command === 'rerun').map(payload => payload.rule)
}

describe('ci.rerun on a run cancelled on the head of the pull request', () => {
  it('re-runs a cancelled run when no run of its workflow on the head is queued or in progress', () => {
    const alone = rerunOn([CANCELLED_RUN])
    expect(alone.outcome.done).toBe(true)
    expect(alone.bench.gitHub.reruns).toEqual([CANCELLED_RUN.id])

    const otherWorkflowGoing = rerunOn([CANCELLED_RUN, { id: 2, run_attempt: 1, workflow_id: PAGES, status: 'in_progress', conclusion: null }])
    expect(otherWorkflowGoing.outcome.done).toBe(true)
    expect(otherWorkflowGoing.bench.gitHub.reruns).toEqual([CANCELLED_RUN.id])

    const beside = rerunOn([CANCELLED_RUN, { id: 3, run_attempt: 1, workflow_id: PAGES, status: 'completed', conclusion: 'failure' }])
    expect(beside.bench.gitHub.reruns).toEqual([CANCELLED_RUN.id, 3])
  })

  it('refuses a cancelled run that a newer run of its workflow on the same head supersedes', () => {
    for (const status of ['queued', 'in_progress'] as const) {
      const superseded = rerunOn([CANCELLED_RUN, { id: CANCELLED_RUN.id + 1, run_attempt: 1, workflow_id: CI, status, conclusion: null }])
      expect(superseded.outcome.done).toBe(false)
      expect(deniedRules(superseded.bench)).toEqual(['no_failed_run'])
      expect(superseded.bench.gitHub.reruns).toEqual([])
    }

    const green = rerunOn([{ ...CANCELLED_RUN, conclusion: 'success' }])
    expect(deniedRules(green.bench)).toEqual(['no_failed_run'])
    expect(green.bench.gitHub.reruns).toEqual([])
  })

  it('refuses a cancelled run already re-run once', () => {
    const again = rerunOn([{ ...CANCELLED_RUN, run_attempt: 2 }])
    expect(deniedRules(again.bench)).toEqual(['already_rerun'])
    expect(again.bench.gitHub.reruns).toEqual([])
  })
})
