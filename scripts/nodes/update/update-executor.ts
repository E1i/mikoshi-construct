import type { PushPolicy } from '../../../src/commands/attach/record.js'
import type { WaitLift, WaitLiftKind } from '../../core/events/stored-event.js'
import type { BusAfterFailure, BusDelay, BusEventDraft, BusEventRow, BusEventsQuery, BusFailure, BusOwnerAsk } from '../../core/ports/bus-contract.js'
import type { UpdateRepository } from '../../core/repositories/update-repository.js'
import type { CardFields } from '../../intake/card-contract.js'
import type { ReviewStatus, StatusPublisher } from '../../ports/github-status.js'
import type { CommandResult, GitHub, GitHubPut } from '../../ports/github.js'
import type { MergeMain } from '../../ports/main-merge.js'
import type { VerdictOnHead } from '../../ports/snapshot.js'
import type { TechnicalReason } from '../review/record-verdict.js'
import type { Lease } from './update-candidates.js'
import { Buffer } from 'node:buffer'
import { NOT_MINE, notMine } from '../../core/card/card-automaton.js'
import { CI_RERUN_REQUESTED, COMMAND_EXECUTED, POLICY_ALLOWED, POLICY_DENIED, QUESTION_OWNER, REVIEW_RECORDED, UPDATE_DONE } from '../../core/events/events.js'
import { messageOf } from '../../core/layout/errors.js'
import { growthQuestion } from '../../core/ports/bus-questions.js'
import { KEPT_BY_PUSH_POLICY } from '../../core/rules/push-policy.js'
import { growthAskedBefore } from '../../policy/derived-files.js'
import { COMPLETED_RUN, rerunFailedJobsEndpoint, RUN_NOT_ENDED, runsOnHeadEndpoint } from '../../ports/ci-reading.js'
import { REVIEW_STATUS_CONTEXT } from '../../ports/github-status.js'
import { conflictingCardOf } from '../../ports/main-merge.js'
import { Meter } from '../../ports/meter.js'
import { CANCELLED, MAIN_BRANCH, MERGEABLE_OF_STATE, verdictOf } from '../../ports/snapshot.js'
import { pollHead } from './head-poll.js'
import { updateCandidates } from './update-candidates.js'

export const UPDATED_STATUS = 202
export const STALE_HEAD_ON_UPDATE = 422
export const HEAD_READS = 5
export const RERUN_ACCEPTED = 201
export const RUN_RECHECK_MS = 2 * 60_000
const RERUN_CONCLUSIONS: ReadonlySet<unknown> = new Set([CANCELLED, 'failure', 'timed_out'])
const FILES_PAGE = 100
const REPO = 'repos/{owner}/{repo}'
const STATE_OF_VERDICT: Record<VerdictOnHead, ReviewStatus['state']> = { pass: 'success', changes: 'failure' }

const UPDATE_COMMAND = 'update_branch'
const MERGE_MAIN_COMMAND = 'merge_main'
const RATCHET_THRESHOLD_COMMAND = 'ratchet_threshold'
export const RATCHET_RECORD_PATH = 'contract/ratchet.json'
const CONTENT_WRITTEN: ReadonlySet<number> = new Set([200, 201])

export type UpdateCommand = typeof UPDATE_COMMAND | typeof MERGE_MAIN_COMMAND | typeof RATCHET_THRESHOLD_COMMAND | 'publish'

export interface ThresholdSet {
  row: string
  to: number
  decision: string
}

export function raisedRatchet(recorded: string, sets: readonly ThresholdSet[]): string | null {
  const numbers = JSON.parse(recorded) as Record<string, number>
  const raised = sets.filter(set => (numbers[set.row] ?? 0) < set.to)
  if (raised.length === 0)
    return null
  for (const set of raised)
    numbers[set.row] = Math.max(numbers[set.row] ?? 0, set.to)
  return `${JSON.stringify(Object.fromEntries(Object.keys(numbers).sort().map(key => [key, numbers[key]!])), null, 2)}\n`
}

