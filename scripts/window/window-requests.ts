import type { CardReads } from '../core/card/card-reads.js'
import type { Invoker } from '../owner/channel.js'
import type { ClosedPr, Pull } from '../ports/snapshot.js'
import type { DeliveredFacts, PullReading } from './delivered-close.js'
import type { WindowRequestRepository } from './requests/context.js'
import type { LimitEvent } from './requests/limit.js'
import type { GitHub, StoredEvent } from './requests/reach.js'
import type { RequestOutcome, RequestPayload, RequestTools } from './requests/request.js'
import type { SessionOwner } from './window-heartbeat.js'
import { randomUUID } from 'node:crypto'
import os from 'node:os'
import process from 'node:process'
import { holdEndOf } from '../core/card/card-hold.js'
import { STANDING_FLAG } from '../core/command-registry/consumer-commands.js'
import { BUS_REQUEST_COMMAND, DECISIONS_DROP_REQUEST, decisionsDropAskOf } from '../core/command-registry/owner-commands.js'
import { OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED } from '../core/events/events.js'
import { windowQuestion } from '../core/ports/bus-questions.js'
import { machineDir } from '../core/quality/machine-sessions.js'
import { invokerOf, ownerIdentityRefusal, sayToOwnerChannel } from '../owner/channel.js'
import { absorbedWitnessDenial } from '../policy/witness-denial.js'
import { sessionOfAnyClient } from '../ports/client/index.js'
import { LOOP_PID_VARIABLE, WINDOW_MARK, WINDOW_VARIABLE, windowModeOf } from '../ports/session.js'
import { closedPrOf } from '../ports/snapshot.js'
import { DELIVERED_KIND, deliveredClose, pullReadingOf } from './delivered-close.js'
import { EITHER_JOURNAL, heldCardIn, RequestContext } from './requests/context.js'
import { dispatchRequest } from './requests/index.js'
import { applyLimit, LIMIT_REQUEST, LIMIT_USAGE, limitEventKey, limitGivenOf } from './requests/limit.js'
import { ANSWER_SOURCE, cardIdOf, declaredPayload, FACTORY_MODES, ghApi, isFactoryMode, isFullSha, isOwnerMoveRequest, isOwnerWaitNeed, LEASED, listFlagOf, openPrOfCard, OWNER_WAIT_NEEDS, ownerChannelOf, ownerMoveCommand, ownerMoveOf, ownerMoveRequestOf, ownerMoveUsage, parseTaken, POLICY_DENIED, prOf, QUEUE_ACTOR, readReleaseVersion, REQUEST_DONE, REQUEST_REFUSED, WINDOW_REQUEST } from './requests/reach.js'
import { ENDED_CARDS, foreignIdsOf, HEAD_WORD, isRequestKind, OWNER_ANSWER_USAGE, PLAN_OPS, text, unknownRequestKind } from './requests/request.js'

export { ALLOW_MERGE_RECORD, allowMergeRuleInForce } from './requests/allow-merge.js'
export { optionSaid } from './requests/asked-question.js'
export type { OpenOwnerStop, RequestBusReads, RequestBusWrites, WindowRequestBus, WindowRequestRepository } from './requests/context.js'
export { ANSWER_SOURCE } from './requests/reach.js'
export { HEAD_WORD, isRequestKind, OWNER_WORD_NEEDED, PLAN_OPS, REQUEST_KINDS, TAKEOVER_AFTER_MINUTES } from './requests/request.js'
export type { CardTask, Executed, RequestKind, RequestOutcome, RequestTools } from './requests/request.js'
export { requestRepositoryOver } from './requests/rules.js'

