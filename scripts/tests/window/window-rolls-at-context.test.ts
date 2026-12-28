import type { StopReadings } from '../../core/session/eddies.js'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CONTEXT_LIMIT_KEY, contextLimitsOf, stopReasonOf, UNKNOWN, WINDOW_CONTEXT_LINE, windowLineOf, windowStartKeyOf } from '../../core/session/eddies.js'

const REPO = path.resolve(import.meta.dirname, '../../..')
const REPO_CONFIG_FILE = path.join(REPO, '.claude/eddies.json')
const TEMPLATE_CONFIG_FILE = path.join(REPO, 'templates/ai/claude/_claude/eddies.json')
const HOOK = path.join(REPO, '.claude/hooks/eddies.mjs')
const SESSION = 'sess-window-line'
const LIMITS = { contextLimit: 250000, cardContextLine: 150000, sessionSpend: 3000000, agentSpend: 2000000, runSpend: 3000000, warnRatio: 0.8 }
const WINDOW_LINE = 100000
const CONTEXT_WARN_OF_THE_LIMIT = LIMITS.contextLimit * LIMITS.warnRatio
const SPEND_BELOW_WARN = 1000000
const SPEND_WARN = LIMITS.sessionSpend * LIMITS.warnRatio
const LOOP_WINDOW = true
const NOT_LOOP_WINDOW = false
const LOOP_ENV = { MIKO_WINDOW: '1' }
const TAB_ENV = { MIKO_WINDOW: 'tab' }
const TAB_COMPACT_WINDOW = 200000
const TAB_WARN = TAB_COMPACT_WINDOW * LIMITS.warnRatio
const TAB_WINDOW_ENV = { MIKO_WINDOW: 'tab', CLAUDE_CODE_ENTRYPOINT: 'cli', CLAUDE_CODE_AUTO_COMPACT_WINDOW: String(TAB_COMPACT_WINDOW) }
const NO_CARD_LINE = null
const CARD_LINE = { line: LIMITS.cardContextLine, key: 'cardContextLine' }
const scratches: string[] = []

afterEach(() => {
  for (const dir of scratches.splice(0))
    rmSync(dir, { recursive: true, force: true })
})

function repoConfig(): Record<string, unknown> {
  return JSON.parse(readFileSync(REPO_CONFIG_FILE, 'utf8')) as Record<string, unknown>
}

function readingsAt(context: number, contextWarn: StopReadings['contextWarn']): StopReadings {
  return { context, contextWarn, budgetWarned: UNKNOWN, spent: SPEND_BELOW_WARN, spendWarn: SPEND_WARN, coreLoaded: UNKNOWN, coreOnMain: UNKNOWN }
}

function responseLine(requestId: string, context: number): string {
  const usage = { input_tokens: context, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 16 }
  return `${JSON.stringify({ type: 'assistant', requestId, message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'x' }], usage } })}\n`
}

function windowAtContext(config: string, context: number, started: number | null = null): { root: string, transcript: string } {
  const base = mkdtempSync(path.join(tmpdir(), 'construct-window-line-'))
  scratches.push(base)
  const root = path.join(base, 'repo')
  mkdirSync(path.join(root, '.claude/'), { recursive: true })
  writeFileSync(path.join(root, '.claude/eddies.json'), config)
  const transcript = path.join(base, 'projects', `${SESSION}.jsonl`)
  mkdirSync(path.dirname(transcript), { recursive: true })
  const startLine = started === null ? '' : responseLine('req_0', started)
  writeFileSync(transcript, `${JSON.stringify({ type: 'user', message: { role: 'user', content: 'go' } })}\n${startLine}${responseLine('req_1', context)}`)
  return { root, transcript }
}

function promptHook(s: { root: string, transcript: string }, env: NodeJS.ProcessEnv): { status: number | null, stdout: string } {
  const result = spawnSync('node', [HOOK, 'prompt'], {
    input: JSON.stringify({ session_id: SESSION, transcript_path: s.transcript, cwd: s.root, hook_event_name: 'UserPromptSubmit', prompt: 'p' }),
    env: { ...process.env, CONSTRUCT_CARD: undefined, CONSTRUCT_HANDOFF: undefined, CONSTRUCT_CARD_SIZE: undefined, CLAUDE_CODE_AUTO_COMPACT_WINDOW: undefined, MIKO_LOOP_PID: undefined, MIKO_EXIT_REQUEST: undefined, CONSTRUCT_BUS_RAISED: undefined, MIKO_WINDOW: '1', CLAUDE_PROJECT_DIR: s.root, CONSTRUCT_HANDOFF_DIR: path.join(s.root, '..', 'handoff'), ...env },
    encoding: 'utf8',
  })
  return { status: result.status, stdout: result.stdout }
}