interface RecordedContent {
  content?: string
  sha?: string
}

export const DERIVED_REFUSED = 'derived_refused'

export const GROWTH_LIFTS: readonly WaitLiftKind[] = ['decision', 'new-head', 'pr-merged']

export interface DerivedHold {
  kind: 'refused' | 'grown'
  detail: string
}

export type DerivedHolds = (cardId: number, scope: { touches: readonly string[], creates: readonly string[] }, files: readonly string[]) => DerivedHold | null

export type UpdateTechnicalReason = TechnicalReason | 'not_mergeable' | 'not_behind' | 'wrong_base' | UpdateRepository['mergeRefused'] | typeof NOT_MINE | typeof KEPT_BY_PUSH_POLICY | typeof DERIVED_REFUSED

export interface UpdateDenial {
  kind: 'technical'
  reason: UpdateTechnicalReason
  detail: string
}

export type Carry = ({ carried: VerdictOnHead, rules_version: number | null } | { carried: null, why: string }) & { clean: boolean }

export type UpdateOutcome
  = | { kind: 'updated', taskKey: string, from: string, to: string | null, carry: Carry }
    | { kind: 'denied', taskKey: string, denial: UpdateDenial, next: BusAfterFailure | UpdateRepository['completed'] }
    | { kind: 'stopped', taskKey: string, reason: typeof QUESTION_OWNER, detail: string }
    | { kind: 'fenced', taskKey: string }
    | { kind: 'rerun', taskKey: string, requested: boolean, detail: string }
    | { kind: 'waiting', taskKey: string, reason: typeof RUN_NOT_ENDED, until: string, detail: string }

export interface RerunRequest {
  requested: boolean
  detail: string
  runs: number[]
}

interface RunsNotEnded {
  notEnded: string
}

export interface UpdateCards {
  contractOf: (cardId: number) => CardFields | null
  closedWaitIds: () => string[]
  closedWaitTextsOf: (cardId: number) => string[]
  pathsOutsideTheBody: (cardId: number, named: string) => string[]
}

export interface UpdateTasks {
  assertHeld: (lease: Lease) => void
  complete: (ts: string, lease: Lease, outcome: BusEventDraft[]) => void
  fail: (ts: string, lease: Lease, failure: BusFailure, context: BusEventDraft[]) => BusAfterFailure
  release: (ts: string, lease: Lease, reason: string, context: BusEventDraft[]) => void
  wait: (ts: string, lease: Lease, wait: BusDelay) => void
  append: (event: BusEventDraft) => boolean
  openOwnerWait: (closedWaits: readonly string[], ts: string, actor: string, ask: Omit<BusOwnerAsk, 'need'> & { need: 'decision', lift: WaitLift }) => string
  isStaleLease: (error: unknown) => boolean
}

export interface UpdateRepositories {
  repository: UpdateRepository
  cards: UpdateCards
  tasks: UpdateTasks
}

export interface UpdateParts extends UpdateRepositories {
  gitHub: GitHub
  put: GitHubPut
  publish: StatusPublisher
  clock: () => Date
  settle: () => void
  pushPolicy?: () => PushPolicy
  mergeMain?: MergeMain
  post?: GitHubPut
  thresholds?: (cardId: number) => readonly ThresholdSet[]
  derived?: DerivedHolds
}

export interface ManualUpdate {
  ts: string
  session: string
  cardId: number
  pr: number
  from: string
  to: string
}

export interface RecordedVerdict {
  verdict: string
  rulesVersion: number | null
}

function recordsAVerdictOn(head: string): (row: BusEventRow) => boolean {
  return row => row.type === REVIEW_RECORDED ? row.head === head : row.data?.to === head && row.data.carried !== undefined && row.data.carried !== null
}

