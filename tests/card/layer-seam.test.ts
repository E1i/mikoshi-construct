import type { SliceSources } from '../../src/card/slice-depends.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { cardLineOf, CHARACTERS_PER_TOKEN, EDDIES_FILE, readingBudget, START_TOKENS, volumeLines, volumeSignal } from '../../src/card/complexity.js'
import { SLICE_PREFIX } from '../../src/card/risk.js'

const REPOSITORY = path.resolve(import.meta.dirname, '../..')
const KILOBYTE = 1_000
const EDDIES = readFileSync(path.join(REPOSITORY, EDDIES_FILE), 'utf8')
const NAMED_LINE_CHARACTERS = 50

const TOUCHES = ['scripts/nodes/launch/launch-candidates.ts', 'scripts/nodes/launch/lane-assign.ts', 'scripts/cli/board-warnings.ts', 'scripts/tests/bus/launch-node.test.ts']
const SYMBOLS = ['launchCandidates', 'laneAssign', 'boardWarnings', 'launchNodeCase']
const TASK = `Change ${SYMBOLS.map(symbol => `\`${symbol}\``).join(', ')}.`

function namedText(symbol: string, characters: number): string {
  const line = `${symbol}(${'x'.repeat(NAMED_LINE_CHARACTERS - symbol.length - 3)})`
  return Array.from({ length: characters / NAMED_LINE_CHARACTERS }).fill(line).join('\n')
}

function sourcesOf(sizes: Record<string, number>): SliceSources {
  return {
    read: relative => relative === EDDIES_FILE ? EDDIES : sizes[relative] === undefined ? null : namedText(SYMBOLS[TOUCHES.indexOf(relative)]!, sizes[relative]),
    filesUnder: () => [],
  }
}

describe('the reading budget is a share of the context line of the card size', () => {
  it('an M card whose named work holds about 120 KB is told to raise its size to L or is proposed a cut', () => {
    const sources = sourcesOf({ [TOUCHES[0]!]: 40 * KILOBYTE, [TOUCHES[1]!]: 30 * KILOBYTE, [TOUCHES[2]!]: 20 * KILOBYTE, [TOUCHES[3]!]: 30 * KILOBYTE })
    const verdict = volumeSignal(TOUCHES, sources, 'M', TASK)

    expect(verdict.over).toBe(true)
    expect(verdict.raiseTo).toBe('L')
    expect(verdict.slices.length).toBeGreaterThan(1)
    const lines = volumeLines(verdict)
    expect(lines[0]).toContain('raise its size to L')
    expect(lines.filter(line => line.startsWith(SLICE_PREFIX)).length).toBe(verdict.slices.length)
  })

  it('the same files with no work named in them do not raise the size', () => {
    const sources = sourcesOf({ [TOUCHES[0]!]: 40 * KILOBYTE, [TOUCHES[1]!]: 30 * KILOBYTE, [TOUCHES[2]!]: 20 * KILOBYTE, [TOUCHES[3]!]: 30 * KILOBYTE })
    const verdict = volumeSignal(TOUCHES, sources, 'M', 'Make the launch better.')

    expect(verdict.raiseTo).toBeNull()
    expect(verdict.slices).toEqual([])
  })

  it('the M budget is the M line less the start and a reasoning reserve, about 50–60k and not 100k', () => {
    const sources = sourcesOf({})
    const budget = readingBudget(cardLineOf('M', sources))

    expect(budget).toBeGreaterThanOrEqual(50_000)
    expect(budget).toBeLessThanOrEqual(60_000)
    expect(budget).toBeLessThan(cardLineOf('M', sources) - START_TOKENS)
  })

  it('the same reading fits an L card whole', () => {
    const sources = sourcesOf({ [TOUCHES[0]!]: 60 * KILOBYTE, [TOUCHES[1]!]: 60 * KILOBYTE })
    const verdict = volumeSignal(TOUCHES.slice(0, 2), sources, 'L', TASK)

    expect(verdict.over).toBe(false)
    expect(verdict.tokens).toBe(Math.ceil((120 * KILOBYTE - 2) / CHARACTERS_PER_TOKEN))
  })

  it('an M card within its budget takes no volume seam', () => {
    const sources = sourcesOf({ [TOUCHES[0]!]: 50 * KILOBYTE })

    expect(volumeSignal(TOUCHES.slice(0, 1), sources, 'M', TASK).over).toBe(false)
  })
})
