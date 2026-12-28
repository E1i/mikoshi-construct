import { describe, expect, it } from 'vitest'
import { ENTRY_RESULT, entryLine, entryOf, startedEntryOf } from '../../core/events/entry-line.js'

const SIGNAL = { CONTRACT: 'c', EXPECT: 'e', ACTION: 'a', RESULT: ENTRY_RESULT }

describe('the entry line', () => {
  it('is one JSON line of event entry with the task, the four fields and the time', () => {
    expect(JSON.parse(entryLine('7', SIGNAL, 't'))).toEqual({ event: 'entry', schema: 2, task: '7', ...SIGNAL, ts: 't' })
    expect(entryLine('7', SIGNAL, 't').endsWith('\n')).toBe(true)
  })

  it('orders its keys event, schema, task, the four fields, then the time', () => {
    expect(Object.keys(JSON.parse(entryLine('7', SIGNAL, 't')) as object)).toEqual(['event', 'schema', 'task', 'CONTRACT', 'EXPECT', 'ACTION', 'RESULT', 'ts'])
  })

  it('is read back for its own task, the last one, past lines that are not entries', () => {
    const journal = [entryLine('7', { ...SIGNAL, CONTRACT: 'old' }, 't'), '{not json', JSON.stringify({ event: 'path', task: '7' }), entryLine('8', SIGNAL, 't'), entryLine('7', SIGNAL, 't')].join('')
    expect(entryOf(journal, '7')).toMatchObject(SIGNAL)
    expect(entryOf(journal, '9')).toBeUndefined()
  })

  it('does not read an entry line missing a field', () => {
    expect(entryOf(JSON.stringify({ event: 'entry', task: '7', CONTRACT: 'c' }), '7')).toBeUndefined()
  })

  it('reads the entry of card.started for its own card only, the latest start winning', () => {
    const starts = [
      { task: '7', entry: { ...SIGNAL, CONTRACT: 'first start of 7' } },
      { task: '8', entry: { ...SIGNAL, CONTRACT: 'start of 8' } },
      { task: '7', entry: { ...SIGNAL, CONTRACT: 'second start of 7' } },
      { task: '9', entry: { CONTRACT: 'not a signal' } },
    ]
    expect(startedEntryOf(starts, '7')).toMatchObject({ CONTRACT: 'second start of 7' })
    expect(startedEntryOf(starts, '8')).toMatchObject({ CONTRACT: 'start of 8' })
    expect(startedEntryOf(starts, '9')).toBeUndefined()
    expect(startedEntryOf(starts, '10')).toBeUndefined()
  })
})
