import type { CardStart } from '../../../nodes/launch/launch-executor.js'
import type { StarterPorts } from '../../../nodes/launch/launch-starter.js'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parkingFileText } from '../../../../src/card/parking.js'
import { gitChangedPaths, ShiftCardStarter } from '../../../nodes/launch/launch-starter.js'
import { unfinishedMergeOfMain } from '../../../ports/worktree.js'
import { claudeClient } from '../../client/claude-client.js'

const CARD = 3246
const LAUNCH_SESSION = 'sess-launch'
const ANSWER_ROUND_SESSION = 'sess-answer-round'
const STALE = 'the card tree carries commits over origin/main'
const HOUR = 3_600_000
const ONE_TO_NINE = '1\n2\n3\n4\n5\n6\n7\n8\n9\n'
const CARD_TEXT = parkingFileText({ card: `#${CARD} card-${CARD} [implement/construct/S/cheap/auto] · depends — · blocks —`, branch: `feat/card-${CARD}`, touches: ['src/**'], continue: 'auto', who: 'shift', body: 'Do the card.' })

type Files = Record<string, string | null>

const BASE: Files = { 'both.md': ONE_TO_NINE, 'conflict.md': 'base\n', 'resolved.md': 'base\n', 'moved.md': 'base\n', 'gone.md': 'base\n', 'foreign.md': 'base\n' }
const ON_MAIN: Files = { 'both.md': ONE_TO_NINE.replace('9', 'nine on main'), 'conflict.md': 'main\n', 'resolved.md': 'main\n', 'moved.md': 'moved on main\n', 'gone.md': null, 'added.md': 'added on main\n' }
const ON_THE_CARD: Files = { 'both.md': ONE_TO_NINE.replace('1', 'one of the card'), 'conflict.md': 'card\n', 'resolved.md': 'card\n' }
const LEFT_IN_CONFLICT = ['conflict.md', 'resolved.md']
const OWN_OF_THE_MERGE = ['added.md', 'both.md', 'conflict.md', 'gone.md', 'moved.md', 'resolved.md']

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

function identified(repo: string): void {
  git(repo, 'config', 'user.email', 'launch@example.com')
  git(repo, 'config', 'user.name', 'launch')
  git(repo, 'config', 'commit.gpgsign', 'false')
}

function committed(repo: string, files: Files, message: string): void {
  for (const [file, text] of Object.entries(files)) {
    if (text === null)
      rmSync(path.join(repo, file))
    else
      writeFileSync(path.join(repo, file), text)
  }
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', message)
}

interface Tree {
  root: string
  worktree: string
  upstream: string
}

function cardTree(): Tree {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'unfinished-merge-')))
  roots.push(root)
  const [origin, worktree, upstream] = ['origin.git', 'tree', 'upstream'].map(name => path.join(root, name)) as [string, string, string]
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
  execFileSync('git', ['init', '-q', '-b', 'main', worktree])
  identified(worktree)
  committed(worktree, BASE, 'base')
  git(worktree, 'remote', 'add', 'origin', origin)
  git(worktree, 'push', '-q', 'origin', 'main')
  git(worktree, 'checkout', '-q', '-b', `feat/card-${CARD}`)
  committed(worktree, ON_THE_CARD, 'the card')
  execFileSync('git', ['clone', '-q', origin, upstream])
  identified(upstream)
  return { root, worktree, upstream }
}

function mainMoves(tree: Tree, files: Files): void {
  committed(tree.upstream, files, 'main moved')
  git(tree.upstream, 'push', '-q', 'origin', 'main')
  git(tree.worktree, 'fetch', '-q', 'origin', 'main')
}

function merging(worktree: string, ref: string): void {
  try {
    git(worktree, 'merge', '-q', '--no-edit', '--no-commit', ref)
  }
  catch {}
}

function treeMidMerge(): Tree {
  const tree = cardTree()
  mainMoves(tree, ON_MAIN)
  merging(tree.worktree, 'origin/main')
  return tree
}

function mergeStartedAt(worktree: string): number {
  return statSync(path.join(worktree, '.git/MERGE_HEAD')).mtimeMs
}

interface Span {
  from: number
  to: number
}

function journal({ from, to }: Span): string {
  return [from, to].map(at => JSON.stringify({ type: 'system', timestamp: new Date(at).toISOString() })).join('\n')
}

function aroundTheMerge(worktree: string): Record<string, string> {
  const at = mergeStartedAt(worktree)
  return {
    [LAUNCH_SESSION]: journal({ from: at - 3 * HOUR, to: at - 2 * HOUR }),
    [ANSWER_ROUND_SESSION]: journal({ from: at - HOUR, to: at + HOUR }),
  }
}

