import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildImportGraph, isCodeFile } from '../../../contract/module-graph/imports.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const BUS = 'bus'
const MODULE_FILES = 'contract/module-files.json'
const SMOKE_ON_VERSION_HEAD = 'scripts/tests/release/smoke-on-version-head.test.ts'
const MERGE_NODE_TEST = 'scripts/tests/bus/merge-node.test.ts'
const MEASURE_TIMEOUT = 180_000

function pathToTheBusCore(start: string): string[] | null {
  const owned = JSON.parse(readFileSync(path.join(ROOT, MODULE_FILES), 'utf8')) as Record<string, string[]>
  const busCore = new Set(owned[BUS])
  const files = [...new Set(Object.values(owned).flat())]
  const code = files.filter(isCodeFile)
  const imports = new Map<string, string[]>()
  for (const { from, to } of buildImportGraph(ROOT, files, code))
    imports.set(from, [...imports.get(from) ?? [], to])
  const cameFrom = new Map<string, string | null>([[start, null]])
  const frontier = [start]
  for (let file = frontier.shift(); file !== undefined; file = frontier.shift()) {
    if (busCore.has(file)) {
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
