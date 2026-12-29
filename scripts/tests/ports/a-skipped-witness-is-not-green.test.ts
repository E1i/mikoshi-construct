import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { runOnTree } from '../../ports/witnesses.js'
import { withWorktree } from '../../ports/worktree.js'

const LIVE = 'tests/live.test.ts'
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function git(repo: string, ...args: string[]): string {
  return execFileSync('git', ['-C', repo, '-c', 'user.name=bus', '-c', 'user.email=bus@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
}

function refusalsOfAHeadThatPrints(output: string): string[] {
  const root = mkdtempSync(path.join(tmpdir(), 'skipped-witness-'))
  roots.push(root)
  execFileSync('git', ['init', '-q', root])
  git(root, 'commit', '-q', '--allow-empty', '-m', 'base')
  const base = git(root, 'rev-parse', 'HEAD')
  git(root, 'commit', '-q', '--allow-empty', '-m', 'head')
  const refusals: string[] = []
  withWorktree(root, base, tree => runOnTree(
    { tree, base, shell: () => ({ status: 0, output }), log: () => {}, refuse: (_step, problem) => {
      if (problem !== null)
        refusals.push(problem)
    }, time: (_name, run) => run() },
    { acceptance: [{ criterion: 'W2: the live rows hold', command: `pnpm exec vitest run ${LIVE}` }], invariants: [], harnessCommand: null, sketchSha: git(root, 'rev-parse', 'HEAD'), changed: [], witnessesDir: tree, creates: [LIVE] },
  ))
  return refusals
}

describe('a witness whose run skipped its tests', () => {
  it('is refused on the head when every test was skipped, though the run exits 0', () => {
    const refusal = /^positive control "W2: the live rows hold" skipped every test on the sketch/
    expect(refusalsOfAHeadThatPrints(' Test Files  1 skipped (1)\n      Tests  9 skipped (9)\n')).toEqual([expect.stringMatching(refusal)])
    expect(refusalsOfAHeadThatPrints('\u001B[2m      Tests \u001B[22m \u001B[33m9 skipped\u001B[39m\u001B[90m (9)\u001B[39m\n')).toEqual([expect.stringMatching(refusal)])
  })

  it('is green when a test of it passed', () => {
    expect(refusalsOfAHeadThatPrints(' Test Files  1 passed (1)\n      Tests  9 passed (9)\n')).toEqual([])
    expect(refusalsOfAHeadThatPrints('      Tests  8 passed | 1 skipped (9)\n')).toEqual([])
  })
})
