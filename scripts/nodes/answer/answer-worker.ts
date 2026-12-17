import type { DatabaseSync } from 'node:sqlite'
import type { Priority } from '../../../src/card/parking.js'
import type { BusAfterFailure } from '../../core/bus-contract.js'
import type { NOT_MINE } from '../../core/card-automaton.js'
import type { StoredEvent } from '../../core/stored-event.js'
import type { CardTreeTools } from '../../ports/card-tree.js'
import type { IsolationReader } from '../../ports/isolation.js'
import type { AnswerTask } from './answer-candidates.js'
import type { AnswerParts } from './answer-executor.js'
import type { Answerer, CardText } from './answerer.js'
import type { AnswerOutcome, TreePublishing } from './duties/index.js'
import { existsSync } from 'node:fs'
import { parseParkingFile } from '../../../src/card/parking.js'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_STARTED, CARD_STOPPED, DECISION_RECORDED, MERGE_DONE, PR_CLOSED, PR_OBSERVED, PR_OPENED, REDUCED, REVIEW_RECORDED } from '../../core/events.js'
import { treeReportPath } from '../../core/places.js'
import { MAIN_BRANCH } from '../../ports/snapshot.js'
import { restoreReport, savedReportOf, treeHoldsACommit, treePrPublisher } from '../../ports/tree-publish.js'

export const ANSWER_ON = [REDUCED, PR_OBSERVED, PR_CLOSED, PR_OPENED, REVIEW_RECORDED, CARD_STOPPED, CARD_ANSWERED, CARD_STARTED, CARD_ADMITTED, DECISION_RECORDED, MERGE_DONE] as const

export interface AnswerLeaseOrder {
  onePerCard: boolean
  firstCards: readonly number[]
}

export interface AnswerScope {
  pr?: number
  cardId?: number
}

const WHOLE_QUEUE_ON: ReadonlySet<string> = new Set([REDUCED, DECISION_RECORDED, MERGE_DONE])
const SCOPED_BY_PR_ON: ReadonlySet<string> = new Set([PR_OBSERVED, PR_CLOSED, REVIEW_RECORDED])

export function priorityOf(cardText: CardText, cardId: number): Priority | null {
  const text = cardText(cardId)
  if (text === null)
    return null
  const parsed = parseParkingFile(`${cardId}.md`, text)
  return parsed.kind === 'parked' ? parsed.parked.priority : null
}

export function answerLeaseOrderAmong(queuedAnswerCards: readonly number[], cardText: CardText): AnswerLeaseOrder {
  return { onePerCard: true, firstCards: queuedAnswerCards.filter(cardId => priorityOf(cardText, cardId) === 'p0') }
}

export interface NotMineDenial {
  kind: 'technical'
  reason: typeof NOT_MINE
  detail: string
}

export interface StaleHeadDenial {
  kind: 'technical'
  reason: typeof STALE_ANSWER_HEAD
  detail: string
}

export const STALE_ANSWER_HEAD = 'stale_head'

export const VERDICT_NOT_RECORDED = 'verdict_not_recorded'
export const AMEND_NOT_FOLDED = 'amend_not_folded'

export type AnswerStep = AnswerOutcome | { kind: 'denied', taskKey: string, denial: NotMineDenial | StaleHeadDenial, next: BusAfterFailure } | { kind: 'faulted', taskKey: string, detail: string }

export interface AnswerNodeParts {
  db: DatabaseSync
  answerer: Answerer
  ownerMerges: () => string
  clock: () => Date
  session: string
  cardText: CardText
  mode: 'shadow' | 'live'
  env: NodeJS.ProcessEnv
  silentMs: number
  trees?: CardTreeTools
  isolation?: IsolationReader
  prompts?: string
  publishing?: TreePublishing
  pushPolicy?: AnswerParts['pushPolicy']
  liveSession: AnswerParts['liveSession']
  allowances?: AnswerParts['allowances']
  windowDecision?: AnswerParts['windowDecision']
}

export function treePublishing(treePr: string, launchDir: string, env: NodeJS.ProcessEnv): TreePublishing {
  const publish = treePrPublisher(treePr, launchDir, env)
  return {
    committed: card => treeHoldsACommit(card.worktree, `origin/${MAIN_BRANCH}`),
    publish: (card, cardId) => {
      if (!existsSync(treeReportPath(card.worktree)))
        restoreReport(savedReportOf(launchDir, cardId), card.worktree)
      publish(card.worktree, cardId)
    },
  }
}

export function answerScopeOf(event: StoredEvent): AnswerScope | undefined {
  if (WHOLE_QUEUE_ON.has(event.type))
    return undefined
  if (SCOPED_BY_PR_ON.has(event.type))
    return { pr: event.pr ?? undefined }
  return { cardId: event.card_id ?? undefined }
}

export function inAnswerScope(task: AnswerTask, scope: AnswerScope): boolean {
  return (scope.pr === undefined || task.pr === scope.pr) && (scope.cardId === undefined || task.cardId === scope.cardId)
}

export function answerStepLine(step: AnswerStep): string | null {
  if (step.kind === 'answered')
    return `${step.taskKey}: answered in ${step.resumed ? 'the card session' : 'a new session'} ${step.session}; the head is ${step.head}`
  if (step.kind === 'published')
    return `${step.taskKey}: the session ${step.session} left a committed tree with no pull request; tree-pr opened PR #${step.pr}`
  if (step.kind === 'stopped')
    return `${step.taskKey}: card.stopped (${step.reason}): ${step.detail}`
  if (step.kind === 'decided')
    return `${step.taskKey}: decided under shard ${step.shard}, the card goes on: ${step.question}`
  if (step.kind === 'denied')
    return `${step.taskKey}: denied (${step.denial.kind}, ${step.denial.reason}): ${step.denial.detail}; the task is ${step.next}`
  return null
}

export interface AnswerRun {
  busPath: string
  answerer: Answerer
  ownerMerges: () => string
  cardText: CardText
  session: string
  pause: (ms: number) => Promise<unknown>
  isolation: IsolationReader
  publishing?: TreePublishing
  pushPolicy?: AnswerParts['pushPolicy']
  liveSession: AnswerParts['liveSession']
}
