import type { ImportEdge } from '../../../contract/module-graph/imports.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { COMPOSITION_MODULE, MODULE_GRAPH, SOURCE_TREES } from '../../../contract/factory/modules.js'
import { buildImportGraph } from '../../../contract/module-graph/imports.js'
import { ownerOf, sourceFiles } from '../../../contract/module-graph/ownership.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const BUS = 'bus'
const ROOT_FILE = /-root\.ts$/
const HELPERS = [
  'scripts/tests/bus/close-detection.ts',
  'scripts/tests/bus/merge-bench.ts',
  'scripts/tests/bus/merge-detection.ts',
  'scripts/tests/bus/review-detection.ts',
  'scripts/tests/bus/update-detection.ts',
]
const TREES_WITH_TESTS = [...SOURCE_TREES, 'tests']
const MEASURE_TIMEOUT = 180_000
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function isForbidden(file: string): boolean {
  return ownerOf(MODULE_GRAPH, file).includes(BUS) || file === COMPOSITION_MODULE || ROOT_FILE.test(file)
}

function reachedFrom(edges: readonly ImportEdge[], start: string): Set<string> {
  const targets = new Map<string, string[]>()
  for (const { from, to } of edges)
    targets.set(from, [...targets.get(from) ?? [], to])
  const reached = new Set([start])
  for (const file of reached) {
    for (const to of targets.get(file) ?? [])
      reached.add(to)
  }
  return reached
}

function forbiddenReach(root: string, trees: readonly string[], helpers: readonly string[]): string[] {
  const files = sourceFiles(root, trees)
  const edges = buildImportGraph(root, files, files.filter(file => /\.[cm]?[jt]sx?$/.test(file)))
  return helpers.flatMap(helper => [...reachedFrom(edges, helper)].filter(isForbidden).map(file => `${helper} -> ${file}`)).sort()
}

function sampleTree(samples: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'detection-helpers-off-roots-'))
  roots.push(root)
  for (const [file, text] of Object.entries(samples)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

describe('the detection helpers stand off the composition roots', () => {
  it('the four detection helpers and the merge bench import no bus-owned file and no composition root', () => {
    expect(sourceFiles(ROOT, TREES_WITH_TESTS)).toEqual(expect.arrayContaining(HELPERS))
    expect(forbiddenReach(ROOT, TREES_WITH_TESTS, HELPERS)).toEqual([])
  }, MEASURE_TIMEOUT)

  it('the reader names a bus-owned file and a root, imported directly or through product code', () => {
    const samples = {
      'scripts/core/lease.ts': 'export const leaseNext = 1\n',
      'scripts/nodes/x/x-root.ts': 'export const rooted = 1\n',
      'scripts/nodes/x/through.ts': `import { leaseNext } from '../../core/lease.js'\nexport const through = leaseNext\n`,
      'scripts/tests/bus/chained.ts': `import { through } from '../../nodes/x/through.js'\nvoid through\n`,
      'scripts/tests/bus/clean.ts': 'export const clean = 1\n',
      'scripts/tests/bus/rooted.ts': `import { rooted } from '../../nodes/x/x-root.js'\nvoid rooted\n`,
    }
    const helpers = ['chained', 'clean', 'rooted'].map(name => `scripts/tests/bus/${name}.ts`)
    expect(forbiddenReach(sampleTree(samples), ['scripts'], helpers)).toEqual([
      'scripts/tests/bus/chained.ts -> scripts/core/lease.ts',
      'scripts/tests/bus/rooted.ts -> scripts/nodes/x/x-root.ts',
    ])
  })
})
