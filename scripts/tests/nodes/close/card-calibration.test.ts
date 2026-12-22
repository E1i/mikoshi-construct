import type { DiffFile, WorkType } from '../../../nodes/close/card-calibration.js'
import { describe, expect, it } from 'vitest'
import { cardCalibration, numstatFiles, readBeforeEditOf, totalMinutes, workTypeOf } from '../../../nodes/close/card-calibration.js'

const LOGIC_DIFF: DiffFile[] = [
  { path: 'src/card/complexity.ts', added: 120, removed: 40 },
  { path: 'tests/card/size-by-work.test.ts', added: 90, removed: 0 },
]

describe('the calibration record of a merged card', () => {
  it('holds the estimate, read_before_edit, diff size, work type and rounds', () => {
    const record = cardCalibration({
      card: 2404,
      size: 'M',
      estimatedReading: 21_000,
      heartbeats: [{ step: 'launch', read_before_edit: null }, { step: 'launch', read_before_edit: 18_000 }, { step: 'answer', read_before_edit: 24_000 }],
      diff: LOGIC_DIFF,
      rounds: 2,
      minutes: 150,
    })

    expect(record).toEqual({
      card: 2404,
      estimate: { size: 'M', reading: 21_000 },
      readBeforeEdit: { value: 24_000, impliedSize: 'S', verdict: 'under' },
      diff: { value: { lines: 250, files: 2 }, impliedSize: 'M', verdict: 'matched' },
      rounds: { value: 2, impliedSize: 'M', verdict: 'matched' },
      time: { value: 150, impliedSize: 'L', verdict: 'over' },
      workType: 'logic',
      workSize: 'M',
      costSize: 'L',
    })
  })

  it('a card closed without its total time sizes its cost by rounds alone and records the time as unknown', () => {
    const record = cardCalibration({ card: 1, size: 'S', estimatedReading: null, heartbeats: [], diff: LOGIC_DIFF, rounds: 2 })

    expect(record.time).toEqual({ value: null, impliedSize: null, verdict: 'unknown' })
    expect(record.costSize).toBe('M')
  })

  it.each([-5, Number.NaN, Number.POSITIVE_INFINITY])('a total time of %s minutes is no measurement: the time is unknown and the cost is sized by rounds', (minutes) => {
    const record = cardCalibration({ card: 1, size: 'S', estimatedReading: null, heartbeats: [], diff: LOGIC_DIFF, rounds: 1, minutes })

    expect(record.time).toEqual({ value: null, impliedSize: null, verdict: 'unknown' })
    expect(record.costSize).toBe('XS')
  })

  it('the total time runs from the first start to the close in minutes, and a card never started has none', () => {
    expect(totalMinutes('2026-11-30T10:00:00.000Z', '2026-11-30T11:30:30.000Z')).toBe(90.5)
    expect(totalMinutes(null, '2026-11-30T11:30:00.000Z')).toBeNull()
    expect(totalMinutes('2026-11-30T12:00:00.000Z', '2026-11-30T11:30:00.000Z')).toBeNull()
  })

  it('a card that read little but changed much is not taught to be small: its work size follows the diff and rounds, not the reading', () => {
    const record = cardCalibration({ card: 1, size: 'S', estimatedReading: 5_000, heartbeats: [{ read_before_edit: 4_000 }], diff: [{ path: 'src/a.ts', added: 500, removed: 200 }], rounds: 3 })

    expect(record.readBeforeEdit.verdict).toBe('under')
    expect(record.diff.verdict).toBe('over')
    expect(record.rounds.verdict).toBe('over')
    expect(record.workSize).toBe('L')
  })

  it('a session that never reported its reading records it as unknown, not as zero', () => {
    const record = cardCalibration({ card: 1, size: 'S', estimatedReading: null, heartbeats: [{ context: 90_000 }], diff: LOGIC_DIFF, rounds: 1 })

    expect(record.readBeforeEdit).toEqual({ value: null, impliedSize: null, verdict: 'unknown' })
  })
})

describe('the work type of a merged card', () => {
  const cases: Record<string, readonly [DiffFile[], WorkType]> = {
    'one registry entry and its test': [[{ path: 'contract/module-files.json', added: 1, removed: 0 }, { path: 'tests/x.test.ts', added: 30, removed: 0 }], 'registry'],
    'a move of one module': [[{ path: 'scripts/core/old.ts', added: 0, removed: 200 }, { path: 'scripts/core/new.ts', added: 205, removed: 0 }], 'move'],
    'one call pattern across many files': [Array.from({ length: 12 }, (_, index) => ({ path: `scripts/nodes/caller-${index}.ts`, added: 2, removed: 2 })), 'migration'],
    'a logic change': [LOGIC_DIFF, 'logic'],
  }

  for (const [name, [diff, expected]] of Object.entries(cases)) {
    it(name, () => {
      expect(workTypeOf(diff)).toBe(expected)
    })
  }
})

describe('the readings the record is built from', () => {
  it('one round on an S card matches: the bound of S equals the bound of XS, so it is not under', () => {
    const record = cardCalibration({ card: 1, size: 'S', estimatedReading: null, heartbeats: [], diff: LOGIC_DIFF, rounds: 1 })

    expect(record.rounds).toEqual({ value: 1, impliedSize: 'XS', verdict: 'matched' })
  })

  it('a declared work type reaches the record over the one the diff suggests', () => {
    const record = cardCalibration({ card: 1, size: 'M', estimatedReading: null, heartbeats: [], diff: LOGIC_DIFF, rounds: 1, workType: 'registry' })

    expect(workTypeOf(LOGIC_DIFF)).toBe('logic')
    expect(record.workType).toBe('registry')
  })

  it('reads git numstat rows, a binary file as no lines', () => {
    expect(numstatFiles('12\t3\tsrc/a.ts\n-\t-\tdocs/logo.png\n\n')).toEqual([
      { path: 'src/a.ts', added: 12, removed: 3 },
      { path: 'docs/logo.png', added: 0, removed: 0 },
    ])
  })

  it('takes the largest read_before_edit any session of the card reported', () => {
    expect(readBeforeEditOf([{ read_before_edit: 3 }, { read_before_edit: 'x' }, { read_before_edit: 9 }])).toBe(9)
    expect(readBeforeEditOf([])).toBeNull()
  })
})
