import type { ArtifactRequest, CheckRun, CommitCi, FailedJobLog, PrDetails, PullRequestView, RollupCheck, RunIdentity } from '../../src/ci-state.js'
import type { GhFailureCause, GhPort, GhRead, PullRequest } from './gh.js'
import type { Meter } from './meter.js'
import { stripVTControlCharacters } from 'node:util'
import { artifactDownloadArgs, artifactsOfRunArgs, ciOfRollup, commitCi, commitCiOfRuns, detailsOfPullRequestView, failedJobLog, hasApprovedRun, jobsOfRunArgs, pullRequestViewArgs, REQUIRED_CHECK, runCancelArgs, runsOnHeadEndpoint, shortHead, successfulRunsOnMainArgs, unreadPullRequest } from '../../src/ci-state.js'
import { GH_QUERY_FAILED, PROCESS_GH_PORT, readGhJson } from './gh.js'
import { GitHubFailed, RateLimited } from './meter.js'

export { cancelRunEndpoint, CI_LOG_CEILING, ciFieldsOfObservation, ciLogForPrompt, ciOf, ciWord, failedJobLinkIn, jobsOfRunEndpoint, rerunFailedJobsEndpoint, rerunRunEndpoint, runsOnHeadEndpoint } from '../../src/ci-state.js'
export type { CiObservation, CiReading, FailedJobLog, RollupCheck, RollupState, RunIdentity } from '../../src/ci-state.js'

export interface AnnotatedCheck {
  conclusion?: string | null
  output?: { annotations_count?: number, annotations_url?: string } | null
}

