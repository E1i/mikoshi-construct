const FIRST_ATTEMPT = 1
const FAILED = 'failure'
const CANCELLED = 'cancelled'
const COMPLETED = 'completed'

export interface WorkflowRun {
  id?: unknown
  conclusion?: unknown
  run_attempt?: unknown
  status?: unknown
  workflow_id?: unknown
}

export type RunsToRerun
  = | { kind: 'none' }
    | { kind: 'again', run: WorkflowRun }
    | { kind: 'ready', ids: number[] }

function rerunnable(run: WorkflowRun, onHead: readonly WorkflowRun[]): boolean {
  if (run.conclusion === FAILED)
    return true
  return run.conclusion === CANCELLED && !onHead.some(other => other.workflow_id === run.workflow_id && other.status !== COMPLETED)
}

export function runsToRerun(onHead: readonly WorkflowRun[]): RunsToRerun {
  const runs = onHead.filter(run => rerunnable(run, onHead))
  if (runs.length === 0)
    return { kind: 'none' }
  const again = runs.find(run => Number(run.run_attempt ?? FIRST_ATTEMPT) > FIRST_ATTEMPT)
  if (again !== undefined)
    return { kind: 'again', run: again }
  return { kind: 'ready', ids: runs.map(run => Number(run.id)) }
}