function journalOf(root: string): Array<Record<string, unknown>> {
  const file = path.join(root, '.construct', 'eddies.jsonl')
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(line => line !== '').map(line => JSON.parse(line) as Record<string, unknown>) : []
}

describe('the window rolls at its context line, not at the spend warn', () => {
  it('the window roll check reports exit due at a context of 100k tokens with spend below the Eddies warning', () => {
    const limits = contextLimitsOf(repoConfig(), NO_CARD_LINE, LOOP_ENV)
    expect(limits).toMatchObject({ contextWarn: WINDOW_LINE, contextWarnKey: WINDOW_CONTEXT_LINE })
    expect(stopReasonOf(null, readingsAt(WINDOW_LINE, limits.contextWarn))).toBe('context')
  })

  it('the repository and the template it ships both carry the window line of 100k', () => {
    expect(repoConfig()[WINDOW_CONTEXT_LINE]).toBe(WINDOW_LINE)
    expect(JSON.parse(readFileSync(TEMPLATE_CONFIG_FILE, 'utf8'))[WINDOW_CONTEXT_LINE]).toBe(WINDOW_LINE)
  })

  it('below the window line with spend below the warn the window is not at a stop', () => {
    const limits = contextLimitsOf(repoConfig(), NO_CARD_LINE, LOOP_ENV)
    expect(stopReasonOf(null, readingsAt(WINDOW_LINE - 1, limits.contextWarn))).toBeNull()
  })

  it('a card session keeps its card line, and no session outside the loop window reads the window line', () => {
    expect(contextLimitsOf(repoConfig(), CARD_LINE, LOOP_ENV)).toMatchObject({ contextWarn: CARD_LINE.line, contextWarnKey: CARD_LINE.key })
    expect(windowLineOf({ ...LIMITS, windowContextLine: WINDOW_LINE }, NOT_LOOP_WINDOW)).toBeNull()
  })

  it('without a window line the window falls back to contextLimit × warnRatio', () => {
    expect(windowLineOf(LIMITS, LOOP_WINDOW)).toBeNull()
    expect(contextLimitsOf(LIMITS, NO_CARD_LINE, LOOP_ENV)).toMatchObject({ contextWarn: CONTEXT_WARN_OF_THE_LIMIT, contextWarnKey: CONTEXT_LIMIT_KEY })
  })

  it('a window line that is not a positive number is not read as a line', () => {
    expect(windowLineOf({ ...LIMITS, windowContextLine: 0 }, LOOP_WINDOW)).toBeNull()
  })

  it('the Eddies hook warns the window at 100k context past its start under the repository config with one budget-warn line, the line miko:exit reads as a context stop', () => {
    const started = 20000
    const line = started + WINDOW_LINE
    const s = windowAtContext(readFileSync(REPO_CONFIG_FILE, 'utf8'), line, started)
    const result = promptHook(s, {})

    expect(result.status).toBe(0)
    expect(result.stdout).toContain(`warn threshold ${line} (limit ${line}, ${windowStartKeyOf(started)} in .claude/eddies.json)`)
    expect(result.stdout).toContain('pnpm miko:exit')
    expect(journalOf(s.root)).toEqual([expect.objectContaining({ event: 'budget-warn', level: 'session-context', session_id: SESSION, spent: line, limit: line })])
  })

  it('the Eddies hook stays quiet in the window just below 100k past its start', () => {
    const s = windowAtContext(readFileSync(REPO_CONFIG_FILE, 'utf8'), 20000 + WINDOW_LINE - 1, 20000)
    expect(promptHook(s, {})).toMatchObject({ status: 0, stdout: '' })
    expect(journalOf(s.root)).toEqual([])
  })

  it('the Eddies hook reads a state file saved before it kept the start again from the start of the transcript', () => {
    const started = 20000
    const context = started + WINDOW_LINE - 10000
    const s = windowAtContext(readFileSync(REPO_CONFIG_FILE, 'utf8'), context, started)
    const tokensAt = (input: number) => ({ input, cacheWrite: 0, cacheRead: 0 })
    const stateFile = path.join(s.root, '.construct', 'eddies.d', `${createHash('sha256').update(s.transcript).digest('hex').slice(0, 32)}.json`)
    mkdirSync(path.dirname(stateFile), { recursive: true })
    writeFileSync(stateFile, JSON.stringify({ offset: statSync(s.transcript).size, lastRead: 0, requests: [['req_0', started, 0, 0], ['req_1', context, 0, 0]], anonymous: tokensAt(0), last: tokensAt(context) }))

    expect(promptHook(s, {})).toMatchObject({ status: 0, stdout: '' })
    expect(journalOf(s.root)).toEqual([])
  })

  it('the Eddies hook does not apply the window line to a card session', () => {
    const s = windowAtContext(readFileSync(REPO_CONFIG_FILE, 'utf8'), WINDOW_LINE)
    expect(promptHook(s, { CONSTRUCT_CARD: '2739', CONSTRUCT_CARD_SIZE: 'S' })).toMatchObject({ status: 0, stdout: '' })
    expect(journalOf(s.root)).toEqual([])
  })

  it('the Eddies hook refuses a window line that is not a positive number as an unreadable config', () => {
    const s = windowAtContext(`${JSON.stringify({ ...LIMITS, windowContextLine: 0 })}\n`, WINDOW_LINE)
    promptHook(s, {})
    expect(journalOf(s.root)).toEqual([expect.objectContaining({ reason: `config-${WINDOW_CONTEXT_LINE}-invalid` })])
  })

  it('the Eddies hook leaves a tab window under the repository config to its compaction point, quiet above the window line', () => {
    const s = windowAtContext(readFileSync(REPO_CONFIG_FILE, 'utf8'), WINDOW_LINE + 20000)
    expect(promptHook(s, TAB_WINDOW_ENV)).toMatchObject({ status: 0, stdout: '' })
    expect(journalOf(s.root)).toEqual([])
  })

  it('the Eddies hook warns a tab window under the repository config at its compaction point and tells it to carry on, not to exit', () => {
    const s = windowAtContext(readFileSync(REPO_CONFIG_FILE, 'utf8'), TAB_WARN)
    const result = promptHook(s, TAB_WINDOW_ENV)
    expect(result.stdout).toContain(`warn threshold ${TAB_WARN} (limit ${TAB_COMPACT_WINDOW}`)
    expect(result.stdout).toContain('no pnpm miko:exit')
  })

  it('a window does not roll before 100k past its start', () => {
    const started = 60000
    const limits = contextLimitsOf(repoConfig(), NO_CARD_LINE, LOOP_ENV, started)
    expect(limits).toMatchObject({ contextWarn: started + WINDOW_LINE, contextWarnKey: windowStartKeyOf(started) })
    expect(stopReasonOf(null, readingsAt(150000, limits.contextWarn))).toBeNull()
    expect(stopReasonOf(null, readingsAt(160000, limits.contextWarn))).toBe('context')
    expect(contextLimitsOf(repoConfig(), CARD_LINE, LOOP_ENV, started)).toMatchObject({ contextWarn: CARD_LINE.line, contextWarnKey: CARD_LINE.key })
    expect(contextLimitsOf(repoConfig(), NO_CARD_LINE, TAB_ENV, started)).toMatchObject({ contextWarn: CONTEXT_WARN_OF_THE_LIMIT, contextWarnKey: CONTEXT_LIMIT_KEY })
  })

  it('a window with no start reading keeps the line at the working room alone', () => {
    expect(windowLineOf(repoConfig(), LOOP_WINDOW, null)).toEqual({ line: WINDOW_LINE, key: WINDOW_CONTEXT_LINE })
    expect(windowLineOf(repoConfig(), LOOP_WINDOW, 0)).toEqual({ line: WINDOW_LINE, key: windowStartKeyOf(0) })
  })

  it('miko:exit reads the window line as the context warn in the loop window and not in a tab window', () => {
    const exitLimits = (env: NodeJS.ProcessEnv) => contextLimitsOf(repoConfig(), NO_CARD_LINE, env)
    expect(exitLimits(LOOP_ENV)).toMatchObject({ contextWarn: WINDOW_LINE, contextWarnKey: WINDOW_CONTEXT_LINE })
    expect(exitLimits({ MIKO_LOOP_PID: '4242' })).toMatchObject({ contextWarn: WINDOW_LINE })
    expect(exitLimits(TAB_ENV)).toMatchObject({ contextWarn: CONTEXT_WARN_OF_THE_LIMIT, contextWarnKey: CONTEXT_LIMIT_KEY })
    expect(exitLimits({})).toMatchObject({ contextWarn: CONTEXT_WARN_OF_THE_LIMIT, contextWarnKey: CONTEXT_LIMIT_KEY })
    expect(exitLimits({ ...LOOP_ENV, CONSTRUCT_CARD: '2739' })).toMatchObject({ contextWarn: CONTEXT_WARN_OF_THE_LIMIT })
  })
})
