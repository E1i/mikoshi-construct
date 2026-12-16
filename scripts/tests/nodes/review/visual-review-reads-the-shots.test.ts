import type { DepthSources, ReviewPlan, VisualSources } from '../../../nodes/review/review-depth.js'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { changedLinesOf, gitVisualSources, planReview, SHOTS_HOME, shotsOfTheHead } from '../../../nodes/review/review-depth.js'
import { classify } from '../../../policy/morse/rules.js'

const BASE = 'b'.repeat(40)
const HEAD = 'a'.repeat(40)
const STYLE = 'look/field.css'
const PAGE = 'pages/home.tpl'
const SHOTS = '/trees/80/.construct/browser/run'
const ADAPTER = { name: 'sample', styles: ['look/**'], markup: ['pages/**'], logic: ['\\{\\{'] }
const lease = { taskKey: `review:80:90:${HEAD}`, queue: 'review' as const, cardId: 80, pr: 90, head: HEAD, leaseGen: 1, actor: 'worker:review:w' }

const VISUAL: VisualSources = { adapter: () => ADAPTER, geometryGreen: () => true, lines: () => ['<p>'], shots: () => SHOTS }

function sourcesOf(visual: Partial<VisualSources>, changed: string[] = [STYLE, PAGE]): DepthSources {
  return {
    base: () => BASE,
    changed: () => changed,
    predict: () => ({ prediction: classify(changed.map(file => ({ path: file, status: 'M', additions: 1, deletions: 0 }))), files: changed, added: [] }),
    scope: () => ({ touches: changed, creates: [], runs: [] }),
    visual: { ...VISUAL, ...visual },
  }
}

function visualOf(plan: ReviewPlan): unknown {
  return plan.depth === 'diff' ? plan.visual : undefined
}

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function temporary(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'visual-review-'))
  roots.push(root)
  return root
}

function write(root: string, file: string, text: string, at?: number): void {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  writeFileSync(path.join(root, file), text)
  if (at !== undefined)
    utimesSync(path.join(root, file), at, at)
}

