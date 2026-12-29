import type { ClientAdapter, SessionMeasures } from '../../ports/client/contract.js'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { usageLimitResetOf } from '../../nodes/launch/report-collect.js'
import { codexAdapter } from '../../ports/client/codex/adapter.js'
import { isUnmeasured, NO_TRANSCRIPT } from '../../ports/client/contract.js'
import { claudeClient } from './claude-client.js'

const SESSION = '01a20e60-f504-7c70-b3ea-b83dadef0893'
const ROLLOUT = path.join(import.meta.dirname, 'fixtures', 'codex-token-count.jsonl')
const RESETS_AT = 1794063600
const RESET = '2026-11-07T15:00:00.000Z'
const NAMED = { unmeasured: expect.stringMatching(/\S/) as string }
const ASKED: readonly (keyof SessionMeasures)[] = ['context', 'spend', 'subagents', 'stoppedTasks', 'lastSteps', 'usageLimit', 'ownerMessages']
const VALUES: readonly (keyof SessionMeasures)[] = [...ASKED, 'startedAt', 'firstReply', 'lastReply', 'contextSource', 'startContext', 'readBeforeEdit', 'model', 'spendBasis', 'crawlers', 'skills']

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function scratch(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'one-measure-'))
  roots.push(root)
  return root
}

function measureIn(client: ClientAdapter, home: string): SessionMeasures {
  return client.measure({ session: SESSION, cwd: home, env: { HOME: home }, agents: new Map([['a1', { type: 'explore', at: null }]]) })
}

function transcriptOf(lines: object[]): string {
  const home = scratch()
  const file = path.join(home, '.claude', 'projects', '-repo', `${SESSION}.jsonl`)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, lines.map(line => `${JSON.stringify(line)}\n`).join(''))
  return home
}

function claudeOver(...lines: object[]): SessionMeasures {
  return measureIn(claudeClient, transcriptOf(lines))
}

const ASK = { type: 'user', timestamp: '2026-11-07T10:00:00.000Z', message: { role: 'user', content: 'do the card' } }

function reply(usage: object, ...content: object[]): object {
  return { type: 'assistant', requestId: `r-${JSON.stringify(usage)}`, message: { role: 'assistant', model: 'a-model', usage, content } }
}

const WHOLE_USAGE = { input_tokens: 10, cache_creation_input_tokens: 200, cache_read_input_tokens: 1000 }
const EDIT = { type: 'tool_use', name: 'Edit', input: { file_path: '/tree/a.ts' } }
const STOP = { type: 'tool_use', name: 'TaskStop', input: { task_id: 'a9' } }
const LIMIT_REACHED = { type: 'assistant', apiError: 'usage_limit_reached', quotaLimits: { resetsAt: RESETS_AT }, message: { role: 'assistant', content: [] } }

