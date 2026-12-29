import type { SessionGauges } from '../../window/eddies-measure.js'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { appendExitLine, contextOfCounters, exitLineOf, GAUGES_UNREAD, gaugesOf, LOADED_CORE_VARIABLE, NO_TRANSCRIPT, projectRoot, realExitReadings, UNKNOWN, UNREAD } from '../../window/eddies-measure.js'
import { claudeClient } from '../client/claude-client.js'

const SESSION = 'session-972'
const NO_BUS = (): null => null
const LIMITS = { contextLimit: 250000, sessionSpend: 3000000, agentSpend: 2000000, runSpend: 3000000, warnRatio: 0.8 }

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function scratch(limits: unknown = LIMITS): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'miko-measure-'))
  roots.push(dir)
  mkdirSync(path.join(dir, '.claude'), { recursive: true })
  writeFileSync(path.join(dir, '.claude', 'eddies.json'), JSON.stringify(limits))
  return dir
}

function usageLine(timestamp: string, requestId: string, usage: { input: number, cacheWrite?: number, cacheRead?: number }): string {
  return JSON.stringify({ type: 'assistant', timestamp, requestId, message: { role: 'assistant', usage: { input_tokens: usage.input, cache_creation_input_tokens: usage.cacheWrite ?? 0, cache_read_input_tokens: usage.cacheRead ?? 0 } } })
}

function transcript(dir: string, lines: string[]): string {
  const file = path.join(dir, '.claude', 'projects', '-repo', `${SESSION}.jsonl`)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, `${lines.join('\n')}\n`)
  return file
}

