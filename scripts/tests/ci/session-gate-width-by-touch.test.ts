import type { Graph } from '../../ci/layers.js'
import type { LayerMap } from '../../core/quality/layer-map.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EVERY_CHANGE_READERS } from '../../../src/card/covering-tests.js'
import { NARROW_WHY, REGISTRY_TIER_FOLDERS, REGISTRY_TIER_NAMED, sealsIn, selectRun, touchesShared } from '../../ci/layers.js'
import { GATE_ENV, gateSelection, gateWidthOf, NARROW_ONLY_WHY } from '../../ci/prepush.js'

const LORE = 'src/ui/lore/lore.ts'
const LORE_TEST = 'tests/ui/lore.test.ts'
const BOARD = 'scripts/board/board-page.ts'
const BOARD_TEST = 'scripts/tests/board/board-page.test.ts'
const RATCHET = 'contract/ratchet.json'
const RATCHET_READER = 'scripts/tests/core/ratchet-reader.test.ts'
const UNRELATED = 'scripts/notes/other.ts'
const UNRELATED_TEST = 'scripts/tests/notes/other.test.ts'
const SCANNER = 'scripts/tests/core/walks-scripts.test.ts'
const TIER_FOLDER_TESTS = REGISTRY_TIER_FOLDERS.map(folder => `${folder}tier.test.ts`)
const WITNESS = 'scripts/tests/ci/session-gate-width-by-touch.test.ts'
const SCANNER_TEXT = 'const ROOTS = [\'scripts\']\nreaddirSync(root)'

const MAP: LayerMap = { files: {}, folders: { 'src/ui/': 'ui', 'scripts/board/': 'board', 'scripts/notes/': 'notes', 'scripts/core/': 'core' } }

const GRAPH: Graph = new Map<string, string[]>([
  [LORE, []],
  [LORE_TEST, [LORE]],
  [BOARD, [LORE]],
  [BOARD_TEST, [BOARD]],
  [RATCHET_READER, []],
  [UNRELATED, []],
  [UNRELATED_TEST, [UNRELATED]],
  [SCANNER, []],
  ...TIER_FOLDER_TESTS.map((test): [string, string[]] => [test, []]),
  ...REGISTRY_TIER_NAMED.map((test): [string, string[]] => [test, []]),
  [WITNESS, []],
])

const TIER = [SCANNER, ...TIER_FOLDER_TESTS, ...REGISTRY_TIER_NAMED]
const M_CARD = { reading: { layers: [], paths: [], tests: [] }, witnesses: [WITNESS] }
const NO_LISTS = { failing: [], slow: [] }

function textOf(test: string): string {
  if (test === SCANNER)
    return SCANNER_TEXT
  return test === RATCHET_READER ? `readFileSync('${RATCHET}')` : ''
}

