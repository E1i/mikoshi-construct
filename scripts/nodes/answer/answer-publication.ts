import type { PushPolicy } from '../../../src/commands/attach/record.js'
import type { FreshBaseGap } from '../launch/tree-pr.js'
import type { CardSession, Lease } from './answer-source.js'
import { pushPolicyOf } from '../../core/rules/push-policy.js'
import { processGit } from '../../ports/git.js'
import { MAIN_BRANCH } from '../../ports/snapshot.js'
import { commitAndPush, freshBaseProblem } from '../launch/tree-pr.js'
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
