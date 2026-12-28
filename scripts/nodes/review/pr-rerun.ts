import type { PushPolicy } from '../../../src/commands/attach/record.js'
import type { RerunRecords } from '../../core/pr/pull-request-records.js'
import type { CommandResult, GhResponse, GitHub, GitHubPut } from '../../ports/github.js'
import type { HungRun, WorkflowJob, WorkflowRun } from './ci-rerun-runs.js'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import path from 'node:path'
import { BOARD_ALARM, COMMAND_EXECUTED, POLICY_ALLOWED, POLICY_DENIED } from '../../core/events/events.js'
import { messageOf } from '../../core/layout/errors.js'
import { cardPrPolicy } from '../../policy/policy.js'
import { cancelRunEndpoint, jobsOfRunEndpoint, rerunFailedJobsEndpoint, rerunRunEndpoint, runsOnHeadEndpoint } from '../../ports/ci-reading.js'
import { HUNG_JOB_MINUTES, hungRunsToRerun, runsToRerun } from './ci-rerun-runs.js'
import { readPullOf } from './pr-close.js'

export const RERUN_COMMAND = 'rerun'
export const BODY_COMMAND = 'body'
const REPO = 'repos/{owner}/{repo}'
const RERUN_ACCEPTED = 201
const CANCEL_ACCEPTED = 202
const RUN_ENDED_ALREADY = 409
const PULL_WRITTEN = 200
const MINUTE_MS = 60_000
export const NO_RUN_BOUND_MS = 15 * MINUTE_MS
export const NO_RUN_ALARM = 'ci_no_run'

export interface ActionOutcome {
  done: boolean
  why: string
}

export interface CardPull {
  pr: number
  cardId: number
  head: string
  body: string
}

interface Written {
  result: CommandResult
  detail: string
  fields?: { runs: number[], run?: number }
  key?: string
}

type Prepared<W>
  = | { kind: 'denied', rule: string, detail: string }
    | { kind: 'failed', detail: string }
    | { kind: 'ready', write: W, detail: string }

export interface CardPrWriteParts {
  repository: RerunRecords
  gitHub: GitHub
  clock: () => Date
  pushPolicy?: () => PushPolicy
}

abstract class CardPrWrite<A, W> {
  protected abstract readonly command: string
  protected abstract readonly verb: string

  constructor(protected readonly parts: CardPrWriteParts) {}

  protected abstract prepare(pull: CardPull, asked: A): Prepared<W>
  protected abstract write(pull: CardPull, write: W): Written

  protected act(attempt: string, pr: number, asked: A): ActionOutcome {
    if (this.parts.pushPolicy?.() === 'none')
      return { done: false, why: `push policy none: the bus does not ${this.verb} PR #${pr}` }
    const read = readPullOf(this.parts.gitHub, pr)
    if (typeof read === 'string')
      return { done: false, why: read }
    const verdict = cardPrPolicy({ pr, state: String(read.state ?? ''), headRef: String(read.head?.ref ?? ''), body: String(read.body ?? '') })
    if (verdict.kind === 'denied')
      return this.denied(attempt, pr, null, verdict.rule, verdict.detail)
    const pull: CardPull = { pr, cardId: verdict.cardId, head: String(read.head?.sha ?? ''), body: String(read.body ?? '') }
    const prepared = this.prepared(pull, asked)
    if (prepared.kind === 'failed')
      return { done: false, why: prepared.detail }
    if (prepared.kind === 'denied')
      return this.denied(attempt, pr, pull.cardId, prepared.rule, prepared.detail)
    this.record(attempt, pr, pull.cardId, POLICY_ALLOWED, this.keyOf(POLICY_ALLOWED, attempt), { command: this.command, rule: verdict.rule, detail: prepared.detail })
    const written = this.written(pull, prepared.write)
    this.record(attempt, pr, pull.cardId, COMMAND_EXECUTED, written.key ?? this.keyOf(COMMAND_EXECUTED, attempt), { command: this.command, ...written.result, ...written.fields })
    return { done: written.result.ok, why: written.detail }
  }

