import type { DepthSources, ReviewPlan, VisualSources } from '../../../nodes/review/review-depth.js'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { parkingFileText } from '../../../../src/card/parking.js'
import { changedLinesOf, geometryGreenOn, gitVisualSources, SHOTS_HOME, shotsOfTheHead } from '../../../nodes/review/depth-sources.js'
import { planReview } from '../../../nodes/review/review-depth.js'
import { reviewPrompt, reviewSession, VISUAL_RUNS_LINE, WITNESS_RUNS_LINE } from '../../../nodes/review/reviewer.js'
import { classify } from '../../../policy/morse/rules.js'
import { BusFakeStore } from '../../bus/bus-fake.js'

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
    expect(reviewPrompt(lease, plan, '/tree', '/verdict.json')).toContain('the field is cut')
  })
})

describe('the session of a visual review', () => {
  const plan = planReview(lease, null, sourcesOf({}))

  it('is told to read the shots and the diff, to run nothing, and to write the same verdict file', () => {
    const prompt = reviewPrompt(lease, plan, '/tree', '/verdict.json')
    expect(prompt).toContain(`Read every before and after shot in ${SHOTS}`)
    expect(prompt).toContain(`${BASE}..${HEAD}`)
    expect(prompt).toContain(VISUAL_RUNS_LINE)
    expect(prompt).not.toContain(WITNESS_RUNS_LINE)
    expect(prompt).toContain('Finish by writing /verdict.json')
  })

  it('is given the folder of the shots, and an ordinary session is not', () => {
    expect(reviewSession('/repo', '/reviews', 's', lease, plan).addDirs).toEqual(['/reviews', SHOTS])
    const ordinary = planReview(lease, null, sourcesOf({ shots: () => null }))
    expect(reviewSession('/repo', '/reviews', 's', lease, ordinary).addDirs).toEqual(['/reviews'])
    expect(reviewPrompt(lease, ordinary, '/tree', '/verdict.json')).toContain(WITNESS_RUNS_LINE)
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

  function card(run: string): string {
    const witness = { id: 'W1', run, test: null, head: 'pass', base: 'fail', proves: 'p' }
    return parkingFileText({ card: '#80 look [implement/construct/S/cheap/auto] · depends — · blocks —', branch: 'feat/look', touches: [STYLE], continue: 'stop', who: 'shift', body: `Widen.\n\nwitnesses: ${JSON.stringify([witness])}` })
  }

  it('counts a green witness only on this head and only for a card with a geometry witness', () => {
    const db = new DatabaseSync(':memory:')
    const store = new BusFakeStore(db, Error)
    const record = (head: string, verdict: string): boolean => store.append({ ts: '2026-12-16T00:00:00Z', type: 'witness.recorded', actor: 'worker:witness:w', cardId: 80, pr: 90, head, dedupeKey: `witness.recorded:${head}:${verdict}`, payload: { verdict }, legacy: false })
    const geometry = card('node scripts/construct/geometry-witness.mjs --base a --head b --page /')
    record(BASE, 'green')
    expect(geometryGreenOn(db, lease, geometry)).toBe(false)
    record(HEAD, 'green')
    expect(geometryGreenOn(db, lease, geometry)).toBe(true)
    expect(geometryGreenOn(db, lease, card('node other.mjs'))).toBe(false)
    expect(geometryGreenOn(db, lease, null)).toBe(false)
    record(HEAD, 'red')
    expect(geometryGreenOn(db, lease, geometry)).toBe(false)
  })
})