describe('realExitReadings reads the session the way Eddies reads it', () => {
  it('takes the context of the last answer, the counters of the first and last, and the spend over parent and subagents', () => {
    const dir = scratch()
    const file = transcript(dir, [
      usageLine('2026-10-15T00:00:00.000Z', 'r1', { input: 100, cacheWrite: 1000, cacheRead: 0 }),
      usageLine('2026-10-15T00:01:00.000Z', 'r2', { input: 10, cacheWrite: 200, cacheRead: 1100 }),
    ])
    const agent = path.join(file.replace(/\.jsonl$/, ''), 'subagents', 'agent-a1.jsonl')
    mkdirSync(path.dirname(agent), { recursive: true })
    writeFileSync(agent, `${usageLine('2026-10-15T00:00:30.000Z', 'a1', { input: 50 })}\n`)
    expect(realExitReadings(claudeClient, { CLAUDE_CODE_SESSION_ID: SESSION }, dir, dir, path.join(dir, 'bus.db'), NO_BUS)).toEqual({
      sessionId: SESSION,
      start: { input: 100, cache_write: 1000, cache_read: 0 },
      end: { input: 10, cache_write: 200, cache_read: 1100 },
      context: 1310,
      contextSource: 'the transcript of the session',
      contextWarn: LIMITS.contextLimit * LIMITS.warnRatio,
      contextWarnSource: '.claude/eddies.json contextLimit × warnRatio',
      budgetWarned: false,
      spent: 100 + 10 + 50 + (1000 + 200) * 1.25 + 1100 * 0.1,
      spendWarn: LIMITS.sessionSpend * LIMITS.warnRatio,
      cards: UNKNOWN,
      busEvents: UNKNOWN,
      coreLoaded: UNKNOWN,
      coreOnMain: UNKNOWN,
    })
  })

  it('in the loop window puts the line at the first measured context plus the working room', () => {
    const dir = scratch({ ...LIMITS, windowContextLine: 100000 })
    transcript(dir, [
      usageLine('2026-10-15T00:00:00.000Z', 'r1', { input: 100, cacheWrite: 59900, cacheRead: 0 }),
      usageLine('2026-10-15T00:01:00.000Z', 'r2', { input: 10, cacheWrite: 200, cacheRead: 149790 }),
    ])
    const readings = () => realExitReadings(claudeClient, { CLAUDE_CODE_SESSION_ID: SESSION, MIKO_WINDOW: '1' }, dir, dir, path.join(dir, 'bus.db'), NO_BUS)
    expect(readings()).toMatchObject({ context: 150000, contextWarn: 160000, contextWarnSource: '.claude/eddies.json start 60000 + windowContextLine' })
    expect(realExitReadings(claudeClient, { CLAUDE_CODE_SESSION_ID: SESSION, MIKO_WINDOW: '1', CONSTRUCT_CARD: '2767' }, dir, dir, path.join(dir, 'bus.db'), NO_BUS)).toMatchObject({ contextWarn: LIMITS.contextLimit * LIMITS.warnRatio })
  })

  it('counts the context of a usage reading as input plus cache write plus cache read, and no reading as none', () => {
    expect(contextOfCounters({ input: 1, cache_write: 20, cache_read: 300 })).toBe(321)
    expect(contextOfCounters(null)).toBeNull()
  })

  it('takes the loaded core from the loop variable and the core on main from the version line under the title of window-core.md', () => {
    const dir = scratch()
    mkdirSync(path.join(dir, 'architecture'))
    writeFileSync(path.join(dir, 'architecture', 'window-core.md'), '# Window core\n\nwindow-core v7\n\nwindow-core v9\n')
    const readings = (variable: string | undefined) => realExitReadings(claudeClient, { [LOADED_CORE_VARIABLE]: variable }, dir, dir, path.join(dir, 'bus.db'), NO_BUS)
    expect(readings('6')).toMatchObject({ coreLoaded: 6, coreOnMain: 7 })
    expect(readings(undefined)).toMatchObject({ coreLoaded: UNKNOWN, coreOnMain: 7 })
    expect(readings('')).toMatchObject({ coreLoaded: UNKNOWN })
    expect(readings('v6')).toMatchObject({ coreLoaded: UNKNOWN })
    writeFileSync(path.join(dir, 'architecture', 'window-core.md'), '# Window core\n')
    expect(readings('6')).toMatchObject({ coreLoaded: 6, coreOnMain: UNKNOWN })
  })

  it('asks the injected reader for the bus activity from the first line of the session on, and reads a reader that throws as unknown', () => {
    const dir = scratch()
    transcript(dir, [usageLine('2026-10-15T00:00:00.000Z', 'r1', { input: 1 }), usageLine('2026-10-15T00:01:00.000Z', 'r2', { input: 2 })])
    const busPath = path.join(dir, 'bus.db')
    const asked: string[][] = []
    const readings = realExitReadings(claudeClient, { CLAUDE_CODE_SESSION_ID: SESSION }, dir, dir, busPath, (bus, startedAt) => {
      asked.push([bus, startedAt])
      return { busEvents: 4, cards: 2 }
    })
    expect(readings).toMatchObject({ busEvents: 4, cards: 2 })
    expect(asked).toEqual([[busPath, '2026-10-15T00:00:00.000Z']])
    const unread = realExitReadings(claudeClient, { CLAUDE_CODE_SESSION_ID: SESSION }, dir, dir, busPath, () => {
      throw new Error('database is locked')
    })
    expect(unread).toMatchObject({ busEvents: UNKNOWN, cards: UNKNOWN })
  })

  it.each([
    { name: 'no session variable', env: {} },
    { name: 'a session id that is not a plain id', env: { CLAUDE_CODE_SESSION_ID: '../x' } },
  ])('with $name reads nothing of the session and keeps the limits', ({ env }) => {
    const dir = scratch()
    expect(realExitReadings(claudeClient, env, dir, dir, path.join(dir, 'bus.db'), NO_BUS)).toEqual({ ...UNREAD, contextWarn: LIMITS.contextLimit * LIMITS.warnRatio, contextWarnSource: '.claude/eddies.json contextLimit × warnRatio', spendWarn: LIMITS.sessionSpend * LIMITS.warnRatio })
  })

  it('in the loop window with no card takes the window line of the config as the context warn, not contextLimit × warnRatio', () => {
    const windowLine = 100000
    const dir = scratch({ ...LIMITS, windowContextLine: windowLine })
    expect(realExitReadings(claudeClient, { MIKO_WINDOW: '1' }, dir, dir, path.join(dir, 'bus.db'), NO_BUS)).toMatchObject({ contextWarn: windowLine, contextWarnSource: '.claude/eddies.json windowContextLine' })
  })

  it.each([
    { name: 'a warn ratio above one', limits: { ...LIMITS, warnRatio: 2 }, read: UNREAD },
    { name: 'a session spend of zero', limits: { ...LIMITS, sessionSpend: 0 }, read: { ...UNREAD, contextWarn: LIMITS.contextLimit * LIMITS.warnRatio, contextWarnSource: '.claude/eddies.json contextLimit × warnRatio' } },
  ])('reads limits it cannot validate as unknown, never as zero: $name', ({ limits, read }) => {
    const dir = scratch(limits)
    expect(realExitReadings(claudeClient, {}, dir, dir, path.join(dir, 'bus.db'), NO_BUS)).toEqual(read)
  })
})

function measuredGauges(env: NodeJS.ProcessEnv, cwd: string, session: string = SESSION): SessionGauges {
  return gaugesOf(claudeClient.measure({ session, cwd, env }))
}