  private prepared(pull: CardPull, asked: A): Prepared<W> {
    try {
      return this.prepare(pull, asked)
    }
    catch (error) {
      return { kind: 'failed', detail: `could not ${this.verb} PR #${pull.pr}: ${messageOf(error)}` }
    }
  }

  private written(pull: CardPull, write: W): Written {
    try {
      return this.write(pull, write)
    }
    catch (error) {
      return { result: { ok: false, error: messageOf(error) }, detail: `could not ${this.verb} PR #${pull.pr}: ${messageOf(error)}` }
    }
  }

  private denied(attempt: string, pr: number, cardId: number | null, rule: string, detail: string): ActionOutcome {
    this.record(attempt, pr, cardId, POLICY_DENIED, `${this.keyOf(POLICY_DENIED, attempt)}:${rule}`, { command: this.command, kind: 'authority', rule, detail })
    return { done: false, why: detail }
  }

  private keyOf(type: string, attempt: string): string {
    return `${type}:${this.command}:${attempt}`
  }

  private record(attempt: string, pr: number, cardId: number | null, type: string, dedupeKey: string, payload: Record<string, unknown>): void {
    const actor = type === COMMAND_EXECUTED ? `worker:${this.command}-pr:bus` : 'policy'
    this.parts.repository.append({ ts: this.parts.clock().toISOString(), type, actor, cardId, pr, head: null, dedupeKey, payload: { ...payload, attempt }, legacy: false })
  }
}

function answerMessage(response: GhResponse): string {
  const message = (response.body as { message?: unknown } | null)?.message
  return typeof message === 'string' ? `: ${message}` : ''
}

function hungLine(hung: readonly HungRun[]): string {
  return hung.map(({ run, jobs }) => `${String(run.id)} (${jobs.join(', ')})`).join('; ')
}

type CiWrite
  = | { kind: 'rerun', ids: number[] }
    | { kind: 'hung', hung: HungRun[] }
    | { kind: 'restart' }

export function ciRestartKeyOf(pr: number, head: string): string {
  return `${COMMAND_EXECUTED}:${RERUN_COMMAND}:restart:${pr}:${head}`
}

export class CiRerunner extends CardPrWrite<null, CiWrite> {
  protected readonly command = RERUN_COMMAND
  protected readonly verb = 're-run the failed jobs of'

  constructor(parts: CardPrWriteParts, private readonly post: GitHubPut, private readonly patch: GitHubPut, private readonly boundMs = NO_RUN_BOUND_MS) {
    super(parts)
  }

  rerun(attempt: string, pr: number): ActionOutcome {
    return this.act(attempt, pr, null)
  }

  protected prepare(pull: CardPull): Prepared<CiWrite> {
    const response = this.parts.gitHub(runsOnHeadEndpoint(pull.head))
    if (response.status !== 200)
      return { kind: 'failed', detail: `GitHub answered ${response.status} to the read of the runs on ${pull.head}${answerMessage(response)}` }
    const onHead = (response.body as { workflow_runs?: WorkflowRun[] } | null)?.workflow_runs ?? []
    if (onHead.length === 0)
      return this.noRunOnHead(pull)
    const chosen = runsToRerun(onHead)
    if (chosen.kind === 'none')
      return this.hungOnHead(pull, onHead)
    if (chosen.kind === 'again')
      return this.rerunBefore(pull, chosen.run)
    return { kind: 'ready', write: { kind: 'rerun', ids: chosen.ids }, detail: `the failed or cancelled runs ${chosen.ids.join(', ')} on the head ${pull.head} of PR #${pull.pr}, each at its first attempt` }
  }

  protected write(pull: CardPull, write: CiWrite): Written {
    if (write.kind === 'restart')
      return this.restarted(pull)
    return write.kind === 'hung' ? this.cancelledAndRerun(pull, write.hung) : this.rerunAll(pull, write.ids)
  }

  private rerunBefore(pull: CardPull, run: WorkflowRun): Prepared<CiWrite> {
    return { kind: 'denied', rule: 'already_rerun', detail: `run ${String(run.id)} on the head ${pull.head} of PR #${pull.pr} is at attempt ${String(run.run_attempt)}; a second re-run is the owner's` }
  }

