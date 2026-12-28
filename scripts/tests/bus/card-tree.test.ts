import type { CardTreeTools } from '../../nodes/answer/card-tree.js'
import type { AnswerRun } from '../../nodes/answer/duties/index.js'
import type { ReadyTree, TreeDeps } from '../../ports/worktree.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import { CARD_ANSWERED, CARD_STARTED, CARD_STOPPED, POLICY_DENIED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { answerCardReadsOf } from '../../core/repositories/answer-repository.js'
import { importJournal } from '../../intake/import.js'
import { intakeWritesOf } from '../../intake/intake-repository.js'
import { claudeAnswerer } from '../../nodes/answer/answerer.js'
import { cardlessTreeName, cardlessTreeOf, cardTreeOf, CardTreeRefused, gitCardTrees, realCardTrees, recordedTreeOf } from '../../nodes/answer/card-tree.js'
import { packagesStayBrokenAfterRecreateLine } from '../../ports/prepare-tree.js'
import { cutTree, taskWorktree } from '../../ports/worktree.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { claudeClient } from '../client/claude-client.js'
import { AnswerExecutorOnTheFake as AnswerExecutor } from './answer-detection.js'
import { busOnFakeStore, decisionRequestsOnFakeStore } from './bus-fake.js'
import { sha } from './github-fake.js'
import { BUS_CONTRACT, cardTransitionsOnTheFake, eventsOf, mergeBench } from './merge-bench.js'

const { bus: ANSWER_BUS } = cardTransitionsOnTheFake()
const IMPORT_BUS = { ...BUS_CONTRACT, inTransaction: decisionRequestsOnFakeStore(Rejection).inTransaction }
const { appendEvent, leaseNext } = busOnFakeStore(DatabaseSync, Rejection)

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const CARD_TREE_FILE = 'scripts/nodes/answer/card-tree.ts'
const OLD_CARD_TREE_FILE = 'scripts/ports/card-tree.ts'
const SOURCE_FILE = /\.(?:ts|mts|mjs|js)$/
const MODULE_SPECIFIER = /(?:\bfrom|\bimport|\bimport\s*\(|\bmock\s*\()\s*['"](\.[^'"]+)['"]/g
const MODULE_EXTENSION = /\.(?:js|ts)$/

function sourcesOf(folder: string): string[] {
  return readdirSync(path.join(REPO_ROOT, folder), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && SOURCE_FILE.test(entry.name))
    .map(entry => path.relative(REPO_ROOT, path.join(entry.parentPath, entry.name)))
}

function importsOf(file: string): string[] {
  return [...readFileSync(path.join(REPO_ROOT, file), 'utf8').matchAll(MODULE_SPECIFIER)]
    .map(match => path.join(path.dirname(file), match[1]!).replace(MODULE_EXTENSION, '.ts'))
}

const BRANCH = 'feat/card-1199'
const SESSION = 'card-session-1199'
const IDENTITY = { GIT_AUTHOR_NAME: 'bus', GIT_AUTHOR_EMAIL: 'bus@example.invalid', GIT_COMMITTER_NAME: 'bus', GIT_COMMITTER_EMAIL: 'bus@example.invalid' }

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...IDENTITY } }).trim()
}

function commit(cwd: string, file: string): void {
  writeFileSync(path.join(cwd, file), `${file}\n`)
  git(cwd, 'add', file)
  git(cwd, 'commit', '-q', '-m', file)
}

function origin(root: string): { repo: string, pushedHead: () => string } {
  const bare = path.join(root, 'origin.git')
  const repo = path.join(root, 'repo')
  const other = path.join(root, 'other')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare])
  execFileSync('git', ['clone', '-q', bare, repo], { stdio: 'ignore' })
  git(repo, 'checkout', '-q', '-b', 'main')
  commit(repo, 'main.txt')
  git(repo, 'push', '-q', 'origin', 'main')
  git(repo, 'branch', BRANCH)
  git(repo, 'push', '-q', 'origin', BRANCH)
  execFileSync('git', ['clone', '-q', '-b', BRANCH, bare, other], { stdio: 'ignore' })
  return {
    repo,
    pushedHead: () => {
      commit(other, 'round-1.txt')
      git(other, 'push', '-q', 'origin', BRANCH)
      return git(other, 'rev-parse', 'HEAD')
    },
  }
}