const AMEND_LIST_SEPARATOR = '\n'
const PLAN_FLAGS = ['op', 'plan', 'title', 'goal', 'file', 'gate', 'card'] as const
const DECISION_FLAGS: ReadonlyMap<string, string> = new Map([['--card', 'cards'], ['--supersedes', 'supersedes'], ['--release', 'release'], ['--until', 'until'], ['--from', 'from']])
export const REQUEST_RULE = 'window_request'
export const PREFIX = '[bus:request] '
export const USAGE = `usage: ${BUS_REQUEST_COMMAND} tree.cut --card <N> | amend --card <N> [--touches +<path>,-<path>] [--add-witness <witness>]... [--remove-witness <witness>]... [--owner-words <the owner's words>] [--depends +#<N>,-#<N>] [--priority p0|p1|p2|none] [--clear-unclear <field>]... [--revive] [--auto-confirm] | allow-merge --pr <N> --head <sha>|${HEAD_WORD} --dry-run <reviewer session> | close-pr|reopen-pr --pr <N> --card <N> --reason <text> | pr.body --pr <N> [--file <absolute path in the card tree>] | ci.rerun --pr <N> | requeue --task <task_key> [--keep-tree] | mode --set ${FACTORY_MODES.join('|')} | plan --op ${[...PLAN_OPS.keys()].join('|')} [--plan <id>] [--title <text>] [--goal <text>] [--file <absolute plan file>] [--gate <word>] [--card <N>] | owner.wait --need ${OWNER_WAIT_NEEDS.join('|')} --text <what the owner decides> [--command <line>] [--card <N>] [--pr <N>] [--option "<label>: <effect>"]... [--recommended <option number>] | owner.wait.close --id Q<N> --answer "<option> [comment]" | decisions:add --from ${ANSWER_SOURCE} [--supersedes D-M]... [--card #N]... [--release <plan id>] [--until <YYYY-MM-DDTHH:MMZ>] [${STANDING_FLAG}] "[owner] <decision>" | ${DECISIONS_DROP_REQUEST} D-N [D-M ...] [--reason "<why>"] [--yes] | hold --card <N> --reason <why the owner holds it> [--until-merged #<N>] [--until <ISO time with its zone>] | release --card <N> | takeover --card <N> --reason <why the bus has no route for it> | drop --card <N> --reason <why a card with no body is dropped> | ${DELIVERED_KIND} --card <N> --pr <merged PR that delivered it> --reason <text> | numbers.foreign --ids <card ids of another factory's row, comma separated> | ${ownerMoveUsage()} | ${LIMIT_USAGE}`

const BY_HAND = 'by-hand'
const SQLITE_BUSY = 5
const PRIMARY_RESULT_CODE = 0xFF

function isBusBusy(error: unknown): boolean {
  const code = (error as { errcode?: unknown } | null)?.errcode
  return typeof code === 'number' && (code & PRIMARY_RESULT_CODE) === SQLITE_BUSY
}
export const HELP_FLAGS = ['--help', '-h']
const ANSWERED_REQUEST = { prefix: `${WINDOW_REQUEST}:`, suffix: ':answered' }

export function requestFromWindow(bus: WindowRequestRepository, ts: string, session: string, request: RequestPayload): number {
  const dedupeKey = `${WINDOW_REQUEST}:${session}:${ts}:${randomUUID()}`
  const cardId = cardIdOf(request.card)
  const pr = prOf(request.pr)
  const head = isFullSha(request.head) ? request.head : null
  bus.appendEvent({ ts, type: WINDOW_REQUEST, actor: `${bus.windowActor}${session}`, cardId, pr, head, dedupeKey, payload: declaredPayload(WINDOW_REQUEST, request), legacy: false })
  return bus.storedByKey(dedupeKey)!.id
}

const DECISION_NEED = 'decision'

function unclosedDecisionWaitWithText(bus: WindowRequestRepository, text: string): string | null {
  const closedEvents = bus.events({ types: [OWNER_WAIT_CLOSED], legacy: EITHER_JOURNAL }).map(closed => closed.data?.id)
  const closed = new Set<unknown>([...bus.cards().closedWaitIds(), ...closedEvents])
  const opened = bus.events({ types: [OWNER_WAIT_OPENED], valid: true })
    .find(event => event.data?.need === DECISION_NEED && event.data.text === text && !closed.has(event.data.id))
  return opened === undefined ? null : String(opened.data?.id)
}

