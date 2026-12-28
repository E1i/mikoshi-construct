import type { RoundReview, RoundRules } from '../../core/repositories/rule-repository.js'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { allowMergeOfPrAtHead, changesRoundsOf, closedByRounds, mergeDecidedPastRoundLimit, outOfRounds } from '../../policy/round-limit-decision.js'

const POLICY_DIR = path.join(import.meta.dirname, '../../policy')
const TS = '2026-12-25T10:00:00.000Z'
const PR = 2650
const FIRST = 'a'.repeat(40)
const SECOND = 'b'.repeat(40)
const DECISION = 7
const REVIEW_ROUNDS = 2

function changesOn(head: string): RoundReview {
  return { head, verdict: 'changes', card_body: 'body-1' }
}

function rulesInMemory(reviews: readonly RoundReview[], decided: readonly string[] = []): RoundRules {
  return {
    decisions: { inForce: () => decided.map(text => ({ decisionId: DECISION, text, cards: [], source: 'owner', until: null })) },
    all: () => [],
    ofCard: () => [],
    ofPr: () => [],
    reviewsOfPr: pr => pr === PR ? reviews : [],
    bodiesAdmittedBySource: () => new Set(),
    reviewRounds: REVIEW_ROUNDS,
  }
}

describe('the rules are given a repository', () => {
  it('no file of scripts/policy imports node:sqlite', () => {
    const files = readdirSync(POLICY_DIR, { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.ts'))
    expect(files).toEqual(expect.arrayContaining(['policy.ts', 'shards.ts', 'round-limit-decision.ts']))
    expect(files.filter(file => /['"](?:node:)?sqlite['"]/.test(readFileSync(path.join(POLICY_DIR, file), 'utf8')))).toEqual([])
  })

  it('the limit of rounds is judged through a repository that has no database behind it', () => {
    const oneRound = rulesInMemory([changesOn(FIRST)])
    expect([changesRoundsOf(oneRound, PR), outOfRounds(oneRound, 'merge', PR), closedByRounds(oneRound, TS, 'merge', PR, FIRST)]).toEqual([1, false, false])

    const spent = rulesInMemory([changesOn(FIRST), changesOn(SECOND)])
    expect([changesRoundsOf(spent, PR), outOfRounds(spent, 'merge', PR), closedByRounds(spent, TS, 'merge', PR, SECOND)]).toEqual([2, true, true])
    expect([outOfRounds(spent, 'launch', PR), outOfRounds(spent, 'merge', PR + 1)]).toEqual([false, false])
  })

  it('a decision of the repository lets the merge past the limit on the head it names and on no other', () => {
    const decided = rulesInMemory([changesOn(FIRST), changesOn(SECOND)], [`[owner] ${allowMergeOfPrAtHead(PR, SECOND)}`])
    expect([mergeDecidedPastRoundLimit(decided, TS, PR, SECOND), mergeDecidedPastRoundLimit(decided, TS, PR, FIRST)]).toEqual([DECISION, null])
    expect([closedByRounds(decided, TS, 'merge', PR, SECOND), closedByRounds(decided, TS, 'merge', PR, FIRST)]).toEqual([false, true])
  })
})
