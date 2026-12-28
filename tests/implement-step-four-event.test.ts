import type { LadderRunEvent } from '../src/commands/run-record.js'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { runRecord } from '../src/commands/run-record.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '..')
const SKILL = '.claude/skills/implement/SKILL.md'
const TEMPLATE_COPY = 'templates/ai/claude/_claude/skills/implement/SKILL.md'
const SKILLS = [SKILL, TEMPLATE_COPY]
const RECORD_COMMAND = 'construct-intake run-record -'
const COMMAND_IN_BACKTICKS = /`([\w-]+ run-record[^`]*)`/g
const JOURNAL = 'runs.jsonl'
const BUS_EVENT = 'ladder.run'
const NOW = new Date('2026-12-28T12:00:00.000Z')
const RECORD = { run: 'wf_1', at: '2026-12-28T11:00:00.000Z', task: '#12 a task', effort: 'low', status: 'done', rung: 'low', attempts: [{ rung: 1, effort: 'low', outcome: 'passed', reason: '' }], agents: 1, tokens: 10, toolUses: 2, seconds: 30 }

function read(skill: string): string {
  return readFileSync(path.join(REPO_ROOT, skill), 'utf8')
}

function stepFourOf(skill: string): string {
  const text = read(skill)
  const start = text.indexOf('\n4. Record the run')
  const end = text.indexOf('\n5. Relay the result')
  expect(start, skill).toBeGreaterThan(-1)
  expect(end, skill).toBeGreaterThan(start)
  return text.slice(start, end)
}

function commandsOf(step: string): string[] {
  return [...step.matchAll(COMMAND_IN_BACKTICKS)].map(match => match[1]!)
}

describe('the implement skill gives the run to one command', () => {
  it('step 4 of the implement skill records the run as a ladder.run event and appends no runs.jsonl line', () => {
    const step = stepFourOf(SKILL)
    expect(commandsOf(step)).toEqual([RECORD_COMMAND])
    for (const field of Object.keys(RECORD))
      expect(step, field).toContain(`\`${field}\``)

    const root = mkdtempSync(path.join(tmpdir(), 'step-four-'))
    const dir = path.join(root, 'repo')
    const busPath = path.join(root, 'bus.db')
    mkdirSync(dir)
    writeFileSync(busPath, '')
    const events: LadderRunEvent[] = []
    const result = runRecord(JSON.stringify(RECORD), { dir, env: { CONSTRUCT_BUS_DB: busPath }, home: path.join(root, 'home'), now: () => NOW }, (_bus, event) => {
      events.push(event)
      return true
    })

    expect(result).toEqual({ kind: 'recorded', adapter: 'bus', target: busPath, fresh: true })
    expect(events).toHaveLength(1)
    expect(events[0]!.dedupeKey.startsWith(`${BUS_EVENT}:`)).toBe(true)
    expect(events[0]!.cardId).toBe(12)
    expect(JSON.parse(events[0]!.payload)).toEqual(RECORD)
    expect(existsSync(path.join(dir, '.construct', JOURNAL))).toBe(false)
  })

  it('step 4 of the implement skill and its template copy call the one run-record command and fork on neither the bus nor the file', () => {
    for (const skill of SKILLS) {
      const step = stepFourOf(skill)
      expect(commandsOf(step), skill).toEqual([RECORD_COMMAND])
      expect(step, skill).not.toMatch(/\bbus\b/i)
      expect(step, skill).not.toContain(JOURNAL)
      expect(step, skill).toContain('never write the record by hand')
    }
    expect(read(SKILL)).toBe(read(TEMPLATE_COPY))
  })

  it('no step of the implement skill or its template copy names the run journal file or the bus event', () => {
    for (const skill of SKILLS) {
      expect(read(skill), skill).not.toContain(JOURNAL)
      expect(read(skill), skill).not.toContain(BUS_EVENT)
    }
  })
})
