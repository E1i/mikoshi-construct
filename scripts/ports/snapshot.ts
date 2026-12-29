import type { CiObservation, FailedCheck } from './ci-reading.js'
import type { GitHub } from './github.js'
import process from 'node:process'
import { ABANDONED_TITLE, commitCi } from '../../src/ci-state.js'
import { repositoryRoot } from '../core/layout/bus-path.js'
import { FACTORY_FORMER_FOLDERS, inScopes } from '../core/layout/factory-paths.js'
import { annotationTitles, ciFieldsOfObservation, failedTestsOf } from './ci-reading.js'
import { REQUIRED_CHECK } from './gh.js'
import { REVIEW_STATUS_CONTEXT } from './github-status.js'
import { cardIdOfDescription, isFullSha, MAIN_BRANCH, prBodySha } from './identifier-shapes.js'
import { Meter, RateLimited } from './meter.js'

export { ciOf } from './ci-reading.js'

export { MAIN_BRANCH }
export const OPEN_PULLS_PAGE = 100
export const PULL_FILES_PAGE = 100
export const PULL_FILES_PAGES = 30
export const MAIN_FILES_CAP = 300
export const MECHANICS_PATHS = FACTORY_FORMER_FOLDERS.shift

export const CANCELLED = 'cancelled'

export type Mergeable = 'clean' | 'behind' | 'dirty' | 'blocked'
export type VerdictOnHead = 'pass' | 'changes'

export interface ChangedPaths {
  paths: string[]
  pathsTruncated: boolean
}

export type RecordedPathsOf = (pr: number, head: string) => ChangedPaths | null

export type RecordedFailuresOf = (pr: number, head: string, failedChecks: readonly string[]) => string[] | null

export interface PrCiObservation extends CiObservation {
  failures?: string[]
}

export interface OpenPr {
  pr: number
  cardId: number | null
  base: string
  head: string
  branch: string | null
  mergeable: Mergeable
  ciFields: PrCiObservation
  cancelledChecks?: string[]
  verdictOnHead: VerdictOnHead | null
  autoMerge: boolean
  draft: boolean
  bodySha: string
  changed?: ChangedPaths
}

export interface ClosedPr {
  pr: number
  cardId: number | null
  branch?: string | null
  merged: boolean
  commit: string | null
  mergedBy: string | null
  mergedAt: string | null
}

export interface MainHead {
  sha: string
  touchesMechanics: boolean
  changed?: ChangedPaths
  ci?: string
}

export interface SettledMain {
  sha: string
  ci: 'green' | 'red'
  failures: string[] | null
}

export interface Snapshot {
  open: OpenPr[]
  closed: ClosedPr[]
  unsettled: number[]
  main: MainHead | null
}

export const MERGEABLE_OF_STATE: Record<string, Mergeable> = {
  clean: 'clean',
  unstable: 'clean',
  has_hooks: 'clean',
  behind: 'behind',
  dirty: 'dirty',
  blocked: 'blocked',
  draft: 'blocked',
}

const VERDICT_OF_STATE: Record<string, VerdictOnHead> = { success: 'pass', failure: 'changes' }

export interface Pull {
  number: number
  state: string
  draft?: boolean
  body?: string | null
  merged?: boolean
  merge_commit_sha?: string | null
  merged_by?: { login?: string } | null
  merged_at?: string | null
  mergeable_state?: string
  auto_merge?: unknown
  base: { ref: string }
  head: { sha: string, ref?: string }
}

interface ConcludedCheck extends FailedCheck {
  output?: { annotations_count?: number, annotations_url?: string } | null
}

interface CiOnHead {
  ciFields: CiObservation
  cancelledChecks: string[]
  failedRuns: ConcludedCheck[]
}

interface CommitStatus {
  context?: string
  state?: string
}

const REPO = 'repos/{owner}/{repo}'

export function watchedRoot(): string {
  return repositoryRoot(process.cwd()) ?? process.cwd()
}

export interface AttachedHarness {
  harness: { job?: string } | string
}

export type AttachRecordReader = (root: string) => AttachedHarness | null

export function requiredCheckOf(readAttachRecord: AttachRecordReader, root: string = watchedRoot()): string {
  const harness = readAttachRecord(root)?.harness
  return typeof harness === 'object' && harness.job != null ? harness.job : REQUIRED_CHECK
}

