import type { ModuleGraphSpec } from '../../contract/factory/modules.js'
import type { DeliveryBoundary, TargetSpec } from '../../contract/target-closed.js'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { productBuild } from '../../../tsup.config.js'
import { carvedOut, MODULE_GRAPH } from '../../contract/factory/modules.js'
import { TARGET_CLOSED_SPEC, targetClosed, targetClosedLines } from '../../contract/target-closed.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const DELIVERY_TEST = 'tests/delivery-boundary.test.ts'
const REPO_RUN_TIMEOUT = 300_000

function deliveryBoundary(): DeliveryBoundary {
  const text = readFileSync(path.join(REPO_ROOT, DELIVERY_TEST), 'utf8')
  const shared = [...(/const SHARED_WITH_THE_PRODUCT = \[([^\]]*)\]/.exec(text)?.[1] ?? '').matchAll(/'([^']+)'/g)].map(([, file]) => file!)
  const factorySource = /const FACTORY_SOURCE = '([^']+)'/.exec(text)?.[1]
  if (shared.length === 0 || factorySource === undefined)
    throw new Error(`cannot read SHARED_WITH_THE_PRODUCT or FACTORY_SOURCE from ${DELIVERY_TEST}`)
  return { entries: productBuild.entry, shared, factorySource }
}

function targetSpec(): TargetSpec {
  return JSON.parse(readFileSync(path.join(REPO_ROOT, TARGET_CLOSED_SPEC), 'utf8')) as TargetSpec
}

const roots: string[] = []

afterAll(() => {
  for (const root of roots)
    rmSync(root, { recursive: true, force: true })
})

function treeOf(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'target-closed-'))
  roots.push(root)
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

const FIXTURE_GRAPH: ModuleGraphSpec = {
  modules: carvedOut({
    low: { owns: ['scripts/low/**'], contract: [], may_use: [], status: 'decided' },
    high: { owns: ['scripts/high/**', 'src/**'], contract: [], may_use: [], status: 'decided' },
  }),
  composition_roots: [],
  composition_imports: {},
  exclusions: { tests: [], fixtures: [], templates: [], generated: [], tooling: [] },
}

const FIXTURE_SPEC: TargetSpec = {
  layers: { base: ['low'], top: ['high'] },
  layerOrder: ['base', 'top'],
  sameRankLayers: [],
  tool: 'none',
  merge: {},
  fileMoves: [],
  newRoots: [],
  tableOwners: { cards: 'high' },
  landed: [],
}

const FIXTURE_DELIVERY: DeliveryBoundary = { entries: ['src/cli.ts'], shared: ['scripts/low/shared.ts'], factorySource: 'scripts/' }

const CLEAN = {
  'src/cli.ts': 'import { shared } from \'../scripts/low/shared.js\'\nexport const cli = shared\n',
  'scripts/low/shared.ts': 'export const shared = 1\n',
  'scripts/low/value.ts': 'export const value = 1\n',
  'scripts/high/use.ts': 'import { value } from \'../low/value.js\'\nexport const use = value\n',
}

function linesOf(files: Record<string, string>, spec: TargetSpec = FIXTURE_SPEC): string[] {
  return targetClosedLines(targetClosed(treeOf(files), FIXTURE_GRAPH, spec, FIXTURE_DELIVERY))
}

describe('the target-closed check', () => {
  it('passes a tree whose edges all point down and whose product reaches only shared factory files', () => {
    expect(linesOf(CLEAN)).toEqual([])
  })

  it('reports an upward boundary edge', () => {
    const lines = linesOf({ ...CLEAN, 'scripts/low/up.ts': 'import { use } from \'../high/use.js\'\nexport const up = use\n' })

    expect(lines).toContain('[upward-across-layers] low > high: scripts/low/up.ts -> scripts/high/use.ts (import)')
    expect(lines).toContain('[scc] high, low')
  })

  it('reports a read of a table its module does not own as an edge to the owner', () => {
    const lines = linesOf({ ...CLEAN, 'scripts/low/read.ts': 'export const READ = \'SELECT id FROM cards\'\n' })

    expect(lines).toEqual([
      '[scc] high, low',
      '[upward-across-layers] low > high: scripts/low/read.ts -> contract:high (read cards scripts/low/read.ts:1)',
    ])
  })

  it('reports a product file that reaches a factory file outside SHARED_WITH_THE_PRODUCT', () => {
    const lines = linesOf({ ...CLEAN, 'src/cli.ts': 'import { value } from \'../scripts/low/value.js\'\nexport const cli = value\n' })

    expect(lines).toEqual(['[delivery-boundary] src/cli.ts -> scripts/low/value.ts (import): scripts/ file outside SHARED_WITH_THE_PRODUCT'])
  })

  it('reports a landed symbol that is not in its new file or is still in its old one', () => {
    const spec = { ...FIXTURE_SPEC, landed: [{ file: 'scripts/low/value.ts', from: 'scripts/low/shared.ts', symbols: ['shared'], to: 'low', pattern: 'p', why: 'w' }] }

    expect(linesOf(CLEAN, spec)).toEqual([
      '[spec] landed: scripts/low/value.ts has no top-level shared',
      '[spec] landed: scripts/low/shared.ts still declares shared',
    ])
  })
})

describe('the tree closes on the target spec: no SCC, no may_use violation and no upward boundary edge', () => {
  it('and no delivery-boundary crossing', { timeout: REPO_RUN_TIMEOUT }, () => {
    const report = targetClosed(REPO_ROOT, MODULE_GRAPH, targetSpec(), deliveryBoundary())

    expect(targetClosedLines(report)).toEqual([])
    expect(report.shipped).toContain(productBuild.entry[0])
  })
})
