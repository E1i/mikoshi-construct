import type { BusEventDraft } from '../../../core/ports/bus-contract.js'
import type { ReviewPlan } from '../../../nodes/review/review-depth.js'
import type { SessionDescendants, TreeState, TreeTools } from '../../../nodes/review/reviewer.js'
import type { ProcessRow } from '../../../ports/process-table.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { BOARD_ALARM, SESSION_STALLED } from '../../../core/events/events.js'
import { fullReview } from '../../../nodes/review/review-depth.js'
import { BUS_FINDINGS_LINE, reviewPrompt, withBusFindings } from '../../../nodes/review/review-prompt.js'
import { DescendantWatch, raiseCeilingAlarm, REVIEW_AT_CEILING, reviewSession } from '../../../nodes/review/review-session.js'
import { HEAD_MOVED, mutatedPaths, ReviewTrees, statusLines } from '../../../nodes/review/review-trees.js'
import * as reviewer from '../../../nodes/review/reviewer.js'
import { InMemoryProcessTable } from '../../../ports/process-table.js'
import { claudeClient } from '../../client/claude-client.js'

const REVIEW_DIR = path.resolve(import.meta.dirname, '../../../nodes/review')
const PARTS = ['reviewer.ts', 'review-prompt.ts', 'review-trees.ts', 'review-session.ts']
const LINE_LIMIT = 700
const TS = '2026-12-24T12:00:00.000Z'
const HEAD = 'a'.repeat(40)
const SINCE = 'b'.repeat(40)
const RUNTIME_IMPORT = /^import (?!type ).* from '([^']+)'$/gm
const MOVED = ['reviewPrompt', 'ReviewTrees', 'GIT_TREE_TOOLS', 'statusLines', 'mutatedPaths', 'reviewSession', 'raiseCeilingAlarm', 'osDescendants', 'DescendantWatch']

const lease = { taskKey: `review:9500:950:${HEAD}`, queue: 'review' as const, cardId: 9500, pr: 950, head: HEAD, leaseGen: 1, actor: 'worker:review:w' }
const clean: TreeState = { head: HEAD, status: [] }

function sourceOf(part: string): string {
  return readFileSync(path.join(REVIEW_DIR, part), 'utf8')
}

function runtimeImportsOf(part: string): string[] {
  return [...sourceOf(part).matchAll(RUNTIME_IMPORT)].map(([, from]) => from!)
}

function recordingTools(worktrees: string[] = []): { tools: TreeTools, calls: string[][] } {
  const calls: string[][] = []
  return { calls, tools: { git: (_, args) => void calls.push(args), worktrees: () => worktrees, prepare: tree => void calls.push(['prepare', tree]), state: () => clean } }
}

function row(pid: number, ppid: number, command: string): ProcessRow {
  return { pid, ppid, pgid: pid, command, started: `start-${pid}` }
}

