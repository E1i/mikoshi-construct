import type { ShiftTask } from '../../../src/card/task-file.js'
import type { OverlapDeclarations } from '../../core/order/overlap.js'
import type { NextCardContender, NextCardReading } from '../../nodes/launch/overlap.js'
import { describe, expect, it } from 'vitest'
import { parseCard } from '../../../src/card/grammar.js'
import { EXIT_AT_CONTEXT_LINE, EXIT_NO_COMPATIBLE_CARD, nextCardDecision, sameOrAdjacentModule } from '../../nodes/launch/overlap.js'

const CARD = parseCard('#1 next [implement/construct/S/cheap/auto] · depends — · blocks —')

function task(id: string, touches: string[]): ShiftTask {
  if (CARD.kind === 'refused')
    throw new Error(CARD.reason)
  return { file: `${id}.md`, number: id, id, card: CARD.card, branch: `feat/${id}`, touches, body: 'x', continue: 'auto' }
}

const DECLARATIONS: OverlapDeclarations = {
  modules: [
    { module: 'launch', layer: 'nodes', paths: ['scripts/nodes/launch/**'], exclude: [], shared: [] },
    { module: 'review', layer: 'nodes', paths: ['scripts/nodes/review/**'], exclude: [], shared: [] },
    { module: 'docs', layer: 'site', paths: ['docs/**'], exclude: [], shared: [] },
    { module: 'tests', layer: 'tests', paths: ['scripts/tests/**'], exclude: [], shared: [] },
  ],
  contention: [],
  derived: [],
}

const ENDING = 10
const MERGED = 5
const OPEN = 6

function life(cardId: number, touches: string[], depends: number[] = []): NextCardContender {
  return { cardId, task: task(String(cardId), touches), depends }
}

function reading(queued: NextCardContender[], overrides: Partial<NextCardReading<NextCardContender>> = {}): NextCardReading<NextCardContender> {
  const ending = life(ENDING, ['scripts/nodes/launch/a.ts', 'scripts/tests/bus/a.test.ts'])
  return {
    ending: ENDING,
    lives: new Map([ending, ...queued].map(each => [each.cardId, each])),
    queued: queued.map(each => each.cardId),
    atContextLine: false,
    unsatisfied: depends => depends.filter(parent => parent !== MERGED),
    narrow: each => each,
    shared: [],
    declarations: DECLARATIONS,
    ...overrides,
  }
}

const COLLIDING = life(11, ['scripts/nodes/launch/a.ts'])
const OUT_OF_MODULE = life(12, ['docs/guide.md'])
const UNMET_DEPENDS = life(13, ['scripts/nodes/launch/c.ts'], [OPEN])
const SAME_MODULE = life(14, ['scripts/nodes/launch/b.ts'], [MERGED])
const ADJACENT_MODULE = life(15, ['scripts/nodes/review/r.ts'])

describe('the launch node continues into the next compatible card', () => {
  it.each([
    ['a file collision', COLLIDING],
    ['a module neither the same nor adjacent', OUT_OF_MODULE],
    ['an unmet depends', UNMET_DEPENDS],
  ])('passes over the card with %s and names the compatible one', (_why, incompatible) => {
    expect(nextCardDecision(reading([incompatible, SAME_MODULE]))).toEqual({ kind: 'continue', cardId: SAME_MODULE.cardId })
  })

  it('takes a card of an adjacent module in the same layer', () => {
    expect(nextCardDecision(reading([COLLIDING, ADJACENT_MODULE]))).toEqual({ kind: 'continue', cardId: ADJACENT_MODULE.cardId })
  })

  it('exits at the context line even with a compatible card queued', () => {
    expect(nextCardDecision(reading([SAME_MODULE], { atContextLine: true }))).toEqual({ kind: 'exit', reason: EXIT_AT_CONTEXT_LINE })
  })

  it('exits when no compatible card is queued', () => {
    expect(nextCardDecision(reading([COLLIDING, OUT_OF_MODULE, UNMET_DEPENDS]))).toEqual({ kind: 'exit', reason: EXIT_NO_COMPATIBLE_CARD })
    expect(nextCardDecision(reading([]))).toEqual({ kind: 'exit', reason: EXIT_NO_COMPATIBLE_CARD })
  })

  it('never names the ending card itself, a card with no task, or a card the window works', () => {
    const windowCard = { ...life(16, ['scripts/nodes/launch/w.ts']), windowsToWork: true }
    const noTask = { cardId: 17, task: null, depends: [] }
    const self = reading([windowCard, noTask])
    expect(nextCardDecision({ ...self, queued: [ENDING, ...self.queued] })).toEqual({ kind: 'exit', reason: EXIT_NO_COMPATIBLE_CARD })
  })

  it('exits when the ending card has no task to compare against', () => {
    expect(nextCardDecision(reading([SAME_MODULE], { ending: 99 }))).toEqual({ kind: 'exit', reason: EXIT_NO_COMPATIBLE_CARD })
  })

  it('picks in the queue order it is given', () => {
    const order = (): ((a: NextCardContender, b: NextCardContender) => number) => (a, b) => b.cardId - a.cardId
    expect(nextCardDecision(reading([SAME_MODULE, ADJACENT_MODULE], { order }))).toEqual({ kind: 'continue', cardId: ADJACENT_MODULE.cardId })
    expect(nextCardDecision(reading([SAME_MODULE, ADJACENT_MODULE]))).toEqual({ kind: 'continue', cardId: SAME_MODULE.cardId })
  })
})

describe('sameOrAdjacentModule', () => {
  it('reads modules from the code touches, not from tests and changesets every card shares', () => {
    expect(sameOrAdjacentModule(task('a', ['docs/a.md', 'scripts/tests/x.test.ts']), task('b', ['scripts/nodes/launch/b.ts', 'scripts/tests/x.test.ts', '.changeset/x.md']), DECLARATIONS)).toBe(false)
  })

  it('counts a shared module and a shared layer, and nothing else', () => {
    expect(sameOrAdjacentModule(task('a', ['scripts/nodes/launch/a.ts']), task('b', ['scripts/nodes/launch/**']), DECLARATIONS)).toBe(true)
    expect(sameOrAdjacentModule(task('a', ['scripts/nodes/launch/a.ts']), task('b', ['scripts/nodes/review/b.ts']), DECLARATIONS)).toBe(true)
    expect(sameOrAdjacentModule(task('a', ['scripts/nodes/launch/a.ts']), task('b', ['docs/b.md']), DECLARATIONS)).toBe(false)
  })
})