describe('gaugesOf over the measure of the client reads a session from its transcript by the hook functions', () => {
  it('takes the context of the last answer and the spend over parent and subagents, as realExitReadings does', () => {
    const dir = scratch()
    const file = transcript(dir, [
      usageLine('2026-10-15T00:00:00.000Z', 'r1', { input: 100, cacheWrite: 1000, cacheRead: 0 }),
      usageLine('2026-10-15T00:01:00.000Z', 'r2', { input: 10, cacheWrite: 200, cacheRead: 1100 }),
    ])
    const agent = path.join(file.replace(/\.jsonl$/, ''), 'subagents', 'agent-a1.jsonl')
    mkdirSync(path.dirname(agent), { recursive: true })
    writeFileSync(agent, `${usageLine('2026-10-15T00:00:30.000Z', 'a1', { input: 50 })}\n`)
    const gauges = measuredGauges({ HOME: dir }, dir)
    expect(gauges).toEqual({ context: 1310, spent: 100 + 10 + 50 + (1000 + 200) * 1.25 + 1100 * 0.1, subagents: [{ name: 'agent-a1', context: 50, spent: 50, at: expect.any(String) as string }] })
    const exit = realExitReadings(claudeClient, { CLAUDE_CODE_SESSION_ID: SESSION }, dir, dir, path.join(dir, 'bus.db'), NO_BUS)
    expect(gauges).toMatchObject({ context: exit.context, spent: exit.spent })
  })

  it('finds the transcript under the configuration directory the environment names, not under the home', () => {
    const configured = scratch()
    const home = scratch()
    transcript(configured, [usageLine('2026-10-15T00:00:00.000Z', 'r1', { input: 100 })])
    expect(measuredGauges({ HOME: home, CLAUDE_CONFIG_DIR: path.join(configured, '.claude') }, home)).toEqual({ context: 100, spent: 100 })
    expect(measuredGauges({ HOME: home }, home)).toEqual({ reason: NO_TRANSCRIPT })
  })

  it('names a subagent by the agentType of its meta file and carries no list without subagents', () => {
    const dir = scratch()
    const file = transcript(dir, [usageLine('2026-10-15T00:00:00.000Z', 'r1', { input: 100 })])
    expect(measuredGauges({ HOME: dir }, dir)).not.toHaveProperty('subagents')
    const agent = path.join(file.replace(/\.jsonl$/, ''), 'subagents', 'agent-a1.jsonl')
    mkdirSync(path.dirname(agent), { recursive: true })
    writeFileSync(agent, `${usageLine('2026-10-15T00:00:30.000Z', 'a1', { input: 50 })}\n`)
    writeFileSync(agent.replace(/\.jsonl$/, '.meta.json'), JSON.stringify({ agentType: 'implementer' }))
    expect(measuredGauges({ HOME: dir }, dir).subagents?.map(each => each.name)).toEqual(['implementer'])
  })

  it.each([
    { name: 'a session id that is not a plain id', session: '../x', projects: true },
    { name: 'a session with no transcript', session: 'session-absent', projects: true },
    { name: 'a home with no projects directory', session: SESSION, projects: false },
  ])('an empty measure names its reason: with $name it is no-transcript and throws nothing', ({ session, projects }) => {
    const dir = scratch()
    if (projects)
      transcript(dir, [usageLine('2026-10-15T00:00:00.000Z', 'r1', { input: 1 })])
    expect(measuredGauges({ HOME: dir }, dir, session)).toEqual({ reason: NO_TRANSCRIPT })
  })

  it('an empty measure names its reason: a transcript it cannot read is unread, beside the message of the error reading it threw', () => {
    const dir = scratch()
    const file = transcript(dir, [usageLine('2026-10-15T00:00:00.000Z', 'r1', { input: 1 })])
    rmSync(file)
    mkdirSync(file)
    expect(measuredGauges({ HOME: dir }, dir)).toEqual({ reason: GAUGES_UNREAD, error: 'EISDIR: illegal operation on a directory, read' })
  })
})

describe('the session-exit line', () => {
  it('is appended to .construct/eddies.jsonl of the project root, one line per exit', () => {
    const dir = scratch()
    appendExitLine(dir, exitLineOf(UNREAD, 'context', '2026-10-15T00:00:00.000Z'))
    appendExitLine(dir, exitLineOf(UNREAD, 'done', '2026-10-15T00:00:01.000Z'))
    const lines = readFileSync(path.join(dir, '.construct', 'eddies.jsonl'), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line) as { reason: string, spent: unknown })
    expect(lines.map(line => [line.reason, line.spent])).toEqual([['context', UNKNOWN], ['done', UNKNOWN]])
  })

  it.each([
    { env: { CLAUDE_PROJECT_DIR: '/p' }, root: '/p' },
    { env: { CLAUDE_PROJECT_DIR: '' }, root: path.join(import.meta.dirname, '..', '..', '..') },
    { env: {}, root: path.join(import.meta.dirname, '..', '..', '..') },
  ])('takes its project root from CLAUDE_PROJECT_DIR, else the repository of the script ($env)', ({ env, root }) => {
    expect(projectRoot(env)).toBe(root)
  })
})