  private jobsOf(run: WorkflowRun): WorkflowJob[] {
    const response = this.parts.gitHub(jobsOfRunEndpoint(Number(run.id)))
    if (response.status !== 200)
      throw new Error(`GitHub answered ${response.status} to the read of the jobs of run ${String(run.id)}${answerMessage(response)}`)
    return (response.body as { jobs?: WorkflowJob[] } | null)?.jobs ?? []
  }

  private hungOnHead(pull: CardPull, onHead: readonly WorkflowRun[]): Prepared<CiWrite> {
    const chosen = hungRunsToRerun(onHead, run => this.jobsOf(run), this.parts.clock().getTime())
    if (chosen.kind === 'none')
      return { kind: 'denied', rule: 'no_failed_run', detail: `no run on the head ${pull.head} of PR #${pull.pr} failed or was cancelled with nothing newer of its workflow going, and no job of one is unfinished past ${HUNG_JOB_MINUTES} minutes or its own longer limit, so nothing is re-run` }
    if (chosen.kind === 'again')
      return this.rerunBefore(pull, chosen.run)
    return { kind: 'ready', write: { kind: 'hung', hung: chosen.hung }, detail: `the runs with a hung job on the head ${pull.head} of PR #${pull.pr}, each at its first attempt: ${hungLine(chosen.hung)}` }
  }

  private noRunOnHead(pull: CardPull): Prepared<CiWrite> {
    const now = this.parts.clock().getTime()
    const observedAt = this.parts.repository.headObservedAt(pull.pr, pull.head)
    if (observedAt === null || now - Date.parse(observedAt) < this.boundMs)
      return { kind: 'denied', rule: 'no_run_yet', detail: `no workflow run on the head ${pull.head} of PR #${pull.pr} yet, and the bus has seen that head for less than ${this.boundMinutes()} minutes, so CI is not started yet` }
    const restartedAt = this.parts.repository.recordedAt(ciRestartKeyOf(pull.pr, pull.head))
    if (restartedAt === null)
      return { kind: 'ready', write: { kind: 'restart' }, detail: `no workflow run on the head ${pull.head} of PR #${pull.pr} past ${this.boundMinutes()} minutes, so the PR is closed and reopened to start CI through its pull_request trigger` }
    if (now - Date.parse(restartedAt) < this.boundMs)
      return { kind: 'denied', rule: 'no_run_yet', detail: `the bus closed and reopened PR #${pull.pr} at ${restartedAt} to start CI on the head ${pull.head} and no workflow run is there yet; it waits ${this.boundMinutes()} minutes before the alarm` }
    const detail = `PR #${pull.pr} head ${pull.head} has no workflow run past ${this.boundMinutes()} minutes; the bus closed and reopened it at ${restartedAt} to start CI and does not start it a second time`
    this.alarm(pull, 'no_run', detail)
    return { kind: 'denied', rule: 'no_run_on_head', detail }
  }

  private alarm(pull: CardPull, cause: string, detail: string): void {
    this.parts.repository.append({ ts: this.parts.clock().toISOString(), type: BOARD_ALARM, actor: `worker:${this.command}-pr:bus`, cardId: pull.cardId, pr: pull.pr, head: pull.head, dedupeKey: `${BOARD_ALARM}:${NO_RUN_ALARM}:${cause}:${pull.pr}:${pull.head}`, payload: { reason: NO_RUN_ALARM, cause, ref: pull.head, detail }, legacy: false })
  }

  private boundMinutes(): number {
    return Math.round(this.boundMs / MINUTE_MS)
  }

  private restarted(pull: CardPull): Written {
    for (const state of ['closed', 'open']) {
      const response = this.patch(`${REPO}/pulls/${pull.pr}`, { state })
      if (response.status === PULL_WRITTEN)
        continue
      const detail = `GitHub answered ${response.status} to setting PR #${pull.pr} ${state} to start CI on the head ${pull.head}${answerMessage(response)}`
      if (state === 'open')
        this.alarm(pull, 'left_closed', `PR #${pull.pr} head ${pull.head} was closed to start CI and is left closed: ${detail}`)
      return { result: { ok: false, status: response.status }, detail }
    }
    return { result: { ok: true, status: PULL_WRITTEN }, key: ciRestartKeyOf(pull.pr, pull.head), detail: `closed and reopened PR #${pull.pr} to start CI on the head ${pull.head}, which had no workflow run past ${this.boundMinutes()} minutes` }
  }

