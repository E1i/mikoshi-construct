const FIRST_ATTEMPT = 1
const FAILED = 'failure'
const CANCELLED = 'cancelled'
const COMPLETED = 'completed'
const MINUTE_MS = 60_000

export const HUNG_JOB_MINUTES = 30
export const OWN_LIMIT_MINUTES: Readonly<Record<string, number>> = { mutations: 35 }

export interface WorkflowRun {
  id?: unknown
  conclusion?: unknown
  run_attempt?: unknown
  status?: unknown
  workflow_id?: unknown
}

export interface WorkflowJob {
  name?: unknown
  status?: unknown
  created_at?: unknown
  started_at?: unknown
}

export interface HungRun {
  run: WorkflowRun
  jobs: string[]
}

export type RunsToRerun
  = | { kind: 'none' }
    | { kind: 'again', run: WorkflowRun }
    | { kind: 'ready', ids: number[] }

export type HungRunsToRerun
  = | { kind: 'none' }
    | { kind: 'again', run: WorkflowRun }
    | { kind: 'ready', hung: HungRun[] }

function rerunnable(run: WorkflowRun, onHead: readonly WorkflowRun[]): boolean {
  if (run.conclusion === FAILED)
    return true
  return run.conclusion === CANCELLED && !onHead.some(other => other.workflow_id === run.workflow_id && other.status !== COMPLETED)
}

function rerunBefore(run: WorkflowRun): boolean {
  return Number(run.run_attempt ?? FIRST_ATTEMPT) > FIRST_ATTEMPT
}

export function runsToRerun(onHead: readonly WorkflowRun[]): RunsToRerun {
  const runs = onHead.filter(run => rerunnable(run, onHead))
  if (runs.length === 0)
    return { kind: 'none' }
  const again = runs.find(rerunBefore)
  if (again !== undefined)
    return { kind: 'again', run: again }
  return { kind: 'ready', ids: runs.map(run => Number(run.id)) }
}

function hangs(job: WorkflowJob, now: number): boolean {
  const since = Date.parse(String(job.started_at ?? job.created_at))
  const limit = OWN_LIMIT_MINUTES[String(job.name)] ?? HUNG_JOB_MINUTES
  return job.status !== COMPLETED && now - since > limit * MINUTE_MS
}

export function hungRunsToRerun(onHead: readonly WorkflowRun[], jobsOf: (run: WorkflowRun) => readonly WorkflowJob[], now: number): HungRunsToRerun {
  const hung = onHead.filter(run => run.conclusion !== CANCELLED).flatMap((run) => {
    const jobs = jobsOf(run).filter(job => hangs(job, now)).map(job => String(job.name))
    return jobs.length === 0 ? [] : [{ run, jobs }]
  })
  if (hung.length === 0)
    return { kind: 'none' }
  const again = hung.find(({ run }) => rerunBefore(run))
  return again === undefined ? { kind: 'ready', hung } : { kind: 'again', run: again.run }
}
