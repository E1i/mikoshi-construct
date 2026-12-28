import type { ProcessCwds } from '../../../ports/client/contract.js'
import type { MergeBench } from '../../bus/merge-bench.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { worktreeHome } from '../../../../.claude/hooks/tab-window.mjs'
import { CARD_ADMITTED, CARD_CLOSED, CARD_STARTED, REVIVE_SOURCE, writtenBeforeHistoryEnds } from '../../../core/events/events.js'
import { Rejection } from '../../../core/events/stored-event.js'
import { busDirOf } from '../../../core/layout/bus-path.js'
import { closeRepositoryOf } from '../../../core/repositories/close-repository.js'
import { sweepArtifacts } from '../../../nodes/close/artifact-lifetimes.js'
import { cardTreeSweep, gitWorktrees } from '../../../nodes/close/ended-card-trees.js'
import { busOnFakeStore, busWorktreeHomeOf as busWorktreeHome, closeBusOnFakeStore, readOnlyPortOnFakeStore } from '../../bus/bus-fake.js'
import { closeRepositoriesOnTheFake } from '../../bus/close-detection.js'
import { BUS_CONTRACT, mergeBench, projectionsOnTheFake } from '../../bus/merge-bench.js'

const { appendEvent, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const CLOSE_BUS = closeBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, readOnlyPortAt: readOnlyPortOnFakeStore(existsSync, BUS_CONTRACT.openReadOnly), worktreeHome, writtenBeforeHistoryEnds })

const CARD = 3057
const PROBE_CARD = 3058
const RUNNING_CARD = 3059
const NO_LIVE_SESSION: () => ProcessCwds = () => ({ kind: 'listed', cwds: [] })

let root: string
let home: string
let bus: string
let repo: string
let bench: MergeBench

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

function branchOf(cardId: number): string {
  return `feat/card-${cardId}`
}

function at(): string {
  return bench.clock.now().toISOString()
}

function settle(): void {
  reduce(bench.db, 'pending', projectionsOnTheFake())
}

function admitted(cardId: number, run: string, source?: string): void {
  appendEvent(bench.db, { ts: at(), type: CARD_ADMITTED, actor: 'worker:intake:window', cardId, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${cardId}:${run}`, payload: { card: `#${cardId} part [implement/netwatch/S/cheap/auto] · depends — · blocks —`, lane: null, decision: 'auto', contour: 'cheap', depends: [], ...(source === undefined ? {} : { source }) }, legacy: false })
}

function started(cardId: number, run: string, tree: string): void {
  appendEvent(bench.db, { ts: at(), type: CARD_STARTED, actor: 'worker:launch:earlier', cardId, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${cardId}:${run}`, payload: { session: `s-${cardId}-${run}`, worktree: tree, branch: branchOf(cardId), base: 'f'.repeat(40), pid: 1, pgid: 1 }, legacy: false })
}

function closed(cardId: number, run: string, report?: string, legacy = false): void {
  appendEvent(bench.db, { ts: at(), type: CARD_CLOSED, actor: 'worker:close:c-1', cardId, pr: null, head: null, dedupeKey: `${CARD_CLOSED}:${cardId}:${run}`, payload: { verification: 'run', ...(report === undefined ? {} : { report }) }, legacy })
}

function closedInTheLegacyJournal(cardId: number): void {
  closed(cardId, 'legacy', undefined, true)
}

function revived(cardId: number): void {
  admitted(cardId, 'revive', REVIVE_SOURCE)
}

function treeOfAStartedCard(cardId: number): string {
  const made = path.join(busWorktreeHome(bus), String(cardId))
  git(repo, ['worktree', 'add', '-q', '-b', branchOf(cardId), made])
  const tree = realpathSync(made)
  admitted(cardId, 'first')
  started(cardId, 'first', tree)
  return tree
}

function treeOfACardClosedAndRevived(): string {
  const tree = treeOfAStartedCard(CARD)
  closed(CARD, 'first')
  revived(CARD)
  started(CARD, 'revived', tree)
  settle()
  return tree
}

function probe(cardId: number): { report: string, copy: string } {
  const dir = path.join(home, 'probes', `${cardId}-lab`)
  const copy = path.join(dir, 'repo-copy')
  mkdirSync(copy, { recursive: true })
  writeFileSync(path.join(copy, 'index.js'), 'module.exports = 1\n')
  mkdirSync(path.join(dir, 'out'), { recursive: true })
  const report = path.join(dir, 'out', 'report.md')
  writeFileSync(report, '# report\n')
  return { report, copy }
}

function probeClosedAndRevived(): { report: string, copy: string } {
  const files = probe(PROBE_CARD)
  admitted(PROBE_CARD, 'first')
  closed(PROBE_CARD, 'first', files.report)
  revived(PROBE_CARD)
  settle()
  return files
}

function sweepTrees(): void {
  cardTreeSweep(closeRepositoriesOnTheFake(CLOSE_BUS, bench.db), {}, bus, repo, gitWorktrees(repo), bench.clock.now, NO_LIVE_SESSION).free()
}

function sweepProbes(): void {
  sweepArtifacts(closeRepositoryOf(bench.db, CLOSE_BUS), { home, busDir: busDirOf(bus) }, gitWorktrees(repo), bench.clock.now())
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), 'revived-card-')))
  home = path.join(root, '.construct')
  bus = path.join(home, 'bus.db')
  repo = path.join(root, 'repo')
  mkdirSync(home, { recursive: true })
  execFileSync('git', ['init', '-q', '-b', 'main', repo])
  writeFileSync(path.join(repo, 'README.md'), 'repo\n')
  git(repo, ['add', '.'])
  git(repo, ['commit', '-q', '-m', 'init'])
  bench = mergeBench()
})

afterEach(() => {
  bench.close()
  rmSync(root, { recursive: true, force: true })
})

describe('a close before the last revive does not end the card', () => {
  it('the tree of a closed and revived card stays in place', () => {
    const tree = treeOfACardClosedAndRevived()

    sweepTrees()

    expect(existsSync(tree)).toBe(true)
  })

  it('the files of the new run of a revived probe are not deleted', () => {
    const files = probeClosedAndRevived()

    sweepProbes()

    expect(readFileSync(path.join(files.copy, 'index.js'), 'utf8')).toBe('module.exports = 1\n')
    expect(readFileSync(files.report, 'utf8')).toBe('# report\n')
  })

  it('a card closed again after its revive is cleaned as before', () => {
    const tree = treeOfACardClosedAndRevived()
    closed(CARD, 'again')
    const files = probeClosedAndRevived()
    closed(PROBE_CARD, 'again', files.report)
    settle()

    sweepTrees()
    sweepProbes()

    expect(existsSync(tree)).toBe(false)
    expect(existsSync(files.copy)).toBe(false)
    expect(readFileSync(files.report, 'utf8')).toBe('# report\n')
  })
})

describe('only a close of the card itself ends it, in whichever journal it stands', () => {
  it('the tree of a running card stays when another card is closed', () => {
    const closedTree = treeOfAStartedCard(CARD)
    const runningTree = treeOfAStartedCard(RUNNING_CARD)
    closed(CARD, 'first')
    settle()

    sweepTrees()

    expect(existsSync(closedTree)).toBe(false)
    expect(existsSync(runningTree)).toBe(true)
  })

  it('the tree of a card whose only close stands in the legacy journal is freed', () => {
    const tree = treeOfAStartedCard(CARD)
    closedInTheLegacyJournal(CARD)
    settle()

    sweepTrees()

    expect(existsSync(tree)).toBe(false)
  })
})
