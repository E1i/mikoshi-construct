import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { recordLadderStop, sessionEndingOf } from '../../ladder/ladder-fall.js'
import { streamReading } from '../../ports/session.js'
import { claudeClient } from '../client/claude-client.js'

interface Fall {
  card: number
  kind: 'ladder-not-done'
  session: string
}

const CARD = 4242
const SESSION = 'ladder-session'

function streamOf(entries: object[]): string {
  return `${entries.map(entry => JSON.stringify(entry)).join('\n')}\n`
}

const TOOL_OUTPUT_NAMING_HOST_FAULTS = {
  type: 'user',
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'grep found EAGAIN, EMFILE, connection refused and HTTP 503 in scripts/ports/host-fault.ts' }] },
}

const PLAIN_COMPLETION = { type: 'result', subtype: 'success', is_error: false, result: 'tests stayed red after two rounds', num_turns: 4 }

const COMPLETED_RESULT_NAMING_A_HOST_FAULT = { type: 'result', subtype: 'success', is_error: false, result: 'git push failed: Could not resolve host: github.com', num_turns: 6 }

const NETWORK_FAILED_RESULT = { type: 'result', subtype: 'success', is_error: true, result: 'API Error: Connection refused while reaching the model', num_turns: 2 }

function sessionFiles(report: string | null, stderr: string | null): { reportPath: string, stderrPath: string } {
  const dir = mkdtempSync(path.join(tmpdir(), 'fall-reads-the-result-'))
  const reportPath = path.join(dir, 'report.jsonl')
  const stderrPath = path.join(dir, 'stderr.log')
  if (report === null)
    mkdirSync(reportPath)
  else
    writeFileSync(reportPath, report)
  if (stderr !== null)
    writeFileSync(stderrPath, stderr)
  return { reportPath, stderrPath }
}

function judge(files: { reportPath: string, stderrPath: string }, status = 'stopped'): { fell: boolean, falls: Fall[] } {
  const falls: Fall[] = []
  const fell = recordLadderStop(claudeClient, { ...files, card: { id: CARD }, sessionId: SESSION }, status, (card, kind, session) => falls.push({ card, kind, session }))
  return { fell, falls }
}

const RECORDED_FALL: Fall[] = [{ card: CARD, kind: 'ladder-not-done', session: SESSION }]

describe('the ladder fall reads the final result and stderr, never the whole stream', () => {
  it('a host fault named only inside a tool output of the session does not suppress the card fall', () => {
    const files = sessionFiles(streamOf([TOOL_OUTPUT_NAMING_HOST_FAULTS, PLAIN_COMPLETION]), '')
    expect(sessionEndingOf(claudeClient, files)).toEqual({ result: PLAIN_COMPLETION.result, stderr: '' })
    expect(judge(files)).toEqual({ fell: true, falls: RECORDED_FALL })
  })

  it('a completed result naming a host fault skips recordFall', () => {
    const files = sessionFiles(streamOf([TOOL_OUTPUT_NAMING_HOST_FAULTS, COMPLETED_RESULT_NAMING_A_HOST_FAULT]), '')
    expect(sessionEndingOf(claudeClient, files).result).toBe(COMPLETED_RESULT_NAMING_A_HOST_FAULT.result)
    expect(judge(files)).toEqual({ fell: false, falls: [] })
  })

  it('a host fault in the final result skips recordFall', () => {
    const files = sessionFiles(streamOf([TOOL_OUTPUT_NAMING_HOST_FAULTS, NETWORK_FAILED_RESULT]), '')
    expect(sessionEndingOf(claudeClient, files).result).toBe(NETWORK_FAILED_RESULT.result)
    expect(judge(files)).toEqual({ fell: false, falls: [] })
  })

  it('a host fault in the session stderr skips recordFall', () => {
    const files = sessionFiles(streamOf([PLAIN_COMPLETION]), 'fatal: unable to access \'https://github.com/o/r.git/\': Could not resolve host: github.com\n')
    expect(judge(files)).toEqual({ fell: false, falls: [] })
  })

  it('an unreadable report records the fall', () => {
    const files = sessionFiles(null, null)
    expect(sessionEndingOf(claudeClient, files)).toEqual({ result: '', stderr: '' })
    expect(judge(files)).toEqual({ fell: true, falls: RECORDED_FALL })
  })

  it('a ladder that finished records no fall, whatever the session said', () => {
    const files = sessionFiles(streamOf([PLAIN_COMPLETION]), '')
    expect(judge(files, 'done')).toEqual({ fell: false, falls: [] })
  })

  it('the last of several results decides, not the first', () => {
    const faultThenPlain = sessionFiles(streamOf([NETWORK_FAILED_RESULT, TOOL_OUTPUT_NAMING_HOST_FAULTS, PLAIN_COMPLETION]), '')
    expect(sessionEndingOf(claudeClient, faultThenPlain).result).toBe(PLAIN_COMPLETION.result)
    expect(judge(faultThenPlain)).toEqual({ fell: true, falls: RECORDED_FALL })
    const plainThenFault = sessionFiles(streamOf([PLAIN_COMPLETION, COMPLETED_RESULT_NAMING_A_HOST_FAULT]), '')
    expect(judge(plainThenFault)).toEqual({ fell: false, falls: [] })
  })
})

describe('the reading of the client hands the ladder the final result text', () => {
  const resultTextIn = (reportPath: string): string | null => streamReading(claudeClient, reportPath).resultText

  it('reads the text of the last result line, whatever is_error says', () => {
    expect(resultTextIn(sessionFiles(streamOf([TOOL_OUTPUT_NAMING_HOST_FAULTS, PLAIN_COMPLETION]), '').reportPath)).toBe(PLAIN_COMPLETION.result)
    expect(resultTextIn(sessionFiles(streamOf([NETWORK_FAILED_RESULT]), '').reportPath)).toBe(NETWORK_FAILED_RESULT.result)
    expect(resultTextIn(sessionFiles(streamOf([PLAIN_COMPLETION, COMPLETED_RESULT_NAMING_A_HOST_FAULT]), '').reportPath)).toBe(COMPLETED_RESULT_NAMING_A_HOST_FAULT.result)
  })

  it('gives null for a stream with no result line and for a missing file', () => {
    const files = sessionFiles(streamOf([TOOL_OUTPUT_NAMING_HOST_FAULTS]), '')
    expect(resultTextIn(files.reportPath)).toBeNull()
    expect(resultTextIn(path.join(path.dirname(files.reportPath), 'absent.jsonl'))).toBeNull()
  })
})