  private cancelledAndRerun(pull: CardPull, hung: HungRun[]): Written {
    const runs = hung.map(({ run }) => Number(run.id))
    for (const id of runs) {
      const cancel = this.post(cancelRunEndpoint(id), {})
      if (cancel.status !== CANCEL_ACCEPTED && cancel.status !== RUN_ENDED_ALREADY)
        return { result: { ok: false, status: cancel.status }, fields: { runs, run: id }, detail: `GitHub answered ${cancel.status} to the cancel of run ${id} with a hung job on PR #${pull.pr}${answerMessage(cancel)}` }
      const rerun = this.post(rerunRunEndpoint(id), {})
      if (rerun.status === RERUN_ACCEPTED)
        continue
      const ending = cancel.status === CANCEL_ACCEPTED ? '; its cancel is accepted, so ask ci.rerun again once the run has ended' : ''
      return { result: { ok: false, status: rerun.status }, fields: { runs, run: id }, detail: `GitHub answered ${rerun.status} to the re-run of run ${id} with a hung job on PR #${pull.pr}${answerMessage(rerun)}${ending}` }
    }
    return { result: { ok: true, status: RERUN_ACCEPTED }, fields: { runs }, detail: `cancelled and re-ran the runs with a hung job on the head ${pull.head} of PR #${pull.pr}: ${hungLine(hung)}` }
  }

  private rerunAll(pull: CardPull, ids: number[]): Written {
    for (const id of ids) {
      const response = this.post(rerunFailedJobsEndpoint(id), {})
      if (response.status !== RERUN_ACCEPTED)
        return { result: { ok: false, status: response.status }, fields: { runs: ids, run: id }, detail: `GitHub answered ${response.status} to the re-run of the failed jobs of run ${id} on PR #${pull.pr}${answerMessage(response)}` }
    }
    return { result: { ok: true, status: RERUN_ACCEPTED }, fields: { runs: ids }, detail: `re-ran the failed jobs of runs ${ids.join(', ')} on the head ${pull.head} of PR #${pull.pr}` }
  }
}

export class PrBodyFileAppender extends CardPrWrite<string, string> {
  protected readonly command = BODY_COMMAND
  protected readonly verb = 'change the body of'

  constructor(parts: CardPrWriteParts, private readonly patch: GitHubPut, private readonly treeOf: (cardId: number) => string) {
    super(parts)
  }

  append(attempt: string, pr: number, file: string): ActionOutcome {
    return this.act(attempt, pr, file)
  }

  protected prepare(pull: CardPull, file: string): Prepared<string> {
    const tree = this.treeOf(pull.cardId)
    if (!path.isAbsolute(file) || !existsSync(file) || !statSync(file).isFile() || !existsSync(tree) || !insideOf(realpathSync(tree), realpathSync(file)))
      return { kind: 'denied', rule: 'outside_tree', detail: `${file} is not a file in the tree ${tree} of card #${pull.cardId}` }
    const text = readFileSync(file, 'utf8').trim()
    if (text === '')
      return { kind: 'denied', rule: 'empty_file', detail: `${file} is empty, so nothing is appended to PR #${pull.pr}` }
    if (pull.body.includes(text))
      return { kind: 'denied', rule: 'already_held', detail: `the body of PR #${pull.pr} already holds the text of ${file}` }
    return { kind: 'ready', write: text, detail: `${file} is in the tree of card #${pull.cardId} and not yet in the body of PR #${pull.pr}` }
  }

  protected write(pull: CardPull, text: string): Written {
    const response = this.patch(`${REPO}/pulls/${pull.pr}`, { body: `${pull.body}\n\n${text}` })
    return response.status === 200
      ? { result: { ok: true, status: 200 }, detail: `appended the file to the body of PR #${pull.pr}` }
      : { result: { ok: false, status: response.status }, detail: `GitHub answered ${response.status} to the write of the body of PR #${pull.pr}${answerMessage(response)}` }
  }
}

function insideOf(tree: string, file: string): boolean {
  const relative = path.relative(tree, file)
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}
