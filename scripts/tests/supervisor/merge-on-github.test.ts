import type { GhCaller, PullRequestState } from '../../ports/gh.js'
import type { MergeAsk } from '../../supervisor/wait-lifts.js'
import { describe, expect, it } from 'vitest'
import { mergeOnGitHub } from '../../supervisor/merge-on-github.js'

const CARD = 3159
const PR = 2650
const BRANCH = 'feat/rules-take-a-repository'
const COMMIT = 'c'.repeat(40)
const MERGED_AT = '2026-12-25T10:00:00Z'
const MERGED: PullRequestState = { number: PR, headRefName: BRANCH, state: 'MERGED', mergedAt: MERGED_AT, mergedBy: { login: 'octocat' }, mergeCommit: { oid: COMMIT } }
const SEEN = { pr: PR, card: CARD, branch: BRANCH, commit: COMMIT, mergedBy: 'octocat', mergedAt: MERGED_AT }

function asked(ask: Partial<MergeAsk>): MergeAsk {
  return { card: CARD, pr: null, branch: null, admittedAt: null, ...ask }
}

function answering(value: unknown): { gh: GhCaller, calls: string[][] } {
  const calls: string[][] = []
  return { calls, gh: (args) => {
    calls.push(args)
    return { kind: 'ran', stdout: JSON.stringify(value), attempts: 1 }
  } }
}

describe('the merge GitHub shows for a wait', () => {
  it('a pull request the wait names is read by its number, and only a merged one is seen', () => {
    const { gh, calls } = answering(MERGED)
    expect(mergeOnGitHub(gh, asked({ pr: PR, branch: BRANCH }))).toEqual(SEEN)
    expect(calls.map(args => args.slice(0, 3))).toEqual([['pr', 'view', String(PR)]])
    expect(mergeOnGitHub(answering({ ...MERGED, state: 'OPEN', mergedAt: null }).gh, asked({ pr: PR }))).toBeNull()
  })

  it('without a pull request the merge is looked for on the branch of the card, since its admission', () => {
    const { gh, calls } = answering([MERGED])
    expect(mergeOnGitHub(gh, asked({ branch: BRANCH }))).toEqual(SEEN)
    expect(calls.map(args => args.slice(0, 4))).toEqual([['pr', 'list', '--head', BRANCH]])
    expect(mergeOnGitHub(gh, asked({ branch: BRANCH, admittedAt: '2026-12-25T11:00:00Z' }))).toBeNull()
  })

  it('a wait with neither a pull request nor a card and its branch asks GitHub nothing', () => {
    const { gh, calls } = answering([MERGED])
    expect([mergeOnGitHub(gh, asked({})), mergeOnGitHub(gh, asked({ card: null, branch: BRANCH }))]).toEqual([null, null])
    expect(calls).toEqual([])
  })

  it('a merge without a full commit or an author is seen with neither', () => {
    expect(mergeOnGitHub(answering({ ...MERGED, mergeCommit: { oid: 'c0ffee' }, mergedBy: null }).gh, asked({ pr: PR }))).toEqual({ ...SEEN, commit: null, mergedBy: null })
  })
})
