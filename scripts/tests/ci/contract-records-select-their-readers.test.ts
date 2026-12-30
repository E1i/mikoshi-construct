import type { DatabaseSync as Database } from 'node:sqlite'
import type { Graph } from '../../ci/layers.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { isTest, selectRun } from '../../ci/layers.js'
import { cruise } from '../../ci/select.js'
import { catalogDocumentReads, catalogModules, catalogTests } from '../../cli/check-catalog.js'
import { RATCHET_RECORD } from '../../contract/ratchet.js'
import { readLayerMap, recordsOf } from '../../core/quality/layer-map.js'
import { catalogIn } from './catalog-in.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const SLOW = 300_000
const CONTRACT_LAYER_READER = 'tests/contract/ratchet.test.ts'

interface Catalog { db: Database, graph: Graph, text: (test: string) => string }

const catalog = ((): (() => Catalog) => {
  let built: Catalog | undefined
  return () => {
    if (built === undefined) {
      const graph = cruise()
      const text = (test: string): string => readFileSync(path.join(REPO_ROOT, test), 'utf8')
      const tests = catalogTests({ graph, testText: text, cards: [], briefs: [], journal: '' })
      const db = new DatabaseSync(':memory:')
      catalogIn(db).write({ tests, mutations: [], modules: catalogModules(graph), documentReads: catalogDocumentReads(graph, text) })
      built = { db, graph, text }
    }
    return built
  }
})()

describe('the layer of the contract records', () => {
  it('a change to contract/ratchet.json selects its readers, not the full run', () => {
    const { graph, text } = catalog()
    const run = selectRun([RATCHET_RECORD], graph, text)
    expect(run.kind).toBe('layers')
    const tests = run.kind === 'layers' ? run.tests : []
    expect(tests).toEqual(expect.arrayContaining([CONTRACT_LAYER_READER, 'tests/contract/factory.test.ts', 'scripts/tests/bus/ratchet-merge-policy.test.ts']))
    expect(tests).not.toContain('scripts/tests/bus/answer-ci-log.test.ts')
    const allTests = [...graph.keys()].filter(isTest)
    for (const record of recordsOf(readLayerMap())) {
      const recordRun = selectRun([record], graph, text)
      const readers = allTests.filter(test => text(test).includes(path.posix.basename(record)))
      expect(readers.length).toBeGreaterThan(0)
      expect(recordRun.kind === 'layers' ? recordRun.tests : []).toEqual(expect.arrayContaining(readers))
    }
  }, SLOW)
})
