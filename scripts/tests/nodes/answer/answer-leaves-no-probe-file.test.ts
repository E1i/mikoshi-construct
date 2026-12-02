import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { EditWatch, gitProbeTree, ProbeWatch, removedProbesNote, removeProbes } from '../../../nodes/answer/stream-edits.js'
import { processGit } from '../../../ports/git.js'

const TOUCHED = 'scripts/nodes/answer/answerer.ts'
const TRACKED_OUTSIDE = 'board-page/ui-version.json'
const PROBE = 'scripts/zz-gate-probe.ts'
const NAMED_PROBE = 'scripts/contract/zz-probe.ts'
const IGNORED = 'ignored/cache.ts'

interface Fixture { edits: readonly string[], names?: string }

const FIXTURES: Record<number, Fixture> = {
  2539: { edits: [TOUCHED, PROBE] },
  2537: { edits: [TOUCHED, NAMED_PROBE], names: 'scripts/contract/**' },
  2470: { edits: [TOUCHED, TRACKED_OUTSIDE] },
}

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function writeUse(id: string, file: string): string {
  return JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Write', input: { file_path: file } }] } })
}

function toolResult(id: string): string {
  return JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: false, content: 'ok' }] } })
}

function gitTree(): string {
  const worktree = mkdtempSync(path.join(tmpdir(), 'answer-probe-'))
  roots.push(worktree)
  for (const file of [TOUCHED, TRACKED_OUTSIDE]) {
    mkdirSync(path.dirname(path.join(worktree, file)), { recursive: true })
    writeFileSync(path.join(worktree, file), 'base\n')
  }
  writeFileSync(path.join(worktree, '.gitignore'), `${path.dirname(IGNORED)}/\n`)
  const git = (args: string[]): string => processGit.read(worktree, ['-c', 'user.name=bus', '-c', 'user.email=bus@example.invalid', '-c', 'commit.gpgsign=false', ...args])
  git(['init', '-q'])
  git(['add', '-A'])
  git(['commit', '-q', '-m', 'base'])
  git(['update-ref', 'refs/remotes/origin/main', 'HEAD'])
  return worktree
}

interface Round {
  stoppedAt: string[]
  committed: string[]
  removed: readonly string[]
  note: string
  worktree: string
}

function roundOf(card: number): Round {
  const fixture = FIXTURES[card]!
  const worktree = gitTree()
  const cardBody = `card: #${card} card-${card}\ntouches: ${TOUCHED}\n\nAnswer it.${fixture.names === undefined ? '' : ` Keep ${fixture.names} as it is.`}\n`
  const written: string[] = []
  const pending = (): string[] => written.filter(file => existsSync(path.join(worktree, file)))
  const outsideTouches = (files: readonly string[]): string[] => files.filter(file => file !== TOUCHED)
  const probeWatch = new ProbeWatch(gitProbeTree(worktree), cardBody)
  const edits = new EditWatch(worktree, pending)
  const stoppedAt: string[] = []
  for (const [at, file] of fixture.edits.entries()) {
    edits.written(writeUse(`e${at}`, path.join(worktree, file)))
    mkdirSync(path.dirname(path.join(worktree, file)), { recursive: true })
    writeFileSync(path.join(worktree, file), 'written\n')
    written.push(file)
    const outside = outsideTouches(edits.written(toolResult(`e${at}`)))
    const probes = probeWatch.probes(outside)
    stoppedAt.push(...outside.filter(each => !probes.includes(each)))
    if (stoppedAt.length > 0)
      return { stoppedAt, committed: [], removed: [], note: '', worktree }
  }
  const outside = outsideTouches(pending())
  const removed = removeProbes(worktree, probeWatch.probes(outside))
  return { stoppedAt, committed: pending(), removed, note: removedProbesNote(removed), worktree }
}

describe('an answer round leaves no probe file', () => {
  it('an answer round whose session created the untracked file scripts/zz-gate-probe.ts outside the touches commits only the card\'s paths, removes the probe file, names it in the answer record and opens no owner question; an answer round that edits a tracked file outside the touches still stops the card', () => {
    const probed = roundOf(2539)
    expect(probed.stoppedAt).toEqual([])
    expect(existsSync(path.join(probed.worktree, PROBE))).toBe(false)
    expect(existsSync(path.join(probed.worktree, TOUCHED))).toBe(true)
    expect(probed.committed).toEqual([TOUCHED])
    expect(probed.removed).toEqual([PROBE])
    expect(probed.note).toContain(PROBE)

    const tracked = roundOf(2470)
    expect(tracked.stoppedAt).toEqual([TRACKED_OUTSIDE])
    expect(tracked.committed).toEqual([])
    expect(existsSync(path.join(tracked.worktree, TRACKED_OUTSIDE))).toBe(true)
  })

  it('a file the session created inside a path the card names still stops the card and stays in the tree', () => {
    const named = roundOf(2537)
    expect(named.stoppedAt).toEqual([NAMED_PROBE])
    expect(named.committed).toEqual([])
    expect(existsSync(path.join(named.worktree, NAMED_PROBE))).toBe(true)
  })

  it('a file untracked before the round, or present on the base, is no probe of this round', () => {
    const untracked = ['old.ts']
    const tree = { untracked: () => [...untracked], onBase: (file: string) => file === 'on-base.ts' }
    const watch = new ProbeWatch(tree, 'touches: scripts/nodes/answer/answerer.ts')
    untracked.push('new.ts', 'on-base.ts', 'scripts/nodes/answer/beside.ts')
    expect(watch.probes(['old.ts', 'new.ts', 'on-base.ts', 'tracked.ts', 'scripts/nodes/answer/beside.ts'])).toEqual(['new.ts', 'scripts/nodes/answer/beside.ts'])
    expect(new ProbeWatch(undefined, null).probes(['new.ts'])).toEqual([])
    expect(removedProbesNote([])).toBe('')
  })

  it('a gitignored file the session created is no probe: the real git reading leaves it out and it stays in the tree', () => {
    const worktree = gitTree()
    const watch = new ProbeWatch(gitProbeTree(worktree), 'touches: scripts/nodes/answer/answerer.ts')
    for (const file of [IGNORED, PROBE]) {
      mkdirSync(path.dirname(path.join(worktree, file)), { recursive: true })
      writeFileSync(path.join(worktree, file), 'written\n')
    }
    expect(gitProbeTree(worktree).untracked()).toEqual([PROBE])
    const probes = watch.probes([IGNORED, PROBE])
    expect(probes).toEqual([PROBE])
    removeProbes(worktree, probes)
    expect(existsSync(path.join(worktree, IGNORED))).toBe(true)
    expect(existsSync(path.join(worktree, PROBE))).toBe(false)
  })
})
