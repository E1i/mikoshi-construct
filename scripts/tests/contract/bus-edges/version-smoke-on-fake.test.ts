import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { MODULE_GRAPH, SOURCE_TREES } from '../../../contract/factory/modules.js'
import { buildImportGraph, isCodeFile } from '../../../contract/module-graph/imports.js'
import { ownerOf, sourceFiles } from '../../../contract/module-graph/ownership.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const BUS = 'bus'
const SMOKE_ON_VERSION_HEAD = 'scripts/tests/release/smoke-on-version-head.test.ts'
const MERGE_NODE_TEST = 'scripts/tests/bus/merge-node.test.ts'
const MEASURE_TIMEOUT = 180_000

function pathToTheBusCore(start: string): string[] | null {
  const files = sourceFiles(ROOT, [...SOURCE_TREES, 'tests'])
  const code = files.filter(isCodeFile)
  const imports = new Map<string, string[]>()
  for (const { from, to } of buildImportGraph(ROOT, files, code))
    imports.set(from, [...imports.get(from) ?? [], to])
  const cameFrom = new Map<string, string | null>([[start, null]])
  const frontier = [start]
  for (let file = frontier.shift(); file !== undefined; file = frontier.shift()) {
    if (ownerOf(MODULE_GRAPH, file).includes(BUS)) {
      const chain: string[] = []
      for (let step: string | null | undefined = file; step !== null && step !== undefined; step = cameFrom.get(step))
        chain.unshift(step)
      return chain
    }
    for (const next of (imports.get(file) ?? []).filter(next => !cameFrom.has(next))) {
      cameFrom.set(next, file)
      frontier.push(next)
    }
  }
  return null
}

describe('the version smoke tests stand on the bus fake', () => {
  it('smoke-on-version-head reaches no bus core', () => {
    expect(pathToTheBusCore(SMOKE_ON_VERSION_HEAD)).toBeNull()
  }, MEASURE_TIMEOUT)

  it('the merge node stand tests the file gave up still reach the bus core through merge-node.test.ts', () => {
    expect(pathToTheBusCore(MERGE_NODE_TEST)).not.toBeNull()
  }, MEASURE_TIMEOUT)
})
