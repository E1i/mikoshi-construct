import type { AnswerRoundBus } from '../../core/repositories/answer-repository.js'
import type { AmendedStop } from '../../nodes/answer/amended-stop.js'
import { answerPullReadsOf, answerScopeReadsOf } from '../../core/repositories/answer-repository.js'
import { answerToResumeAfterAmend as answerToResumeOver } from '../../nodes/answer/amended-stop.js'
import { draftHoldOf as draftHoldOn, openPrOfCard as openPrOn } from '../../nodes/answer/answer-source.js'

type Connection = Parameters<typeof answerPullReadsOf>[0]
type ResumeBus = Parameters<typeof answerScopeReadsOf>[1] & Pick<AnswerRoundBus, 'latestAnswerOf'>
export function answerToResumeAfterAmend(bus: ResumeBus, db: Connection, cardId: number, stop: AmendedStop, delta: string | null): ReturnType<typeof answerToResumeOver> {
  return answerToResumeOver({ ...answerScopeReadsOf(db, bus), latestAnswerOf: card => bus.latestAnswerOf(db, card) }, cardId, stop, delta)
}

export const draftHoldOf = (db: Connection, cardId: number): string | null => draftHoldOn(answerPullReadsOf(db), cardId)
export const openPrOfCard = (db: Connection, cardId: number): number | null => openPrOn(answerPullReadsOf(db), cardId)
export { type AdmitResult, ASKED_SEPARATOR, CHOICE_BESIDE, ownerAnswerOnADowngrade } from '../../../src/commands/intake/admit.js'
export { ADD, type AmendFlags, listEditsOf, listFlagOf, REMOVE, runAmend } from '../../../src/commands/intake/amend.js'
export { correctionText } from '../../../src/commands/intake/check.js'
export type { CardAdmissionsPort, CardEventPort } from '../../../src/commands/intake/index.js'
export { parseTaken } from '../../../src/commands/intake/numbers.js'
export { WEIGHTS_PATH } from '../../ci/weights-law.js'
export { defaultBusPath } from '../../core/bus-path.js'
export { CHANGES_CARD, CLOSED_CARD, DEFERRED_CARD, DROPPED_CARD, FALLEN_CARD, IN_REVIEW_CARD, JOURNAL_MERGE, MERGED_CARD, QUEUED_CARD, READY_CARD, RUNNING_CARD, STOPPED_CARD } from '../../core/card-automaton.js'
export { appendCardEvent, bodyNotFoldedYet, cardBodyText, FACTORY_MODES, isFactoryMode, laid } from '../../core/card-bodies.js'
export { answersWithdrawnByAClosedHoldOn, cardHoldOn, type HoldBus, holdLayersOn, holdThatStaysOn, ownerHoldGroundOn, queueAgainOn, type QueueTaskRow, withdrawQueuedTasksOfHeldCardOn } from '../../core/card-hold.js'
export { BOARD_ALARM, CARD_ADMITTED, CARD_ANSWERED, CARD_CONTINUED, CARD_DROPPED, CARD_HELD, CARD_PLANNED, CARD_RELEASED, CARD_STARTED, CARD_STOPPED, CARD_TAKEOVER, CARD_UNPLANNED, CARD_VERIFIED, CHILD_ENDED, CHILD_STARTED, COMMAND_EXECUTED, declaredPayload, FACTORY_MODE, MERGE_DONE, NUMBERS_FOREIGN, OWNER_WAIT_OPENED, PLAN_BACKFILLED, PLAN_CLOSED, PLAN_OPENED, POLICY_DENIED, PR_CLOSED, PR_OBSERVED, REJECTED, REQUEST_DONE, REQUEST_REFUSED, SCOPE_WIDENED, SHARD_DECIDED, TASK_COMPLETED, TASK_EXPIRED, TASK_FAILED, TASK_LEASED, TASK_RELEASED, TASK_REQUEUED, TASK_SUPERSEDED, WINDOW_REQUEST, WITNESS_RECORDED } from '../../core/events.js'
export { ANSWER_SOURCE, OWNER } from '../../core/inbox.js'
export { LEASED_TASK as LEASED } from '../../core/order/turn.js'
export { isOwnerMoveRequest, OWNER_MOVE_REQUESTS, ownerMoveCommand, ownerMoveOf, type OwnerMoveRequest, ownerMoveRequestOf, ownerMoveUsage, ownerOptionForm } from '../../core/owner-commands.js'
export { ANSWER_CONTRACT, chosenOption, parseAnswer, parseQuestion } from '../../core/question.js'
export type { LaunchBinding, LaunchReads } from '../../core/repositories/launch-repository.js'
export { isOwnerWaitNeed, OPEN_WAIT, OWNER_WAIT_NEEDS, type OwnerWaitNeed, payloadOf, QUEUE_ACTOR, QUEUED, type StoredEvent, type WaitLift, WITHDRAWN } from '../../core/stored-event.js'
export { INTAKE_ACTOR_PREFIX } from '../../intake/admissions.js'
export type { AmendedStop } from '../../nodes/answer/amended-stop.js'
export { launchWaitsOf, layLanes, repositoryLanes } from '../../nodes/launch/lane-assign.js'
export type { DryRunRecord } from '../../nodes/review/dry-run-record.js'
export type { CloseOutcome, CloseRequest } from '../../nodes/review/pr-close.js'
export { consumeOwnerWord, consumeOwnerWordClosing, decisionOnAWait, OWNER_WORD_NOT_FOUND, ownerChannelOf, ownerMoveUnsaid, ownerWordAwaited, sameDecisionWords, USED_WORD } from '../../owner/channel.js'
export { OWNER_SOURCE } from '../../policy/decisions/decisions.js'
export { BusDecisions } from '../../policy/decisions/index.js'
export { settledCards } from '../../policy/decisions/read.js'
export { growthAskedIn } from '../../policy/derived-files.js'
export { type MergeFacts, mergePolicy, OWNER_MERGES, type PatchedFile } from '../../policy/policy.js'
export { allowMergeOfPrAtHead, changesRoundsOf, cleanUpdatesOf, closedByRounds, dryRunHoldsAt, observedHeadsOnTheBus, roundLimitDecisionOf, type RoundReads } from '../../policy/round-limit-decision.js'
export { activeDecisionsShard, activeWindowShards, deciderUnderAShard, decisionsInForceAt, OWNER_DECIDES, type ShardReads, stopKindOf } from '../../policy/shards.js'
export { ghApi, type GitHub } from '../../ports/github.js'
export { cardIdOf, isFullSha, prOf } from '../../ports/identifier-shapes.js'
export { Meter } from '../../ports/meter.js'
export { type ClosedPr, MAIN_BRANCH } from '../../ports/snapshot.js'
export { MAIN_REF, readReleaseVersion, VERSION_PR_REF } from '../../release/changesets.js'
