import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildImportGraph, isCodeFile } from '../../../contract/module-graph/imports.js'
import { adapterSuiteOf } from '../../../contract/ratchet.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const BUS = 'bus'
const MODULE_FILES = 'contract/module-files.json'
const MEASURE_TIMEOUT = 180_000
const ELEVEN = [
  'scripts/tests/bus/projection-writes.test.ts',
  'scripts/tests/contract/bus-cut/lease-task-must-wait.test.ts',
  'scripts/tests/contract/bus-cut/node-task-must-wait.test.ts',
  'scripts/tests/core/known-site-ratchet-one-home.test.ts',
  'scripts/tests/core/last-event-id-one-home.test.ts',
  'scripts/tests/ghosts/entry.test.ts',
  'scripts/tests/ghosts/every.test.ts',
  'scripts/tests/ports/bus-read-seal.test.ts',
  'tests/card/slice-parent.test.ts',
  'tests/check-acceptance-card.test.ts',
  'tests/delivery-boundary.test.ts',
]
const CHECKS_THE_BUS_ITSELF = [
  'scripts/tests/bus/projection-writes.test.ts',
  'scripts/tests/contract/bus-cut/lease-task-must-wait.test.ts',
  'scripts/tests/contract/bus-cut/node-task-must-wait.test.ts',
  'scripts/tests/core/known-site-ratchet-one-home.test.ts',
  'scripts/tests/core/last-event-id-one-home.test.ts',
  'scripts/tests/ports/bus-read-seal.test.ts',
]

interface Graph { busCore: Set<string>, imports: Map<string, string[]> }

function graph(): Graph {
  const owned = JSON.parse(readFileSync(path.join(ROOT, MODULE_FILES), 'utf8')) as Record<string, string[]>
  const files = [...new Set([...Object.values(owned).flat(), ...ELEVEN])]
  const imports = new Map<string, string[]>()
  for (const { from, to } of buildImportGraph(ROOT, files, files.filter(isCodeFile)))
    imports.set(from, [...imports.get(from) ?? [], to])
  return { busCore: new Set(owned[BUS]), imports }
}

function chainToTheBusCore({ busCore, imports }: Graph, start: string): string[] {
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
  return []
}

describe('the eleven tests reach the bus only through the fake or the adapter suite', () => {
  it('none of the eleven reaches a bus-owned file unless the adapter-contract suite lists it', () => {
    const measured = graph()
    const suite = new Set(adapterSuiteOf(ROOT))
    const outside = ELEVEN.filter(file => !suite.has(file))
    expect(outside.map(file => ({ file, busCore: chainToTheBusCore(measured, file) })))
      .toEqual(outside.map(file => ({ file, busCore: [] })))
  }, MEASURE_TIMEOUT)

  it('the adapter-contract suite takes only the tests that check the bus itself, and each of them does reach the bus core', () => {
    const measured = graph()
    const listed = ELEVEN.filter(file => adapterSuiteOf(ROOT).includes(file))
    expect(listed).toEqual(CHECKS_THE_BUS_ITSELF)
    expect(listed.filter(file => chainToTheBusCore(measured, file).length === 0)).toEqual([])
  }, MEASURE_TIMEOUT)
})