export function recordedVerdictOn(eventsOf: (query: BusEventsQuery) => BusEventRow[], pr: number, head: string): RecordedVerdict | null {
  const row = eventsOf({ types: [REVIEW_RECORDED, UPDATE_DONE], pr, newestFirst: true }).find(recordsAVerdictOn(head))
  if (row === undefined)
    return null
  const payload = row.data ?? {}
  const verdict = row.type === REVIEW_RECORDED ? payload.verdict : payload.carried
  return typeof verdict === 'string' ? { verdict, rulesVersion: typeof payload.rules_version === 'number' ? payload.rules_version : null } : null
}

export const MANUAL_UPDATE_WHY = 'a manual update-branch the window checked clean'

export function manualUpdateDone(update: ManualUpdate): BusEventDraft {
  const { from, to } = update
  return { ts: update.ts, type: UPDATE_DONE, actor: `worker:update:${update.session}`, cardId: update.cardId, pr: update.pr, head: from, dedupeKey: `${UPDATE_DONE}:manual:${update.pr}:${from}:${to}`, payload: { from, to, carried: null, why: MANUAL_UPDATE_WHY, clean: true }, legacy: false }
}

export interface DiffFile {
  filename: string
  status: string
  patch: string | null
}

export interface UpdatedHead {
  from: string
  to: string
  parents: string[]
  before: DiffFile[]
  after: DiffFile[]
}

interface Pull {
  state?: string
  mergeable_state?: string
  base?: { ref?: string, sha?: string }
  head?: { sha?: string }
}

interface Before {
  verdict: VerdictOnHead | null
  files: DiffFile[]
}

type Checked = { kind: 'ready', before: Before } | { kind: 'conflicting' } | { kind: 'denied', denial: UpdateDenial }

const WAIT_REASONS: ReadonlySet<UpdateTechnicalReason> = new Set(['not_mergeable'])
const WITHDRAWN_REASONS: ReadonlySet<UpdateTechnicalReason> = new Set([NOT_MINE, KEPT_BY_PUSH_POLICY, DERIVED_REFUSED])

function insideTheTouchesLine(lease: Lease, files: readonly string[]): string {
  return `pull request #${lease.pr} conflicts with ${MAIN_BRANCH} at ${lease.head} inside the card's own touches: ${files.join(', ')}; the conflict is the card's own (D-441, Q267), so it goes to the answer session to merge ${MAIN_BRANCH} keeping both sides, not to the owner`
}

function technical(reason: UpdateTechnicalReason, detail: string): UpdateDenial {
  return { kind: 'technical', reason, detail }
}

const HUNK_OFFSETS = /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/gm

export function withoutHunkOffsets(patch: string | null): string | null {
  return patch === null ? null : patch.replace(HUNK_OFFSETS, '@@')
}

function sameDiff(before: DiffFile[], after: DiffFile[]): boolean {
  const key = (files: DiffFile[]): string => JSON.stringify(files.map(file => [file.filename, file.status, withoutHunkOffsets(file.patch)]).sort())
  return key(before) === key(after)
}

export function cleanUpdate(head: UpdatedHead): string | null {
  if (head.parents.length !== 2 || head.parents[0] !== head.from)
    return `${head.to} is not a merge of the base into ${head.from} (parents ${head.parents.join(', ') || 'none'})`
  if (head.before.some(file => file.patch === null) || head.after.some(file => file.patch === null))
    return `a file of the pull request carries no patch, so its own diff cannot be compared`
  if (!sameDiff(head.before, head.after))
    return `the merge into ${head.to} changed the pull request's own diff`
  return null
}

function diffOf(meter: Meter, pr: number): DiffFile[] {
  const files: DiffFile[] = []
  for (let page = 1; ; page += 1) {
    const listed = meter.get(`${REPO}/pulls/${pr}/files?per_page=${FILES_PAGE}&page=${page}`) as { filename?: string, status?: string, patch?: string }[]
    files.push(...listed.flatMap(file => file.filename === undefined ? [] : [{ filename: file.filename, status: file.status ?? '', patch: file.patch ?? null }]))
    if (listed.length < FILES_PAGE)
      return files
  }
}

