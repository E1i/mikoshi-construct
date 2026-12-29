import type { ShiftTask } from '../../../src/card/task-file.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseTaskFile } from '../../../src/card/task-file.js'
import { readShiftGate } from '../../../src/manifest.js'
import { PREPUSH_COMMAND } from '../../ci/prepush.js'
import { EDIT_MAP_FORM, editMapSection, HANDOFF_FIELDS } from '../../core/session/handoff-fields.js'
import { continuationBody, renderPrompt } from '../../nodes/launch/prompt.js'
import { SESSION_BASH_CAP } from '../../ports/shift-settings.js'
import { MAX_TEST_DIRECTORIES, WIDE_VITEST_RULE } from '../../ports/wide-vitest-guard.js'
import { claudeClient } from '../client/claude-client.js'

const HEADER = readFileSync(path.join(import.meta.dirname, '../../nodes/launch/header.md'), 'utf8')
const OWN_GATE = readShiftGate(path.join(import.meta.dirname, '../../..'))
const UNDECLARED_GATE = { prepush: ['pnpm run quality'], handoffWrite: null, codeMatrix: null }
const PLACES = { worktree: '/tmp/tree', report: '/tmp/report.md', gate: OWN_GATE, client: claudeClient }
const PROBE_LINE = 'Прочитай .claude/skills/probe/SKILL.md целиком и работай по нему'

function taskOf(kind: 'implement' | 'probe', body: string): ShiftTask {
  const card = `#9 task-9 [${kind}/runner/S/cheap/${kind === 'probe' ? 'none' : 'auto'}] · depends — · blocks —`
  const parsed = parseTaskFile('01.md', `card: ${card}\nbranch: b\ntouches: a\n\n${body}\n`)
  if (parsed.kind === 'refused')
    throw new Error(parsed.reason)
  return parsed.task
}

function promptOf(kind: 'implement' | 'probe', body: string, places = PLACES): string {
  return renderPrompt(HEADER, taskOf(kind, body), places)
}

function countOf(text: string, line: string): number {
  return text.split('\n').filter(candidate => candidate === line).length
}

describe('renderPrompt', () => {
  it('puts the probe skill line right before the body of a probe task', () => {
    expect(promptOf('probe', 'Look at the target.')).toContain(`---\n\n${PROBE_LINE}\n\nLook at the target.\n`)
  })

  it('gives an implement task no probe skill line', () => {
    expect(promptOf('implement', 'Do it.')).not.toContain('.claude/skills/probe/SKILL.md')
  })

  it('does not repeat the probe skill line a probe body already carries', () => {
    expect(countOf(promptOf('probe', `${PROBE_LINE}\n\nLook at the target.`), PROBE_LINE)).toBe(1)
  })

  it('adds no probe skill line to a probe body that already points at the skill', () => {
    expect(promptOf('probe', 'Read .claude/skills/probe/SKILL.md first.\n\nLook at the target.')).not.toContain(PROBE_LINE)
  })

  it('tells the session to put a question into the report as a question record, which the launch node reads', () => {
    expect(promptOf('implement', 'Do it.')).toContain('```question\n{\n  "contract": 1,')
    expect(promptOf('implement', 'Do it.')).not.toContain('question: <')
  })

  it('tells a session in this repository to run the pre-push tests, typecheck and lint its construct.json declares, not pnpm run quality', () => {
    const prompt = promptOf('implement', 'Do it.')
    expect(prompt).toContain(PREPUSH_COMMAND)
    expect(prompt).toContain('`pnpm typecheck`')
    expect(prompt).toContain('`pnpm lint`')
    expect(prompt).not.toContain('pnpm run quality')
  })

  it('speaks of no surviving mutation, because CI runs the mutations and not the session', () => {
    expect(promptOf('implement', 'Do it.')).not.toMatch(/survived:|surviving mutation|a mutation on a file/)
  })

  it('keeps the code matrix and handoff:write lines in this repository, which declares both', () => {
    const prompt = promptOf('implement', 'Do it.')
    expect(prompt).toContain('`architecture/code-matrix.md`')
    expect(prompt).toContain('`pnpm handoff:write <handoff> <draft>`')
  })

  it('drops the code matrix and handoff:write lines, and every section marker, where the repository declares neither', () => {
    const prompt = promptOf('implement', 'Do it.', { ...PLACES, gate: UNDECLARED_GATE })
    expect(prompt).not.toContain('code matrix')
    expect(prompt).not.toContain('handoff:write')
    expect(prompt).not.toMatch(/\{\{[?/]?\w+\}\}/)
    expect(prompt).toContain('`pnpm run quality`')
  })

  it('names the handoff fields inline instead of the file of this repository that lists them', () => {
    const prompt = promptOf('implement', 'Do it.', { ...PLACES, gate: UNDECLARED_GATE })
    expect(prompt).not.toContain('handoff-check.ts')
    for (const field of HANDOFF_FIELDS)
      expect(prompt).toContain(`\`${field.label}\``)
  })

  it('the launch header gives the session bash cap as the bash timeout', () => {
    const prompt = promptOf('implement', 'Do it.')
    expect(prompt).toContain(`Bash timeout of ${SESSION_BASH_CAP.BASH_MAX_TIMEOUT_MS}.`)
    expect(prompt).not.toContain('600000')
  })

  it('the launch header forbids wide hand runs of vitest', () => {
    const prompt = promptOf('implement', 'Do it.')
    expect(prompt).toContain(WIDE_VITEST_RULE)
    expect(prompt).toContain(`more than ${MAX_TEST_DIRECTORIES} test directories`)
  })

  it('the launch header sends the session to the code it changes first and to the tests after it', () => {
    const prompt = promptOf('implement', 'Do it.').replaceAll(/\s+/g, ' ')
    expect(prompt).toContain('Open first the code the nearest step changes, and edit it; open the tests of the card when that code is written.')
    expect(prompt).not.toContain('Open the paths this task declares first')
    expect(prompt).toContain('Do no survey of the repository.')
    expect(prompt).toContain('Never read a generated file')
    expect(prompt).toContain('In a large file, read the symbols and sections the task names')
  })

  it('the launch header describes the edit map in the form the check reads, with an example the check accepts', () => {
    const lines = promptOf('implement', 'Do it.').split('\n')
    expect(lines.join('\n')).toContain(`\`${EDIT_MAP_FORM}\``)
    const example = lines.slice(lines.indexOf('  ```') + 1).map(line => line.slice(2))
    const section = editMapSection(example)
    expect(section).toMatchObject({ from: 0, to: 3, valid: true })
    expect(example.slice(1, 3).map(line => line.split(' · ').at(-1))).toEqual(['done', 'todo'])
  })

  it('a continued session is told to open only the places the edit map names', () => {
    const body = continuationBody(taskOf('implement', 'Do it.'), PLACES)
    expect(body).toContain('under `## edit map`, open only the places the map names, do not read again whole a file the map covers, and mark each place `done` in the map as you go')
    expect(body).toContain('Where it holds none, open first the code the nearest step changes, and edit it; open the tests of the card when that code is written.')
  })
})
