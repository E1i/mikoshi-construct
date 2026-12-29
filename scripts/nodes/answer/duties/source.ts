import type { WaitLift, WaitLiftKind } from '../../../core/events/stored-event.js'
import type { AnswerReadings, AnswerRepository, AnswerSlices } from '../../../core/repositories/answer-repository.js'
import type { AnswerSource, CardSession, Lease } from '../answer-source.js'
import type { TreeMerge } from './tree.js'
import { AMENDING_SOURCES, CARD_END_EVENTS, CLOSED_CARD, closedOrDropped, DROPPED_CARD, MERGED_CARD } from '../../../core/card/card-automaton.js'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_RELEASED, CARD_STARTED, CARD_STOPPED, DECISION_RECORDED, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, POLICY_DENIED, PR_OBSERVED, PR_OPENED, QUESTION_AGENT, QUESTION_OWNER, REVIVE_SOURCE, WITNESS_RECORDED } from '../../../core/events/events.js'
import { emptyRoundQuestion } from '../../../core/ports/bus-questions.js'
import { cardsNobodyHoldsOn } from '../../../core/pr/cards-nobody-holds.js'
import { cardDecisionCommand } from '../../../policy/shards.js'
import { MAIN_BRANCH } from '../../../ports/snapshot.js'
import { answerSourceOf } from '../answer-source.js'

export type Answering = AnswerSource & { reentry?: true }

export interface SourceParts {
  answers: AnswerReadings
  clock: () => Date
}

const EMPTY_ROUND = 'left_nothing'

export const EMPTY_ROUND_LIFTS: readonly WaitLiftKind[] = ['decision', 'amend', 'new-head', 'passed-on-head']

const QUESTION_STOPS: readonly unknown[] = [QUESTION_AGENT, QUESTION_OWNER]

function emptyRoundWaitPrefix(cardId: number): string {
  return `card #${cardId} waits for the owner: an answer round after its `
}

export function isEmptyRoundWaitText(text: string, cardId: number | null): boolean {
  return cardId !== null && text.startsWith(emptyRoundWaitPrefix(cardId))
}

type EmptyRoundExit = 'decision' | 'closed' | 'amend' | 'merge-ready' | 'new-head'

export interface AwaitedStop {
  id: number
  reason: string
  head: string | null
  emptyRound: number
}

const DIRTY = 'dirty'

interface WitnessOnHead {
  detail: unknown
}

function witnessOnHead(answers: AnswerReadings, pr: number, head: string, verdict: string): WitnessOnHead | null {
  const witness = answers.latest({ types: [WITNESS_RECORDED], pr, head })
  return witness !== null && witness.data?.verdict === verdict ? { detail: witness.data.detail } : null
}

const RED_VERDICT = 'red'
const GREEN_VERDICT = 'green'

const OPEN_PR = 'open'
const GREEN_CI = 'green'
const PASS_VERDICT = 'pass'

const FULL_SHA = /^[0-9a-f]{40}$/
const CARD_ENDS: readonly string[] = [MERGED_CARD, CLOSED_CARD, DROPPED_CARD]
const LATER_TURNS = [CARD_STOPPED, CARD_STARTED] as const
const PULL_REQUEST_LINKS = [PR_OPENED, PR_OBSERVED] as const
const NOBODY_IGNORED = ''

export interface StrandedAnswer {
  session: string
  from: string | null
  to: string
}

function underAnOpenOwnerWait(answers: AnswerReadings, read: AnswerSlices): (cardId: number) => boolean {
  const reduced = new Set(answers.cards().openOwnerWaits().flatMap(wait => wait.card === null ? [] : [wait.card]))
  let closed: ReadonlySet<unknown> | undefined
  return (cardId) => {
    if (reduced.has(cardId))
      return true
    const opened = read.where({ card: cardId }).slice(OWNER_WAIT_OPENED, ['id'])
    if (opened.length === 0)
      return false
    closed ??= new Set(read.slice(OWNER_WAIT_CLOSED, ['id']).map(event => event.fields.id))
    return opened.some(event => !closed!.has(event.fields.id))
  }
}

function endsIn(card: AnswerSlices): { id: number }[] {
  return CARD_END_EVENTS.flatMap(type => card.where({ legacy: true }).slice(type, [], 'last'))
}

