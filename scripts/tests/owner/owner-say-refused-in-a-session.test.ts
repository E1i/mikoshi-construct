import type { Invoker } from '../../owner/channel.js'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, describe, expect, it } from 'vitest'
import { BUS_DB_VARIABLE } from '../../core/layout/bus-path.js'
import { CARD_VARIABLE, EXIT_REQUEST_VARIABLE, LOOP_PID_VARIABLE, WINDOW_VARIABLE } from '../../core/layout/session-marks.js'
import { OWNER_CHANNEL_HOME, OWNER_ITSELF, ownerIdentityRefusal } from '../../owner/channel.js'
import { invokerOf, REFUSED_EXIT, runOwnerSay } from '../../owner/say.js'
import { SESSION_VARIABLE } from '../../ports/client/claude/adapter.js'

const REPO = path.join(import.meta.dirname, '..', '..', '..')
const NOW = new Date('2026-11-29T09:00:00.000Z')
const RELAYED = 'takeover #2395'
const SESSION_MARKS = [SESSION_VARIABLE, CARD_VARIABLE, WINDOW_VARIABLE, LOOP_PID_VARIABLE, EXIT_REQUEST_VARIABLE]

const ENTRY_POINTS: Record<string, { file: string, args: string[] }> = {
  'owner:say': { file: 'scripts/owner/say.ts', args: [RELAYED] },
  'owner:answer': { file: 'scripts/owner/answer.ts', args: ['#2395', RELAYED] },
  'decisions:add': { file: 'scripts/cli/decisions-add-root.ts', args: [`[owner] ${RELAYED}`] },
}

const SESSIONS: Record<string, { env: NodeJS.ProcessEnv, session: string | null, invoker: Invoker }> = {
  'a loop window session': { env: { [WINDOW_VARIABLE]: '1' }, session: 'window-1', invoker: { card: null, window: 'loop', session: 'window-1' } },
  'a tab window session': { env: { [WINDOW_VARIABLE]: 'tab' }, session: 'tab-1', invoker: { card: null, window: 'tab', session: 'tab-1' } },
  'a card session': { env: { [CARD_VARIABLE]: '2395' }, session: 'card-1', invoker: { card: '2395', window: null, session: 'card-1' } },
  'an agent session with no window or card mark': { env: {}, session: 'agent-1', invoker: { card: null, window: null, session: 'agent-1' } },
}

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function scratch(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'owner-word-'))
  roots.push(root)
  return root
}

function ownerShellEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !SESSION_MARKS.includes(name)))
}

function run(file: string, args: readonly string[], home: string, marks: NodeJS.ProcessEnv): { status: number | null, stdout: string, stderr: string } {
  const env = { ...ownerShellEnv(), ...marks, HOME: home, [BUS_DB_VARIABLE]: path.join(home, 'bus.db') }
  return spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), path.join(REPO, file), ...args], { cwd: REPO, encoding: 'utf8', env })
}