function parentsOf(meter: Meter, commit: string): string[] {
  const parents = (meter.get(`${REPO}/commits/${commit}`) as { parents?: { sha?: string }[] }).parents ?? []
  return parents.flatMap(parent => parent.sha === undefined ? [] : [parent.sha])
}

export class UpdateExecutor {
  constructor(private readonly parts: UpdateParts) {}

  private ts(): string {
    return this.parts.clock().toISOString()
  }

  private meter(): Meter {
    return new Meter(this.parts.gitHub, () => this.parts.clock().getTime())
  }

  update(lease: Lease): UpdateOutcome {
    try {
      this.parts.tasks.assertHeld(lease)
      if (this.parts.pushPolicy?.() === 'none')
        return this.denied(lease, this.rerunRefused(lease, technical(KEPT_BY_PUSH_POLICY, `push policy none: the bus does not update #${lease.pr}`)))
      const card = this.parts.cards.contractOf(lease.cardId)
      const foreign = notMine(card, 'update')
      if (foreign !== null)
        return this.denied(lease, this.rerunRefused(lease, technical(NOT_MINE, foreign)))
      const thresholds = card === null ? null : this.thresholdsWritten(lease, card)
      if (thresholds !== null)
        return thresholds
      const rerun = this.rerunWhenDue(lease)
      if (rerun !== null)
        return rerun
      const gone = this.noLongerDue(lease)
      if (gone !== null)
        return this.denied(lease, gone)
      const checked = this.fresh(lease)
      if (checked.kind === 'denied')
        return this.denied(lease, checked.denial)
      const derived = card === null ? null : this.derivedHeld(lease, card, checked)
      if (derived !== null)
        return derived
      if (checked.kind === 'conflicting')
        return this.conflicting(lease, card)
      this.allowed(lease)
      const refused = this.requested(lease)
      if (refused !== null)
        return this.denied(lease, refused)
      return this.updated(lease, checked.before)
    }
    catch (error) {
      if (this.parts.tasks.isStaleLease(error))
        return { kind: 'fenced', taskKey: lease.taskKey }
      throw error
    }
  }

  private derivedHeld(lease: Lease, card: CardFields, checked: Exclude<Checked, { kind: 'denied' }>): UpdateOutcome | null {
    if (this.parts.derived === undefined)
      return null
    let files: string[]
    try {
      files = (checked.kind === 'ready' ? checked.before.files : diffOf(this.meter(), lease.pr!)).map(file => file.filename)
    }
    catch (error) {
      return this.denied(lease, technical('github_error', messageOf(error)))
    }
    const hold = this.parts.derived(lease.cardId, card, files)
    if (hold === null || (hold.kind === 'grown' && growthAskedBefore(hold.detail, this.parts.cards.closedWaitTextsOf(lease.cardId))))
      return null
    const detail = `pull request #${lease.pr} at ${lease.head}: ${hold.detail}`
    return hold.kind === 'refused' ? this.denied(lease, technical(DERIVED_REFUSED, detail)) : this.grownForTheOwner(lease, detail)
  }

  private grownForTheOwner(lease: Lease, detail: string): UpdateOutcome {
    this.parts.tasks.openOwnerWait(this.parts.cards.closedWaitIds(), this.ts(), lease.actor, { need: 'decision', question: growthQuestion(lease.cardId, `card #${lease.cardId}, ${detail}`), card: lease.cardId, ...(lease.pr === null ? {} : { pr: lease.pr }), lift: { on: GROWTH_LIFTS, ...(lease.head === null ? {} : { head: lease.head }) } })
    this.parts.tasks.complete(this.ts(), lease, [])
    return { kind: 'stopped', taskKey: lease.taskKey, reason: QUESTION_OWNER, detail }
  }