function git(repo: string, ...args: string[]): string {
  return execFileSync('git', ['-C', repo, '-c', 'user.name=bus', '-c', 'user.email=bus@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
}

function committed(repo: string, files: Record<string, string>): string {
  for (const [file, text] of Object.entries(files))
    write(repo, file, text)
  git(repo, 'add', '-A')
  git(repo, 'commit', '-q', '-m', 'step')
  return git(repo, 'rev-parse', 'HEAD')
}

describe('the plan of a visual-only head', () => {
  it('reads the shots and the diff, and records where the shots are', () => {
    const plan = planReview(lease, null, sourcesOf({}))
    expect(visualOf(plan)).toEqual({ adapter: 'sample', shots: SHOTS })
    expect(plan.why).toContain(SHOTS)
  })

  const DOUBTS: [string, Partial<VisualSources>, string[]?][] = [
    ['the diff left the adapter', {}, [STYLE, 'server/pay.ts']],
    ['a changed line holds logic', { lines: () => ['<p>{{ total }}</p>'] }],
    ['the witness is not green', { geometryGreen: () => false }],
    ['there are no shots', { shots: () => null }],
    ['the changed lines are unreadable', { lines: () => null }],
    ['the repository has no adapter', { adapter: () => null }],
    ['a reading throws', { lines: () => {
      throw new Error('git failed')
    } }],
  ]

  it('a head whose diff left the adapter or whose witness is not green takes the ordinary review', () => {
    for (const [doubt, visual, changed] of DOUBTS) {
      const sources = sourcesOf(visual, changed)
      const ordinary = planReview(lease, null, { ...sources, visual: undefined })
      expect(visualOf(ordinary), doubt).toBeUndefined()
      expect(planReview(lease, null, sources), doubt).toEqual(ordinary)
    }
  })

  it('a head that takes the full review keeps it', () => {
    const changed = ['.claude/agents/review.md']
    const plan = planReview(lease, null, sourcesOf({ adapter: () => ({ ...ADAPTER, styles: ['**/*', '.claude/**'] }) }, changed))
    expect(plan.depth).toBe('full')
  })

  it('a second round reads the shots and keeps the findings still open', () => {
    const plan = planReview(lease, { head: 'c'.repeat(40), verdict: 'changes', findings: ['the field is cut'] }, sourcesOf({}))
    expect(visualOf(plan)).toEqual({ adapter: 'sample', shots: SHOTS })
    expect(plan).toMatchObject({ round: 'again', findings: ['the field is cut'] })
  })
})

describe('the readings behind the plan', () => {
  it('takes the adapter from the base, so a head cannot widen its own', () => {
    const repo = temporary()
    git(repo, 'init', '-q', '-b', 'main')
    const base = committed(repo, { 'construct.json': JSON.stringify({ visual: ADAPTER }), [STYLE]: 'a {}\n' })
    const head = committed(repo, { 'construct.json': JSON.stringify({ visual: { ...ADAPTER, styles: ['**'] } }), [STYLE]: 'b {}\n' })
    const sources = gitVisualSources(repo, () => true, () => repo, (cwd, args) => git(cwd, ...args))
    expect(sources.adapter(base)).toEqual(ADAPTER)
    expect(sources.lines(base, head, STYLE)).toEqual(['a {}', 'b {}'])
  })

  it('takes the adapter of an attached repository from the attach record beside its git folder, from any linked tree', () => {
    const repo = temporary()
    git(repo, 'init', '-q', '-b', 'main')
    const base = committed(repo, { [STYLE]: 'a {}\n' })
    const tree = path.join(temporary(), 'tree')
    git(repo, 'worktree', 'add', '-q', '--detach', tree, base)
    const adapterFrom = (cwd: string): unknown => gitVisualSources(cwd, () => true, () => cwd, (at, args) => git(at, ...args)).adapter(base)
    expect(adapterFrom(tree)).toBeNull()
    write(repo, '.construct/attach.json', JSON.stringify({ recordVersion: 4, visual: ADAPTER }))
    expect(adapterFrom(repo)).toEqual(ADAPTER)
    expect(adapterFrom(tree)).toEqual(ADAPTER)
  })

  it('reads a retargeted symlink as unreadable, so its diff takes the ordinary review', () => {
    const repo = temporary()
    git(repo, 'init', '-q', '-b', 'main')
    const link = path.join(repo, 'look/link.css')
    write(repo, STYLE, 'a {}\n')
    symlinkSync('field.css', link)
    const base = committed(repo, {})
    rmSync(link)
    symlinkSync('../server/pay.ts', link)
    const head = committed(repo, {})
    const sources = gitVisualSources(repo, () => true, () => repo, (cwd, args) => git(cwd, ...args))
    expect(sources.lines(base, head, 'look/link.css')).toBeNull()
    expect(visualOf(planReview(lease, null, sourcesOf({ lines: (_base, _head, file) => sources.lines(base, head, file) }, ['look/link.css'])))).toBeUndefined()
    expect(changedLinesOf('diff --git a/x b/x\nindex 1111111..2222222 160000\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-Subproject commit 1\n+Subproject commit 2')).toBeNull()
  })

  it('reads a regular file replaced by a symlink or a submodule as unreadable, so its diff takes the ordinary review', () => {
    const repo = temporary()
    git(repo, 'init', '-q', '-b', 'main')
    const base = committed(repo, { [STYLE]: 'a {}\n' })
    rmSync(path.join(repo, STYLE))
    symlinkSync('../server/pay.ts', path.join(repo, STYLE))
    const linked = committed(repo, {})
    rmSync(path.join(repo, STYLE))
    git(repo, 'update-index', '--cacheinfo', `160000,${base},${STYLE}`)
    git(repo, 'commit', '-q', '-m', 'submodule')
    const submodule = git(repo, 'rev-parse', 'HEAD')
    const sources = gitVisualSources(repo, () => true, () => repo, (cwd, args) => git(cwd, ...args))
    for (const head of [linked, submodule]) {
      expect(sources.lines(base, head, STYLE)).toBeNull()
      expect(visualOf(planReview(lease, null, sourcesOf({ lines: (_base, _head, file) => sources.lines(base, head, file) }, [STYLE])))).toBeUndefined()
    }
  })

  it('reads the lines of a deleted regular file', () => {
    const repo = temporary()
    git(repo, 'init', '-q', '-b', 'main')
    const base = committed(repo, { [STYLE]: 'a {}\n', [PAGE]: '<p>\n' })
    rmSync(path.join(repo, STYLE))
    const head = committed(repo, {})
    const sources = gitVisualSources(repo, () => true, () => repo, (cwd, args) => git(cwd, ...args))
    expect(sources.lines(base, head, STYLE)).toEqual(['a {}'])
  })

  it('reads a symlink, a mode change and a binary file as unreadable', () => {
    const repo = temporary()
    git(repo, 'init', '-q', '-b', 'main')
    const base = committed(repo, { [STYLE]: 'a {}\n' })
    symlinkSync('field.css', path.join(repo, 'look/link.css'))
    writeFileSync(path.join(repo, 'look/pixel.css'), new Uint8Array([0, 1, 2, 0]))
    const head = committed(repo, {})
    const sources = gitVisualSources(repo, () => true, () => repo, (cwd, args) => git(cwd, ...args))
    expect(sources.lines(base, head, 'look/link.css')).toBeNull()
    expect(sources.lines(base, head, 'look/pixel.css')).toBeNull()
    expect(changedLinesOf('diff --git a/x b/x\nold mode 100644\nnew mode 100755\n@@ -1 +1 @@\n-a\n+b')).toBeNull()
    expect(changedLinesOf('diff --git a/x b/x\nnew file mode 100644\n--- /dev/null\n+++ b/x\n@@ -0,0 +1 @@\n+b')).toEqual(['b'])
  })

  const RUN = path.join(SHOTS_HOME, '20261216T000000000Z-1')

  function treeWithShots(edited: number, shot: number, sides = ['before', 'after']): string {
    const tree = temporary()
    write(tree, STYLE, 'a {}\n', edited)
    for (const side of sides)
      write(tree, path.join(RUN, `1-home-390-${side}.png`), side, shot)
    return tree
  }

  it('takes shots made at this head after the last edit, in whole pairs', () => {
    const fresh = treeWithShots(1_000, 2_000)
    expect(shotsOfTheHead(fresh, HEAD, [STYLE], () => HEAD)).toBe(path.join(fresh, RUN))
    expect(shotsOfTheHead(fresh, HEAD, [STYLE], () => BASE)).toBeNull()
    expect(shotsOfTheHead(treeWithShots(3_000, 2_000), HEAD, [STYLE], () => HEAD)).toBeNull()
    expect(shotsOfTheHead(treeWithShots(1_000, 2_000, ['before']), HEAD, [STYLE], () => HEAD)).toBeNull()
    expect(shotsOfTheHead(treeWithShots(1_000, 2_000, []), HEAD, [STYLE], () => HEAD)).toBeNull()
  })

  it('reads the newest run of the witness', () => {
    const tree = treeWithShots(1_000, 2_000)
    const newer = path.join(SHOTS_HOME, '20261217T000000000Z-1')
    for (const side of ['before', 'after'])
      write(tree, path.join(newer, `1-home-390-${side}.png`), side, 2_000)
    expect(shotsOfTheHead(tree, HEAD, [STYLE], () => HEAD)).toBe(path.join(tree, newer))
  })
})