export function openWindowQuestion(bus: WindowRequestRepository, ts: string, session: string, question: string): string {
  return bus.inTransaction(() => {
    const open = unclosedDecisionWaitWithText(bus, question)
    if (open !== null)
      return open
    const request = requestFromWindow(bus, ts, session, { kind: 'owner.wait', need: 'decision', text: question })
    const id = bus.openOwnerWait(ts, QUEUE_ACTOR, { need: 'decision', question: windowQuestion({ need: 'decision', text: question, card: null, pr: null }), request, lift: { on: ['owner-answer'] } })
    bus.appendEvent({ ts, type: REQUEST_DONE, actor: QUEUE_ACTOR, cardId: null, pr: null, head: null, dedupeKey: `${WINDOW_REQUEST}:${request}:answered`, payload: { request, kind: 'owner.wait', detail: `opened ${id}` }, legacy: false })
    return id
  })
}

export function pendingRequests(bus: WindowRequestRepository): StoredEvent[] {
  return bus.unanswered(WINDOW_REQUEST, ANSWERED_REQUEST).map(({ id, ts, type, actor, card_id, pr, head, dedupe_key, payload }) => ({ id, ts, type, actor, card_id, pr, head, dedupe_key, payload }))
}

export class WindowRequestRunner {
  private readonly context: RequestContext

  constructor(private readonly bus: WindowRequestRepository, clock: () => Date, private readonly tools: RequestTools, ownerChannel: string = ownerChannelOf(os.homedir()), releaseVersion: () => string | null = () => readReleaseVersion(), repository: string = process.cwd(), gitHub: GitHub = ghApi(repository)) {
    this.context = new RequestContext(bus, clock, tools, ownerChannel, releaseVersion, repository, gitHub)
  }

  run(): RequestOutcome[] {
    const answered = pendingRequests(this.bus).map(request => this.answer(request))
    this.tools.closeDropped()
    this.tools.settleDecisions?.()
    return answered
  }

  private answer(request: StoredEvent): RequestOutcome {
    const payload = JSON.parse(request.payload) as RequestPayload
    const outcome = this.executeOrRefuse(request.id, payload)
    const ts = this.context.now()
    const { port } = this.context
    port.inTransaction(() => {
      const type = outcome.kind === 'done' ? REQUEST_DONE : REQUEST_REFUSED
      port.appendEvent({ ts, type, actor: QUEUE_ACTOR, cardId: request.card_id, pr: request.pr, head: request.head, dedupeKey: `${WINDOW_REQUEST}:${request.id}:answered`, payload: { request: request.id, kind: payload.kind ?? null, detail: outcome.detail, ...(outcome.kind === 'owner' ? { owner: true } : {}) }, legacy: false })
      if (outcome.kind === 'owner')
        port.appendEvent({ ts, type: POLICY_DENIED, actor: QUEUE_ACTOR, cardId: request.card_id, pr: request.pr, head: request.head, dedupeKey: `${POLICY_DENIED}:${WINDOW_REQUEST}:${request.id}`, payload: { kind: 'authority', rule: REQUEST_RULE, command: `${WINDOW_REQUEST} ${String(payload.kind)}`, detail: outcome.detail }, legacy: false })
    })
    return outcome
  }

  private executeOrRefuse(request: number, payload: RequestPayload): RequestOutcome {
    try {
      return this.execute(request, payload)
    }
    catch (error) {
      if (isBusBusy(error))
        throw error
      return { kind: 'refused', request, detail: error instanceof Error ? error.message : String(error) }
    }
  }

  private execute(request: number, payload: RequestPayload): RequestOutcome {
    const kind = payload.kind
    if (kind === DELIVERED_KIND)
      return this.closeDelivered(request, payload)
    if (!isRequestKind(kind))
      return { kind: 'refused', request, detail: unknownRequestKind(kind) }
    const executed = dispatchRequest(this.context, kind, request, payload)
    return { kind: executed.done ? 'done' : 'refused', request, detail: executed.why }
  }