  private noLongerDue(lease: Lease): UpdateDenial | null {
    if (updateCandidates(this.parts.repository, this.ts()).some(task => this.parts.repository.keyOf(task) === lease.taskKey))
      return null
    return technical('not_behind', `${lease.taskKey} is no longer an update candidate: #${lease.pr} is not the turn of its group, or nothing it needs an update for holds any more`)
  }

  private thresholdsWritten(lease: Lease, card: CardFields): UpdateOutcome | null {
    const sets = this.parts.thresholds?.(lease.cardId) ?? []
    if (sets.length === 0)
      return null
    const endpoint = `${REPO}/contents/${RATCHET_RECORD_PATH}`
    const where = `${RATCHET_RECORD_PATH} on ${card.branch}`
    let recorded: RecordedContent
    try {
      recorded = this.meter().get(`${endpoint}?ref=${card.branch}`) as RecordedContent
    }
    catch (error) {
      return this.denied(lease, technical('github_error', `${where} could not be read: ${messageOf(error)}`))
    }
    if (recorded.content === undefined || recorded.sha === undefined)
      return this.denied(lease, technical('github_error', `${where} came back with no content or sha`))
    const raised = raisedRatchet(Buffer.from(recorded.content, 'base64').toString('utf8'), sets)
    if (raised === null)
      return null
    const decisions = [...new Set(sets.map(set => set.decision))].join(', ')
    this.allowed(lease, RATCHET_THRESHOLD_COMMAND)
    let response
    try {
      response = this.parts.put(endpoint, { message: `ratchet: the threshold the owner set in ${decisions}`, content: Buffer.from(raised).toString('base64'), sha: recorded.sha, branch: card.branch })
    }
    catch (error) {
      this.executed(lease, RATCHET_THRESHOLD_COMMAND, { ok: false, error: messageOf(error) })
      return this.denied(lease, technical('github_error', `${where} could not be written: ${messageOf(error)}`))
    }
    const to = CONTENT_WRITTEN.has(response.status) ? (response.body as { commit?: { sha?: string } } | null)?.commit?.sha : undefined
    this.executed(lease, RATCHET_THRESHOLD_COMMAND, { ok: to !== undefined, status: response.status })
    if (to === undefined)
      return this.denied(lease, technical('github_error', `GitHub answered ${response.status} to the write of ${where}`))
    return this.done(lease, to, { carried: null, why: `${RATCHET_RECORD_PATH} written with the threshold the owner set in ${decisions}`, clean: false })
  }

  private done(lease: Lease, to: string | null, carry: Carry): UpdateOutcome {
    const event: BusEventDraft = { ts: this.ts(), type: UPDATE_DONE, actor: lease.actor, cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${UPDATE_DONE}:${lease.taskKey}`, payload: { from: lease.head, to, ...carry, task_key: lease.taskKey, lease_gen: lease.leaseGen }, legacy: false }
    this.parts.tasks.complete(this.ts(), lease, [event])
    return { kind: 'updated', taskKey: lease.taskKey, from: lease.head!, to, carry }
  }

  private rerunDue(lease: Lease): boolean {
    return lease.pr !== null && lease.head !== null && this.parts.repository.rerunDueOn(this.parts.repository.prByNumber(lease.pr), lease.head)
  }

  private rerunEvent(lease: Lease, request: RerunRequest): BusEventDraft {
    return { ts: this.ts(), type: CI_RERUN_REQUESTED, actor: lease.actor, cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${CI_RERUN_REQUESTED}:${lease.pr}:${lease.head}`, payload: { ...request, task_key: lease.taskKey, lease_gen: lease.leaseGen }, legacy: false }
  }

  private rerunRefused(lease: Lease, denial: UpdateDenial): UpdateDenial {
    if (this.rerunDue(lease))
      this.parts.tasks.append(this.rerunEvent(lease, { requested: false, detail: `no re-run of the cancelled jobs: ${denial.detail}`, runs: [] }))
    return denial
  }