export function verdictOf(meter: Meter, sha: string): VerdictOnHead | null {
  const statuses = (meter.get(`${REPO}/commits/${sha}/status`) as { statuses?: CommitStatus[] }).statuses ?? []
  const review = statuses.find(status => status.context === REVIEW_STATUS_CONTEXT)
  return review?.state === undefined ? null : VERDICT_OF_STATE[review.state] ?? null
}

function cancelledAmong(bodies: readonly unknown[], failedChecks: readonly string[]): string[] {
  const cancelled = new Set(bodies.flatMap(body => ((body as { check_runs?: ConcludedCheck[] } | null)?.check_runs ?? []).flatMap(check => check.conclusion === CANCELLED && check.name !== undefined ? [check.name] : [])))
  return failedChecks.filter(name => cancelled.has(name))
}

function ciOnHead(meter: Meter, sha: string, requiredCheck: string): CiOnHead {
  const bodies: unknown[] = []
  const commit = commitCi({ get: (endpoint) => {
    const body = meter.get(endpoint)
    bodies.push(body)
    return body
  } }, sha, requiredCheck)
  const cancelledChecks = cancelledAmong(bodies, commit.failedChecks)
  const failedRuns = checkRunsIn(bodies).filter(run => run.name !== undefined && commit.failedChecks.includes(run.name))
  const onlyRerunnable = commit.state === 'red' && cancelledChecks.length === commit.failedChecks.length
  if (onlyRerunnable && annotationTitles(meter, requiredRunOf(bodies, requiredCheck)).includes(ABANDONED_TITLE))
    return { ciFields: ciFieldsOfObservation({ ...commit, failedChecks: [...commit.failedChecks, requiredCheck] }), cancelledChecks: [...cancelledChecks, requiredCheck], failedRuns }
  return { ciFields: ciFieldsOfObservation(commit), cancelledChecks, failedRuns }
}

function checkRunsIn(bodies: readonly unknown[]): ConcludedCheck[] {
  return bodies.flatMap(body => (body as { check_runs?: ConcludedCheck[] } | null)?.check_runs ?? [])
}

function requiredRunOf(bodies: readonly unknown[], requiredCheck: string): ConcludedCheck | undefined {
  return checkRunsIn(bodies).find(check => check.name === requiredCheck)
}

function failuresOfTheHead(meter: Meter, { failedRuns }: CiOnHead): string[] | undefined {
  const failed = failedTestsOf(meter, failedRuns)
  return failed === null ? undefined : failed.complete ? failed.names : []
}

function pullPathsOf(meter: Meter, pr: number): ChangedPaths {
  const paths: string[] = []
  for (let page = 1; page <= PULL_FILES_PAGES; page++) {
    const listed = meter.get(`${REPO}/pulls/${pr}/files?per_page=${PULL_FILES_PAGE}&page=${page}`) as { filename?: string }[]
    paths.push(...listed.flatMap(file => file.filename === undefined ? [] : [file.filename]))
    if (listed.length < PULL_FILES_PAGE)
      return { paths, pathsTruncated: false }
  }
  return { paths, pathsTruncated: true }
}

function openPrOf(meter: Meter, pull: Pull, requiredCheck: string, recordedPathsOf: RecordedPathsOf, recordedFailuresOf: RecordedFailuresOf): OpenPr | null {
  const mergeable = MERGEABLE_OF_STATE[pull.mergeable_state ?? '']
  if (mergeable === undefined)
    return null
  const changed = recordedPathsOf(pull.number, pull.head.sha) ?? pullPathsOf(meter, pull.number)
  const ci = ciOnHead(meter, pull.head.sha, requiredCheck)
  const failures = ci.ciFields.ci === 'red' ? recordedFailuresOf(pull.number, pull.head.sha, ci.ciFields.failed_checks ?? []) ?? failuresOfTheHead(meter, ci) : undefined
  return {
    pr: pull.number,
    cardId: cardIdOfDescription(pull.body),
    base: pull.base.ref,
    head: pull.head.sha,
    branch: pull.head.ref ?? null,
    mergeable,
    ciFields: { ...ci.ciFields, ...(failures === undefined ? {} : { failures }) },
    cancelledChecks: ci.cancelledChecks,
    verdictOnHead: verdictOf(meter, pull.head.sha),
    autoMerge: pull.auto_merge !== null && pull.auto_merge !== undefined,
    draft: pull.draft === true,
    bodySha: prBodySha(pull.body),
    changed,
  }
}

