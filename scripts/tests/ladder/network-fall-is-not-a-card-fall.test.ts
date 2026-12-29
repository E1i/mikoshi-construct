import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { recordLadderStop, sessionEndingOf } from '../../ladder/ladder-fall.js'
import { claudeClient } from '../client/claude-client.js'

const UNREACHABLE_FETCH = 'git fetch origin main failed: fatal: unable to access \'https://github.com/owner/repo.git/\': Could not resolve host: github.com'

const HUNG_UP_PUSH = 'error: RPC failed; curl 56 Recv failure\nfatal: the remote end hung up unexpectedly'

const PLAIN_RESULT = 'tests stayed red after two rounds'

function completedStream(result: string): string {
  return `${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result, num_turns: 3 })}\n`
}

function sessionFiles(report: string, stderr: string): { reportPath: string, stderrPath: string } {
  const dir = mkdtempSync(path.join(tmpdir(), 'network-fall-'))
  const reportPath = path.join(dir, 'report.jsonl')
  const stderrPath = path.join(dir, 'stderr.log')
  writeFileSync(reportPath, report)
  writeFileSync(stderrPath, stderr)
  return { reportPath, stderrPath }
}

function falls(files: { reportPath: string, stderrPath: string }, status: string): number[] {
  const recorded: number[] = []
  recordLadderStop(claudeClient, { ...files, card: { id: 7 }, sessionId: 's' }, status, card => recorded.push(card))
  return recorded
}

describe('a ladder stop caused by the network is not a card fall', () => {
  it('a stop on an unreachable GitHub records no card fall', () => {
    const inResult = sessionFiles(completedStream(UNREACHABLE_FETCH), '')
    expect(sessionEndingOf(claudeClient, inResult).result).toBe(UNREACHABLE_FETCH)
    expect(falls(inResult, 'stopped')).toEqual([])
    expect(falls(sessionFiles(completedStream(PLAIN_RESULT), HUNG_UP_PUSH), 'stopped')).toEqual([])
    expect(falls(sessionFiles(completedStream(PLAIN_RESULT), ''), 'stopped')).toEqual([7])
  })

  it('a stop with no report text still falls', () => {
    expect(falls(sessionFiles('', ''), 'no ladder run')).toEqual([7])
  })

  it('done and base moved never fall, whatever the report says', () => {
    expect(falls(sessionFiles(completedStream(PLAIN_RESULT), ''), 'done')).toEqual([])
    expect(falls(sessionFiles(completedStream(PLAIN_RESULT), ''), 'base moved')).toEqual([])
  })
})