export function endedCardOf(answers: AnswerRepository): (cardId: number) => boolean {
  const states = answers.nobodyHolds().cardsWithAState()
  const read = answers.slices()
  return (cardId) => {
    const card = read.where({ card: cardId })
    return closedOrDropped({
      state: states.get(cardId),
      ends: endsIn(card),
      admissions: card.slice(CARD_ADMITTED, ['source']).map(({ id, fields }) => ({ id, source: fields.source })),
    })
  }
}

function strandedAnswerIn(read: AnswerSlices, waited: (cardId: number) => boolean, cardId: number): StrandedAnswer | null {
  const card = read.where({ card: cardId })
  const answer = card.slice(CARD_ANSWERED, ['session', 'from', 'to'], 'last')[0]
  const { session, from, to } = answer?.fields ?? {}
  if (answer === undefined || answer.pr !== null || typeof to !== 'string' || !FULL_SHA.test(to))
    return null
  if (LATER_TURNS.some(type => card.slice(type, [], 'last').some(turn => turn.id > answer.id)))
    return null
  if (PULL_REQUEST_LINKS.some(type => card.where({ legacy: true }).slice(type, []).some(link => link.pr !== null)))
    return null
  const ended = Math.max(...endsIn(card).map(end => end.id))
  const revived = Math.max(...card.slice(CARD_ADMITTED, ['source']).filter(admitted => admitted.fields.source === REVIVE_SOURCE).map(admitted => admitted.id))
  if (Number.isFinite(ended) && (ended > revived || answer.id < revived))
    return null
  if (waited(cardId))
    return null
  return { session: typeof session === 'string' ? session : '', from: typeof from === 'string' ? from : null, to }
}

export function strandedAnswerOf(answers: AnswerReadings, cardId: number, head: string): StrandedAnswer | null {
  const read = answers.slices()
  const stranded = strandedAnswerIn(read, underAnOpenOwnerWait(answers, read), cardId)
  return stranded?.to === head ? stranded : null
}

export function strandedAnswers(answers: AnswerRepository): { card: number, answer: StrandedAnswer }[] {
  const read = answers.slices()
  const waited = underAnOpenOwnerWait(answers, read)
  return cardsNobodyHoldsOn(answers.nobodyHolds(), CARD_ENDS, NOBODY_IGNORED).filter(card => card.pr === null).flatMap((card) => {
    const answer = strandedAnswerIn(read, waited, card.card)
    return answer === null ? [] : [{ card: card.card, answer }]
  })
}

export class AnswerSources {
  constructor(private readonly parts: SourceParts) {}

  private slices(): AnswerSlices {
    return this.parts.answers.slices()
  }

  sourceOf(lease: Lease): Answering | null {
    const found = answerSourceOf(this.parts.answers, lease, this.parts.clock())
    const source = found?.kind === 'ci' && this.failsOnlyWithMain(lease) ? null : found
    if (this.heldByADependency(lease))
      return source?.kind === 'ci' ? source : null
    if (this.readyToMerge(lease)) {
      this.awaitedStop(lease)
      return null
    }
    if (source?.kind === 'decision' && this.carriedByTheHead(lease, source.decisionId))
      return null
    const awaited = source?.kind === 'decision' ? null : this.awaitedStop(lease)
    if (awaited !== null) {
      if (this.onAHeadItsOwnAnswerPushed(lease, awaited))
        this.withdrawEmptyRoundWaits(lease, awaited)
      else
        this.holdForTheOwner(lease, awaited)
      return null
    }
    if (source?.kind === 'question')
      return { ...source, decisions: [...source.decisions, ...this.closedWaitLines(lease)] }
    if (source !== null && source.kind !== 'ci')
      return source
    const witness = this.redWitness(lease)
    if (witness === null)
      return source
    return source === null ? witness : { ...witness, failedChecks: source.failedChecks }
  }

  private failsOnlyWithMain(lease: Lease): boolean {
    return lease.pr !== null && lease.head !== null && this.parts.answers.failsOnlyWithMain(lease.pr, lease.head)
  }

  waitsForMain(lease: Lease): boolean {
    return this.failsOnlyWithMain(lease) && this.awaitedStop(lease) === null
  }

  boundDecisions(lease: Lease): string[] {
    return this.parts.answers.decisionLinesOf(lease.cardId, this.parts.clock())
  }

