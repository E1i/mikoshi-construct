import type { CardService } from '../../cli/board-page/session-card.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NO_SESSION_VIEW, sessionCard, UNREAD_WORD, unreadGauges } from '../../cli/board-page/session-card.js'
import { clientHome, measuredSpent } from '../../ports/client/claude/transcript.js'
import { codexAdapter } from '../../ports/client/codex/adapter.js'
import { GAUGE_UNREAD, readGauges, reportedGauges } from '../../ports/client/contract.js'
import { claudeClient } from '../client/claude-client.js'

const MODEL = 'claude-opus-5-5'
const START = Date.parse('2026-12-02T02:00:00.000Z')
const PARTS = { opener: '', hint: '', bars: '', agents: '', over: false, now: new Date(START).toISOString() }
const UNREAD = { model: GAUGE_UNREAD, spent: GAUGE_UNREAD }
const roots: string[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function aDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix))
  roots.push(dir)
  return dir
}

function replyLine(requestId: string, input: number, cacheWrite: number): string {
  return JSON.stringify({ type: 'assistant', requestId, message: { role: 'assistant', model: MODEL, usage: { input_tokens: input, cache_creation_input_tokens: cacheWrite, cache_read_input_tokens: 0 } } })
}

function homeHolding(session: string, lines: string[]): { root: string, transcript: string } {
  vi.stubEnv('HOME', aDir('model-spend-home-'))
  const root = aDir('model-spend-tree-')
  const transcript = path.join(clientHome({}), 'projects', '-repo', `${session}.jsonl`)
  mkdirSync(path.dirname(transcript), { recursive: true })
  writeFileSync(transcript, `${lines.join('\n')}\n`)
  return { root, transcript }
}

function gaugesOf(client: typeof claudeClient | typeof codexAdapter, root: string, session: string): ReturnType<typeof readGauges> {
  return readGauges(() => client.measure({ session, cwd: root, env: process.env }))
}

function serviceOf(gauges: { model: string, spent: number | string }): CardService {
  return { role: 'review', task: '#2654', step: 'review · pulse 1 min ago', gauges: { model: gauges.model, spent: typeof gauges.spent === 'number' ? gauges.spent : null } }
}

describe('the client port reports the model and the spend a heartbeat carries', () => {
  it('the Claude budget reading carries the model and the spend of the session transcript', () => {
    const { root, transcript } = homeHolding('session-1', [replyLine('r1', 1_000, 20_000), replyLine('r2', 500, 0)])
    const gauges = gaugesOf(claudeClient, root, 'session-1')
    expect(gauges).toEqual({ model: MODEL, spent: measuredSpent(root, transcript) })
    expect(gauges.spent).toBeGreaterThan(0)
  })

  it('a session the client holds no transcript for, or one with no reply yet, is unread', () => {
    const { root } = homeHolding('session-quiet', [JSON.stringify({ type: 'user', message: { role: 'user', content: 'go' } })])
    expect(gaugesOf(claudeClient, root, 'session-quiet')).toEqual(UNREAD)
    expect(gaugesOf(claudeClient, root, 'session-gone')).toEqual(UNREAD)
  })

  it('a client that reports no model and no spend is unread, never spent 0', () => {
    const { root } = homeHolding('session-1', [replyLine('r1', 1_000, 20_000)])
    expect(gaugesOf(codexAdapter, root, 'session-1')).toEqual(UNREAD)
  })

  it('a budget reading that throws is unread, and a reported zero or blank is unread', () => {
    expect(readGauges(() => {
      throw new Error('no client home')
    })).toEqual(UNREAD)
    expect(reportedGauges({ model: ' ', spent: 0 })).toEqual(UNREAD)
    expect(reportedGauges({ model: GAUGE_UNREAD, spent: -1 })).toEqual(UNREAD)
    expect(reportedGauges({ model: MODEL, spent: 7 })).toEqual({ model: MODEL, spent: 7 })
  })
})

describe('the board session card shows an unread session as unread', () => {
  it('renders UNREAD for a beat the client did not report, and nothing for one it did', () => {
    const unread = serviceOf(UNREAD)
    expect(unreadGauges(unread.gauges)).toEqual(['model', 'spent'])
    const card = sessionCard(unread, NO_SESSION_VIEW, PARTS)
    expect(card).toContain(`data-unread>${UNREAD_WORD} · MODEL · SPENT</div>`)
    expect(card).not.toContain('round-model')
    const read = sessionCard(serviceOf({ model: MODEL, spent: 4_000 }), NO_SESSION_VIEW, PARTS)
    expect(read).not.toContain(UNREAD_WORD)
    expect(read).toContain('(OPUS 5.5)')
  })

  it('names only the gauge the client did not report', () => {
    expect(unreadGauges(serviceOf({ model: MODEL, spent: GAUGE_UNREAD }).gauges)).toEqual(['spent'])
    expect(unreadGauges(serviceOf({ model: GAUGE_UNREAD, spent: 9 }).gauges)).toEqual(['model'])
    expect(unreadGauges(undefined)).toEqual([])
  })
})
