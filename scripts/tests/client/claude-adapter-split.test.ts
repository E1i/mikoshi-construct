import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseSessionJournal } from '../../ports/client/claude/session-journal.js'
import { lastSteps, ownerMessagesOf, reportedContext, startContextOf, transcriptContext, transcriptCounters, transcriptModel } from '../../ports/client/claude/transcript.js'

const FOLDER = path.join(import.meta.dirname, '../../ports/client/claude')
const LINE_LIMIT = 700
const PARTS = ['adapter.ts', 'session-journal.ts', 'transcript.ts']
const TREE = '/tree'
const START = '2026-12-24T10:00:00.000Z'
const END = '2026-12-24T10:00:05.000Z'

function sourceOf(part: string): string {
  return readFileSync(path.join(FOLDER, part), 'utf8')
}

function journal(...entries: object[]): string {
  return entries.map(entry => JSON.stringify(entry)).join('\n')
}

function use(id: string, name: string, input: object, usage?: object): object {
  return { type: 'assistant', timestamp: START, message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id, name, input }], usage } }
}

function result(id: string, failed = false): object {
  return { type: 'user', timestamp: END, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, is_error: failed }] } }
}

describe('the Claude adapter split by duty', () => {
  it('the Claude adapter and the parts split from it have at most 700 lines each', () => {
    expect(readdirSync(FOLDER).filter(name => name.endsWith('.ts')).sort()).toEqual(PARTS)
    for (const part of PARTS)
      expect(sourceOf(part).trimEnd().split('\n').length, part).toBeLessThanOrEqual(LINE_LIMIT)
  })

  it('the journal of a session is parsed without the adapter', () => {
    for (const part of ['session-journal.ts', 'transcript.ts'])
      expect(sourceOf(part), part).not.toContain('/adapter.js')
    const parsed = parseSessionJournal(journal(
      use('w', 'Write', { file_path: '/tree/a.ts', content: 'one' }),
      result('w'),
      use('e', 'Edit', { file_path: '/tree/a.ts', old_string: 'one', new_string: 'two' }),
      result('e'),
      use('failed', 'Write', { file_path: '/tree/b.ts', content: 'lost' }),
      result('failed', true),
      use('b', 'Bash', { command: 'pnpm lint' }),
      result('b'),
      use('bg', 'Bash', { command: 'pnpm dev', run_in_background: true }),
      result('bg'),
    ), TREE)
    const at = Date.parse(END)
    expect(parsed.end).toBe(at)
    expect([...parsed.changes]).toEqual([['a.ts', [
      { kind: 'write', content: 'one', at },
      { kind: 'edit', oldString: 'one', newString: 'two', replaceAll: false, at },
    ]]])
    expect(parsed.commandRuns).toEqual([{ startedAt: Date.parse(START), endedAt: at }])
  })

  it('a journal with no timestamped entry is refused', () => {
    expect(() => parseSessionJournal('{"type":"system"}', TREE)).toThrow('the session journal holds no timestamped entry')
  })

  it('a transcript is counted without the adapter', () => {
    const text = journal(
      { type: 'user', timestamp: START, message: { role: 'user', content: 'do the card' } },
      use('r', 'Read', { file_path: '/tree/a.ts' }, { input_tokens: 1, cache_creation_input_tokens: 20, cache_read_input_tokens: 300 }),
      use('b', 'Bash', { command: 'pnpm lint' }, { input_tokens: 2, cache_creation_input_tokens: 30, cache_read_input_tokens: 400 }),
    )
    expect(transcriptCounters(text)).toEqual({ start: { input: 1, cache_write: 20, cache_read: 300 }, end: { input: 2, cache_write: 30, cache_read: 400 }, startedAt: START })
    expect(transcriptContext(text)).toBe(432)
    expect(reportedContext(text)).toBe(432)
    expect(transcriptModel(text)).toBe('claude-opus-5-5')
    expect(ownerMessagesOf(text)).toBe(1)
    expect(startContextOf(text, 'pnpm lint')).toEqual({ firstTurn: 321, atMarker: 432 })
    expect(lastSteps(text)).toEqual(['Read /tree/a.ts', 'Bash pnpm lint'])
  })
})
