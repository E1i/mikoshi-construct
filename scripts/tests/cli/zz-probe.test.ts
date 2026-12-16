import type { CardStage } from '../../../src/commands/board/live-view.js'
import { describe, expect, it } from 'vitest'
import { laneMark } from '../../../src/commands/board/live-view.js'

const MARKS: [CardStage, ReturnType<typeof laneMark>][] = [
  ['planned', 'waits'],
  ['queue', 'waits'],
  ['in work', 'runs'],
  ['review', 'runs'],
  ['answer/changes', 'runs'],
  ['ready', 'runs'],
  ['stopped', 'stopped'],
]

describe('the mark of a card in the QUEUE tree', () => {
  it.each(MARKS)('a card at %s is marked %s', (stage, mark) => {
    expect(laneMark({ stage })).toBe(mark)
  })
})