type Bench = ReturnType<typeof mergeBench>

function startedByLaunch(bench: Bench, tree: string): void {
  appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: 1199, pr: null, head: null, dedupeKey: `${CARD_STARTED}:1199`, payload: { session: SESSION, worktree: tree, branch: BRANCH, base: sha('1') }, legacy: false })
}

function startedByShiftChain(bench: Bench, tree: string): void {
  const ts = bench.clock.now().toISOString()
  importJournal(intakeWritesOf(bench.db, IMPORT_BUS), JSON.stringify({ event: 'path', task: '1199', path: 'cheap', started: ts, session: SESSION, shift: '/shift/2026-10-11-a', worktree: tree, branch: BRANCH, ts }))
}

function deletedAfter(start: (bench: Bench, tree: string) => void): (bench: Bench, tree: string, repo: string) => void {
  return (bench, tree, repo) => {
    git(repo, 'worktree', 'add', '-q', tree, BRANCH)
    start(bench, tree)
    rmSync(tree, { recursive: true, force: true })
  }
}

function neverStarted(): void {}

async function roundInRecreatedTree(treeOf: (root: string) => string, start: (bench: Bench, tree: string, repo: string) => void, session: { session: string, resumed: boolean }, treeFactory?: (root: string) => (cardId: string) => string): Promise<void> {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-card-tree-'))
  const bench = mergeBench()
  const { repo, pushedHead } = origin(root)
  const tree = treeOf(root)
  start(bench, tree, repo)
  const head = pushedHead()
  bench.gitHub.open({ number: 1099, review: 'failure', ref: BRANCH })
  bench.tick()

  const installed: string[] = []
  const recreated: string[] = []
  const runs: AnswerRun[] = []
  const answerer = claudeAnswerer(path.join(root, 'answers'), {
    client: claudeClient,
    cardText: () => null,
    available: card => card.session === SESSION,
    remoteHead: card => git(card.worktree, 'rev-parse', 'HEAD'),
    spawn: async (run) => {
      runs.push(run)
      commit(run.cwd, 'answer.txt')
      return 0
    },
    newSession: () => 'new-session-1',
    now: Date.now,
    publish: () => {},
  })
  const gitTrees = gitCardTrees(repo, path.join(root, 'worktrees'), (cwd: string) => installed.push(cwd), Date.now, bench.gitHub.client, treeFactory?.(root))
  const trees = {
    ...gitTrees,
    recreate: (worktree: string, branch: string) => {
      recreated.push(worktree)
      gitTrees.recreate(worktree, branch)
    },
  }
  const executor = new AnswerExecutor({ liveSession: () => null, cards: cardTransitionsOnTheFake(), silentMs: SILENT_MS, db: bench.db, answerer, ownerMerges: () => '', clock: bench.clock.now, trees })

  const outcome = await executor.answer(leaseNext(bench.db, pullRequests(bench.db), bench.clock.now().toISOString(), 'answer', 'worker:answer:worker-1')!)

  expect(outcome).toMatchObject({ kind: 'answered', ...session })
  expect(recreated).toEqual([tree])
  expect(existsSync(path.join(tree, 'round-1.txt'))).toBe(true)
  expect(git(tree, 'rev-parse', 'HEAD~1')).toBe(head)
  expect(git(tree, 'branch', '--show-current')).toBe(BRANCH)
  expect(installed).toEqual([tree])
  expect(runs.map(run => run.cwd)).toEqual([tree])
  expect(eventsOf(bench.db, CARD_ANSWERED)).toMatchObject([{ ...session, from: head }])
  expect(eventsOf(bench.db, POLICY_DENIED)).toEqual([])
  bench.close()
  rmSync(root, { recursive: true, force: true })
}

