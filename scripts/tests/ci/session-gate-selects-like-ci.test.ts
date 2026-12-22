import type { Graph } from '../../ci/layers.js'
import type { PrepushParts } from '../../ci/prepush.js'
import type { VitestRun } from '../../ci/test-command.js'
import type { LayerMap } from '../../core/layer-map.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BUS_SHARED, selectRun } from '../../ci/layers.js'
import { CI_DIFF, gateSelection, prepush, ROUND_FLAG } from '../../ci/prepush.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const HEAD = 'd'.repeat(40)
const CHANGED = BUS_SHARED[0]!
const DIRECT_TEST = 'scripts/tests/core/shared.test.ts'
const CALLER = 'scripts/core/print.ts'
const TRANSITIVE_TEST = 'scripts/tests/core/print.test.ts'
const UNRELATED = 'scripts/core/other.ts'
const UNRELATED_TEST = 'scripts/tests/core/other.test.ts'
const WITNESS = 'scripts/tests/ci/session-gate-selects-like-ci.test.ts'
const RED_TEST = 'prints what the shared module returned'

const MAP: LayerMap = { files: {}, folders: { 'scripts/core/': 'core', 'scripts/supervisor/': 'supervisor', 'scripts/ports/': 'ports' } }

const GRAPH: Graph = new Map<string, string[]>([
  [CHANGED, []],
  [DIRECT_TEST, [CHANGED]],
  [CALLER, [CHANGED]],
  [TRANSITIVE_TEST, [CALLER]],
  [UNRELATED, []],
  [UNRELATED_TEST, [UNRELATED]],
  [WITNESS, []],
])

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function vitestOver(args: readonly string[]): VitestRun {
  const files = args.filter(arg => !arg.startsWith('-') && arg.endsWith('.ts'))
  const testResults = files.map((file) => {
    const status = file === TRANSITIVE_TEST ? 'failed' : 'passed'
    const title = status === 'failed' ? RED_TEST : 'passes'
    return { name: path.join(REPO_ROOT, file), status, assertionResults: [{ ancestorTitles: [], title, status, failureMessages: [] }] }
  })
  return { status: files.includes(TRANSITIVE_TEST) ? 1 : 0, error: null, report: { testResults } }
}

function partsOf(lines: string[]): PrepushParts {
  const root = mkdtempSync(path.join(tmpdir(), 'session-gate-like-ci-'))
  roots.push(root)
  const answers = new Map<string, string>([
    ['status --porcelain', ` M ${CHANGED}`],
    ['rev-list --count HEAD --not --remotes=origin', '1'],
    [[...CI_DIFF, HEAD].join(' '), `${CHANGED}\0`],
    ['ls-files --others --exclude-standard -z', ''],
    ['rev-parse HEAD', `${HEAD}\n`],
  ])
  const git = (args: readonly string[]): string => {
    const answer = answers.get(args.join(' '))
    if (answer === undefined)
      throw new Error(`unexpected git ${args.join(' ')}`)
    return answer
  }
  return {
    argv: [ROUND_FLAG, HEAD],
    git,
    ci: { successfulRunsOnMain: () => { throw new Error('a round reads no CI runs') } },
    cruise: () => GRAPH,
    card: () => ({ kind: 'card', card: 2439, touches: [], reading: { layers: [], paths: [], tests: [] }, witnesses: [WITNESS] }),
    testText: () => '',
    exists: () => false,
    lint: () => { throw new Error('no file to lint') },
    suite: { vitest: vi.fn(vitestOver), liveness: () => [], queue: vi.fn(async (step: () => Promise<number>) => step()) },
    log: line => lines.push(line),
    root,
    bus: {
      open: () => { throw new Error('no bus here') },
      appendEvent: () => { throw new Error('no bus here') },
    },
    busPath: path.join(root, 'missing.db'),
    map: MAP,
  }
}

describe('the session gate selects tests as CI does for a shared module', () => {
  it('a test CI selects through a caller of a changed shared module, not a direct importer, is selected and fails the session gate', async () => {
    const ci = selectRun([CHANGED], GRAPH, () => '', MAP)
    expect(ci).toMatchObject({ kind: 'layers', tests: [DIRECT_TEST, TRANSITIVE_TEST].sort() })

    const selection = gateSelection([CHANGED], GRAPH, { reading: { layers: [], paths: [], tests: [] }, witnesses: [WITNESS] }, () => '', MAP, { failing: [], slow: [] })
    expect(selection.run.tests).toEqual(expect.arrayContaining(ci.kind === 'layers' ? ci.tests : []))
    expect(selection.run.tests).toEqual([DIRECT_TEST, TRANSITIVE_TEST, WITNESS].sort())
    expect(selection.run.tests).not.toContain(UNRELATED_TEST)

    const lines: string[] = []
    const parts = partsOf(lines)
    expect(await prepush(parts)).toBe(1)
    const ran = vi.mocked(parts.suite.vitest).mock.calls[0]![0].filter(arg => !arg.startsWith('-') && arg.endsWith('.ts'))
    expect(ran).toContain(TRANSITIVE_TEST)
    expect(ran).not.toContain(UNRELATED_TEST)
    expect(lines.join('\n')).toContain(`failed: ${TRANSITIVE_TEST} > ${RED_TEST}`)
    expect(vi.mocked(parts.suite.queue)).not.toHaveBeenCalled()
  })
})