  private closeDelivered(request: number, payload: RequestPayload): RequestOutcome {
    const [cardId, pr, reason] = [cardIdOf(payload.card), prOf(Number(payload.pr)), text(payload.reason)]
    if (cardId === null || pr === null || reason === null)
      return { kind: 'refused', request, detail: `${DELIVERED_KIND} needs a card, the merged PR that delivered it and the reason` }
    const ask = { request, cardId, pr, reason, actor: this.context.actorOf(request), ts: this.context.now() }
    const reading = this.context.observed(pr) === undefined ? pullOnGitHub(this.context.gitHub, pr) : null
    const verdict = deliveredClose(ask, this.deliveredFacts(cardId, pr, reading))
    const { port } = this.context
    if (!verdict.done) {
      if (verdict.ask !== undefined)
        port.appendEvent(verdict.ask)
      return { kind: 'refused', request, detail: verdict.why }
    }
    const onGitHub = reading?.kind === 'answered' ? reading : null
    const unrecordedClose = onGitHub?.closed == null ? [] : [port.closedPrEvent(ask.ts, onGitHub.closed)]
    port.inTransaction(() => {
      for (const event of [...unrecordedClose, ...verdict.events])
        port.appendEvent(event)
    })
    return { kind: 'done', request, detail: `${verdict.why}${ownerOfTheDelivery(cardId, onGitHub?.closed ?? null)}` }
  }

  private deliveredFacts(cardId: number, pr: number, reading: PullReading<DeliveringPr> | null): DeliveredFacts {
    const card = this.context.heldCard(cardId)
    const observed = this.context.observed(pr)
    const closedOnGitHub = reading?.kind === 'answered' ? reading.closed : null
    const session = this.context.openSessionOf(cardId)
    const task = this.context.liveTask(cardId)
    const leased = task?.state === LEASED ? `task ${task.task_key} is leased` : null
    return {
      cardState: card?.state ?? null,
      held: card !== null,
      ended: ENDED_CARDS.has(card?.state),
      hasBody: this.bus.bodyOf(cardId) !== null,
      prState: observed?.state ?? (reading?.kind === 'answered' ? reading.state : null),
      unreadPull: reading?.kind === 'unread' ? reading.unread : null,
      openPr: openPrOfCard(this.bus, cardId),
      liveSession: session === null ? leased : `the session started at event ${session} is open`,
      blocks: dependentsOf(this.context.cards, cardId),
      unwitnessed: absorbedWitnessDenial(this.bus.witnessRecords(), cardId, pr, observed?.head ?? closedOnGitHub?.head ?? null),
    }
  }
}

function isPull(body: unknown): body is Pull {
  const pull = body as Partial<Pull> | null
  return typeof pull?.state === 'string' && typeof pull.number === 'number' && typeof pull.head === 'object' && pull.head !== null
}

interface DeliveringPr extends ClosedPr {
  head: string
}

function pullOnGitHub(gitHub: GitHub, pr: number): PullReading<DeliveringPr> {
  return pullReadingOf(() => gitHub(`repos/{owner}/{repo}/pulls/${pr}`), isPull, pull => ({ ...closedPrOf(pull), head: pull.head.sha }))
}

function ownerOfTheDelivery(cardId: number, closed: ClosedPr | null): string {
  return closed?.cardId == null || closed.cardId === cardId ? '' : `; PR #${closed.pr} is the PR of card #${closed.cardId}, which keeps it`
}

function dependentsOf(cards: CardReads, cardId: number): number[] {
  return cards.cardBodyLanes()
    .filter(body => body.depends.some(depend => cardIdOf(depend) === cardId) && !ENDED_CARDS.has(heldCardIn(cards, body.card_id)?.state))
    .map(body => body.card_id)
}

