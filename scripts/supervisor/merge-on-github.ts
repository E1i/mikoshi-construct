import type { GhCaller, PullRequestState } from '../ports/gh.js'
import type { MergeAsk, MergeSeen } from './wait-lifts.js'
import { isMerged, mergedPullRequestsOfBranch, mergeOfTheCard, pullRequestState } from '../ports/gh.js'
import { isFullSha } from '../ports/identifier-shapes.js'

function mergeSeenOf(pull: PullRequestState, card: number | null): MergeSeen {
  const commit = pull.mergeCommit?.oid ?? null
  return { pr: pull.number, card, branch: pull.headRefName, commit: isFullSha(commit) ? commit : null, mergedBy: pull.mergedBy?.login ?? null, mergedAt: pull.mergedAt }
}

export function mergeOnGitHub(gh: GhCaller, ask: MergeAsk): MergeSeen | null {
  if (ask.pr !== null) {
    const read = pullRequestState(gh, ask.pr)
    return read.kind === 'read' && isMerged(read.value) ? mergeSeenOf(read.value, ask.card) : null
  }
  if (ask.card === null || ask.branch === null)
    return null
  const read = mergedPullRequestsOfBranch(gh, ask.branch)
  const pull = read.kind === 'read' ? mergeOfTheCard(read.value, ask.card, ask.admittedAt) : null
  return pull === null ? null : mergeSeenOf(pull, ask.card)
}
