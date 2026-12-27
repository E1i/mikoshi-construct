import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { decisionCommand } from '../../policy/decisions/decisions.js'
import { allowLiveCommand, allowLiveCommandsEverPrinted, liveDecisionOf } from '../../policy/live-decision.js'
import { detectionCommand } from '../../supervisor/supervisor-process.js'
import { liveWorkers } from '../../supervisor/workers.js'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function busDir(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-live-decision-'))
  roots.push(root)
  return root
}

function decision(text: string, decisionId = 1): { decisionId: number, text: string, cards: number[] } {
  return { decisionId, text, cards: [] }
}

describe('live decision', () => {
  it('bus:bg --live without an owner decision for the queue is refused', () => {
    const dir = busDir()
    const result = detectionCommand(dir, 'merge', true, [])
    expect(result.exitCode).toBe(1)
    expect(result.stderr.join('\n')).toContain('merge')
    expect(result.stderr.join('\n')).toContain('construct-answer decide --standing "allow-live merge"')
    expect(liveWorkers(dir)).toEqual([])
  })

  it('bus:bg --live with an owner decision for the queue switches it live', () => {
    const dir = busDir()
    const result = detectionCommand(dir, 'merge', true, [decision('[owner] allow-live merge')])
    expect(result.exitCode).toBe(0)
    expect(liveWorkers(dir)).toEqual(['merge'])
  })

  it('bus:bg --shadow needs no decision', () => {
    const dir = busDir()
    detectionCommand(dir, 'merge', true, [decision('allow-live merge')])
    const result = detectionCommand(dir, 'merge', false, [])
    expect(result.exitCode).toBe(0)
    expect(liveWorkers(dir)).toEqual([])
  })

  it('a decision naming another queue does not allow this one', () => {
    expect(liveDecisionOf([decision('[owner] allow-live review')], 'merge')).toBeNull()
    expect(liveDecisionOf([decision('[owner] allow-live review', 4), decision('allow-live merge', 5)], 'merge')).toBe(5)
  })
})

describe('the decision command the owner is handed', () => {
  it('names each card before the owner\'s words, and allow-live names none', () => {
    expect(decisionCommand('разрешить понижение свидетеля #7 W1', [7])).toBe('construct-answer decide #7 "разрешить понижение свидетеля #7 W1"')
    expect(decisionCommand('one rule', [3, 4])).toBe('construct-answer decide #3 "one rule" && construct-answer decide #4 "one rule"')
    expect(allowLiveCommand('merge')).toBe('construct-answer decide --standing "allow-live merge"')
  })

  it('a wait opened with any form of the allow-live command ever printed is still answered by the decision', () => {
    expect(allowLiveCommandsEverPrinted('merge')).toEqual([
      'construct-answer decide --standing "allow-live merge"',
      'construct-answer decide "allow-live merge"',
      'pnpm decisions:add "[owner] allow-live merge"',
    ])
  })
})