  private rerunWhenDue(lease: Lease): UpdateOutcome | null {
    if (!this.rerunDue(lease))
      return null
    const request = this.rerunRequest(lease)
    if ('notEnded' in request)
      return this.waitsForTheRun(lease, request.notEnded)
    const event = this.rerunEvent(lease, request)
    if (this.conflictingAt(lease)) {
      this.parts.tasks.append(event)
      return null
    }
    this.parts.tasks.complete(this.ts(), lease, [event])
    return { kind: 'rerun', taskKey: lease.taskKey, requested: request.requested, detail: request.detail }
  }

  private waitsForTheRun(lease: Lease, detail: string): UpdateOutcome {
    const until = new Date(this.parts.clock().getTime() + RUN_RECHECK_MS).toISOString()
    this.parts.tasks.wait(this.ts(), lease, { reason: RUN_NOT_ENDED, until })
    return { kind: 'waiting', taskKey: lease.taskKey, reason: RUN_NOT_ENDED, until, detail }
  }

  private conflictingAt(lease: Lease): boolean {
    const pr = lease.pr === null ? null : this.parts.repository.prByNumber(lease.pr)
    return lease.head !== null && pr?.head === lease.head && pr.mergeable === 'dirty'
  }

  private rerunRequest(lease: Lease): RerunRequest | RunsNotEnded {
    const post = this.parts.post
    if (post === undefined)
      return { requested: false, detail: `the update node holds no POST port, so the cancelled jobs on ${lease.head} are not re-run`, runs: [] }
    let runs: number[]
    let going: boolean
    try {
      const listed = (this.meter().get(runsOnHeadEndpoint(lease.head!)) as { workflow_runs?: { id?: unknown, conclusion?: unknown, status?: unknown }[] }).workflow_runs ?? []
      going = listed.some(run => run.status !== COMPLETED_RUN)
      runs = listed.filter(run => RERUN_CONCLUSIONS.has(run.conclusion) && typeof run.id === 'number').map(run => run.id as number)
    }
    catch (error) {
      return { requested: false, detail: `the runs on ${lease.head} could not be read: ${messageOf(error)}`, runs: [] }
    }
    if (runs.length === 0 && going)
      return { notEnded: `a run on ${lease.head} of #${lease.pr} has not ended, so its cancelled jobs cannot be re-run yet` }
    if (runs.length === 0)
      return { requested: false, detail: `no run on ${lease.head} of #${lease.pr} ended cancelled or failed, so nothing is re-run`, runs }
    for (const run of runs) {
      try {
        const response = post(rerunFailedJobsEndpoint(run), {})
        if (response.status !== RERUN_ACCEPTED)
          return { requested: false, detail: `GitHub answered ${response.status} to the re-run of the failed jobs of run ${run} on #${lease.pr}`, runs }
      }
      catch (error) {
        return { requested: false, detail: `the re-run of the failed jobs of run ${run} on #${lease.pr} failed: ${messageOf(error)}`, runs }
      }
    }
    return { requested: true, detail: `re-ran the failed jobs of runs ${runs.join(', ')} on ${lease.head} of #${lease.pr}, whose red was only cancelled checks`, runs }
  }

