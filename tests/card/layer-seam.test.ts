import type { SliceSources } from '../../src/card/grammar.js'
import { describe, expect, it } from 'vitest'
import { CHARACTERS_PER_TOKEN, readingBudget, volumeLines, volumeSignal } from '../../src/card/complexity.js'
import { SLICE_PREFIX } from '../../src/card/risk.js'

const KILOBYTE = 1_000
const RAISED_SESSION_LIMITS = JSON.stringify({ cardContextLine: 300_000, cardContextLineBySize: { XS: 300_000, S: 300_000, M: 300_000, L: 900_000 } })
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
    read: relative => sizes[relative] === undefined ? null : namedText(SYMBOLS[TOUCHES.indexOf(relative)]!, sizes[relative]),
    filesUnder: () => [],
  }
}

describe('the reading budget is the norm of the card size', () => {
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

  it('the M budget is about 50–60k and not 100k', () => {
    expect(readingBudget('M')).toBeGreaterThanOrEqual(50_000)
    expect(readingBudget('M')).toBeLessThanOrEqual(60_000)
  })

  it('each size has its own budget, and a card of unknown size has one too', () => {
    expect(['XS', 'S', 'M', 'L', 'XXL', null].map(readingBudget)).toEqual([55_000, 55_000, 55_000, 265_000, 55_000, 55_000])
  })

  it('an M card keeps its reading budget when the session line of M is raised to 300000', () => {
    const files = sourcesOf({ [TOUCHES[0]!]: 80 * KILOBYTE, [TOUCHES[1]!]: 80 * KILOBYTE })
    const raised: SliceSources = { ...files, read: relative => relative === '.claude/eddies.json' ? RAISED_SESSION_LIMITS : files.read(relative) }
    const verdict = volumeSignal(TOUCHES.slice(0, 2), raised, 'M', TASK)

    expect(verdict).toEqual(volumeSignal(TOUCHES.slice(0, 2), files, 'M', TASK))
    expect(verdict.budget).toBe(readingBudget('M'))
    expect(verdict.over).toBe(true)
  })

  it('the seam names the budget as the norm of the size, not a share of a session line', () => {
    const sources = sourcesOf({ [TOUCHES[0]!]: 80 * KILOBYTE, [TOUCHES[1]!]: 80 * KILOBYTE })
    const [ofM] = volumeLines(volumeSignal(TOUCHES.slice(0, 2), sources, 'M', TASK))
    const [ofUnknown] = volumeLines(volumeSignal(TOUCHES.slice(0, 2), sources, null, TASK))

    expect(ofM).toContain(`more than ${readingBudget('M')}, the reading budget of an M card, the norm of its size; raise its size to L`)
    expect(ofUnknown).toContain(`more than ${readingBudget(null)}, the reading budget of a card of unknown size, the norm of its size`)
    expect(ofM).toContain('a norm of that size and not a share of any session limit')
    expect(ofM).not.toContain('context line')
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