const API_PATH_OF_URL = /^https:\/\/[^/]+\/(?:api\/v3\/)?(repos\/[^?#]+)$/

export function annotationTitles(meter: Meter, check: AnnotatedCheck | undefined): string[] {
  const url = check?.output?.annotations_url
  const path = url === undefined ? undefined : API_PATH_OF_URL.exec(url)?.[1]
  if (check?.conclusion !== 'failure' || (check.output?.annotations_count ?? 0) === 0 || path === undefined)
    return []
  const annotations = meter.get(path)
  return (Array.isArray(annotations) ? annotations as { title?: unknown }[] : []).flatMap(annotation => typeof annotation.title === 'string' ? [annotation.title] : [])
}

export interface FailedCheck {
  id?: number
  name?: string
  conclusion?: string | null
}

export interface FailedTests {
  names: string[]
  complete: boolean
}

const NO_FAILED_TESTS: FailedTests = { names: [], complete: false }
const LOG_STAMP = /^\uFEFF?(?:\d{4}-\d{2}-\d{2}T[\d:.]+Z ?)?/
const FAILED_TEST_LINE = /^\s*FAIL {2}(?:\|[^|]+\| )?(\S+\.(?:test|spec)\.[cm]?[jt]sx?(?: > .+)?)$/
const FILE_OF_A_FAILED_SUITE = / \[ \S+ \]$/
const FAILED_FILES_COUNT = /^\s*Test Files {2}(\d+) failed/
const FAILED_TESTS_COUNT = /^\s*Tests {2}(\d+) failed/
const UNHANDLED_ERRORS = /^\s*Errors {2}\d+ error/
const NAME_SEPARATOR = ' > '

export function jobLogEndpoint(jobId: number): string {
  return `repos/{owner}/{repo}/actions/jobs/${jobId}/logs`
}

function lastCount(lines: readonly string[], count: RegExp): number {
  return Number(lines.flatMap(line => count.exec(line)?.[1] ?? []).at(-1) ?? 0)
}

export function failedTestsInLog(log: string): FailedTests {
  const lines = stripVTControlCharacters(log).split('\n').map(line => line.replace(LOG_STAMP, '').trimEnd())
  const names = [...new Set(lines.flatMap(line => FAILED_TEST_LINE.exec(line.replace(FILE_OF_A_FAILED_SUITE, ''))?.[1] ?? []))].sort()
  const files = new Set(names.map(name => name.split(NAME_SEPARATOR, 1)[0]))
  const tests = names.filter(name => name.includes(NAME_SEPARATOR))
  const failedFiles = lastCount(lines, FAILED_FILES_COUNT)
  const everyFailureIsNamed = failedFiles > 0 && files.size >= failedFiles && tests.length >= lastCount(lines, FAILED_TESTS_COUNT)
  return { names, complete: everyFailureIsNamed && !lines.some(line => UNHANDLED_ERRORS.test(line)) }
}

const FIRST_SERVER_ERROR = 500

function gitHubRefuses(error: unknown): boolean {
  return error instanceof RateLimited || (error instanceof GitHubFailed && error.status < FIRST_SERVER_ERROR)
}

function failedTestsOfJob(meter: Meter, job: FailedCheck): FailedTests | null {
  if (job.conclusion !== 'failure' || job.id === undefined)
    return NO_FAILED_TESTS
  try {
    const log = meter.get(jobLogEndpoint(job.id))
    return typeof log === 'string' ? failedTestsInLog(log) : null
  }
  catch (error) {
    if (error instanceof RateLimited && error.announced)
      throw error
    return gitHubRefuses(error) ? NO_FAILED_TESTS : null
  }
}

export function failedTestsOf(meter: Meter, jobs: readonly FailedCheck[]): FailedTests | null {
  const read = jobs.flatMap(job => failedTestsOfJob(meter, job) ?? [])
  if (read.length < jobs.length)
    return null
  return { names: [...new Set(read.flatMap(job => job.names))].sort(), complete: read.length > 0 && read.every(job => job.complete) }
}

export interface RunOnMain {
  databaseId: number
  headSha: string
}

export interface RunStep {
  name: string
  conclusion?: string | null
  startedAt: string
  completedAt: string
}

export interface RunJob {
  name: string
  conclusion: string
  startedAt: string
  completedAt: string
  steps?: RunStep[]
}

export type CiRead<T> = GhRead<T>

export const RELEASE_WORKFLOW = 'Release'
export const CI_WORKFLOW = 'CI'
export const MUTATIONS_WORKFLOW = 'Mutations'
export const COMPLETED_RUN = 'completed'
export const RUN_NOT_ENDED = 'ci_run_not_ended'

export interface ReleaseRun {
  databaseId: number
  status: string
  conclusion: string | null
}

export type PullRequestWorkflow = typeof CI_WORKFLOW | typeof MUTATIONS_WORKFLOW

export interface PullRequestRuns {
  pullRequestRunOn: (head: string, workflow: PullRequestWorkflow) => CiRead<ReleaseRun | null>
  jobsOfRun: (runId: number) => CiRead<{ jobs: RunJob[] }>
}

export interface ReleaseRuns {
  releaseRunOn: (sha: string) => CiRead<ReleaseRun | null>
  jobsOfRun: (runId: number) => CiRead<{ jobs: RunJob[] }>
}

export interface StoredArtifact {
  id: number
  run: number
  head: string
  createdAt: string
  fromMain: boolean
}

export interface ClosedPull {
  number: number
  head: string
  merge: string | null
  updatedAt: string
}

export type PullOrder = 'created' | 'updated'

export interface MergedMutations {
  artifactsStored: (name: string) => CiRead<StoredArtifact[]>
  closedPulls: (order: PullOrder, isLast: (pull: ClosedPull) => boolean) => CiRead<ClosedPull[]>
  downloadArtifact: (runId: string | number, artifact: ArtifactRequest) => CiAct
}

interface ArtifactAnswer {
  id: number
  expired: boolean
  created_at: string
  workflow_run: { id: number, head_sha: string, head_branch: string | null, repository_id: number, head_repository_id: number } | null
}

interface PullAnswer {
  number: number
  updated_at: string
  merged_at: string | null
  merge_commit_sha: string | null
  head: { sha: string }
}

const MAIN_BRANCH = 'main'
const API_PAGE = 100

function storedArtifact({ id, expired, created_at: createdAt, workflow_run: run }: ArtifactAnswer, branch: string): StoredArtifact[] {
  return expired || run === null ? [] : [{ id, run: run.id, head: run.head_sha, createdAt, fromMain: run.head_branch === branch && run.head_repository_id === run.repository_id }]
}

function closedPull({ number, updated_at: updatedAt, merged_at: mergedAt, merge_commit_sha: merge, head }: PullAnswer): ClosedPull {
  return { number, head: head.sha, merge: mergedAt === null ? null : merge, updatedAt }
}

interface WorkflowRunOfHead {
  id: number
  name?: string
  event?: string
  status?: string
  conclusion?: string | null
}

const PUSH_EVENT = 'push'
const PULL_REQUEST_EVENT = 'pull_request'
const GH_API = 'api'

function runOf(runs: readonly WorkflowRunOfHead[], workflow: string, event: string): ReleaseRun | null {
  const run = runs.find(each => each.name === workflow && each.event === event)
  return run === undefined ? null : { databaseId: run.id, status: run.status ?? '', conclusion: run.conclusion ?? null }
}

export function releaseRunOf(runs: readonly WorkflowRunOfHead[]): ReleaseRun | null {
  return runOf(runs, RELEASE_WORKFLOW, PUSH_EVENT)
}

export type CiAct = { done: true } | { done: false, reason: string, cause?: GhFailureCause }

export interface CiOfCommits {
  onCommit: (sha: string, requiredCheck?: string) => CommitCi
  approvedRunOn: (head: string | undefined) => boolean
}

export interface CiRuns {
  pullRequest: (pr: PullRequest, repository: string) => PrDetails
  failureLogOn: (head: string, tree: string) => FailedJobLog | null
  successfulRunsOnMain: (limit: number) => CiRead<RunOnMain[]>
  jobsOfRun: (runId: number) => CiRead<{ jobs: RunJob[] }>
  artifactsNamed: (run: RunIdentity, name: string) => CiRead<number>
  downloadArtifact: (runId: string | number, artifact: ArtifactRequest) => CiAct
  cancel: (run: RunIdentity) => boolean
}

export class GitHubCommitCi implements CiOfCommits {
  constructor(private readonly meter: Meter) {}

  onCommit(sha: string, requiredCheck = REQUIRED_CHECK): CommitCi {
    return commitCi(this.meter, sha, requiredCheck)
  }

  approvedRunOn(head: string | undefined): boolean {
    return hasApprovedRun(this.meter, head)
  }
}

export class GhCiRuns implements CiRuns, ReleaseRuns, PullRequestRuns, MergedMutations {
  constructor(private readonly gh: GhPort = PROCESS_GH_PORT, private readonly branch = MAIN_BRANCH) {}

  private read<T>(args: string[]): CiRead<T> {
    return readGhJson<T>(call => this.gh.call(call), args)
  }

  defaultBranch(): CiRead<string> {
    const repository = this.read<{ default_branch: string }>([GH_API, 'repos/{owner}/{repo}'])
    return repository.kind === 'failed' ? repository : { kind: 'read', value: repository.value.default_branch }
  }

  private readPages<Answer, Item>(endpoint: string, itemsOf: (answer: Answer) => Item[], isLast: (item: Item) => boolean): CiRead<Item[]> {
    const items: Item[] = []
    for (let page = 1; ; page += 1) {
      const answer = this.read<Answer>([GH_API, `${endpoint}&per_page=${API_PAGE}&page=${page}`])
      if (answer.kind === 'failed')
        return answer
      const found = itemsOf(answer.value)
      items.push(...found)
      if (found.length < API_PAGE || isLast(found.at(-1)!))
        return { kind: 'read', value: items }
    }
  }

  artifactsStored(name: string): CiRead<StoredArtifact[]> {
    const read = this.readPages<{ artifacts: ArtifactAnswer[] }, ArtifactAnswer>(`repos/{owner}/{repo}/actions/artifacts?name=${name}`, answer => answer.artifacts, () => false)
    return read.kind === 'failed' ? read : { kind: 'read', value: read.value.flatMap(artifact => storedArtifact(artifact, this.branch)).sort((a, b) => b.id - a.id) }
  }

  closedPulls(order: PullOrder, isLast: (pull: ClosedPull) => boolean): CiRead<ClosedPull[]> {
    return this.readPages<PullAnswer[], ClosedPull>(`repos/{owner}/{repo}/pulls?state=closed&base=${encodeURIComponent(this.branch)}&sort=${order}&direction=desc`, answer => answer.map(closedPull), isLast)
  }

  pullRequest(pr: PullRequest, repository: string): PrDetails {
    const view = this.read<PullRequestView>(pullRequestViewArgs(pr.number, repository))
    if (view.kind === 'failed')
      return unreadPullRequest(view.cause === 'timeout' ? view.reason : GH_QUERY_FAILED, pr.headRefOid)
    return detailsOfPullRequestView(view.value, pr.headRefOid)
  }

  failureLogOn(head: string, tree: string): FailedJobLog | null {
    return failedJobLog(args => this.gh.call(args, { cwd: tree }), head)
  }

  successfulRunsOnMain(limit: number): CiRead<RunOnMain[]> {
    return this.read<RunOnMain[]>(successfulRunsOnMainArgs(limit))
  }

  jobsOfRun(runId: number): CiRead<{ jobs: RunJob[] }> {
    return this.read<{ jobs: RunJob[] }>(jobsOfRunArgs(runId))
  }

  private runOnHead(sha: string, pick: (runs: readonly WorkflowRunOfHead[]) => ReleaseRun | null): CiRead<ReleaseRun | null> {
    const runs = this.read<{ workflow_runs?: WorkflowRunOfHead[] }>([GH_API, runsOnHeadEndpoint(sha)])
    return runs.kind === 'failed' ? runs : { kind: 'read', value: pick(runs.value.workflow_runs ?? []) }
  }

  releaseRunOn(sha: string): CiRead<ReleaseRun | null> {
    return this.runOnHead(sha, releaseRunOf)
  }

  pullRequestRunOn(head: string, workflow: PullRequestWorkflow): CiRead<ReleaseRun | null> {
    return this.runOnHead(head, runs => runOf(runs, workflow, PULL_REQUEST_EVENT))
  }

  artifactsNamed(run: RunIdentity, name: string): CiRead<number> {
    const artifacts = this.read<{ total_count?: number }>(artifactsOfRunArgs(run, name))
    return artifacts.kind === 'failed' ? artifacts : { kind: 'read', value: artifacts.value.total_count ?? 0 }
  }

  downloadArtifact(runId: string | number, artifact: ArtifactRequest): CiAct {
    const downloaded = this.gh.call(artifactDownloadArgs(runId, artifact))
    return downloaded.kind === 'ran' ? { done: true } : { done: false, reason: downloaded.reason, cause: downloaded.cause }
  }

  cancel(run: RunIdentity): boolean {
    return this.gh.call(runCancelArgs(run)).kind === 'ran'
  }
}

export interface CiWorld {
  commits?: Record<string, CheckRun[]>
  approvedHeads?: string[]
  rollups?: Record<number, RollupCheck[]>
  failedLogs?: Record<string, FailedJobLog>
  runsOnMain?: RunOnMain[]
  jobs?: Record<number, RunJob[]>
  releaseRuns?: Record<string, ReleaseRun>
  pullRequestRuns?: Partial<Record<PullRequestWorkflow, Record<string, ReleaseRun>>>
  artifacts?: Record<string, string[]>
  stored?: Record<string, StoredArtifact[]>
  closed?: ClosedPull[]
}

export class InMemoryCi implements CiOfCommits, CiRuns, ReleaseRuns, PullRequestRuns, MergedMutations {
  readonly cancelled: RunIdentity[] = []
  readonly downloaded: ArtifactRequest[] = []

  constructor(private readonly world: CiWorld = {}) {}

  artifactsStored(name: string): CiRead<StoredArtifact[]> {
    return { kind: 'read', value: [...this.world.stored?.[name] ?? []].sort((a, b) => b.id - a.id) }
  }

  closedPulls(): CiRead<ClosedPull[]> {
    return { kind: 'read', value: this.world.closed ?? [] }
  }

  onCommit(sha: string, requiredCheck = REQUIRED_CHECK): CommitCi {
    return commitCiOfRuns(this.world.commits?.[sha] ?? [], requiredCheck)
  }

  approvedRunOn(head: string | undefined): boolean {
    return head !== undefined && (this.world.approvedHeads ?? []).includes(head)
  }

  pullRequest(pr: PullRequest): PrDetails {
    return { ci: ciOfRollup(this.world.rollups?.[pr.number] ?? [], shortHead(pr.headRefOid)), files: [] }
  }

  failureLogOn(head: string): FailedJobLog | null {
    return this.world.failedLogs?.[head] ?? null
  }

  successfulRunsOnMain(limit: number): CiRead<RunOnMain[]> {
    return { kind: 'read', value: (this.world.runsOnMain ?? []).slice(0, limit) }
  }

  jobsOfRun(runId: number): CiRead<{ jobs: RunJob[] }> {
    return { kind: 'read', value: { jobs: this.world.jobs?.[runId] ?? [] } }
  }

  releaseRunOn(sha: string): CiRead<ReleaseRun | null> {
    return { kind: 'read', value: this.world.releaseRuns?.[sha] ?? null }
  }

  pullRequestRunOn(head: string, workflow: PullRequestWorkflow): CiRead<ReleaseRun | null> {
    return { kind: 'read', value: this.world.pullRequestRuns?.[workflow]?.[head] ?? null }
  }

  artifactsNamed(run: RunIdentity, name: string): CiRead<number> {
    return { kind: 'read', value: (this.world.artifacts?.[run.runId] ?? []).filter(artifact => artifact === name).length }
  }

  downloadArtifact(runId: string | number, artifact: ArtifactRequest): CiAct {
    if (!(this.world.artifacts?.[String(runId)] ?? []).includes(artifact.name))
      return { done: false, reason: `no artifact ${artifact.name} on run ${runId}` }
    this.downloaded.push(artifact)
    return { done: true }
  }

  cancel(run: RunIdentity): boolean {
    this.cancelled.push(run)
    return true
  }
}