  awaitedStop(lease: Lease): AwaitedStop | null {
    const card = this.slices().where({ card: lease.cardId })
    const stop = this.standingQuestionStop(card)
    if (stop === null)
      return null
    const round = card.where({ from: stop.id + 1 }).slice(POLICY_DENIED, ['command', 'reason']).filter(denied => denied.fields.command === 'answer' && denied.fields.reason === EMPTY_ROUND).at(-1)
    if (round === undefined)
      return null
    const exit = this.exitTaken(lease, card.where({ from: stop.id + 1 }), round)
    if (exit === null || this.heldByADependency(lease))
      return { id: stop.id, reason: stop.reason, head: stop.head, emptyRound: round.id }
    return null
  }

  private readyToMerge(lease: Lease): boolean {
    if (lease.pr === null || lease.head === null)
      return false
    const pull = this.parts.answers.pullRequestOf(lease.pr)
    return pull !== null && pull.head === lease.head && pull.state === OPEN_PR && pull.ci === GREEN_CI && pull.verdict_on_head === PASS_VERDICT
      && witnessOnHead(this.parts.answers, lease.pr, lease.head, GREEN_VERDICT) !== null
  }

  private carriedByTheHead(lease: Lease, decisionId: number): boolean {
    if (lease.pr === null || lease.head === null)
      return false
    const read = this.slices()
    const decided = read.slice(DECISION_RECORDED, ['decision_id']).filter(each => Number(each.fields.decision_id) === decisionId).at(-1)
    if (decided === undefined)
      return false
    return read.where({ card: lease.cardId, from: decided.id + 1 }).slice(CARD_RELEASED, ['takeover']).some(released => released.fields.takeover === true && released.head === lease.head)
  }

  private exitTaken(lease: Lease, sinceTheStop: AnswerSlices, round: { id: number, head: string | null }): EmptyRoundExit | null {
    if (this.decidedSince(lease, round.id))
      return 'decision'
    if (this.waitClosedSince(lease, round.id))
      return 'closed'
    if (sinceTheStop.slice(CARD_ADMITTED, ['source']).some(admitted => AMENDING_SOURCES.has(admitted.fields.source)))
      return 'amend'
    if (this.readyToMerge(lease))
      return 'merge-ready'
    return lease.head !== null && lease.head !== round.head ? 'new-head' : null
  }

  private standingQuestionStop(card: AnswerSlices): { id: number, reason: string, head: string | null } | null {
    const stop = card.slice(CARD_STOPPED, ['reason'], 'last')[0]
    if (stop === undefined || !QUESTION_STOPS.includes(stop.fields.reason))
      return null
    const later = ([CARD_ANSWERED, CARD_STARTED] as const).some(type => card.where({ from: stop.id + 1 }).slice(type, [], 'last').length > 0)
    return later ? null : { id: stop.id, reason: String(stop.fields.reason), head: stop.head }
  }

  private decidedSince(lease: Lease, eventId: number): boolean {
    const recorded = this.slices().where({ from: eventId + 1 }).slice(DECISION_RECORDED, ['decision_id']).map(each => Number(each.fields.decision_id))
    return this.parts.answers.decisionsInForceAt(this.parts.clock()).some(each => each.cards.includes(lease.cardId) && recorded.includes(each.decisionId))
  }

  private waitClosedSince(lease: Lease, eventId: number): boolean {
    const ofTheCard = new Set(this.parts.answers.cards().closedWaitAnswersOfCard(lease.cardId).map(wait => wait.id))
    return this.slices().where({ from: eventId + 1 }).slice(OWNER_WAIT_CLOSED, ['id']).some(closed => ofTheCard.has(String(closed.fields.id)))
  }

  private onAHeadItsOwnAnswerPushed(lease: Lease, stop: AwaitedStop): boolean {
    if (stop.reason !== QUESTION_AGENT || stop.head === null)
      return false
    const answers = this.slices().where({ card: lease.cardId }).slice(CARD_ANSWERED, ['to'])
    return answers.some(answered => answered.id < stop.id && answered.fields.to === stop.head)
  }

