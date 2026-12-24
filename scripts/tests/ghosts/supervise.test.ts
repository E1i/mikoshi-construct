import type { EndedTask } from '../../ladder/supervise.js'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cardFellEvent, endLadderSession, fallEvent, resultPathOf, sessionParams, supervisorSpawnOptions } from '../../ladder/supervise.js'
import { roleStampOf } from '../../policy/role-contract.js'
import { heartbeatOf, ROLE_STAMP_VARIABLE } from '../../supervisor/heartbeat.js'
import { claudeClient } from '../client/claude-client.js'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('supervisorSpawnOptions', () => {
  it('w2: starts the supervisor in a process group of its own, with no stdin from the window', () => {
    const options = supervisorSpawnOptions(7)
    expect(options.detached).toBe(true)
    expect(options.stdio).toEqual(['ignore', 7, 7])
  })
})

describe('resultPathOf', () => {
  it('puts the result beside the payload', () => {
    expect(resultPathOf('/out/ghost-launch-x.json')).toBe('/out/ghost-launch-x.result.json')
  })
})

describe('sessionParams', () => {
  it('a Ghost session sees its card in CONSTRUCT_CARD', () => {
    const params = sessionParams(claudeClient, { worktree: '/w', sessionId: 's', approvedText: 'p', reportPath: '/r', stderrPath: '/e', card: { id: 641 } } as never)
    expect(params.env?.CONSTRUCT_CARD).toBe('641')
  })

  it('a Ghost session beats under its own role, not under the role of the ladder that launched it', () => {
    vi.stubEnv(ROLE_STAMP_VARIABLE, JSON.stringify(roleStampOf('ladder')))
    const params = sessionParams(claudeClient, { worktree: '/w', sessionId: 's', approvedText: 'p', reportPath: '/r', stderrPath: '/e', card: { id: 641 } } as never)
    expect(heartbeatOf(params.env!, 's')?.stamp).toEqual(roleStampOf('ghost'))
  })
})

describe('cardFellEvent', () => {
  it('carries the journal fall line\'s card, kind and ts, written by the ladder of its session', () => {
    const ts = '2026-10-12T17:00:00.000Z'
    expect(fallEvent(890, 'ladder-not-done', ts)).toEqual({ event: 'fall', card: 890, kind: 'ladder-not-done', ts })
    expect(cardFellEvent(890, 'ladder-not-done', ts, 's1')).toMatchObject({ ts, type: 'card.fell', actor: 'worker:ladder:s1', cardId: 890, payload: { kind: 'ladder-not-done' }, legacy: false })
  })
})

describe('endLadderSession', () => {
  const CARD = 2858

  async function fallsAfter(closingResult: string): Promise<{ falls: Array<{ card: number, kind: string, session: string }>, closed: string[] }> {
    const dir = mkdtempSync(path.join(tmpdir(), 'end-ladder-session-'))
    const reportPath = path.join(dir, 'report.jsonl')
    writeFileSync(reportPath, `${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: closingResult, num_turns: 3 })}\n`)
    const task: EndedTask = {
      id: 't1',
      worktree: dir,
      sessionId: 'ladder-s',
      reportPath,
      stderrPath: path.join(dir, 'stderr.log'),
      card: { id: CARD } as EndedTask['card'],
      sketch: { kind: 'none', reason: 'no sketch' },
      agreedSha256: '',
      approvedSha256: '',
      approvedSketch: 'none',
      rangeDiff: null,
      expected: null,
    }
    const falls: Array<{ card: number, kind: string, session: string }> = []
    const closed: string[] = []
    await endLadderSession(claudeClient, { repo: dir, baseSha: 'base' }, task, {
      code: 1,
      installCode: 0,
      matrixRow: null,
      runs: { kind: 'file', runsPath: path.join(dir, 'missing-runs.jsonl') },
      runsMark: { event: 0, line: 0 },
    }, {
      close: async (outcome) => {
        closed.push(outcome)
      },
      recordFall: (card, kind, session) => falls.push({ card, kind, session }),
    })
    return { falls, closed }
  }

  it('a ladder that stopped with a plain closing result records one fall of its card', async () => {
    const { falls, closed } = await fallsAfter('tests stayed red after two rounds')
    expect(falls).toEqual([{ card: CARD, kind: 'ladder-not-done', session: 'ladder-s' }])
    expect(closed).toHaveLength(1)
  })

  it('a ladder that stopped on a host fault named in its closing result records no fall', async () => {
    const { falls } = await fallsAfter('git push failed: Could not resolve host: github.com')
    expect(falls).toEqual([])
  })
})