describe('one measure on the client port', () => {
  it.each([claudeClient, codexAdapter])('$id answers every value of a session it holds nothing of with a named unmeasured, never a zero or an empty list', (client) => {
    const measures = measureIn(client, scratch())
    expect(Object.keys(measures).sort()).toEqual([...VALUES].sort())
    for (const value of VALUES.filter(each => client !== claudeClient || each !== 'spendBasis'))
      expect(measures[value], value).toEqual(NAMED)
    expect(measures.context).toEqual({ unmeasured: NO_TRANSCRIPT })
  })

  it('claude reads every value of a session whose transcript carries it', () => {
    const measures = claudeOver(ASK, reply({ input_tokens: 5, cache_creation_input_tokens: 100, cache_read_input_tokens: 0 }), reply(WHOLE_USAGE, EDIT, STOP))
    expect({ ...measures }).toMatchObject({
      startedAt: ASK.timestamp,
      firstReply: { input: 5, cache_write: 100, cache_read: 0 },
      lastReply: { input: 10, cache_write: 200, cache_read: 1000 },
      context: 1210,
      contextSource: 'the transcript of the session',
      startContext: 105,
      readBeforeEdit: 1105,
      model: 'a-model',
      spend: 15 + 300 * 1.25 + 1000 * 0.1,
      spendBasis: expect.stringContaining('spent = input_tokens') as string,
      subagents: [],
      crawlers: [{ id: 'a1', kind: 'explore', state: 'CRAWLING', ctx: NAMED, spent: NAMED }],
      skills: [],
      stoppedTasks: new Set(['a9']),
      lastSteps: ['Edit /tree/a.ts', 'TaskStop'],
      usageLimit: { kind: 'not-reached' },
      ownerMessages: 1,
    })
  })

  it('claude names what no reply reported: a session with no reply, and a reply that lacks one count', () => {
    const { cache_read_input_tokens: _unreported, ...lacking } = WHOLE_USAGE
    for (const measures of [claudeOver(ASK), claudeOver(ASK, reply(lacking))]) {
      for (const value of ['firstReply', 'lastReply', 'context', 'contextSource', 'startContext', 'readBeforeEdit'] as const)
        expect(measures[value], value).toEqual(NAMED)
    }
    expect(claudeOver(ASK).spend).toEqual(NAMED)
    expect(claudeOver(ASK).model).toEqual(NAMED)
  })

  it('claude names a subagent that answered nothing yet as unmeasured and not as zero', () => {
    const home = transcriptOf([ASK, reply(WHOLE_USAGE)])
    const dir = path.join(home, '.claude', 'projects', '-repo', SESSION, 'subagents')
    mkdirSync(dir, { recursive: true })
    writeFileSync(path.join(dir, 'agent-a1.jsonl'), `${JSON.stringify(ASK)}\n`)
    const { subagents, crawlers } = measureIn(claudeClient, home)
    expect(subagents).toEqual([{ name: 'agent-a1', context: NAMED, spent: NAMED, at: expect.any(String) as string }])
    expect(crawlers).toMatchObject([{ id: 'a1', ctx: NAMED, spent: NAMED }])
  })

  it('the usage limit carries its reset, a limit whose record names no reset says so, and a client that cannot read it is not read as below it', () => {
    expect(usageLimitResetOf(claudeOver(ASK, LIMIT_REACHED).usageLimit)).toBe(RESET)
    expect(usageLimitResetOf(claudeOver(ASK, { ...LIMIT_REACHED, quotaLimits: null }).usageLimit)).toEqual(NAMED)
    expect(usageLimitResetOf(claudeOver(LIMIT_REACHED, ASK).usageLimit)).toBeNull()
    expect(usageLimitResetOf(measureIn(codexAdapter, scratch()).usageLimit)).toEqual(NAMED)
  })

  it('codex reads the context of its rollout and names the rest, the usage limit and the spend among them', () => {
    const home = scratch()
    const day = path.join(home, '.codex', 'sessions', '2026', '11', '24')
    mkdirSync(day, { recursive: true })
    copyFileSync(ROLLOUT, path.join(day, `rollout-2026-11-24T23-26-04-${SESSION}.jsonl`))
    const measures = measureIn(codexAdapter, home)
    expect(VALUES.filter(value => !isUnmeasured(measures[value]))).toEqual(['context', 'contextSource'])
    expect(measures).toMatchObject({ context: 13762, contextSource: 'the rollout of the session', usageLimit: NAMED, spend: NAMED })
  })

  it.each([claudeClient, codexAdapter])('$id says a start overhead and a journal it cannot read are unmeasured', ({ transcripts }) => {
    expect(transcripts.text({ session: SESSION, cwd: '/tree', env: { HOME: scratch() } })).toBeNull()
    expect(transcripts.startOverhead(null)).toEqual(NAMED)
    expect(transcripts.startOverhead(JSON.stringify(ASK))).toEqual(NAMED)
    expect(transcripts.journal('not json', '/tree')).toEqual(NAMED)
  })
})