  private fresh(lease: Lease): Checked {
    const meter = this.meter()
    try {
      const pull = meter.get(`${REPO}/pulls/${lease.pr}`) as Pull
      if (pull.state !== 'open' || pull.head?.sha !== lease.head)
        return { kind: 'denied', denial: technical('stale_head', `#${lease.pr} is ${pull.state ?? 'unknown'} at ${pull.head?.sha ?? 'no head'}, the lease is for ${lease.head}`) }
      if (pull.base?.ref !== MAIN_BRANCH)
        return { kind: 'denied', denial: technical('wrong_base', `#${lease.pr} targets ${pull.base?.ref ?? 'no base'}, not ${MAIN_BRANCH}`) }
      const mergeable = MERGEABLE_OF_STATE[pull.mergeable_state ?? '']
      if (mergeable === undefined)
        return { kind: 'denied', denial: technical('not_mergeable', `#${lease.pr} is ${pull.mergeable_state ?? 'not computed yet'}`) }
      if (mergeable === 'dirty' && this.parts.mergeMain !== undefined)
        return { kind: 'conflicting' }
      if (mergeable === 'dirty')
        return { kind: 'denied', denial: technical('not_behind', `#${lease.pr} is dirty, and this update node merges no main into a card tree, so an update-branch cannot take it`) }
      return { kind: 'ready', before: { verdict: verdictOf(meter, lease.head!), files: diffOf(meter, lease.pr!) } }
    }
    catch (error) {
      return { kind: 'denied', denial: technical('github_error', messageOf(error)) }
    }
  }

  private requested(lease: Lease): UpdateDenial | null {
    let response
    try {
      response = this.parts.put(`${REPO}/pulls/${lease.pr}/update-branch`, { expected_head_sha: lease.head! })
    }
    catch (error) {
      this.executed(lease, UPDATE_COMMAND, { ok: false, error: messageOf(error) })
      return technical('github_error', messageOf(error))
    }
    this.executed(lease, UPDATE_COMMAND, { ok: response.status === UPDATED_STATUS, status: response.status })
    if (response.status === STALE_HEAD_ON_UPDATE)
      return technical('stale_head', `GitHub answered ${response.status}: the head of #${lease.pr} is no longer ${lease.head}`)
    return response.status === UPDATED_STATUS ? null : technical('github_error', `GitHub answered ${response.status} to the update of #${lease.pr}`)
  }

  private newHead(lease: Lease): string | null {
    const poll = pollHead({
      from: lease.head!,
      read: () => (this.meter().get(`${REPO}/pulls/${lease.pr}`) as Pull).head?.sha,
      settle: () => this.parts.settle(),
      reads: HEAD_READS,
    })
    return poll.kind === 'moved' ? poll.head : null
  }

  private unclean(lease: Lease, before: Before, to: string): string | null {
    try {
      const meter = this.meter()
      return cleanUpdate({ from: lease.head!, to, parents: parentsOf(meter, to), before: before.files, after: diffOf(meter, lease.pr!) })
    }
    catch (error) {
      return messageOf(error)
    }
  }

  private carry(lease: Lease, before: Before, to: string | null): Carry {
    if (to === null)
      return { carried: null, why: `the head of #${lease.pr} had not moved after ${HEAD_READS} reads`, clean: false }
    const unclean = this.unclean(lease, before, to)
    if (unclean !== null)
      return { carried: null, why: unclean, clean: false }
    if (before.verdict === null)
      return { carried: null, why: `${lease.head} had no verdict to carry`, clean: true }
    this.parts.tasks.assertHeld(lease)
    try {
      this.parts.publish({ commit: to, state: STATE_OF_VERDICT[before.verdict], context: REVIEW_STATUS_CONTEXT, description: `carried from ${lease.head} by a clean update-branch` })
    }
    catch (error) {
      this.executed(lease, 'publish', { ok: false, error: messageOf(error) })
      return { carried: null, why: messageOf(error), clean: true }
    }
    this.executed(lease, 'publish', { ok: true })
    return { carried: before.verdict, rules_version: this.carriedRulesVersion(lease, before.verdict), clean: true }
  }

  private carriedRulesVersion(lease: Lease, verdict: VerdictOnHead): number | null {
    const recorded = recordedVerdictOn(this.parts.repository.events, lease.pr!, lease.head!)
    return recorded?.verdict === verdict ? recorded.rulesVersion : null
  }

  private updated(lease: Lease, before: Before): UpdateOutcome {
    const to = this.newHead(lease)
    return this.done(lease, to, this.carry(lease, before, to))
  }