interface Continued {
  outcome: CardStart
  prompt: string
}

function continued(tree: Tree, journals: Record<string, string>, from?: string): Continued {
  const prompts: string[] = []
  const ports: StarterPorts = {
    client: claudeClient,
    read: () => CARD_TEXT,
    cut: () => {
      throw new Error('a held tree is never cut')
    },
    base: () => 'b'.repeat(40),
    spawnDetached: () => 4242,
    pgidOf: pid => pid,
    identityOf: pid => ({ pid, pgid: pid, lstart: 'now' }),
    kill: () => {},
    uuid: () => 'sess-next',
    envOf: () => ({}),
    prompt: (task) => {
      prompts.push(task.body)
      return task.body
    },
    changedPaths: gitChangedPaths,
    readReport: () => null,
    cardSessions: () => [LAUNCH_SESSION, ANSWER_ROUND_SESSION],
    readTranscript: (_worktree, session) => journals[session] ?? null,
    treeFile: (file) => {
      try {
        return { content: readFileSync(file, 'utf8'), mtimeMs: statSync(file).mtimeMs }
      }
      catch {
        return null
      }
    },
    freshen: () => ({ kind: 'kept', why: STALE }),
  }
  const launchDir = path.join(tree.root, 'launch')
  mkdirSync(launchDir, { recursive: true })
  const starter = new ShiftCardStarter({ launchDir, treePr: 'true' }, ports, {})
  const card = { cardId: CARD, lane: 'lane-1' }
  const outcome = from === undefined
    ? starter.start({ ...card, continueIn: { worktree: tree.worktree, base: null } })
    : starter.continueFrom(card, { session: from, worktree: tree.worktree, branch: `feat/card-${CARD}`, base: 'b'.repeat(40), pid: 1, pgid: 1, contour: 'cheap' })
  return { outcome, prompt: prompts.join('\n') }
}

function refusedPaths(outcome: CardStart): string[] {
  expect(outcome).toMatchObject({ kind: 'refused', denial: { reason: 'held_tree_changed' } })
  return outcome.kind === 'refused' ? [...outcome.denial.paths ?? []].sort() : []
}

describe('a held tree with a merge of main an answer round left unfinished', () => {
  it('a merge of main an answer round left unfinished continues in the held tree', () => {
    const tree = treeMidMerge()
    expect(gitChangedPaths(tree.worktree).sort()).toEqual(OWN_OF_THE_MERGE)

    expect(continued(tree, aroundTheMerge(tree.worktree)).outcome).toMatchObject({ kind: 'started', card: { worktree: tree.worktree } })
    expect(readFileSync(path.join(tree.worktree, 'conflict.md'), 'utf8')).toContain('<<<<<<<')
    expect(git(tree.worktree, 'rev-parse', 'MERGE_HEAD').trim()).toBe(git(tree.upstream, 'rev-parse', 'HEAD').trim())
  })

  it('main moving on after the merge began changes nothing', () => {
    const tree = treeMidMerge()
    mainMoves(tree, { 'moved.md': 'moved again\n', 'added.md': null })

    expect(continued(tree, aroundTheMerge(tree.worktree)).outcome).toMatchObject({ kind: 'started' })
  })

  it('a foreign edit beside the unfinished merge of main stops the card and only that path is named', () => {
    const tree = treeMidMerge()
    writeFileSync(path.join(tree.worktree, 'foreign.md'), 'nobody of the card wrote this\n')

    const { outcome } = continued(tree, aroundTheMerge(tree.worktree))

    expect(refusedPaths(outcome)).toEqual(['foreign.md'])
    expect(outcome.kind === 'refused' && outcome.denial.detail).not.toContain('moved.md')
  })

  it('a foreign edit over a file of the merge, an untracked file and a resolution no journal holds are each named', () => {
    const tree = treeMidMerge()
    writeFileSync(path.join(tree.worktree, 'moved.md'), 'moved on main\nand by a stranger\n')
    writeFileSync(path.join(tree.worktree, 'both.md'), `${readFileSync(path.join(tree.worktree, 'both.md'), 'utf8')}a stranger\n`)
    writeFileSync(path.join(tree.worktree, 'untracked.md'), 'a stranger\n')
    writeFileSync(path.join(tree.worktree, 'resolved.md'), 'a resolution\n')

    expect(refusedPaths(continued(tree, aroundTheMerge(tree.worktree)).outcome)).toEqual(['both.md', 'moved.md', 'resolved.md', 'untracked.md'])
  })

  it('a merge of main no session of the card began is foreign to the card', () => {
    const tree = treeMidMerge()
    const at = mergeStartedAt(tree.worktree)
    const betweenTheSessions = { [LAUNCH_SESSION]: journal({ from: at - 2 * HOUR, to: at - HOUR }), [ANSWER_ROUND_SESSION]: journal({ from: at + HOUR, to: at + 2 * HOUR }) }

    expect(refusedPaths(continued(tree, betweenTheSessions).outcome)).toEqual(OWN_OF_THE_MERGE)
  })

  it('an unfinished merge beside a journal that cannot be read is foreign to the card', () => {
    const tree = treeMidMerge()
    const { [LAUNCH_SESSION]: _lost, ...readable } = aroundTheMerge(tree.worktree)

    expect(refusedPaths(continued(tree, readable).outcome)).toEqual(OWN_OF_THE_MERGE)
  })

  it('the continued session is told to conclude the merge that stands in the tree', () => {
    const tree = treeMidMerge()
    const journals = aroundTheMerge(tree.worktree)

    for (const { outcome, prompt } of [continued(tree, journals), continued(tree, journals, ANSWER_ROUND_SESSION)]) {
      expect(outcome).toMatchObject({ kind: 'started' })
      expect(prompt).toContain(`stands in progress in ${tree.worktree}`)
      expect(prompt).toContain(`resolve every conflict in ${LEFT_IN_CONFLICT.join(', ')} `)
      expect(prompt).toContain(`git -C ${tree.worktree} commit --no-edit`)
      expect(prompt).toContain('start no new merge and abort nothing')
      expect(prompt).not.toContain(STALE)
      expect(prompt).not.toContain('Merge origin/main into the branch')
    }
  })

  it('a tree with no merge in progress keeps the advice of a stale tree', () => {
    const tree = cardTree()
    const { outcome, prompt } = continued(tree, { [LAUNCH_SESSION]: journal({ from: 0, to: 1 }), [ANSWER_ROUND_SESSION]: journal({ from: 0, to: 1 }) })

    expect(outcome).toMatchObject({ kind: 'started' })
    expect(prompt).toContain(STALE)
    expect(prompt).not.toContain('stands in progress')
  })
})