export function closedPrOf(pull: Pull): ClosedPr {
  const merged = pull.merged === true
  return {
    pr: pull.number,
    cardId: cardIdOfDescription(pull.body),
    branch: pull.head.ref ?? null,
    merged,
    commit: merged && isFullSha(pull.merge_commit_sha) ? pull.merge_commit_sha : null,
    mergedBy: merged ? pull.merged_by?.login ?? null : null,
    mergedAt: merged ? pull.merged_at ?? null : null,
  }
}

export function touchesMechanics(files: string[]): boolean {
  return files.some(file => inScopes(file, MECHANICS_PATHS))
}

function filenames(body: unknown): string[] {
  return ((body as { files?: { filename?: string }[] }).files ?? []).flatMap(file => file.filename === undefined ? [] : [file.filename])
}

function mainCiOf(meter: Meter, sha: string, requiredCheck: string): string | undefined {
  try {
    return ciOnHead(meter, sha, requiredCheck).ciFields.ci
  }
  catch {
    return undefined
  }
}

export function settledMainOf(meter: Meter, sha: string, requiredCheck: string): SettledMain | null {
  try {
    const { ciFields: { ci }, failedRuns } = ciOnHead(meter, sha, requiredCheck)
    return ci === 'pending' ? null : { sha, ci, failures: ci === 'red' ? failedTestsOf(meter, failedRuns)?.names ?? null : [] }
  }
  catch (error) {
    if (error instanceof RateLimited)
      throw error
    return null
  }
}

function mainOf(meter: Meter, lastMain: string | null, requiredCheck: string): MainHead | null {
  const commit = meter.get(`${REPO}/commits/${MAIN_BRANCH}`)
  const sha = (commit as { sha?: unknown }).sha
  if (!isFullSha(sha) || sha === lastMain)
    return null
  const files = lastMain === null ? filenames(commit) : filenames(meter.get(`${REPO}/compare/${lastMain}...${sha}`))
  const ci = mainCiOf(meter, sha, requiredCheck)
  return { sha, touchesMechanics: touchesMechanics(files), changed: { paths: files, pathsTruncated: files.length >= MAIN_FILES_CAP }, ...(ci === undefined ? {} : { ci }) }
}

const NOT_FOUND_STATUS = 404

export class InMemoryPulls {
  readonly asked: string[] = []

  constructor(private readonly bodies: Readonly<Record<string, unknown>>) {}

  private readonly respond: GitHub = (endpoint) => {
    this.asked.push(endpoint)
    return Object.hasOwn(this.bodies, endpoint) ? { status: 200, headers: {}, body: this.bodies[endpoint] } : { status: NOT_FOUND_STATUS, headers: {}, body: { message: 'Not Found' } }
  }

  meter(): Meter {
    return new Meter(this.respond, () => 0)
  }
}

export function takeSnapshot(meter: Meter, known: number[], lastMain: string | null, requiredCheck = REQUIRED_CHECK, recordedPathsOf: RecordedPathsOf = () => null, recordedFailuresOf: RecordedFailuresOf = () => null): Snapshot {
  const listed = meter.get(`${REPO}/pulls?state=open&per_page=${OPEN_PULLS_PAGE}`) as Pull[]
  const snapshot: Snapshot = { open: [], closed: [], unsettled: [], main: null }
  const pulls = [...listed]
  const listedNumbers = new Set(listed.map(pull => pull.number))
  for (const pr of known.filter(number => !listedNumbers.has(number)))
    pulls.push(meter.get(`${REPO}/pulls/${pr}`) as Pull)
  for (const pull of pulls) {
    if (pull.state !== 'open') {
      snapshot.closed.push(closedPrOf(pull))
      continue
    }
    const open = openPrOf(meter, listedNumbers.has(pull.number) ? meter.get(`${REPO}/pulls/${pull.number}`) as Pull : pull, requiredCheck, recordedPathsOf, recordedFailuresOf)
    if (open === null)
      snapshot.unsettled.push(pull.number)
    else
      snapshot.open.push(open)
  }
  snapshot.main = mainOf(meter, lastMain, requiredCheck)
  return snapshot
}