  private conflicting(lease: Lease, card: CardFields | null): UpdateOutcome {
    if (card === null)
      return this.denied(lease, technical(this.parts.repository.mergeRefused, `card #${lease.cardId} has no admitted body, so its branch and touches are unknown`))
    this.allowed(lease, MERGE_MAIN_COMMAND)
    const merge = this.parts.mergeMain!(conflictingCardOf((cardId, files) => this.parts.cards.pathsOutsideTheBody(cardId, files.join('\n')), lease.cardId, card.branch, lease.head!))
    this.executed(lease, MERGE_MAIN_COMMAND, merge.kind === 'merged' ? { ok: true } : { ok: false, error: merge.kind === 'refused' ? merge.why : `conflicts inside the card's touches: ${merge.files.join(', ')}` })
    if (merge.kind === 'refused')
      return this.denied(lease, technical(this.parts.repository.mergeRefused, merge.why))
    if (merge.kind === 'inside')
      return this.denied(lease, technical(this.parts.repository.mergeRefused, insideTheTouchesLine(lease, merge.files)))
    const why = merge.tookMain.length === 0 ? `a merge of ${MAIN_BRANCH} into the card tree` : `a merge of ${MAIN_BRANCH} into the card tree that took ${MAIN_BRANCH} on ${merge.tookMain.join(', ')}`
    const carry: Carry = { carried: null, why, clean: false }
    const event: BusEventDraft = { ts: this.ts(), type: UPDATE_DONE, actor: lease.actor, cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${UPDATE_DONE}:${lease.taskKey}`, payload: { from: lease.head, to: merge.to, ...carry, tookMain: merge.tookMain, rebuilt: merge.rebuilt, task_key: lease.taskKey, lease_gen: lease.leaseGen }, legacy: false }
    this.parts.tasks.complete(this.ts(), lease, [event])
    return { kind: 'updated', taskKey: lease.taskKey, from: lease.head!, to: merge.to, carry }
  }

  private allowed(lease: Lease, command: UpdateCommand = UPDATE_COMMAND): void {
    this.parts.tasks.append({ ts: this.ts(), type: POLICY_ALLOWED, actor: 'policy', cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${POLICY_ALLOWED}:${lease.taskKey}:${lease.leaseGen}`, payload: { command, task_key: lease.taskKey, lease_gen: lease.leaseGen }, legacy: false })
  }

  private executed(lease: Lease, command: UpdateCommand, result: CommandResult): void {
    this.parts.tasks.append({ ts: this.ts(), type: COMMAND_EXECUTED, actor: lease.actor, cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${COMMAND_EXECUTED}:${lease.taskKey}:${lease.leaseGen}:${command}`, payload: { command, task_key: lease.taskKey, lease_gen: lease.leaseGen, ...result }, legacy: false })
  }

  private denied(lease: Lease, denial: UpdateDenial): UpdateOutcome {
    const ts = this.ts()
    const event: BusEventDraft = { ts, type: POLICY_DENIED, actor: 'policy', cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${POLICY_DENIED}:${lease.taskKey}:${lease.leaseGen}`, payload: { command: UPDATE_COMMAND, ...denial }, legacy: false }
    if (denial.reason === 'not_behind') {
      this.parts.tasks.complete(ts, lease, [event])
      return { kind: 'denied', taskKey: lease.taskKey, denial, next: this.parts.repository.completed }
    }
    if (WAIT_REASONS.has(denial.reason)) {
      this.parts.tasks.release(ts, lease, denial.reason, [event])
      return { kind: 'denied', taskKey: lease.taskKey, denial, next: 'queued' }
    }
    const next = this.parts.tasks.fail(ts, lease, { reason: denial.reason, withdraw: denial.reason === this.parts.repository.mergeRefused || WITHDRAWN_REASONS.has(denial.reason) }, [event])
    return { kind: 'denied', taskKey: lease.taskKey, denial, next }
  }
}
