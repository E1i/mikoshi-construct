import type { BusEventDraft, BusLease } from '../../core/ports/bus-contract.js'
import type { ClosingRecords, ReopeningRecords, RerunRecords, VerdictRecords } from '../../core/pr/pull-request-records.js'
import type { ReviewStatus } from '../../ports/github-status.js'
import type { GitHub, GitHubPut } from '../../ports/github.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { COMMAND_EXECUTED, POLICY_ALLOWED, PR_CLOSED } from '../../core/events/events.js'
import { PrCloser } from '../../nodes/review/pr-close.js'
import { PrReopener } from '../../nodes/review/pr-reopen.js'
import { CiRerunner, ciRestartKeyOf, NO_RUN_BOUND_MS } from '../../nodes/review/pr-rerun.js'
import { recordVerdict } from '../../nodes/review/record-verdict.js'

const NODE_DIR = path.join(import.meta.dirname, '../../nodes/review')
const HOLDS_NO_CONNECTION = ['pr-close.ts', 'pr-reopen.ts', 'pr-rerun.ts', 'record-verdict.ts']
const PR = 3150
const CARD = 3151
const HEAD = 'a'.repeat(40)
const NOW = new Date('2026-12-25T10:00:00.000Z')
const BODY = `#${CARD} a-card [implement/contract/S/cheap/auto] · depends — · blocks —`

interface Written {
  events: BusEventDraft[]
  patches: { endpoint: string, state: string | undefined }[]
}

function gitHubHolding(state: 'open' | 'closed'): GitHub {
  return endpoint => endpoint.includes('/pulls/')
    ? { status: 200, headers: {}, body: { state, merged: false, body: BODY, head: { ref: `feat/card-${CARD}`, sha: HEAD } } }
    : { status: 200, headers: {}, body: { workflow_runs: [] } }
}

function appending(): Written & { append: (event: BusEventDraft) => boolean, patch: GitHubPut } {
  const events: BusEventDraft[] = []
  const patches: Written['patches'] = []
  return {
    events,
    patches,
    append: event => events.push(event) > 0,
    patch: (endpoint, fields) => {
      patches.push({ endpoint, state: fields.state })
      return { status: 200, headers: {}, body: null }
    },
  }
}

describe('the pull request closers hold no connection', () => {
  it('no file that closes, reopens or reruns a pull request imports node:sqlite', () => {
    const holders = HOLDS_NO_CONNECTION.filter(file => /node:sqlite|DatabaseSync/.test(readFileSync(path.join(NODE_DIR, file), 'utf8')))
    expect(holders).toEqual([])
  })

  it('a pull request is closed over a repository that has no database behind it', () => {
    const { events, patches, append, patch } = appending()
    const asked: (readonly string[])[] = []
    const repository: ClosingRecords = {
      append,
      openPrsOfDroppedCards: () => [{ pr: PR, cardId: CARD, dropped: 7 }],
      mergeLeased: () => false,
      anyRecorded: (keys) => {
        asked.push(keys)
        return false
      },
      closedKey: pr => `closed-key-of-${pr}`,
    }

    expect(new PrCloser(repository, gitHubHolding('open'), patch, () => NOW).closeDropped()).toMatchObject([{ kind: 'closed', pr: PR }])
    expect(patches).toEqual([{ endpoint: `repos/{owner}/{repo}/pulls/${PR}`, state: 'closed' }])
    expect(events.map(event => [event.type, event.dedupeKey])).toEqual([
      [POLICY_ALLOWED, `${POLICY_ALLOWED}:close:dropped-7-pr-${PR}`],
      [COMMAND_EXECUTED, `${COMMAND_EXECUTED}:close:dropped-7-pr-${PR}`],
      [PR_CLOSED, `closed-key-of-${PR}`],
    ])
    expect(asked).toHaveLength(1)
    expect(asked[0]!.length).toBeGreaterThan(0)
  })

  it('a dropped card whose close is already refused for good is not closed again', () => {
    const { events, patches, append, patch } = appending()
    const repository: ClosingRecords = { append, openPrsOfDroppedCards: () => [{ pr: PR, cardId: CARD, dropped: 7 }], mergeLeased: () => false, anyRecorded: () => true, closedKey: String }

    expect(new PrCloser(repository, gitHubHolding('open'), patch, () => NOW).closeDropped()).toEqual([])
    expect({ events, patches }).toEqual({ events: [], patches: [] })
  })

  it('a pull request is reopened by the state its repository names for the card', () => {
    const { events, patches, append, patch } = appending()
    const repository: ReopeningRecords = { append, cardStateOf: cardId => cardId === CARD ? 'running' : null }

    expect(new PrReopener(repository, gitHubHolding('closed'), patch, () => NOW).reopen({ attempt: 'a', pr: PR, cardId: CARD, reason: 'the card goes on' })).toMatchObject({ kind: 'reopened', pr: PR })
    expect(patches).toEqual([{ endpoint: `repos/{owner}/{repo}/pulls/${PR}`, state: 'open' }])
    expect(events.map(event => event.dedupeKey)).toEqual([`${POLICY_ALLOWED}:reopen:a`, `${COMMAND_EXECUTED}:reopen:a`])
    expect(new PrReopener({ append, cardStateOf: () => 'merged' }, gitHubHolding('closed'), patch, () => NOW).reopen({ attempt: 'b', pr: PR, cardId: CARD, reason: 'the card goes on' })).toMatchObject({ kind: 'denied', pr: PR })
    expect(patches).toHaveLength(1)
  })

  it('cI with no run is started once for a head, by what the repository has recorded', () => {
    const longAgo = new Date(NOW.getTime() - NO_RUN_BOUND_MS).toISOString()
    const rerunOver = (records: Omit<RerunRecords, 'append'>): Written & { done: boolean } => {
      const { events, patches, append, patch } = appending()
      const { done } = new CiRerunner({ repository: { append, ...records }, gitHub: gitHubHolding('open'), clock: () => NOW }, patch, patch).rerun('a', PR)
      return { done, events, patches }
    }

    const started = rerunOver({ headObservedAt: () => longAgo, recordedAt: () => null })
    expect(started.done).toBe(true)
    expect(started.patches.map(patch => patch.state)).toEqual(['closed', 'open'])
    expect(started.events.at(-1)).toMatchObject({ type: COMMAND_EXECUTED, dedupeKey: ciRestartKeyOf(PR, HEAD) })

    expect(rerunOver({ headObservedAt: () => null, recordedAt: () => null })).toMatchObject({ done: false, patches: [] })
    expect(rerunOver({ headObservedAt: () => longAgo, recordedAt: key => key === ciRestartKeyOf(PR, HEAD) ? longAgo : null })).toMatchObject({ done: false, patches: [] })
  })

  it('a verdict of a session that wrote the card is denied and no status is published', () => {
    const lease: BusLease<'review'> = { taskKey: 'review:1', queue: 'review', cardId: CARD, pr: PR, head: HEAD, leaseGen: 1, actor: 'worker:review:one' }
    const held: BusLease[] = []
    const published: ReviewStatus[] = []
    const repository: VerdictRecords<'review'> = { assertHeld: each => held.push(each), authorSessions: cardId => new Set(cardId === CARD ? ['author-1'] : []) }

    const outcome = recordVerdict(repository, gitHubHolding('open'), status => published.push(status), { lease, verdict: 'pass', reviewerSession: 'author-1' }, () => NOW.getTime(), 'ci')

    expect(outcome).toMatchObject({ kind: 'denied', denial: { kind: 'authority', rule: 'reviewer_is_author' } })
    expect(held).toEqual([lease])
    expect(published).toEqual([])
  })
})
