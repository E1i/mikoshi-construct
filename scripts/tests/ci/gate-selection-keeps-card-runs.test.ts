import type { Graph } from '../../ci/layers.js'
import type { LayerMap } from '../../core/quality/layer-map.js'
import { describe, expect, it } from 'vitest'
import { selectRun } from '../../ci/layers.js'
import { gateSelection } from '../../ci/prepush.js'

const CHANGED = 'scripts/notes/parse.ts'
const DIRECT_TEST = 'scripts/tests/notes/parse.test.ts'
const CARD_SUBJECT = 'scripts/ledger/entry.ts'
const CARD_TEST = 'scripts/tests/ledger/entry.test.ts'
const CARD_FOLDER_TEST = 'scripts/tests/ledger/fold/sum.test.ts'
const OUTSIDE_TEST = 'scripts/tests/other/thing.test.ts'
const WITNESS = 'scripts/tests/ci/gate-selection-keeps-card-runs.test.ts'

const MAP: LayerMap = { files: {}, folders: { 'scripts/notes/': 'notes', 'scripts/ledger/': 'ledger' } }

const GRAPH: Graph = new Map<string, string[]>([
  [CHANGED, []],
  [DIRECT_TEST, [CHANGED]],
  [CARD_SUBJECT, []],
  [CARD_TEST, [CARD_SUBJECT]],
  [CARD_FOLDER_TEST, [CARD_SUBJECT]],
  [OUTSIDE_TEST, []],
  [WITNESS, []],
])

const NO_LISTS = { failing: [], slow: [] }

describe('the session gate keeps the runs the card reads', () => {
  it('selects the card\'s runs that lie outside the CI closure of the change, with their layers', () => {
    const ci = selectRun([CHANGED], GRAPH, () => '', MAP)
    expect(ci).toEqual({ kind: 'layers', layers: ['notes'], tests: [DIRECT_TEST] })

    const reading = { layers: ['ledger'], paths: ['scripts/tests/ledger/**'], tests: [CARD_TEST, 'scripts/tests/ledger/fold/**'] }
    const selection = gateSelection([CHANGED], GRAPH, { reading, witnesses: [WITNESS] }, () => '', MAP, NO_LISTS)

    expect(selection.run.tests).toEqual([CARD_FOLDER_TEST, CARD_TEST, DIRECT_TEST, WITNESS].sort())
    expect(selection.run.tests).not.toContain(OUTSIDE_TEST)
    expect(selection.run.layers).toEqual(['ledger', 'notes'])
  })

  it('a card with an empty reading selects only the CI closure and its witnesses', () => {
    const selection = gateSelection([CHANGED], GRAPH, { reading: { layers: [], paths: [], tests: [] }, witnesses: [WITNESS] }, () => '', MAP, NO_LISTS)
    expect(selection.run.tests).toEqual([DIRECT_TEST, WITNESS].sort())
    expect(selection.run.layers).toEqual(['notes'])
  })
})
