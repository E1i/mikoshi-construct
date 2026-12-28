import type { BusEventDraft as BusEvent, BusCarriedTree as CarriedTree } from '../../core/ports/bus-contract.js'
import type { AnswerCardReads, AnswerRounds } from '../../core/repositories/answer-repository.js'
import type { TwinTree } from '../../policy/touch-scope.js'
import type { CardSession, Lease } from './answer-source.js'
import type { CardTreeTools } from './card-tree.js'
import type { AnswerDenial, AnswerOutcome, AnswerOutcomes, Widened } from './duties/index.js'
import type { TreeOwned, TreePushPolicy } from './duties/tree.js'
import { rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { CARD_ANSWERED, POLICY_DENIED, QUESTION_AGENT, WINDOW_REQUEST } from '../../core/events/events.js'
import { QUEUED } from '../../core/events/stored-event.js'
import { messageOf } from '../../core/layout/errors.js'
import { isRegisteredDerived, pathsIn, refusedTwinAnswer } from '../../policy/touch-scope.js'
import { MAIN_BRANCH } from '../../ports/snapshot.js'
import { unselectedWitnessesLine } from '../../ports/witnesses.js'
import { answerCommitMessage, pushedWithThePathLine } from './answer-publication.js'
import { admittedScopeOf, carriedTreeOf } from './answer-source.js'
import { followedEvent } from './answer-tree-scope.js'
import { PREFIX } from './answerer-contract.js'
import { cardTreeOf, cardTreeReading, CardTreeRefused, recordedTreeOf } from './card-tree.js'
import { weightsTableAsOnMain, weightsTableLine } from './concept-scope.js'
import { localHead, pendingPathsOf } from './duties/index.js'
import { carriedTreeState, ownCarriedTree, refuseUnselectedInTree, git as treeGit, witnessesMovedByTheRound, WitnessUnselected } from './duties/tree.js'

export const CARRIED_TREE = 'carried-tree'

export const REGENERATED_TWIN = 'regenerated-twin'

const KEPT_WITHOUT_A_KNOWN_POLICY: TreePushPolicy = 'none'

export interface AnswerTwins {
  tree: (card: CardSession, cardId: number) => TwinTree
  commit: (card: CardSession, lease: Lease, touches: readonly string[]) => string | null
}

export interface CarriedTreeParts {
  answers: AnswerRounds
  silentMs: number
  trees: CardTreeTools
  liveSession: (card: CardSession) => string | null
  changedInTheTree?: (card: CardSession) => string[]
  treeState?: (card: CardSession, prHead: string) => CarriedTree | null
  ownTree?: (card: CardSession, prHead: string, policy: TreePushPolicy, cardBody: string | null) => TreeOwned
  pushPolicy?: (card: CardSession) => TreePushPolicy
  twins?: AnswerTwins
}

export function derivedAtTheBranchBase(worktree: string, file: string): boolean {
  if (!isRegisteredDerived(file))
    return false
  try {
    const base = treeGit(worktree, ['merge-base', `origin/${MAIN_BRANCH}`, 'HEAD']).trim()
    return treeGit(worktree, ['diff', '--name-only', base, '--', file]).trim() === ''
  }
  catch {
    return false
  }
}

function derivedRefusalNote(refused: readonly string[]): string {
  const derived = refused.filter(isRegisteredDerived)
  return derived.length === 0 ? '' : `${derived.join(', ')} ${derived.length === 1 ? 'is a derived file' : 'are derived files'} that the touches never widen to: the rerun of the generator did not reproduce the change, or the change grows the file, and growth is the owner's (D-592); `
}

export function inHead(worktree: string, file: string): boolean {
  try {
    treeGit(worktree, ['cat-file', '-e', `HEAD:${file}`])
    return true
  }
  catch {
    return false
  }
}

export function gitTwins(answers: AnswerCardReads & Pick<AnswerRounds, 'bodyOf'>, trees: CardTreeTools): AnswerTwins {
  return {
    tree: (card, cardId) => ({
      drop: files => files.forEach(file => inHead(card.worktree, file) ? treeGit(card.worktree, ['checkout', 'HEAD', '--', file]) : rmSync(path.join(card.worktree, file), { force: true })),
      reading: () => cardTreeReading(recordedTreeOf(answers), cardId, trees),
      write: (file, text) => text === null ? rmSync(path.join(card.worktree, file), { force: true }) : writeFileSync(path.join(card.worktree, file), text),
    }),
    commit: (card, lease, touches) => {
      refuseUnselectedInTree(card.worktree, answers.bodyOf(lease.cardId))
      try {
        if (weightsTableAsOnMain(treeGit, card.worktree, touches))
          console.log(`${PREFIX}${weightsTableLine(`card #${lease.cardId}`)}`)
        treeGit(card.worktree, ['add', '-A'])
        treeGit(card.worktree, ['commit', '-q', '-m', answerCommitMessage(lease)])
        pushedWithThePathLine(card, lease, cardId => answers.bodyOf(cardId), () => treeGit(card.worktree, ['push', '-q', '-u', 'origin', `HEAD:refs/heads/${card.branch}`]))
        return localHead(card)
      }
      catch (error) {
        console.error(`${PREFIX}card #${lease.cardId}: the regenerated twin was not pushed: ${messageOf(error)}`)
        return null
      }
    },
  }
}

function restStopLine(refusal: string, twins: readonly string[], rest: readonly string[]): string {
  return `${refusal}; the bus dropped and regenerated the derived ${twins.join(', ')} in the card tree, which opens no owner wait; the refused changes to ${rest.join(', ')} stay uncommitted in the card tree until the touches are widened or the changes are dropped`
}

function twinUnconvergedLine(cardId: number, twins: readonly string[], sources: readonly string[], why: string): string {
  const source = sources.length === 0 ? 'no changed source of it lies outside the touches, so the window fixes the generator run in the card tree' : `the source ${sources.join(', ')} lies outside the touches, so the window widens the touches to it or drops that change`
  return `card #${cardId}: the answer left changes to the derived ${twins.join(', ')}; the bus dropped them and reran the generator, which does not reproduce the file (${why}); ${source} (D-592)`
}

export class CardTreeCarrier {
  constructor(private readonly parts: CarriedTreeParts, private readonly outcomes: AnswerOutcomes) {}

  tree(lease: Lease): CardSession | AnswerDenial | null {
    try {
      return cardTreeOf(recordedTreeOf(this.parts.answers), lease.cardId, this.parts.trees)
    }
    catch (error) {
      if (error instanceof CardTreeRefused)
        return { kind: 'technical', reason: 'answer_failed', detail: error.message }
      return { kind: 'technical', reason: 'answer_failed', detail: `the tree of card #${lease.cardId} could not be recreated: ${messageOf(error)}` }
    }
  }

  changedIn(card: CardSession): ReadonlySet<string> {
    try {
      return new Set((this.parts.changedInTheTree ?? pendingPathsOf)(card))
    }
    catch {
      return new Set()
    }
  }

  owned(lease: Lease): AnswerOutcome | null {
    if (lease.head === null || carriedTreeOf(this.parts.answers, lease.cardId) === null)
      return null
    const card = this.tree(lease)
    if (card === null || 'kind' in card || this.parts.liveSession(card) !== null)
      return null
    const prHead = lease.head
    const body = this.parts.answers.bodyOf(lease.cardId)
    let owned: TreeOwned
    try {
      owned = pushedWithThePathLine(card, lease, () => body, () => (this.parts.ownTree ?? ownCarriedTree)(card, prHead, this.parts.pushPolicy?.(card) ?? KEPT_WITHOUT_A_KNOWN_POLICY, body))
    }
    catch (error) {
      console.error(`${PREFIX}card #${lease.cardId}: the returned tree is not owned: ${messageOf(error)}`)
      return null
    }
    console.log(`${PREFIX}card #${lease.cardId}: the answer owns the returned tree ${card.worktree}: ${owned.kind} at ${owned.head}${owned.kind === 'unselected' ? `; the bus pushed nothing and the answer session takes the tree: ${unselectedWitnessesLine(owned.unselected)}` : ''}`)
    if (owned.kind !== 'pushed')
      return null
    const payload = { session: card.session, worktree: card.worktree, source: CARRIED_TREE, from: lease.head, to: owned.head }
    this.parts.answers.completeTask(this.outcomes.ts(), lease, [this.outcomes.event(lease, CARD_ANSWERED, payload)])
    return { kind: 'answered', taskKey: lease.taskKey, session: card.session, resumed: false, head: owned.head }
  }

  witnessMove(lease: Lease, card: CardSession, before: string | null, head: string | null): BusEvent[] {
    const witness = witnessesMovedByTheRound(card.worktree, this.parts.answers.bodyOf(lease.cardId), before, head)
    return witness.length === 0 ? [] : [{ ...this.outcomes.event(lease, WINDOW_REQUEST, { kind: 'amend', card: lease.cardId, witness, auto_confirm: true }), head }]
  }

  refusedOrDenied(lease: Lease, denial: AnswerDenial, widened: Widened | null, card?: CardSession): AnswerOutcome {
    const returned = card === undefined ? null : this.returnedWithTheTree(lease, denial, card)
    if (returned !== null)
      return returned
    if (denial.reason !== 'outside_touches')
      return this.outcomes.denied(lease, denial)
    const twin = card === undefined ? null : this.twinRegenerated(lease, pathsIn(denial.detail), denial.detail, widened, card)
    if (twin !== null)
      return twin
    return this.outcomes.ownersStop(lease, `${denial.detail}; ${derivedRefusalNote(pathsIn(denial.detail))}the refused changes stay uncommitted in the card tree until the touches are widened or the changes are dropped`, widened === null ? [] : [widened.event], undefined, this.refusedPathsToWiden(denial.detail))
  }

  twinOnlyStop(lease: Lease, twins: readonly string[], refusal: string, widened: Widened | null, card: CardSession): AnswerOutcome {
    return this.twinRegenerated(lease, twins, refusal, widened, card)
      ?? this.outcomes.ownersStop(lease, `${refusal}; ${derivedRefusalNote(twins)}the changes stay uncommitted in the card tree until they are dropped`, widened === null ? [] : [widened.event])
  }

  private returnedWithTheTree(lease: Lease, denial: AnswerDenial, card: CardSession): AnswerOutcome | null {
    const { answers, silentMs, treeState } = this.parts
    const tree = denial.reason === 'answer_failed' && lease.head !== null ? (treeState ?? carriedTreeState)(card, lease.head) : null
    if (tree === null || (tree.localCommits.length === 0 && !tree.dirty))
      return null
    const carried = `${denial.detail}; the tree ${tree.path} is returned at ${tree.head} with ${tree.localCommits.length} unpushed commit${tree.localCommits.length === 1 ? '' : 's'}${tree.dirty ? ' and uncommitted changes' : ''}, and the next answer on the card owns it`
    if (answers.cutByRestart(lease)) {
      answers.releaseTask(this.outcomes.ts(), lease, answers.restartCut, [], tree)
      return { kind: 'denied', taskKey: lease.taskKey, denial: { ...denial, detail: carried }, next: QUEUED }
    }
    const denialEvent: BusEvent = { ...this.outcomes.event(lease, POLICY_DENIED, { command: 'answer', ...denial, detail: carried }), actor: 'policy' }
    const next = answers.failTask(this.outcomes.ts(), lease, { reason: denial.reason, withdraw: false, tree }, silentMs, [denialEvent])
    return { kind: 'denied', taskKey: lease.taskKey, denial: { ...denial, detail: carried }, next }
  }

  private twinRegenerated(lease: Lease, refused: readonly string[], refusal: string, widened: Widened | null, card: CardSession): AnswerOutcome | null {
    const { answers, trees } = this.parts
    const admitted = admittedScopeOf(answers, lease.cardId)
    if (admitted === null)
      return null
    const twins = this.parts.twins ?? gitTwins(answers, trees)
    const answer = refusedTwinAnswer(refused, admitted, twins.tree(card, lease.cardId), [...this.changedIn(card)])
    const scopeEvents = widened === null ? [] : [widened.event]
    if (answer.kind === 'owner')
      return null
    if (answer.kind === 'window')
      return this.outcomes.stopped(lease, QUESTION_AGENT, twinUnconvergedLine(lease.cardId, answer.twins, answer.sources, answer.detail), answer.sources.length === 0 ? {} : { widen: answer.sources }, scopeEvents)
    const derived = answer.files
    if (answer.rest.length > 0)
      return this.outcomes.ownersStop(lease, restStopLine(refusal, derived, answer.rest), scopeEvents, undefined, this.refusedPathsToWiden(refusal))
    let head: string | null
    try {
      head = twins.commit(card, lease, admitted.touches)
    }
    catch (error) {
      if (!(error instanceof WitnessUnselected))
        throw error
      return this.outcomes.denied(lease, { kind: 'technical', reason: 'answer_failed', detail: `card #${lease.cardId}: the bus regenerated ${derived.join(', ')} in ${card.worktree} and committed nothing: ${error.message}; the answer goes again over that tree` })
    }
    if (head === null)
      return this.outcomes.denied(lease, { kind: 'technical', reason: 'answer_failed', detail: `card #${lease.cardId}: the bus regenerated ${derived.join(', ')} in ${card.worktree} and could not commit and push it; the answer goes again over that tree` })
    const payload = { session: card.session, worktree: card.worktree, source: REGENERATED_TWIN, from: lease.head, to: head, regenerated: derived }
    answers.completeTask(this.outcomes.ts(), lease, [...scopeEvents, ...this.witnessMove(lease, card, lease.head, head), followedEvent(lease, derived, this.outcomes.ts()), this.outcomes.event(lease, CARD_ANSWERED, payload)])
    return { kind: 'answered', taskKey: lease.taskKey, session: card.session, resumed: false, head }
  }

  private refusedPathsToWiden(refusal: string): string[] {
    const refused = pathsIn(refusal)
    return this.outcomes.namesAnOwnerPath(refused) ? [] : refused.filter(file => !isRegisteredDerived(file))
  }
}