  private withdrawEmptyRoundWaits(lease: Lease, stop: AwaitedStop): void {
    const { answers } = this.parts
    const reads = answers.cards()
    const closed = new Set(reads.closedWaitIds())
    const opened = this.slices().where({ card: lease.cardId }).slice(OWNER_WAIT_OPENED, ['id', 'text']).map(event => ({ id: String(event.fields.id), text: String(event.fields.text) }))
    const candidates = new Map([...opened, ...reads.openDecisionWaitsOfCard(lease.cardId)].map(wait => [wait.id, wait.text]))
    const waits = [...candidates].filter(([id, text]) => !closed.has(id) && isEmptyRoundWaitText(text, lease.cardId)).map(([id]) => ({ id }))
    const answer = `the ${stop.reason} stop ${stop.id} stands on ${stop.head}, a head the card's own answer session pushed, and the round after it left nothing: nothing is left to answer and the owner holds no question`
    answers.inTransaction(() => {
      for (const wait of waits)
        answers.append({ ts: this.parts.clock().toISOString(), type: OWNER_WAIT_CLOSED, actor: lease.actor, cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${OWNER_WAIT_CLOSED}:${wait.id}:pushed-by-its-answer-${stop.id}`, payload: { id: wait.id, answer }, legacy: false })
    })
  }

  private holdForTheOwner(lease: Lease, stop: AwaitedStop): void {
    const { answers } = this.parts
    if (answers.cards().openDecisionWaitsOfCard(lease.cardId).length > 0)
      return
    const text = `${emptyRoundWaitPrefix(lease.cardId)}${stop.reason} stop left nothing, so no answer round runs until a decision bound to the card, an amend or a new head`
    const lift: WaitLift = { on: [...EMPTY_ROUND_LIFTS, ...(this.heldByADependency(lease) ? ['dependency-merged' as const] : [])], ...(lease.head === null ? {} : { head: lease.head }) }
    const ask = { need: 'decision' as const, question: emptyRoundQuestion(lease.cardId, lease.pr, text), command: cardDecisionCommand(lease.cardId), card: lease.cardId, ...(lease.pr === null ? {} : { pr: lease.pr }) }
    if (answers.liftHeldAtOpen({ ...ask, lift }) !== null)
      return
    answers.inTransaction(() => answers.openOwnerWait(this.parts.clock().toISOString(), lease.actor, { ...ask, lift }))
  }

  heldByADependency(lease: Lease): boolean {
    return lease.pr !== null && this.parts.answers.unmergedDependenciesOf(lease.cardId).length > 0
  }

  dirtyOnHead(lease: Lease): boolean {
    if (this.heldByADependency(lease) || this.awaitedStop(lease) !== null)
      return false
    if (lease.pr === null || lease.head === null)
      return false
    const pull = this.parts.answers.pullRequestOf(lease.pr)
    return pull !== null && pull.head === lease.head && pull.state === OPEN_PR && pull.mergeable === DIRTY
  }

  conflict(lease: Lease, card: CardSession, merge: TreeMerge | null): AnswerSource {
    const conflicts = `pull request #${lease.pr} conflicts with ${MAIN_BRANCH} at ${lease.head}`
    const decisions = this.boundDecisions(lease)
    if (merge?.kind !== 'mid-merge')
      return { kind: 'changes', findings: [`${conflicts}: merge origin/${MAIN_BRANCH} into the branch and resolve every conflict, keeping what the card asks for`], events: [], decisions }
    const unmerged = merge.files.length === 0 ? '' : ` with ${merge.files.join(', ')} unmerged`
    return { kind: 'changes', findings: [`${conflicts}, and its tree ${card.worktree} stands mid-merge${unmerged}: finish that merge where it stands, resolving every unmerged path keeping what the card asks for and staging it with git -C ${card.worktree} add, and leave the commit that concludes the merge to the bus; never git merge --abort, git reset or a new merge over it`], events: [], decisions }
  }

  private redWitness(lease: Lease): Answering & { kind: 'changes' } | null {
    if (lease.pr === null || lease.head === null)
      return null
    const red = witnessOnHead(this.parts.answers, lease.pr, lease.head, RED_VERDICT)
    if (red === null)
      return null
    const detail = typeof red.detail === 'string' && red.detail !== '' ? red.detail : 'the bus recorded no detail'
    return { kind: 'changes', findings: [`the card's witness is red on ${lease.head}: ${detail}`], events: [], decisions: this.boundDecisions(lease), reentry: true }
  }

  private closedWaitLines(lease: Lease): string[] {
    return this.parts.answers.cards().closedWaitAnswersOfCard(lease.cardId).map(wait => `${wait.id} is closed: ${wait.answer ?? 'no answer recorded'}`)
  }
}
