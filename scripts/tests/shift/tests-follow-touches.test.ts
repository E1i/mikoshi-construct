import type { TreeCard, TreePrPorts } from '../../nodes/launch/tree-pr.js'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runsLine } from '../../../src/card/covering-tests.js'
import { parkingFileText, parseParkingFile } from '../../../src/card/parking.js'
import { EMPTY_CATALOG } from '../../ci/card-runs.js'
import { shiftTreeCard, treePr } from '../../nodes/launch/tree-pr.js'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

const CARD: TreeCard = {
  branch: 'feat/review-worker',
  title: 'review-worker (#1128)',
  commitMessage: 'review-worker (#1128)',
  cardLine: '#1128 review-worker [implement/netwatch/S/ladder/auto] · depends — · blocks —',
  contour: 'ladder',
  touches: ['scripts/nodes/review/review-worker.ts'],
  runs: [],
  namedPathReason: null,
}

const BASE: Record<string, string> = {
  'scripts/nodes/review/review-worker.ts': 'export function runReviewWorker(): number {\n  return 1\n}\n',
  'scripts/nodes/merge/merge-worker.ts': 'export function runMergeWorker(): number {\n  return 1\n}\n',
  'scripts/tests/bus/review-worker.test.ts': 'import { runReviewWorker } from \'../../nodes/review/review-worker.js\'\n\nexport const ran = runReviewWorker()\n',
  'scripts/ladder/ladder.ts': 'export function runShift(): number {\n  return 1\n}\n',
  'tests/decisions-read-through-reader.test.ts': 'export const scanned = \'scripts/ladder\'\n',
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

function write(root: string, files: Record<string, string>): void {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
}

function cardTree(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'tests-follow-touches-'))
  roots.push(root)
  const origin = path.join(root, 'origin.git')
  const worktree = path.join(root, 'tree')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
  execFileSync('git', ['init', '-q', '-b', 'main', worktree])
  git(worktree, ['config', 'user.email', 'shift@example.com'])
  git(worktree, ['config', 'user.name', 'shift'])
  git(worktree, ['config', 'commit.gpgsign', 'false'])
  write(worktree, BASE)
  git(worktree, ['add', '-A'])
  git(worktree, ['commit', '-q', '-m', 'base'])
  git(worktree, ['remote', 'add', 'origin', origin])
  git(worktree, ['push', '-q', 'origin', 'main'])
  git(worktree, ['fetch', '-q', 'origin'])
  git(worktree, ['checkout', '-q', '-b', CARD.branch])
  return worktree
}

function ports(): TreePrPorts {
  return {
    git,
    gh: (args) => {
      if (args[0] === 'pr' && args[1] === 'list')
        return '[]'
      if (args[0] === 'pr' && args[1] === 'create')
        return 'https://github.com/owner/repo/pull/954\n'
      throw new Error(`unexpected gh ${args.join(' ')}`)
    },
  }
}

describe('the shift gate lets the tests that cover the touched files follow the touches', () => {
  it('an edit of a covering test outside touches does not stop the card', () => {
    const worktree = cardTree()
    write(worktree, {
      'scripts/nodes/review/review-worker.ts': 'export function runReviewWorker(): number {\n  return 2\n}\n',
      'scripts/tests/bus/review-worker.test.ts': 'import { runReviewWorker } from \'../../nodes/review/review-worker.js\'\n\nexport const ran = runReviewWorker() + 1\n',
    })
    expect(treePr(ports(), CARD, worktree, null)).toEqual({ kind: 'pr', number: '954', followed: ['scripts/tests/bus/review-worker.test.ts'] })
  })

  it('an edit of a test the card runs outside touches follows silently, and the same edit of a test it neither runs nor covers follows by name', () => {
    const edit = { 'scripts/nodes/review/review-worker.ts': 'export function runReviewWorker(): number {\n  return 2\n}\n', 'scripts/tests/bus/merge-worker.test.ts': 'export const ran = 1\n' }
    const running = cardTree()
    write(running, edit)
    expect(treePr(ports(), { ...CARD, runs: ['scripts/tests/bus/merge-worker.test.ts'] }, running, null)).toEqual({ kind: 'pr', number: '954', followed: [] })
    const notRunning = cardTree()
    write(notRunning, edit)
    expect(treePr(ports(), CARD, notRunning, null)).toEqual({ kind: 'pr', number: '954', followed: ['scripts/tests/bus/merge-worker.test.ts'] })
  })

  it('a Runs: entry that names code, not a test, lets no code change outside the touches pass in silence: the node widens it by name', () => {
    const worktree = cardTree()
    write(worktree, { 'scripts/nodes/merge/merge-worker.ts': 'export function runMergeWorker(): number {\n  return 2\n}\n' })
    const result = treePr(ports(), { ...CARD, runs: ['scripts/nodes/merge/merge-worker.ts', 'scripts/bus/**'] }, worktree, null)
    expect(result).toEqual({ kind: 'pr', number: '954', followed: [], widened: ['scripts/nodes/merge/merge-worker.ts'] })
  })

  it('a card read from its parking file runs what its Runs: line names', () => {
    const parsed = parseParkingFile('1128.md', parkingFileText({ card: CARD.cardLine, branch: CARD.branch, touches: CARD.touches, continue: 'stop', who: 'shift', body: `Do it.\n\n${runsLine(['scripts/tests/bus/**'])}` }))
    expect(parsed.kind === 'parked' && shiftTreeCard(parsed.parked.task, EMPTY_CATALOG).runs).toEqual(['scripts/tests/bus/**'])
  })

  it('an edit of reserved code outside touches still stops the card', () => {
    const worktree = cardTree()
    write(worktree, {
      'scripts/nodes/review/review-worker.ts': 'export function runReviewWorker(): number {\n  return 2\n}\n',
      'scripts/nodes/close/close-executor.ts': 'export const close = 2\n',
    })
    const result = treePr(ports(), CARD, worktree, null)
    expect(result.kind).toBe('problem')
    expect(result.kind === 'problem' && result.why).toContain('the card\'s touches for scripts/nodes/close/close-executor.ts, which it changes outside them')
  })
  it('an edit of a test that scans the tree of a touched file outside touches does not stop the card', () => {
    const worktree = cardTree()
    write(worktree, {
      'scripts/ladder/ladder.ts': 'export function runShift(): number {\n  return 2\n}\n',
      'tests/decisions-read-through-reader.test.ts': 'export const scanned = \'scripts/ladder/\'\n',
    })
    expect(treePr(ports(), { ...CARD, touches: ['scripts/ladder/ladder.ts'] }, worktree, null)).toEqual({ kind: 'pr', number: '954', followed: ['tests/decisions-read-through-reader.test.ts'] })
  })
})
