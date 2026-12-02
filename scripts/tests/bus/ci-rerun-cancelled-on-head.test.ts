import type { WorkflowRun } from '../../nodes/review/ci-rerun-runs.js'
import { describe, expect, it } from 'vitest'
import { runsToRerun } from '../../nodes/review/ci-rerun-runs.js'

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