function decisionRequestOf(argv: readonly string[]): RequestPayload | null {
  const fields: Record<string, string[]> = { cards: [], supersedes: [], release: [], until: [], from: [] }
  const texts: string[] = []
  for (let at = 1; at < argv.length; at += 1) {
    const field = DECISION_FLAGS.get(argv[at]!)
    if (field !== undefined && argv[at + 1] !== undefined) {
      fields[field]!.push(argv[at + 1]!)
      at += 1
    }
    else if (argv[at]!.startsWith('--') && argv[at] !== STANDING_FLAG) {
      return null
    }
    else if (argv[at] !== STANDING_FLAG) {
      texts.push(argv[at]!)
    }
  }
  const { cards, supersedes, release, until, from } = fields
  if (texts.length !== 1 || from!.length !== 1 || release!.length > 1 || until!.length > 1)
    return null
  return { kind: 'decisions:add', text: texts[0], from: from![0], cards, supersedes, ...(release!.length === 0 ? {} : { release: release![0] }), ...(until!.length === 0 ? {} : { until: until![0] }), ...(argv.includes(STANDING_FLAG) ? { standing: true } : {}) }
}

function flag(argv: readonly string[], name: string): string | undefined {
  const at = argv.indexOf(name)
  return at === -1 ? undefined : argv[at + 1]
}

function amendRequestOf(argv: readonly string[]): RequestPayload | null {
  const card = cardIdOf(flag(argv, '--card'))
  if (card === null)
    return null
  const addWitnesses = listFlagOf(argv, 'add-witness', AMEND_LIST_SEPARATOR)?.split(AMEND_LIST_SEPARATOR)
  const removeWitnesses = listFlagOf(argv, 'remove-witness', AMEND_LIST_SEPARATOR)?.split(AMEND_LIST_SEPARATOR)
  const clearUnclear = listFlagOf(argv, 'clear-unclear', AMEND_LIST_SEPARATOR)?.split(AMEND_LIST_SEPARATOR)
  const fields = { touches: listFlagOf(argv, 'touches'), depends: listFlagOf(argv, 'depends'), add_witness: addWitnesses, remove_witness: removeWitnesses, owner_words: flag(argv, '--owner-words'), priority: flag(argv, '--priority'), clear_unclear: clearUnclear }
  return { kind: 'amend', card, ...Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)), ...(argv.includes('--revive') ? { revive: true } : {}), ...(argv.includes('--auto-confirm') ? { auto_confirm: true } : {}) }
}

