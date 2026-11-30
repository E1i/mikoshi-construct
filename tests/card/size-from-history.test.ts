import type { PastCard } from '../../src/card/complexity.js'
import type { SliceSources } from '../../src/card/grammar.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { cardCalibration } from '../../scripts/nodes/close/card-calibration.js'
import { CHARACTERS_PER_TOKEN, EDDIES_FILE, HISTORY_MINIMUM, HISTORY_PREFIX, historyLines, sizeFromHistory, volumeSignal } from '../../src/card/complexity.js'

const REPOSITORY = path.resolve(import.meta.dirname, '../..')
const EDDIES = readFileSync(path.join(REPOSITORY, EDDIES_FILE), 'utf8')
const TOUCH = 'src/card/small.ts'
const CARD_TOKENS = 10_000
const TASK = 'Change `sizeTheWork`.'

function sourcesOf(): SliceSources {
  const text = 'x'.repeat(CARD_TOKENS * CHARACTERS_PER_TOKEN)
  return { read: relative => (relative === EDDIES_FILE ? EDDIES : relative === TOUCH ? text : null), filesUnder: () => [] }
}

function closed(card: number, reading: number, minutes: number, rounds: number): PastCard {
  return cardCalibration({ card, size: 'S', estimatedReading: reading, heartbeats: [], diff: [{ path: 'src/a.ts', added: 10, removed: 2 }], rounds, minutes })
}

describe('a card is sized by the measured cost of similar past cards', () => {
  it('a card sizes from the measured total time and rounds of similar past cards', () => {
    const history = [
      closed(101, 9_000, 90, 2),
      closed(102, 11_000, 95, 2),
      closed(103, 10_500, 80, 2),
      closed(104, 200, 5, 1),
      closed(105, 300, 6, 1),
    ]
    const verdict = volumeSignal([TOUCH], sourcesOf(), 'S', TASK, history)

    expect(verdict.tokens).toBe(CARD_TOKENS)
    expect(verdict.fromHistory).toEqual({ size: 'M', cards: [101, 102, 103, 104, 105], minutes: 80, rounds: 2 })
    const [line] = historyLines(verdict)
    expect(line).toMatch(new RegExp(`^${HISTORY_PREFIX}size M, not S — `))
    expect(line).toContain('#101, #102, #103')
    expect(volumeSignal([TOUCH], sourcesOf(), 'S', TASK).fromHistory).toBeNull()
  })

  it('a new calibration record moves the size of the next similar card', () => {
    const history = [closed(201, 9_500, 40, 1), closed(202, 10_200, 45, 1), closed(203, 11_000, 100, 2)]
    const before = volumeSignal([TOUCH], sourcesOf(), 'S', TASK, history)
    const after = volumeSignal([TOUCH], sourcesOf(), 'S', TASK, [...history, closed(204, 10_000, 200, 3)])

    expect(before.fromHistory?.size).toBe('S')
    expect(historyLines(before)).toEqual([])
    expect(after.fromHistory?.size).toBe('M')
    expect(historyLines(after)).toHaveLength(1)
  })

  it('history too short to measure, or records written before the cost was recorded, size nothing', () => {
    const old: PastCard = { card: 1, estimate: { reading: CARD_TOKENS }, readBeforeEdit: { value: null }, rounds: { value: 4 } }
    const few = Array.from({ length: HISTORY_MINIMUM - 1 }, (_, index) => closed(300 + index, CARD_TOKENS, 300, 4))

    expect(sizeFromHistory(CARD_TOKENS, [...few, old])).toBeNull()
  })

  it('a past card with no estimate is matched by the reading it measured before its first edit', () => {
    const measuredOnly = (card: number): PastCard => ({ ...closed(card, 0, 10, 1), estimate: { reading: null }, readBeforeEdit: { value: CARD_TOKENS } })
    const history = [measuredOnly(401), measuredOnly(402), measuredOnly(403), closed(404, 100, 200, 3)]

    expect(sizeFromHistory(CARD_TOKENS, history)).toEqual({ size: 'XS', cards: [401, 402, 403, 404], minutes: 10, rounds: 1 })
  })
})
