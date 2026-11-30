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

const ROOT_FILE = 'scripts/root.ts'

const WIDE_GRAPH: ModuleGraphSpec = {
  modules: carvedOut({
    low: { owns: ['scripts/low/**'], contract: [], may_use: [], status: 'decided' },
    low2: { owns: ['scripts/low2/**'], contract: [], may_use: [], status: 'decided' },
    peer1: { owns: ['scripts/peer1/**'], contract: [], may_use: [], status: 'decided' },
    peer2: { owns: ['scripts/peer2/**'], contract: [], may_use: [], status: 'decided' },
    high: { owns: ['scripts/high/**', 'src/**'], contract: [], may_use: [], status: 'decided' },
    kit: { owns: ['scripts/kit/**'], contract: [], may_use: [], status: 'decided' },
    other: { owns: ['scripts/other/**'], contract: [], may_use: [], status: 'decided' },
  }),
  composition_roots: [ROOT_FILE],
  composition_imports: {},
  exclusions: { tests: [], fixtures: [], templates: [], generated: [], tooling: [] },
}

const WIDE_SPEC: TargetSpec = {
  ...FIXTURE_SPEC,
  layers: { base: ['low', 'low2'], peers: ['peer1', 'peer2'], top: ['high'] },
  layerOrder: ['base', 'peers', 'top'],
  sameRankLayers: ['peers'],
  tool: 'kit',
}

const WIDE_CLEAN = {
  ...CLEAN,
  'scripts/low2/value2.ts': 'export const value2 = 1\n',
  'scripts/peer2/b.ts': 'export const b = 1\n',
  'scripts/kit/k.ts': 'export const k = 1\n',
  'scripts/other/o.ts': 'export const o = 1\n',
  [ROOT_FILE]: 'export const root = 1\n',
}

function wideLinesOf(files: Record<string, string>, graph: ModuleGraphSpec = WIDE_GRAPH, spec: TargetSpec = WIDE_SPEC): string[] {
  return targetClosedLines(targetClosed(treeOf({ ...WIDE_CLEAN, ...files }), graph, spec, FIXTURE_DELIVERY))
}

function importing(target: string, name: string): string {
  return `import { ${name} } from '${target}'\nexport const used = ${name}\n`
}

describe('the target-closed check names the reason of each edge it refuses', () => {
  it('passes the wide tree with no edge between its modules', () => {
    expect(wideLinesOf({})).toEqual([])
  })

  it('an edge between two modules of a same-rank layer is same-rank, an upward edge inside an ordered layer is upward-in-layer', () => {
    expect(wideLinesOf({ 'scripts/peer1/a.ts': importing('../peer2/b.js', 'b') })).toEqual(['[same-rank] peer1 > peer2: scripts/peer1/a.ts -> scripts/peer2/b.ts (import)'])
    expect(wideLinesOf({ 'scripts/low/up.ts': importing('../low2/value2.js', 'value2') })).toEqual(['[upward-in-layer] low > low2: scripts/low/up.ts -> scripts/low2/value2.ts (import)'])
  })

  it('an edge into a module outside the layers names that module, and an edge into the tool is into-tool', () => {
    expect(wideLinesOf({ 'scripts/low/out.ts': importing('../other/o.js', 'o') })).toEqual(['[into-other] low > other: scripts/low/out.ts -> scripts/other/o.ts (import)'])
    expect(wideLinesOf({ 'scripts/low/tool.ts': importing('../kit/k.js', 'k') })).toEqual(['[into-tool] low > kit: scripts/low/tool.ts -> scripts/kit/k.ts (import)'])
  })

  it('an edge into a composition root is refused unless composition_imports lists its importer', () => {
    const edge = { 'scripts/low/root-user.ts': importing('../root.js', 'root') }
    expect(wideLinesOf(edge)).toEqual(['[into-composition-root] low > composition root: scripts/low/root-user.ts -> scripts/root.ts (import)'])
    expect(wideLinesOf(edge, { ...WIDE_GRAPH, composition_imports: { [ROOT_FILE]: ['scripts/low/root-user.ts'] } })).toEqual([])
  })

  it('a landed file that is a file of another module than it names is a spec problem', () => {
    const spec = { ...WIDE_SPEC, landed: [{ file: 'scripts/low/value.ts', symbols: ['value'], to: 'high', pattern: 'p', why: 'w' }] }
    expect(wideLinesOf({}, WIDE_GRAPH, spec)).toEqual(['[spec] landed: scripts/low/value.ts is a file of low, not high'])
  })
})

describe('the tree closes on the target spec: no SCC, no may_use violation and no upward boundary edge', () => {
  it('and no delivery-boundary crossing', { timeout: REPO_RUN_TIMEOUT }, () => {
    const report = targetClosed(REPO_ROOT, MODULE_GRAPH, targetSpec(), deliveryBoundary())

    expect(targetClosedLines(report)).toEqual([])
    expect(report.shipped).toContain(productBuild.entry[0])
  })
})