describe('the reviewer is split by duty', () => {
  it('the reviewer and the parts split from it have at most 700 lines each', () => {
    for (const part of PARTS)
      expect(sourceOf(part).trimEnd().split('\n').length, part).toBeLessThanOrEqual(LINE_LIMIT)
  })

  it('the reviewer re-exports no moved name and no part loads the reviewer', () => {
    expect(MOVED.filter(name => name in reviewer)).toEqual([])
    for (const part of PARTS.slice(1))
      expect(runtimeImportsOf(part), part).not.toContain('./reviewer.js')
  })

  it('the prompt of a review is written without a tree or a session', () => {
    expect(runtimeImportsOf('review-prompt.ts')).toEqual(['../../ports/client/contract.js', './review-record.js'])

    const first: ReviewPlan = { depth: 'diff', round: 'first', why: 'by rule docs-only', since: SINCE, touchFindings: [], touchNotes: [] }
    const prompt = reviewPrompt(claudeClient, lease, withBusFindings(first, ['the head is behind']), '/no/tree', '/no/verdict.json', 'the card text', '- widened `a.ts` — its importer', [{ id: 'W1', run: 'run it', test: 'a test' }], [{ decisionId: 7, text: 'keep it' }]).split('\n')

    expect(prompt[0]).toBe(`[review:${lease.taskKey}]`)
    expect(prompt[1]).toContain('checked out at /no/tree')
    for (const line of ['the card text', 'D-7: keep it', 'a.ts: its importer', BUS_FINDINGS_LINE, 'the head is behind'])
      expect(prompt, line).toContain(line)
    expect(prompt.some(line => line.startsWith('Witness W1 (run it, test "a test")'))).toBe(true)
  })

  it('the session of a review carries the prompt written for its own tree and verdict file', () => {
    const plan = fullReview('a fixed plan')
    const session = reviewSession(claudeClient, '/repo', '/reviews', 's-1', lease, plan, {})

    expect(session.prompt).toBe(reviewPrompt(claudeClient, lease, plan, '/reviews/s-1', '/reviews/s-1.verdict.json'))
  })

  it('the trees are cut, held and released through the tools they are given', () => {
    const { tools, calls } = recordingTools(['/repo', '/reviews/held', '/reviews/left'])
    const trees = new ReviewTrees('/repo', '/reviews', tools)

    expect(trees.add('/reviews/held', HEAD)).toBe('cut')
    expect(trees.holds('/reviews/held')).toBe(true)
    expect(trees.clearLeftovers()).toEqual([{ path: '/reviews/left', left: null }])
    expect(trees.release('/reviews/held')).toBeNull()
    expect(trees.holds('/reviews/held')).toBe(false)
    expect(calls).toEqual([
      ['worktree', 'add', '--detach', '/reviews/held', HEAD],
      ['prepare', '/reviews/held'],
      ['worktree', 'remove', '--force', '/reviews/left'],
      ['worktree', 'prune'],
      ['worktree', 'remove', '--force', '/reviews/held'],
      ['worktree', 'prune'],
    ])
  })

  it('a moved head and both sides of a rename are the mutated paths', () => {
    const status = statusLines('R  new.ts\0old.ts\0C  copy.ts\0from.ts\0?? stray.ts\0')

    expect(mutatedPaths(clean, { head: SINCE, status })).toEqual([HEAD_MOVED, 'new.ts', 'old.ts', 'copy.ts', 'stray.ts'])
    expect(mutatedPaths(clean, clean)).toEqual([])
  })

  it('the ceiling alarm is appended without a database, and a stall already recorded raises no second board alarm', () => {
    const appended: BusEventDraft[] = []
    const append = (isNew: boolean) => (event: BusEventDraft): boolean => {
      appended.push(event)
      return isNew
    }

    expect(raiseCeilingAlarm(append(true), TS, lease, 's-1')).toBe(true)
    expect(appended.map(({ type, ts, cardId, pr, head }) => ({ type, ts, cardId, pr, head }))).toEqual([SESSION_STALLED, BOARD_ALARM].map(type => ({ type, ts: TS, cardId: 9500, pr: 950, head: HEAD })))
    const detail = expect.stringContaining('the review session s-1 of card #9500 on PR #950')
    expect(appended.map(event => event.payload)).toMatchObject([{ session: 's-1', life: 'live', reason: detail }, { reason: REVIEW_AT_CEILING, detail }])

    appended.length = 0
    expect(raiseCeilingAlarm(append(false), TS, lease, 's-1')).toBe(false)
    expect(appended.map(event => event.type)).toEqual([SESSION_STALLED])
  })

  it('the watch ends a descendant that outlives the wait, and only it', async () => {
    const end = vi.fn<SessionDescendants['end']>()
    const table = new InMemoryProcessTable({ rows: [row(10, 1, 'client --session s-1'), row(11, 10, 'a test run'), row(12, 1, 'a stranger')] })
    const watch = new DescendantWatch('s-1', { table, end, pause: async () => {}, every: () => () => {}, sampleMs: 1, graceMs: 2 })

    watch.sample()

    expect(await watch.settle()).toEqual([10, 11])
    expect(end.mock.calls).toEqual([[10, 'SIGTERM'], [11, 'SIGTERM'], [10, 'SIGKILL'], [11, 'SIGKILL']])
  })
})