const RESUMED = { session: SESSION, resumed: true }

async function roundInAnExistingTree(prepare: (tree: string) => void) {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-card-tree-'))
  const bench = mergeBench()
  const { repo, pushedHead } = origin(root)
  const tree = path.join(root, 'worktrees', 'mc-1199')
  git(repo, 'worktree', 'add', '-q', tree, BRANCH)
  startedByLaunch(bench, tree)
  const behind = git(tree, 'rev-parse', 'HEAD')
  const head = pushedHead()
  prepare(tree)
  bench.gitHub.open({ number: 1099, review: 'failure', ref: BRANCH, head })
  bench.tick()

  const headsAtSpawn: string[] = []
  const answerer = claudeAnswerer(path.join(root, 'answers'), {
    client: claudeClient,
    cardText: () => null,
    available: () => true,
    remoteHead: card => git(card.worktree, 'rev-parse', 'HEAD'),
    spawn: async (run) => {
      headsAtSpawn.push(git(run.cwd, 'rev-parse', 'HEAD'))
      commit(run.cwd, 'answer.txt')
      return 0
    },
    newSession: () => 'new-session-1',
    now: Date.now,
    publish: () => {},
  })
  const trees = { ...gitCardTrees(repo, path.join(root, 'worktrees'), () => {}, Date.now), branchOf: () => BRANCH }
  const executor = new AnswerExecutor({ liveSession: () => null, cards: cardTransitionsOnTheFake(), silentMs: SILENT_MS, db: bench.db, answerer, ownerMerges: () => '', clock: bench.clock.now, trees })
  const outcome = await executor.answer(leaseNext(bench.db, pullRequests(bench.db), bench.clock.now().toISOString(), 'answer', 'worker:answer:worker-1')!)
  return {
    tree,
    behind,
    head,
    outcome,
    headsAtSpawn,
    denials: eventsOf(bench.db, POLICY_DENIED),
    close: () => {
      bench.close()
      rmSync(root, { recursive: true, force: true })
    },
  }
}

