import type { WorkflowJob, WorkflowRun } from '../../nodes/review/ci-rerun-runs.js'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { HUNG_JOB_MINUTES, hungRunsToRerun, OWN_LIMIT_MINUTES, runsToRerun } from '../../nodes/review/ci-rerun-runs.js'

const CI = 11
const PAGES = 12

const CANCELLED_RUN: WorkflowRun = { id: 46855302037, run_attempt: 1, workflow_id: CI, status: 'completed', conclusion: 'cancelled' }

function going(id: number, workflow: number, status: 'queued' | 'in_progress'): WorkflowRun {
  return { id, run_attempt: 1, workflow_id: workflow, status, conclusion: null }
}

describe('ci.rerun on a run cancelled on the head of the pull request', () => {
  it('re-runs a cancelled run when no run of its workflow on the head is queued or in progress', () => {
    expect(runsToRerun([CANCELLED_RUN])).toEqual({ kind: 'ready', ids: [CANCELLED_RUN.id] })
    expect(runsToRerun([CANCELLED_RUN, going(2, PAGES, 'in_progress')])).toEqual({ kind: 'ready', ids: [CANCELLED_RUN.id] })
    expect(runsToRerun([CANCELLED_RUN, { id: 3, run_attempt: 1, workflow_id: PAGES, status: 'completed', conclusion: 'failure' }])).toEqual({ kind: 'ready', ids: [CANCELLED_RUN.id, 3] })
  })

  it('refuses a cancelled run that a newer run of its workflow on the same head supersedes', () => {
    for (const status of ['queued', 'in_progress'] as const)
      expect(runsToRerun([CANCELLED_RUN, going(Number(CANCELLED_RUN.id) + 1, CI, status)])).toEqual({ kind: 'none' })
    expect(runsToRerun([{ ...CANCELLED_RUN, conclusion: 'success' }])).toEqual({ kind: 'none' })
    expect(runsToRerun([])).toEqual({ kind: 'none' })
  })

  it('keeps re-running a failed run and refuses a run already re-run once', () => {
    const failed: WorkflowRun = { id: 7, run_attempt: 1, workflow_id: CI, status: 'completed', conclusion: 'failure' }
    expect(runsToRerun([failed, going(8, CI, 'in_progress')])).toEqual({ kind: 'ready', ids: [7] })
    const again = { ...CANCELLED_RUN, run_attempt: 2 }
    expect(runsToRerun([again])).toEqual({ kind: 'again', run: again })
    expect(runsToRerun([{ ...failed, run_attempt: undefined }])).toEqual({ kind: 'ready', ids: [7] })
  })
})

describe('a job that hangs on the head of the pull request', () => {
  const NOW = Date.parse('2026-12-26T12:00:00.000Z')
  const minutesAgo = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString()
  const run: WorkflowRun = { id: 9, run_attempt: 1, workflow_id: CI, status: 'completed', conclusion: 'success' }
  const chosenWith = (job: WorkflowJob, of: WorkflowRun = run): ReturnType<typeof hungRunsToRerun> => hungRunsToRerun([of], () => [job], NOW)

  it('hangs past 30 minutes in progress or queued, and not at 30 minutes or once completed', () => {
    const hung = { kind: 'ready', hung: [{ run, jobs: ['Secret scan'] }] }
    expect(chosenWith({ name: 'Secret scan', status: 'in_progress', started_at: minutesAgo(HUNG_JOB_MINUTES + 1) })).toEqual(hung)
    expect(chosenWith({ name: 'Secret scan', status: 'queued', created_at: minutesAgo(HUNG_JOB_MINUTES + 1), started_at: null })).toEqual(hung)
    expect(chosenWith({ name: 'Secret scan', status: 'in_progress', created_at: minutesAgo(90), started_at: minutesAgo(HUNG_JOB_MINUTES) })).toEqual({ kind: 'none' })
    expect(chosenWith({ name: 'Secret scan', status: 'completed', started_at: minutesAgo(90) })).toEqual({ kind: 'none' })
  })

  it('leaves the job mutations its own limit, the one the CI workflow declares', () => {
    const declared = /^ {2}mutations:\n(?: {4}.*\n)*? {4}timeout-minutes: (\d+)$/m.exec(readFileSync('.github/workflows/ci.yml', 'utf8'))?.[1]
    expect(OWN_LIMIT_MINUTES).toEqual({ mutations: Number(declared) })
    expect(chosenWith({ name: 'mutations', status: 'in_progress', started_at: minutesAgo(OWN_LIMIT_MINUTES.mutations!) })).toEqual({ kind: 'none' })
    expect(chosenWith({ name: 'mutations', status: 'in_progress', started_at: minutesAgo(OWN_LIMIT_MINUTES.mutations! + 1) })).toMatchObject({ kind: 'ready' })
  })

  it('refuses a hung run already re-run once and reads no job of a cancelled run', () => {
    const job: WorkflowJob = { name: 'Secret scan', status: 'in_progress', started_at: minutesAgo(90) }
    const again = { ...run, run_attempt: 2 }
    expect(chosenWith(job, again)).toEqual({ kind: 'again', run: again })
    expect(chosenWith(job, CANCELLED_RUN)).toEqual({ kind: 'none' })
  })
})
