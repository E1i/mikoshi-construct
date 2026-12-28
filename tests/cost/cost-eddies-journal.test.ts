import type { CostReport } from '../../src/commands/cost/index.js'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { costJson, costReport, EDDIES_JOURNAL_FILE, EDDIES_STATE_DIR, LEDGER_FILE, printCost, readEddies } from '../../src/commands/cost/index.js'
import { createUi } from '../../src/ui/console.js'
import { resolveTheme } from '../../src/ui/theme.js'
import { isolatedCostRoots } from '../cost-roots.js'

const HOOK_DIR = path.resolve(import.meta.dirname, '../../templates/ai/claude/scripts/construct')
const NO_TOKENS = { input: 0, cacheWrite: 0, cacheRead: 0 }

function spendLine(fields: object = {}): string {
  return JSON.stringify({ v: 1, event: 'budget-warn', level: 'session-spend', spent: 2400000, limit: 3000000, session_id: 'sess-a', agent_id: null, at: '2026-12-29T10:00:00.000Z', ...fields })
}

function consumer(written: { journal?: string[], states?: Record<string, string> }): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'construct-eddies-cost-'))
  mkdirSync(path.join(dir, '.construct/eddies.d/task'), { recursive: true })
  writeFileSync(path.join(dir, '.construct/eddies.d/task/sess-a.json'), JSON.stringify({ size: 1, task: null }))
  if (written.journal != null)
    writeFileSync(path.join(dir, '.construct/eddies.jsonl'), `${written.journal.join('\n')}\n`)
  for (const [name, text] of Object.entries(written.states ?? {}))
    writeFileSync(path.join(dir, '.construct/eddies.d', name), text)
  return dir
}

function state(requests: unknown[], anonymous: object = NO_TOKENS): string {
  return JSON.stringify({ offset: 1, lastRead: 1, requests, anonymous, first: null, last: null })
}

function reportOf(dir: string, env: NodeJS.ProcessEnv = { CLAUDECODE: '1' }): CostReport {
  const projectsDir = mkdtempSync(path.join(tmpdir(), 'construct-eddies-projects-'))
  return costReport(dir, { ...isolatedCostRoots(), projectsDir, env })
}

function textOf(report: CostReport): string {
  const out: string[] = []
  printCost(createUi(resolveTheme({ plain: true }), chunk => out.push(chunk)), report, false)
  return out.join('')
}