describe('the card tree', () => {
  it('a deleted card tree is recreated from the pull request branch and the round starts', async () => {
    await roundInRecreatedTree(root => path.join(root, 'worktrees', 'mc-1199'), deletedAfter(startedByLaunch), RESUMED)
  })

  it('a deleted card tree recorded outside the worktree home is recreated at its recorded path', async () => {
    await roundInRecreatedTree(root => path.join(root, 'projects', 'mc-1199'), deletedAfter(startedByShiftChain), RESUMED)
  })

  it('the pull request branch comes through the GitHub port, and a pull request it names no branch for is refused', () => {
    const bench = mergeBench()
    bench.gitHub.open({ number: 1098, ref: BRANCH })
    const trees = gitCardTrees('/repo', '/worktrees', () => {}, Date.now, bench.gitHub.client)
    expect(trees.branchOf(1098)).toBe(BRANCH)
    expect(bench.gitHub.calls).toContain('repos/{owner}/{repo}/pulls/1098')
    bench.gitHub.failing = true
    expect(() => trees.branchOf(1098)).toThrow('gh api: connection refused')
    expect(() => gitCardTrees('/repo', '/worktrees', () => {}, Date.now, () => ({ status: 200, headers: {}, body: { head: {} } })).branchOf(1097)).toThrow('GitHub names no head branch for pull request #1097')
    bench.close()
  })

  it('a card with no card.started and an open pull request gets its tree from the pull request branch and the round starts', async () => {
    await roundInRecreatedTree(root => taskWorktree(path.join(root, 'worktrees'), '1199'), neverStarted, { session: 'new-session-1', resumed: false })
  })

  it('a card with no recorded tree gets the tree the tools name for it, not one under the worktree home', async () => {
    await roundInRecreatedTree(root => path.join(root, 'bus', 'worktrees', '1199'), neverStarted, { session: 'new-session-1', resumed: false }, root => cardId => path.join(root, 'bus', 'worktrees', cardId))
  })

  it('the real card tree tools name the per-bus tree of the bus they serve', () => {
    const busFile = path.join(tmpdir(), 'bus-card-tree-real', 'bus.db')
    vi.stubEnv('CONSTRUCT_BUS_DB', busFile)
    vi.stubEnv('CONSTRUCT_WORKTREE_HOME', '')
    expect(realCardTrees(ANSWER_BUS.cardTree, process.env, Date.now).treeOf!('987654')).toBe(path.join(path.dirname(busFile), 'bus', 'worktrees', '987654'))
    vi.unstubAllEnvs()
  })

  it('a tree for a cardless branch is cut through the card-tree path at the tree the tools name, once', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'bus-cardless-tree-'))
    const { repo } = origin(root)
    const installed: string[] = []
    const trees = gitCardTrees(repo, path.join(root, 'worktrees'), cwd => installed.push(cwd), Date.now, undefined, name => path.join(root, 'bus', 'worktrees', name))
    const expected = path.join(root, 'bus', 'worktrees', cardlessTreeName(BRANCH))
    expect(cardlessTreeName(BRANCH)).toBe('branch-feat-card-1199')
    expect(cardlessTreeOf(BRANCH, trees)).toBe(expected)
    expect(git(expected, 'branch', '--show-current')).toBe(BRANCH)
    expect(existsSync(path.join(expected, 'main.txt'))).toBe(true)
    expect(cardlessTreeOf(BRANCH, trees)).toBe(expected)
    expect(installed).toEqual([expected])
    rmSync(root, { recursive: true, force: true })
  })

  it('an existing fallback tree is brought to the head, not recreated', () => {
    const bench = mergeBench()
    bench.gitHub.open({ number: 1099, review: 'failure', ref: BRANCH, head: sha('2') })
    bench.tick()
    const calls: string[] = []
    const trees = {
      home: '/worktrees',
      exists: () => true,
      branchOf: () => BRANCH,
      recreate: () => calls.push('recreate'),
      bringTo: (worktree: string, branch: string, head: string) => calls.push(`bringTo ${worktree} ${branch} ${head}`),
    }
    expect(cardTreeOf(recordedTreeOf(answerCardReadsOf(bench.db, ANSWER_BUS)), 1199, trees)).toMatchObject({ worktree: taskWorktree('/worktrees', '1199'), branch: BRANCH })
    expect(calls).toEqual([`bringTo ${taskWorktree('/worktrees', '1199')} ${BRANCH} ${sha('2')}`])
    bench.close()
  })

  it('a window card started without a session is answered in its existing tree', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'bus-card-tree-'))
    const bench = mergeBench()
    const { repo, pushedHead } = origin(root)
    const tree = path.join(root, 'bus', 'worktrees', '1199')
    git(repo, 'worktree', 'add', '-q', tree, BRANCH)
    appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: 1199, pr: null, head: null, dedupeKey: `${CARD_STARTED}:1199`, payload: { branch: BRANCH }, legacy: false })
    const head = pushedHead()
    bench.gitHub.open({ number: 1099, review: 'failure', ref: BRANCH, head })
    bench.tick()
    const recreated: string[] = []
    const runs: AnswerRun[] = []
    const answerer = claudeAnswerer(path.join(root, 'answers'), {
      client: claudeClient,
      cardText: () => null,
      available: () => true,
      remoteHead: card => git(card.worktree, 'rev-parse', 'HEAD'),
      spawn: async (run) => {
        runs.push(run)
        commit(run.cwd, 'answer.txt')
        return 0
      },
      newSession: () => 'new-session-1',
      now: Date.now,
      publish: () => {},
    })
    const gitTrees = gitCardTrees(repo, path.join(root, 'worktrees'), () => {}, Date.now, bench.gitHub.client, cardId => path.join(root, 'bus', 'worktrees', cardId))
    const trees = {
      ...gitTrees,
      recreate: (worktree: string, branch: string) => {
        recreated.push(`${worktree} ${branch}`)
        throw new Error(`'${branch}' is already used by worktree at '${worktree}'`)
      },
    }
    const executor = new AnswerExecutor({ liveSession: () => null, cards: cardTransitionsOnTheFake(), silentMs: SILENT_MS, db: bench.db, answerer, ownerMerges: () => '', clock: bench.clock.now, trees })
    const outcome = await executor.answer(leaseNext(bench.db, pullRequests(bench.db), bench.clock.now().toISOString(), 'answer', 'worker:answer:worker-1')!)
    expect(outcome).toMatchObject({ kind: 'answered' })
    expect(recreated).toEqual([])
    expect(runs.map(run => run.cwd)).toEqual([tree])
    expect(existsSync(path.join(tree, 'round-1.txt'))).toBe(true)
    expect(eventsOf(bench.db, POLICY_DENIED)).toEqual([])
    expect(eventsOf(bench.db, CARD_STOPPED)).toEqual([])
    expect(eventsOf(bench.db, CARD_ANSWERED)).toMatchObject([{ from: head }])
    bench.close()
    rmSync(root, { recursive: true, force: true })
  })

  it('tree.cut over an existing clean card tree recreates it', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'bus-card-tree-recut-'))
    const { repo } = origin(root)
    const branch = 'feat/card-1200'
    const deps: TreeDeps = { cwd: repo, git: (cwd, args) => git(cwd, ...args), install: () => {}, exists: existsSync, treeOf: id => path.join(root, 'bus', 'worktrees', id), holds: () => false }
    const first = cutTree(deps, '1200', branch)
    expect(first).toMatchObject({ worktree: path.join(root, 'bus', 'worktrees', '1200') })
    const tree = (first as ReadyTree).worktree
    commit(repo, 'landed-on-main.txt')
    git(repo, 'push', '-q', 'origin', 'main')

    expect(cutTree(deps, '1200', branch)).toMatchObject({ worktree: tree })
    expect(git(tree, 'branch', '--show-current')).toBe(branch)
    expect(git(tree, 'rev-parse', 'HEAD')).toBe(git(repo, 'rev-parse', 'HEAD'))

    commit(tree, 'card-work.txt')
    expect(cutTree(deps, '1200', branch)).toEqual({ refused: `${tree} already exists and is kept (${branch} carries 1 commit(s) over origin/main); nothing written` })
    expect(existsSync(path.join(tree, 'card-work.txt'))).toBe(true)
    rmSync(root, { recursive: true, force: true })
  })

  it('an existing card tree behind the task head is brought to the head before the answer runs', async () => {
    const round = await roundInAnExistingTree(() => {})
    expect(round.behind).not.toBe(round.head)
    expect(round.headsAtSpawn).toEqual([round.head])
    expect(round.outcome).toMatchObject({ kind: 'answered', resumed: true })
    round.close()
  })

  it('an existing card tree ahead of the task head by its own unpushed commit is kept as it is and the round starts', async () => {
    let local = ''
    const round = await roundInAnExistingTree((tree) => {
      git(tree, 'fetch', '-q', 'origin', BRANCH)
      git(tree, 'merge', '-q', '--ff-only', `origin/${BRANCH}`)
      commit(tree, 'unpushed-answer.txt')
      local = git(tree, 'rev-parse', 'HEAD')
    })
    expect({ headsAtSpawn: round.headsAtSpawn, outcome: round.outcome.kind, denials: round.denials }).toEqual({ headsAtSpawn: [local], outcome: 'answered', denials: [] })
    round.close()
  })

  it('an answer over a stopped card whose tree holds uncommitted work keeps the work and is not refused forever', async () => {
    const behindTheHead = await roundInAnExistingTree((tree) => {
      writeFileSync(path.join(tree, 'main.txt'), 'finished but uncommitted\n')
      writeFileSync(path.join(tree, 'new-work.txt'), 'new work\n')
    })
    expect(behindTheHead.headsAtSpawn).toEqual([behindTheHead.head])
    expect(behindTheHead.outcome).toMatchObject({ kind: 'answered', resumed: true })
    expect(behindTheHead.denials).toEqual([])
    expect(readFileSync(path.join(behindTheHead.tree, 'main.txt'), 'utf8')).toBe('finished but uncommitted\n')
    expect(readFileSync(path.join(behindTheHead.tree, 'new-work.txt'), 'utf8')).toBe('new work\n')
    behindTheHead.close()

    let local = ''
    const aheadOfTheHead = await roundInAnExistingTree((tree) => {
      git(tree, 'fetch', '-q', 'origin', BRANCH)
      git(tree, 'merge', '-q', '--ff-only', `origin/${BRANCH}`)
      commit(tree, 'unpushed-answer.txt')
      local = git(tree, 'rev-parse', 'HEAD')
      writeFileSync(path.join(tree, 'new-work.txt'), 'new work\n')
    })
    expect({ headsAtSpawn: aheadOfTheHead.headsAtSpawn, outcome: aheadOfTheHead.outcome.kind, denials: aheadOfTheHead.denials }).toEqual({ headsAtSpawn: [local], outcome: 'answered', denials: [] })
    expect(readFileSync(path.join(aheadOfTheHead.tree, 'new-work.txt'), 'utf8')).toBe('new work\n')
    aheadOfTheHead.close()
  })

  it.each([
    { gap: 'commits the task head lacks', prepare: (tree: string) => commit(tree, 'local.txt'), detail: /^the card tree \S+ at [0-9a-f]{40} is not behind the task head [0-9a-f]{40}, it has commits the head lacks; it is not brought to it$/, kept: {} },
    { gap: 'uncommitted changes the head would overwrite', prepare: (tree: string) => writeFileSync(path.join(tree, 'round-1.txt'), 'uncommitted work\n'), detail: /^the card tree \S+ at [0-9a-f]{40} has uncommitted changes the task head [0-9a-f]{40} would overwrite; they are kept and the tree is not brought to it$/, kept: { 'round-1.txt': 'uncommitted work\n' } },
    { gap: 'another branch checked out', prepare: (tree: string) => git(tree, 'checkout', '-q', '-b', 'feat/elsewhere'), detail: /^the card tree \S+ is on feat\/elsewhere, not feat\/card-1199; it is not brought to the task head [0-9a-f]{40}$/, kept: {} },
  ])('an existing card tree with $gap is refused, the detail naming that gap alone, and no session runs', async ({ prepare, detail, kept }) => {
    const round = await roundInAnExistingTree(prepare)
    expect(round.headsAtSpawn).toEqual([])
    for (const [file, text] of Object.entries(kept))
      expect(readFileSync(path.join(round.tree, file), 'utf8')).toBe(text)
    expect(round.outcome).toMatchObject({ kind: 'denied', denial: { reason: 'answer_failed' } })
    expect(String(round.denials[0]?.detail)).toMatch(detail)
    expect(String(round.denials[0]?.detail)).toContain(round.head)
    round.close()
  })
})