describe('the owner word comes only from the owner', () => {
  it.each(Object.entries(SESSIONS))('%s is read as a session with no owner identity', (_name, { env, session, invoker }) => {
    expect(invokerOf(env, session)).toEqual(invoker)
    expect(ownerIdentityRefusal('owner:say', invoker)).toContain('carries no owner identity')
  })

  it.each([
    ['a card session', SESSIONS['a card session']!.invoker, 'the card session of #2395'],
    ['a loop window session', SESSIONS['a loop window session']!.invoker, 'a loop window session'],
    ['an agent session', SESSIONS['an agent session with no window or card mark']!.invoker, 'the agent session agent-1'],
  ])('the refusal for %s names that session', (_name, invoker, named) => {
    expect(ownerIdentityRefusal('owner:say', invoker)).toContain(`it runs in ${named},`)
  })

  it('the owner\'s own shell carries no session mark and is not refused', () => {
    expect(invokerOf({}, undefined)).toEqual(OWNER_ITSELF)
    expect(invokerOf({ [CARD_VARIABLE]: ' ', [WINDOW_VARIABLE]: '' }, '  ')).toEqual(OWNER_ITSELF)
    expect(ownerIdentityRefusal('owner:say', OWNER_ITSELF)).toBeNull()
  })

  it('owner:say inside a window session relaying the owner\'s words is refused and writes nothing', () => {
    const channel = path.join(scratch(), 'answers')
    const lines: string[] = []
    expect(runOwnerSay([RELAYED], channel, NOW, line => lines.push(line), invokerOf({ [WINDOW_VARIABLE]: '1' }, 'window-1'))).toBe(REFUSED_EXIT)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('refused')
    expect(existsSync(channel)).toBe(false)
  })

  it.each(Object.entries(ENTRY_POINTS))('%s run from a window session exits refused and leaves no owner channel and no bus', (_command, { file, args }) => {
    const home = scratch()
    const ran = run(file, args, home, { [SESSION_VARIABLE]: 'window-1', [WINDOW_VARIABLE]: '1' })
    expect(ran.status, ran.stderr).toBe(REFUSED_EXIT)
    expect(`${ran.stdout}${ran.stderr}`).toContain('carries no owner identity')
    expect(existsSync(path.join(home, OWNER_CHANNEL_HOME))).toBe(false)
    expect(existsSync(path.join(home, 'bus.db'))).toBe(false)
  })

  it.each(Object.entries(ENTRY_POINTS))('%s run from a card session exits refused and writes nothing', (_command, { file, args }) => {
    const home = scratch()
    const ran = run(file, args, home, { [SESSION_VARIABLE]: 'card-1', [CARD_VARIABLE]: '2395' })
    expect(ran.status, ran.stderr).toBe(REFUSED_EXIT)
    expect(`${ran.stdout}${ran.stderr}`).toContain('the card session of #2395')
    expect(existsSync(path.join(home, OWNER_CHANNEL_HOME))).toBe(false)
    expect(existsSync(path.join(home, 'bus.db'))).toBe(false)
  })

  it.each(Object.entries(ENTRY_POINTS))('%s run from an agent session with no window or card mark exits refused and writes nothing', (_command, { file, args }) => {
    const home = scratch()
    const ran = run(file, args, home, { [SESSION_VARIABLE]: 'agent-1' })
    expect(ran.status, ran.stderr).toBe(REFUSED_EXIT)
    expect(`${ran.stdout}${ran.stderr}`).toContain('the agent session agent-1')
    expect(existsSync(path.join(home, OWNER_CHANNEL_HOME))).toBe(false)
    expect(existsSync(path.join(home, 'bus.db'))).toBe(false)
  })

  it('owner:say run by the owner in the owner\'s own shell writes one word', () => {
    const home = scratch()
    const ran = run(ENTRY_POINTS['owner:say']!.file, [RELAYED], home, {})
    expect(ran.status, ran.stderr).toBe(0)
    expect(wordsIn(home)).toHaveLength(1)
  })
})

const CLI = 'src/cli.ts'
const CLI_SAY = ['say', RELAYED, '--plain']

const CLI_SESSIONS: Record<string, { marks: NodeJS.ProcessEnv, named: string }> = {
  'a loop window session': { marks: { [WINDOW_VARIABLE]: '1' }, named: 'a loop window session' },
  'a window session under the loop pid': { marks: { [LOOP_PID_VARIABLE]: '4242' }, named: 'a loop window session' },
  'a tab window session': { marks: { [WINDOW_VARIABLE]: 'tab' }, named: 'a tab window session' },
  'a card session': { marks: { [CARD_VARIABLE]: '2395' }, named: 'the card session of #2395' },
}

function wordsIn(home: string): string[] {
  const channel = path.join(home, OWNER_CHANNEL_HOME, 'answers')
  return existsSync(channel) ? readdirSync(channel, { recursive: true }).map(String).filter(name => name.endsWith('.md')) : []
}

describe('construct say, the second door to the owner channel', () => {
  it.each(Object.entries(CLI_SESSIONS))('construct say run from %s exits refused, names it and leaves no owner channel', (_name, { marks, named }) => {
    const home = scratch()
    const ran = run(CLI, CLI_SAY, home, marks)
    expect(ran.status, ran.stderr).toBe(REFUSED_EXIT)
    expect(`${ran.stdout}${ran.stderr}`).toContain(`runs in ${named}, which carries no owner identity`)
    expect(existsSync(path.join(home, OWNER_CHANNEL_HOME))).toBe(false)
  })

  it('construct say run by the owner in the owner\'s own shell writes one word', () => {
    const home = scratch()
    const ran = run(CLI, CLI_SAY, home, {})
    expect(ran.status, ran.stderr).toBe(0)
    expect(wordsIn(home)).toHaveLength(1)
  })
})
