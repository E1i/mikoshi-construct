import type { ImportEdge } from '../../../contract/module-graph/imports.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MODULE_OWNS } from '../../../contract/factory/module-owns.js'
import { MODULE_GRAPH, SOURCE_TREES } from '../../../contract/factory/modules.js'
import { buildImportGraph } from '../../../contract/module-graph/imports.js'
import { ownerOf, sourceFiles } from '../../../contract/module-graph/ownership.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const BUS = 'bus'
const LEASE_MODULES = [
  'scripts/supervisor/executor-lease.ts',
  'scripts/supervisor/generation-handover.ts',
  'scripts/supervisor/liveness-judge.ts',
  'scripts/supervisor/process-groups.ts',
  'scripts/supervisor/scheduler.ts',
  'scripts/supervisor/expected-time.ts',
  'scripts/supervisor/recorded-worker.ts',
]
const COMPOSITION = 'scripts/supervisor/composition.ts'
const MEASURE_TIMEOUT = 180_000
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function edgesOf(root: string, trees: readonly string[], importers: readonly string[]): ImportEdge[] {
  return buildImportGraph(root, sourceFiles(root, trees), importers)
}

function busEdges(edges: readonly ImportEdge[]): string[] {
  return edges.filter(({ to }) => ownerOf(MODULE_GRAPH, to).includes(BUS)).map(({ from, to }) => `${from} -> ${to}`).sort()
}

function sampleTree(samples: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'supervisor-lease-off-bus-'))
  roots.push(root)
  for (const [file, text] of Object.entries(samples)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

describe('the supervisor lease modules take the bus through a port the composition root wires', () => {
  it('the supervisor lease modules import no bus-owned file', () => {
    const edges = edgesOf(ROOT, SOURCE_TREES, LEASE_MODULES)
    expect(new Set(LEASE_MODULES).size).toBe(7)
    expect(new Set(edges.map(edge => edge.from))).toEqual(new Set(LEASE_MODULES))
    expect((MODULE_OWNS.bus ?? []).filter(file => !ownerOf(MODULE_GRAPH, file).includes(BUS))).toEqual([])
    expect(busEdges(edges)).toEqual([])
    expect(edges.filter(edge => edge.to === COMPOSITION).map(edge => edge.from)).toEqual([])
  }, MEASURE_TIMEOUT)

  it('the root that wires them still reaches the bus core', () => {
    expect(busEdges(edgesOf(ROOT, SOURCE_TREES, [COMPOSITION])).length).toBeGreaterThan(0)
  }, MEASURE_TIMEOUT)

  it('the reader names a value and a type import of a bus-owned file, and passes a chain through product code', () => {
    const samples = {
      'scripts/core/lease.ts': 'export const RENEW_MS = 1\n',
      'scripts/core/node.ts': `export interface WorkerIdentity { instance: string }\n`,
      'scripts/supervisor/through.ts': `import { RENEW_MS } from '../core/lease.js'\nexport const through = RENEW_MS\n`,
      'scripts/supervisor/value.ts': `import { RENEW_MS } from '../core/lease.js'\nvoid RENEW_MS\n`,
      'scripts/supervisor/type.ts': `import type { WorkerIdentity } from '../core/node.js'\nexport type Identity = WorkerIdentity\n`,
      'scripts/supervisor/accepted.ts': `import { through } from './through.js'\nvoid through\n`,
    }
    const modules = ['accepted', 'type', 'value'].map(name => `scripts/supervisor/${name}.ts`)
    expect(busEdges(edgesOf(sampleTree(samples), ['scripts'], modules))).toEqual([
      'scripts/supervisor/type.ts -> scripts/core/node.ts',
      'scripts/supervisor/value.ts -> scripts/core/lease.ts',
    ])
  })
})
