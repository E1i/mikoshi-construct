import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, describe, expect, it } from 'vitest'
import { BUS_DB_VARIABLE } from '../../core/layout/bus-path.js'
import { CARD_VARIABLE, EXIT_REQUEST_VARIABLE, LOOP_PID_VARIABLE, WINDOW_VARIABLE } from '../../core/layout/session-marks.js'
import { asksForHelp, invokerOf, OWNER_CHANNEL_HOME } from '../../owner/channel.js'
import { REFUSED_EXIT, runOwnerSay } from '../../owner/say.js'
import { SESSION_VARIABLE } from '../../ports/client/claude/adapter.js'

const REPO = path.join(import.meta.dirname, '..', '..', '..')
const NOW = new Date('2026-11-29T09:00:00.000Z')
const WORDS = 'takeover #2451'
const SESSION_MARKS = [SESSION_VARIABLE, CARD_VARIABLE, WINDOW_VARIABLE, LOOP_PID_VARIABLE, EXIT_REQUEST_VARIABLE]

const SESSIONS: Record<string, NodeJS.ProcessEnv> = {
  'a card session': { [SESSION_VARIABLE]: 'card-1', [CARD_VARIABLE]: '2451' },
  'a window session': { [SESSION_VARIABLE]: 'window-1', [WINDOW_VARIABLE]: '1' },
}

const ENTRY_POINTS: Record<string, { file: string, write: string[] }> = {
  'owner:say': { file: 'scripts/owner/say.ts', write: [WORDS] },
  'owner:answer': { file: 'scripts/owner/answer.ts', write: ['#2451', WORDS] },
  'decisions:add': { file: 'scripts/cli/decisions-add-root.ts', write: [`[owner] ${WORDS}`] },
}

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function scratch(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'owner-help-'))
  roots.push(root)
  return root
}

function run(file: string, args: readonly string[], home: string, marks: NodeJS.ProcessEnv): { status: number | null, output: string } {
  const shell = Object.fromEntries(Object.entries(process.env).filter(([name]) => !SESSION_MARKS.includes(name)))
  const env = { ...shell, ...marks, HOME: home, [BUS_DB_VARIABLE]: path.join(home, 'bus.db') }
  const ran = spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), path.join(REPO, file), ...args], { cwd: REPO, encoding: 'utf8', env })
  return { status: ran.status, output: `${ran.stdout}${ran.stderr}` }
}

function wroteNothing(home: string): boolean {
  return !existsSync(path.join(home, OWNER_CHANNEL_HOME)) && !existsSync(path.join(home, 'bus.db'))
}

const CASES = Object.entries(ENTRY_POINTS).flatMap(([command, entry]) => Object.entries(SESSIONS).map(([session, marks]) => ({ command, session, marks, ...entry })))

describe('the owner guard refuses only writes into the owner channel', () => {
  it('reads --help and -h as a request for the usage', () => {
    expect(asksForHelp(['--help'])).toBe(true)
    expect(asksForHelp(['-h'])).toBe(true)
    expect(asksForHelp([WORDS])).toBe(false)
    expect(asksForHelp(['--card', '#2451', `[owner] ${WORDS}`])).toBe(false)
    expect(asksForHelp(['--supersedes', 'D-1', `[owner] ${WORDS}`])).toBe(false)
  })

  it.each([
    ['owner:answer', 'no arguments', []],
    ['owner:answer', 'a target and no words', ['#2451']],
    ['owner:answer', 'no target it can read', ['twenty-four', WORDS]],
    ['decisions:add', 'no arguments', []],
    ['decisions:add', '--file', ['--file', 'owner-decisions.md', `[owner] ${WORDS}`]],
    ['decisions:add', '--settled', ['--settled', '#2451', `[owner] ${WORDS}`]],
  ])('%s with %s run from a card session prints the usage before the guard, exits 2 and writes nothing', (command, _shape, args) => {
    const home = scratch()
    const ran = run(ENTRY_POINTS[command]!.file, args, home, SESSIONS['a card session']!)
    expect(ran.status, ran.output).toBe(2)
    expect(ran.output).toMatch(/usage/i)
    expect(ran.output).not.toContain('carries no owner identity')
    expect(wroteNothing(home)).toBe(true)
  })

  it.each(CASES)('$command --help run from $session prints the usage, exits 0 and writes nothing', ({ file, marks }) => {
    const home = scratch()
    const ran = run(file, ['--help'], home, marks)
    expect(ran.status, ran.output).toBe(0)
    expect(ran.output).toMatch(/usage/i)
    expect(ran.output).not.toContain('carries no owner identity')
    expect(wroteNothing(home)).toBe(true)
  })

  it.each(CASES)('$command with words to write run from $session is still refused and writes nothing', ({ file, write, marks }) => {
    const home = scratch()
    const ran = run(file, write, home, marks)
    expect(ran.status, ran.output).toBe(REFUSED_EXIT)
    expect(ran.output).toContain('carries no owner identity')
    expect(wroteNothing(home)).toBe(true)
  })

  it('owner:say with no words prints the usage in a card session without reading the guard, and writes nothing', () => {
    const channel = path.join(scratch(), 'answers')
    const lines: string[] = []
    expect(runOwnerSay([], channel, NOW, line => lines.push(line), invokerOf(SESSIONS['a card session']!, 'card-1'))).toBe(2)
    expect(lines.join('\n')).toMatch(/usage/i)
    expect(lines.join('\n')).not.toContain('carries no owner identity')
    expect(existsSync(channel)).toBe(false)
  })
})