describe('the reader of an unfinished merge of main', () => {
  it('names the time, the files in conflict and the paths of the merge', () => {
    const { worktree } = treeMidMerge()

    const merge = unfinishedMergeOfMain(worktree)!

    expect(merge).toMatchObject({ startedAt: mergeStartedAt(worktree), conflicted: LEFT_IN_CONFLICT })
    expect([...merge.own].sort()).toEqual(OWN_OF_THE_MERGE)
  })

  it('takes a file in conflict brought to main as the merge\'s own, still unstaged', () => {
    const { worktree } = treeMidMerge()
    writeFileSync(path.join(worktree, 'resolved.md'), 'main\n')

    expect(unfinishedMergeOfMain(worktree)!.own).toContain('resolved.md')
  })

  it('keeps a file staged with its markers among the files in conflict, whatever their labels say', () => {
    const { worktree } = treeMidMerge()
    const file = path.join(worktree, 'conflict.md')
    writeFileSync(file, readFileSync(file, 'utf8').replace('>>>>>>> origin/main', '>>>>>>> another label'))
    git(worktree, 'add', 'conflict.md')

    const merge = unfinishedMergeOfMain(worktree)!

    expect(merge.conflicted).toEqual(LEFT_IN_CONFLICT)
    expect(merge.own).toContain('conflict.md')
  })

  it('leaves a resolved and staged file out of both', () => {
    const { worktree } = treeMidMerge()
    writeFileSync(path.join(worktree, 'resolved.md'), 'a resolution\n')
    git(worktree, 'add', 'resolved.md')

    const merge = unfinishedMergeOfMain(worktree)!

    expect(merge.conflicted).toEqual(['conflict.md'])
    expect(merge.own).not.toContain('resolved.md')
  })

  it('answers none for a tree with no merge, a place that is no tree and a merge of a commit main does not hold', () => {
    const { root, worktree } = cardTree()
    expect(unfinishedMergeOfMain(worktree)).toBeNull()
    expect(unfinishedMergeOfMain(root)).toBeNull()

    git(worktree, 'checkout', '-q', '-b', 'stranger', 'origin/main')
    committed(worktree, { 'moved.md': 'a stranger\n' }, 'a stranger')
    git(worktree, 'checkout', '-q', `feat/card-${CARD}`)
    merging(worktree, 'stranger')

    expect(gitChangedPaths(worktree)).toEqual(['moved.md'])
    expect(unfinishedMergeOfMain(worktree)).toBeNull()
  })
})