describe('the card tree the answer node takes has whole packages, or the card stops naming it', () => {
  const PRUNED = 'ERR_PNPM_ENOENT'

  function brokenUntil(fixedBy: 'restore' | 'recreate' | 'never', calls: string[]): CardTreeTools {
    let whole = false
    return {
      home: '/worktrees',
      exists: () => true,
      branchOf: () => BRANCH,
      bringTo: () => {},
      recreate: (worktree, branch) => {
        calls.push(`recreate ${worktree} ${branch}`)
        whole = fixedBy === 'recreate'
      },
      packages: {
        whole: () => whole,
        restore: (worktree) => {
          calls.push(`restore ${worktree}`)
          whole = fixedBy === 'restore'
          return whole ? null : PRUNED
        },
        discard: (worktree, branch) => {
          calls.push(`discard ${worktree} ${branch}`)
        },
      },
    }
  }

  function openCard(): Bench {
    const bench = mergeBench()
    bench.gitHub.open({ number: 1099, review: 'failure', ref: BRANCH, head: sha('2') })
    bench.tick()
    return bench
  }

  it('a tree the card session start recorded is repaired before the answer takes it', () => {
    const bench = openCard()
    const recorded = '/recorded/mc-1199'
    appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: 1199, pr: null, head: null, dedupeKey: `${CARD_STARTED}:1199`, payload: { session: SESSION, worktree: recorded, branch: BRANCH, base: sha('1') }, legacy: false })
    const calls: string[] = []
    expect(cardTreeOf(recordedTreeOf(answerCardReadsOf(bench.db, ANSWER_BUS)), 1199, brokenUntil('restore', calls))).toMatchObject({ worktree: recorded, branch: BRANCH })
    expect(calls).toEqual([`restore ${recorded}`])
    bench.close()
  })

  it('a tree found by its pull request is recreated when the reinstall cannot restore it', () => {
    const bench = openCard()
    const worktree = taskWorktree('/worktrees', '1199')
    const calls: string[] = []
    cardTreeOf(recordedTreeOf(answerCardReadsOf(bench.db, ANSWER_BUS)), 1199, brokenUntil('recreate', calls))
    expect(calls).toEqual([`restore ${worktree}`, `discard ${worktree} ${BRANCH}`, `recreate ${worktree} ${BRANCH}`])
    bench.close()
  })

  it('a tree still broken after it was recreated is a CardTreeRefused naming the tree', () => {
    const bench = openCard()
    const worktree = taskWorktree('/worktrees', '1199')
    expect(() => cardTreeOf(recordedTreeOf(answerCardReadsOf(bench.db, ANSWER_BUS)), 1199, brokenUntil('never', []))).toThrow(CardTreeRefused)
    expect(() => cardTreeOf(recordedTreeOf(answerCardReadsOf(bench.db, ANSWER_BUS)), 1199, brokenUntil('never', []))).toThrow(packagesStayBrokenAfterRecreateLine(worktree, BRANCH, PRUNED))
    bench.close()
  })

  it('the card tree stands in the folder of the answer node, and nothing imports its old path', () => {
    const importers = (target: string): string[] => ['scripts', 'src', 'tests'].flatMap(sourcesOf).filter(file => importsOf(file).includes(target))
    expect({ stands: existsSync(path.join(REPO_ROOT, CARD_TREE_FILE)), left: existsSync(path.join(REPO_ROOT, OLD_CARD_TREE_FILE)) }).toEqual({ stands: true, left: false })
    expect(importers(CARD_TREE_FILE)).toContain('scripts/nodes/answer/answer-root.ts')
    expect(importers(OLD_CARD_TREE_FILE)).toEqual([])
  })

  it('the git and the real card tree tools carry the package check over the store', () => {
    const tree = mkdtempSync(path.join(tmpdir(), 'card-tree-packages-'))
    writeFileSync(path.join(tree, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n')
    writeFileSync(path.join(tree, 'package.json'), JSON.stringify({ name: 'a-tree', dependencies: { citty: '^0.1.0' } }))
    mkdirSync(path.join(tree, 'node_modules', 'citty'), { recursive: true })
    const packages = gitCardTrees('/repo', '/worktrees', () => {}, Date.now).packages!
    const before = packages.whole(tree)
    writeFileSync(path.join(tree, 'node_modules', 'citty', 'package.json'), '{"name":"citty"}')
    expect({ before, after: packages.whole(tree), real: realCardTrees(ANSWER_BUS.cardTree, process.env, Date.now).packages !== undefined }).toEqual({ before: false, after: true, real: true })
    rmSync(tree, { recursive: true, force: true })
  })
})
