import type { PushPolicy } from '../../../src/commands/attach/record.js'
import type { FreshBaseGap } from '../launch/tree-pr.js'
import type { CardSession, Lease } from './answer-source.js'
import { parseParkingFile } from '../../../src/card/parking.js'
import { pushPolicyOf } from '../../core/rules/push-policy.js'
import { treeReportPath } from '../../core/session/places.js'
import { execGh, stdoutOrThrow } from '../../ports/gh.js'
import { processGit } from '../../ports/git.js'
import { MAIN_BRANCH } from '../../ports/snapshot.js'
import { readOrNull } from '../launch/tree-pr-widening.js'
import { commitAndPush, freshBaseProblem, pathCardOf, pushedHead, refreshPathLine } from '../launch/tree-pr.js'
import { git } from './duties/tree.js'
import { removedProbesNote } from './stream-edits.js'

export function answerCommitMessage(lease: Lease, removedProbes: readonly string[] = []): string {
  return `answer for #${lease.cardId}${lease.pr === null ? '' : ` on PR #${lease.pr}`}\n\nCommitted by the bus from the card's worktree after its answer session ended.${removedProbesNote(removedProbes)}`
}

export class FreshBaseConflict extends Error {
  constructor(readonly gap: FreshBaseGap) {
    super(`merging a fresh origin/${MAIN_BRANCH} ${freshBaseProblem(gap)}`)
  }
}

export function publishTree(card: CardSession, commitMessage: string): void {
  const pushed = commitAndPush((cwd, args) => processGit.read(cwd, args), card.worktree, card.branch, commitMessage)
  if (pushed.kind === 'conflict')
    throw new FreshBaseConflict(pushed)
}

export function pushedWithThePathLine<T>(card: CardSession, lease: Lease | undefined, cardText: (cardId: number) => string | null, push: () => T): T {
  const before = pushedHead(git, card.worktree, card.branch)
  const pushed = push()
  if (lease === undefined || lease.pr === null || pushedHead(git, card.worktree, card.branch) === before)
    return pushed
  const parsed = parseParkingFile(`${lease.cardId}.md`, cardText(lease.cardId) ?? '')
  if (parsed.kind !== 'refused')
    refreshPathLine({ git, gh: stdoutOrThrow(execGh) }, card.worktree, pathCardOf(parsed.parked.task), String(lease.pr), readOrNull(treeReportPath(card.worktree)))
  return pushed
}

export function pushPolicyOfTree(card: CardSession): PushPolicy {
  return pushPolicyOf(git, card.worktree)
}

export function freshBaseGapOf(publish: () => void): FreshBaseGap | null {
  try {
    publish()
    return null
  }
  catch (error) {
    if (error instanceof FreshBaseConflict)
      return error.gap
    throw error
  }
}