export function requestOf(argv: readonly string[]): RequestPayload | null {
  const kind = argv[0]
  if (kind === undefined || kind.startsWith('--'))
    return null
  if (kind === 'tree.cut') {
    const card = cardIdOf(flag(argv, '--card'))
    return card === null ? null : { kind, card }
  }
  if (kind === 'amend')
    return amendRequestOf(argv)
  if (kind === 'allow-merge') {
    const [pr, head, dryRun] = [prOf(Number(flag(argv, '--pr'))), flag(argv, '--head'), flag(argv, '--dry-run')]
    return pr === null || (head !== HEAD_WORD && !isFullSha(head)) || dryRun === undefined ? null : { kind, pr, head, dry_run: dryRun }
  }
  if (kind === 'close-pr' || kind === 'reopen-pr') {
    const [pr, card, reason] = [prOf(Number(flag(argv, '--pr'))), cardIdOf(flag(argv, '--card')), flag(argv, '--reason')]
    return pr === null || card === null || reason === undefined ? null : { kind, pr, card, reason }
  }
  if (kind === 'order.move') {
    const [pr, before] = [prOf(Number(flag(argv, '--pr'))), flag(argv, '--before')]
    return pr === null ? null : { kind, pr, ...(before === undefined ? {} : { before: Number(before) }) }
  }
  if (kind === 'pr.body' || kind === 'ci.rerun') {
    const [pr, file] = [prOf(Number(flag(argv, '--pr'))), kind === 'pr.body' ? flag(argv, '--file') : undefined]
    return pr === null ? null : { kind, pr, ...(file === undefined ? {} : { file }) }
  }
  if (kind === 'requeue') {
    const task = flag(argv, '--task')
    return task === undefined ? null : { kind, task_key: task, ...(argv.includes('--keep-tree') ? { keep_tree: true } : {}) }
  }
  if (kind === 'mode')
    return isFactoryMode(flag(argv, '--set')) ? { kind, mode: flag(argv, '--set') } : null
  if (kind === 'owner.wait') {
    const need = flag(argv, '--need')
    const waitText = flag(argv, '--text')
    const fields = { command: flag(argv, '--command'), card: cardIdOf(flag(argv, '--card')) ?? undefined, pr: prOf(Number(flag(argv, '--pr'))) ?? undefined, options: listFlagOf(argv, 'option', AMEND_LIST_SEPARATOR)?.split(AMEND_LIST_SEPARATOR), recommended: flag(argv, '--recommended') }
    return !isOwnerWaitNeed(need) || waitText === undefined ? null : { kind, need, text: waitText, ...Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) }
  }
  if (kind === 'owner.wait.close') {
    const id = flag(argv, '--id')
    const answer = flag(argv, '--answer')
    const from = flag(argv, '--from')
    return id === undefined || (answer === undefined && from === undefined) ? null : { kind, id, ...(answer === undefined ? {} : { answer }), ...(from === undefined ? {} : { from }) }
  }
  if (kind === 'decisions:add')
    return decisionRequestOf(argv)
  if (kind === DECISIONS_DROP_REQUEST) {
    const ask = decisionsDropAskOf(argv.slice(1))
    return ask === null ? null : { kind, decisions: ask.decisions, ...(ask.reason === null ? {} : { reason: ask.reason }), ...(ask.yes ? { yes: true } : {}) }
  }
  if (kind === 'hold' || kind === 'release') {
    const card = cardIdOf(flag(argv, '--card'))
    const reason = flag(argv, '--reason')
    const untilMerged = kind === 'hold' ? cardIdOf(flag(argv, '--until-merged')) : null
    const until = kind === 'hold' ? flag(argv, '--until') : undefined
    if (card === null || (kind === 'hold' && reason === undefined) || (until !== undefined && holdEndOf(until) === null))
      return null
    return { kind, card, ...(reason === undefined ? {} : { reason }), ...(untilMerged === null ? {} : { untilMerged }), ...(until === undefined ? {} : { until: holdEndOf(until)! }) }
  }
  if (kind === DELIVERED_KIND) {
    const [card, pr, reason] = [cardIdOf(flag(argv, '--card')), prOf(Number(flag(argv, '--pr'))), flag(argv, '--reason')]
    return card === null || pr === null || reason === undefined ? null : { kind, card, pr, reason }
  }
  if (kind === 'takeover' || kind === 'drop') {
    const card = cardIdOf(flag(argv, '--card'))
    const reason = flag(argv, '--reason')
    return card === null || reason === undefined ? null : { kind, card, reason }
  }
  if (kind === 'numbers.foreign') {
    const listed = parseTaken(flag(argv, '--ids') ?? '')
    const ids = listed.kind === 'taken' ? foreignIdsOf(listed.numbers) : null
    return ids === null ? null : { kind, ids }
  }
  if (kind === 'plan') {
    const given = PLAN_FLAGS.flatMap(name => flag(argv, `--${name}`) === undefined ? [] : [[name, flag(argv, `--${name}`)] as const])
    return { kind, ...Object.fromEntries(given) }
  }
  return isOwnerMoveRequest(kind) ? ownerMoveRequestOf(kind, argv) : { kind }
}

export function printUsage(out: (line: string) => void): void {
  out(`${PREFIX}${USAGE}`)
  out(`${PREFIX}${OWNER_ANSWER_USAGE}`)
}