describe('the session gate width is set by what the change touches, not by the card size', () => {
  it('an M card touching only presentation runs the registry tier, not the closure', () => {
    expect(touchesShared([LORE])).toBe(false)
    const selection = gateSelection([LORE], GRAPH, M_CARD, textOf, MAP, NO_LISTS)
    expect(selection.why).toBe(NARROW_WHY)
    expect(selection.run.tests).toEqual([LORE_TEST, ...TIER, WITNESS].sort())
    expect(selection.run.tests).not.toContain(BOARD_TEST)
    expect(selection.run.tests).not.toContain(UNRELATED_TEST)
  })

  it('a card touching contract/ratchet.json runs the closure', () => {
    expect(touchesShared([RATCHET])).toBe(true)
    const changed = [LORE, RATCHET]
    const ci = selectRun(changed, GRAPH, textOf, MAP)
    expect(ci.kind).toBe('layers')
    const selection = gateSelection(changed, GRAPH, M_CARD, textOf, MAP, NO_LISTS)
    expect(selection.why).not.toBe(NARROW_WHY)
    expect(selection.run.tests).toEqual(expect.arrayContaining([...(ci.kind === 'layers' ? ci.tests : []), BOARD_TEST, RATCHET_READER, ...TIER, WITNESS]))
    expect(selection.run.tests).not.toContain(UNRELATED_TEST)
  })

  it('a shared module, a declaration and the layer map each keep the closure', () => {
    expect(touchesShared(['scripts/core/layout/errors.ts'])).toBe(true)
    expect(touchesShared(['declarations/modules/ci.json'])).toBe(true)
    expect(touchesShared(['scripts/core/quality/layer-map.ts'])).toBe(true)
    expect(touchesShared(['scripts/board/board-page.ts', 'docs/cli.md'])).toBe(false)
  })

  it('the tier gate keeps the layers of the change, the card\'s own runs and every reader every change reaches', () => {
    const everyChangeReader = EVERY_CHANGE_READERS.find(test => !REGISTRY_TIER_NAMED.includes(test) && !REGISTRY_TIER_FOLDERS.some(folder => test.startsWith(folder)))
    expect(everyChangeReader).toBeDefined()
    const graph: Graph = new Map([...GRAPH, [everyChangeReader!, []]])

    const plain = gateSelection([LORE], graph, M_CARD, textOf, MAP, NO_LISTS)
    expect(plain.why).toBe(NARROW_WHY)
    expect(plain.run.layers).toEqual(['ui'])
    expect(plain.run.tests).toContain(everyChangeReader)

    const withRuns = gateSelection([LORE], graph, { reading: { layers: ['notes'], paths: [], tests: [UNRELATED_TEST] }, witnesses: [WITNESS] }, textOf, MAP, NO_LISTS)
    expect(withRuns.why).toBe(NARROW_WHY)
    expect(withRuns.run.layers).toEqual(['notes', 'ui'])
    expect(withRuns.run.tests).toContain(UNRELATED_TEST)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  // eslint-disable-next-line test/prefer-lowercase-title
  it('MIKOSHI_GATE selects narrow, tier or closure on each gate run', () => {
    const seals = sealsIn(GRAPH)
    const own = [LORE_TEST, ...seals, WITNESS].sort()
    const tier = [LORE_TEST, ...TIER, WITNESS].sort()

    vi.stubEnv(GATE_ENV, 'narrow')
    const narrow = gateSelection([LORE], GRAPH, M_CARD, textOf, MAP, NO_LISTS)
    expect(narrow.why).toBe(NARROW_ONLY_WHY)
    expect(narrow.run.tests).toEqual(own)
    expect(gateSelection([RATCHET], GRAPH, M_CARD, textOf, MAP, NO_LISTS).run.tests).toEqual([...seals, WITNESS].sort())

    vi.stubEnv(GATE_ENV, 'tier')
    expect(gateSelection([LORE], GRAPH, M_CARD, textOf, MAP, NO_LISTS).run.tests).toEqual(tier)

    vi.stubEnv(GATE_ENV, 'closure')
    const closure = gateSelection([LORE], GRAPH, M_CARD, textOf, MAP, NO_LISTS)
    expect(closure.why).not.toBe(NARROW_WHY)
    expect(closure.run.tests).toEqual(expect.arrayContaining([...tier, BOARD_TEST]))
    expect(closure.run.tests).not.toContain(UNRELATED_TEST)

    vi.stubEnv(GATE_ENV, '')
    expect(gateWidthOf()).toBe('tier')
    expect(gateSelection([LORE], GRAPH, M_CARD, textOf, MAP, NO_LISTS).run.tests).toEqual(tier)

    vi.stubEnv(GATE_ENV, 'wide')
    expect(() => gateSelection([LORE], GRAPH, M_CARD, textOf, MAP, NO_LISTS)).toThrow(/MIKOSHI_GATE=wide is none of narrow, tier, closure/)
    expect(gateWidthOf({})).toBe('tier')
  })
})