describe('construct cost reads what the eddies hook writes', () => {
  it('a consumer with eddies.jsonl and no runs.jsonl shows the window spend', () => {
    const dir = consumer({ journal: [spendLine()], states: { 'a.json': state([['r1', 10, 2000, 30000]]) } })
    expect(existsSync(path.join(dir, LEDGER_FILE))).toBe(false)

    const text = textOf(reportOf(dir))

    expect(text).toContain('1 transcript, 10 input, 2,000 cache-write and 30,000 cache-read tokens')
    expect(text).toContain('counts no output tokens')
    expect(text).toContain('sess-a: spent 2,400,000 of limit 3,000,000 at 2026-12-29T10:00:00.000Z')
  })

  it('a runtime with no usage feed shows the same spend, in text and in json', () => {
    const dir = consumer({ journal: [spendLine()] })
    const report = reportOf(dir, { CURSOR_AGENT: '1' })

    expect(report.status).toBe('unsupported')
    expect(textOf(report)).toContain('sess-a: spent 2,400,000')
    expect(costJson(report, false).eddies).toEqual(readEddies(dir))
    expect(costJson(reportOf(dir), false).eddies).toEqual(readEddies(dir))
  })

  it('a session counts at its latest session-spend line, never as a sum, and a context line is not spend', () => {
    const dir = consumer({ journal: [
      spendLine({ spent: 100 }),
      spendLine({ spent: 50, session_id: 'sess-b' }),
      spendLine({ spent: 300, event: 'budget-stop', at: 'later' }),
      spendLine({ spent: 999, level: 'session-context' }),
      spendLine({ spent: 999, level: 'agent' }),
      JSON.stringify({ v: 1, event: 'unread', reason: 'config-missing', session_id: 'sess-c' }),
    ] })

    expect(readEddies(dir)).toEqual({
      status: 'recorded',
      measured: null,
      unreadStates: 0,
      sessions: [{ session: 'sess-a', spent: 300, limit: 3000000, at: 'later' }, { session: 'sess-b', spent: 50, limit: 3000000, at: '2026-12-29T10:00:00.000Z' }],
      malformed: [],
    })
  })

  it('the total adds every request and the anonymous tokens of every transcript state', () => {
    const dir = consumer({ states: {
      'a.json': state([['r1', 1, 10, 100], ['r2', 2, 20, 200]], { input: 4, cacheWrite: 40, cacheRead: 400 }),
      'b.json': state([['r1', 8, 80, 800]]),
      'c.json.1.tmp': state([['r1', 5, 5, 5]]),
    } })

    expect(readEddies(dir)).toMatchObject({ measured: { transcripts: 2, tokens: { input: 15, cacheWrite: 150, cacheRead: 1500 } }, unreadStates: 0, sessions: [] })
    expect(textOf(reportOf(dir))).toContain(`none in ${EDDIES_JOURNAL_FILE}`)
  })

  it.each([
    ['cut text', '{"requests":'],
    ['no requests', JSON.stringify({ anonymous: NO_TOKENS })],
    ['no anonymous tokens', JSON.stringify({ requests: [] })],
    ['anonymous tokens that are no numbers', state([], { input: 'x', cacheWrite: 0, cacheRead: 0 })],
    ['a request that is no list', state(['r1'])],
    ['a request with a count that is no number', state([['r1', 1, null, 1]])],
  ])('a state with %s is counted as unread and never as zero', (_name, text) => {
    const dir = consumer({ states: { 'a.json': text } })

    expect(readEddies(dir)).toMatchObject({ status: 'recorded', measured: null, unreadStates: 1 })
    expect(textOf(reportOf(dir))).toContain(`1 transcript state in ${EDDIES_STATE_DIR} could not be read`)
    expect(textOf(reportOf(dir))).toContain('no transcript total')
  })

  it.each([
    ['not json', 'not a JSON object'],
    [spendLine({ v: 2 }), 'version 2 is not 1'],
    [spendLine({ session_id: null }), 'no session'],
    [spendLine({ spent: 'many' }), 'spent or limit is not a number'],
    [spendLine({ limit: null }), 'spent or limit is not a number'],
    [spendLine({ at: undefined }), 'no time'],
  ])('the line %s is reported with its number and reason', (line, reason) => {
    const dir = consumer({ journal: [spendLine(), line] })

    expect(readEddies(dir)).toMatchObject({ sessions: [{ session: 'sess-a' }], malformed: [{ line: 2, reason }] })
    expect(textOf(reportOf(dir))).toContain(`line 2: ${reason}`)
  })

  it('a repository the hook never measured reads as not recorded, never as zero', () => {
    const report = reportOf(consumer({}))

    expect(report.eddies).toEqual({ status: 'not recorded' })
    expect(textOf(report)).toContain('Spend measured by the eddies hook: not recorded')
  })

  it('cost reads the journal and the state the hook itself writes', async () => {
    const hook = await import(path.join(HOOK_DIR, 'eddies.mjs')) as { EDDIES_JOURNAL_FILE: string }
    const measure = await import(path.join(HOOK_DIR, 'eddies-measure.mjs')) as { readTranscript: (root: string, transcript: string) => { tokens: object } }
    const dir = consumer({})
    const transcript = path.join(dir, 'transcript.jsonl')
    writeFileSync(transcript, ['r1', 'r2', undefined].map(requestId => `${JSON.stringify({ requestId, message: { role: 'assistant', usage: { input_tokens: 1, cache_creation_input_tokens: 2, cache_read_input_tokens: 3, output_tokens: 4 } } })}\n`).join(''))

    const { tokens } = measure.readTranscript(dir, transcript)

    expect(hook.EDDIES_JOURNAL_FILE).toBe(EDDIES_JOURNAL_FILE)
    expect(tokens).toEqual({ input: 3, cacheWrite: 6, cacheRead: 9 })
    expect(readEddies(dir)).toMatchObject({ measured: { transcripts: 1, tokens } })
  })
})