function runLimitRequest(bus: WindowRequestRepository, argv: readonly string[], now: Date, session: string, out: (line: string) => void): number {
  const record = (event: LimitEvent): void => {
    bus.appendEvent({ ts: event.ts, type: event.type, actor: `${bus.windowActor}${session}`, cardId: null, pr: null, head: null, dedupeKey: limitEventKey(event), payload: event.payload, legacy: false })
  }
  const applied = applyLimit(limitGivenOf(argv), { dir: machineDir(), who: 'miko', now, record })
  if (applied.kind !== 'written') {
    printUsage(out)
    return 2
  }
  out(`${PREFIX}${LIMIT_REQUEST} written to ${applied.file}: ${applied.changes.map(change => `${change.key} ${String(change.was ?? '-')} -> ${String(change.became)}`).join(', ')}`)
  return 0
}

export interface RequestInvocation {
  invoker: Invoker
  ownerChannel: string
}

function ownerMoveSaid(request: RequestPayload, invocation: RequestInvocation | null, now: Date, out: (line: string) => void): void {
  const kind = request.kind
  const target = request.task_key ?? request.card
  if (invocation === null || !isOwnerMoveRequest(kind) || (typeof target !== 'string' && typeof target !== 'number'))
    return
  const command = ownerMoveCommand(ownerMoveOf(kind), target)
  const refusal = ownerIdentityRefusal(command, invocation.invoker)
  if (refusal !== null) {
    out(`${PREFIX}${refusal}`)
    return
  }
  out(`${PREFIX}the owner's word "${command}" written to ${sayToOwnerChannel(invocation.ownerChannel, command, now)}`)
}

export function runRequest(bus: WindowRequestRepository, argv: readonly string[], now: Date, session: string, out: (line: string) => void, invocation: RequestInvocation | null = null): number {
  if (argv[0] === LIMIT_REQUEST)
    return runLimitRequest(bus, argv.slice(1), now, session, out)
  const request = requestOf(argv)
  if (request === null) {
    printUsage(out)
    return 2
  }
  ownerMoveSaid(request, invocation, now, out)
  const id = requestFromWindow(bus, now.toISOString(), session, request)
  out(`${PREFIX}${WINDOW_REQUEST} ${id} (${String(request.kind)}) written; bus:run answers it with ${REQUEST_DONE} or ${REQUEST_REFUSED} on its next tick`)
  return 0
}

const OWNER_WORDS_FLAG = '--owner-words'

export function requestThroughATool(bus: WindowRequestRepository, words: readonly string[], now: Date, session: string, out: (line: string) => void): number {
  if (words.includes(OWNER_WORDS_FLAG)) {
    out(`${PREFIX}a request sent through a tool never carries the owner's word, so ${OWNER_WORDS_FLAG} is refused; nothing was written`)
    return 2
  }
  return runRequest(bus, words, now, session, out)
}

export function signerOfTheLoop(loopPid: number): string {
  return `miko-loop-${loopPid}`
}

export function signerOfTheLoopIn(env: NodeJS.ProcessEnv): string | null {
  const loopPid = Number(env[LOOP_PID_VARIABLE])
  return env[WINDOW_VARIABLE] === WINDOW_MARK && windowModeOf(env) === 'loop' && Number.isSafeInteger(loopPid) && loopPid > 0 ? signerOfTheLoop(loopPid) : null
}

export function requestSession(client: SessionOwner, env: NodeJS.ProcessEnv): string {
  return text(client.ownSession(env)) ?? BY_HAND
}

export function invocationOf(env: NodeJS.ProcessEnv, ownerChannel: string): RequestInvocation {
  return { invoker: invokerOf(env, sessionOfAnyClient(env)), ownerChannel }
}

export function requestActor(bus: Pick<WindowRequestRepository, 'windowActor'>, client: SessionOwner, env: NodeJS.ProcessEnv): string {
  return `${bus.windowActor}${requestSession(client, env)}`
}
