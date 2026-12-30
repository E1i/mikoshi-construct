import type { ClientAdapter } from '../../ports/client/contract.js'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BUS_DB_VARIABLE } from '../../core/layout/bus-path.js'
import { OWNER_CHANNEL_HOME } from '../../owner/channel.js'
import { REFUSED_EXIT } from '../../owner/say.js'
import { SESSION_VARIABLE } from '../../ports/client/claude/adapter.js'
import { codexAdapter } from '../../ports/client/codex/adapter.js'
import { CLIENT_SANDBOX_DIRECTORY, isVariableOfAnyClient, recordedClient, sessionOfAnyClient } from '../../ports/client/index.js'
import { CARD_SIZE_VARIABLE, cardSessionOverlay, sessionEnv, witnessNodeEnv } from '../../ports/session.js'
import { budgetDirs } from '../../quality/lock.js'
import { invocationOf } from '../../window/window-requests.js'
import { claudeClient } from './claude-client.js'

const REPO = path.join(import.meta.dirname, '..', '..', '..')
const THREAD_VARIABLE = 'CODEX_THREAD_ID'
const CODEX_HOME = 'CODEX_HOME'
const NAMES_OF_CLAUDE = [SESSION_VARIABLE, ...claudeClient.envPrefixes.map(prefix => `${prefix}ANYTHING`)]
const NAMES_OF_CODEX = [THREAD_VARIABLE, CODEX_HOME]
const LAUNCHER: NodeJS.ProcessEnv = Object.fromEntries(['PATH', ...NAMES_OF_CLAUDE, ...NAMES_OF_CODEX].map(name => [name, `${name} of the launcher`]))

const SESSION_OF: readonly { client: ClientAdapter, variable: string }[] = [
  { client: claudeClient, variable: SESSION_VARIABLE },
  { client: codexAdapter, variable: THREAD_VARIABLE },
]

const OWNER_DOORS: readonly { file: string, args: string[] }[] = [
  { file: 'scripts/owner/say.ts', args: ['go on'] },
  { file: 'scripts/owner/answer.ts', args: ['#3542', 'stop'] },
  { file: 'scripts/cli/decisions-add-root.ts', args: ['--card', '#3542', '[owner] go on'] },
  { file: 'scripts/cli/decisions-drop-root.ts', args: ['D-1'] },
]

const homes: string[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  for (const home of homes.splice(0))
    rmSync(home, { recursive: true, force: true })
})

function namesOf(env: NodeJS.ProcessEnv): string[] {
  return Object.keys(env).sort()
}

describe('the environment of a session belongs to its client', () => {
  it('a Codex session carries its own names, the home its adapter resolved and none of Claude', () => {
    vi.stubEnv(CODEX_HOME, '/named/codex-home')
    const env = sessionEnv(codexAdapter, LAUNCHER)
    expect(namesOf(env)).toEqual(['NO_COLOR', 'PATH', ...NAMES_OF_CODEX].sort())
    expect(env[CODEX_HOME]).toBe('/named/codex-home')
  })

  it('a Claude session carries its own names and none of Codex', () => {
    const env = sessionEnv(claudeClient, LAUNCHER)
    expect(env).toMatchObject(Object.fromEntries(NAMES_OF_CLAUDE.map(name => [name, LAUNCHER[name]])))
    expect(namesOf(env).filter(name => NAMES_OF_CODEX.includes(name))).toEqual([])
  })

  it('the environment of a witness carries no name of any client', () => {
    expect(namesOf(witnessNodeEnv(LAUNCHER))).toEqual(['CI', 'NO_COLOR', 'PATH'])
    expect(isVariableOfAnyClient('PATH')).toBe(false)
  })

  it('the client of a card session decides its compaction', () => {
    const compacting = { compactionOverlay: (root: string, _base: NodeJS.ProcessEnv, size: string | null) => ({ COMPACT: `${root} ${size}` }) }
    expect(cardSessionOverlay(compacting, '/tree', {}, 'L')).toEqual({ [CARD_SIZE_VARIABLE]: 'L', COMPACT: '/tree L' })
    expect(cardSessionOverlay(codexAdapter, REPO, {}, 'L')).toEqual({ [CARD_SIZE_VARIABLE]: 'L' })
  })

  it('a client read at each use answers with the members of the recorded one', () => {
    const { atEachUse } = recordedClient(() => codexAdapter)
    expect(atEachUse.envPrefixes).toEqual(codexAdapter.envPrefixes)
    expect(atEachUse.ownSession(LAUNCHER)).toBe(LAUNCHER[THREAD_VARIABLE])
    expect(atEachUse.compactionOverlay(REPO, {}, 'L')).toEqual({})
  })

  it('the quality queue stands in one sandbox folder whatever client runs', () => {
    expect(budgetDirs({}, '/home/someone').map(dir => path.dirname(dir))).toContain(CLIENT_SANDBOX_DIRECTORY)
  })
})

describe('an owner guard asks every known client', () => {
  it.each(SESSION_OF)('a session of $client.id is read from its own variable', ({ client, variable }) => {
    expect(client.ownSession({ [variable]: 'session-1' })).toBe('session-1')
    expect(client.ownSession({ [variable]: '' })).toBeNull()
    expect(sessionOfAnyClient({ [variable]: 'session-1' })).toBe('session-1')
    expect(invocationOf({ [variable]: 'session-1' }, '/channel').invoker.session).toBe('session-1')
  })

  it('a blank session of one client hides no session of the other, and no session is none', () => {
    expect(sessionOfAnyClient({ [SESSION_VARIABLE]: '  ', [THREAD_VARIABLE]: 'thread-1' })).toBe('thread-1')
    expect(sessionOfAnyClient({ [SESSION_VARIABLE]: '  ' })).toBeNull()
    expect(sessionOfAnyClient({})).toBeNull()
  })

  it.each(SESSION_OF.flatMap(({ client, variable }) => OWNER_DOORS.map(door => ({ ...door, id: client.id, variable }))))('$file refuses inside a session of $id and writes nothing', ({ file, args, variable }) => {
    const home = mkdtempSync(path.join(tmpdir(), 'owner-guard-of-any-client-'))
    homes.push(home)
    const outside = Object.fromEntries(Object.entries(process.env).filter(([name]) => !isVariableOfAnyClient(name)))
    const ran = spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), path.join(REPO, file), ...args], { cwd: REPO, encoding: 'utf8', env: { ...outside, [variable]: 'agent-1', HOME: home, [BUS_DB_VARIABLE]: path.join(home, 'bus.db') } })
    expect(ran.status, ran.stderr).toBe(REFUSED_EXIT)
    expect(`${ran.stdout}${ran.stderr}`).toContain('the agent session agent-1')
    expect(existsSync(path.join(home, OWNER_CHANNEL_HOME))).toBe(false)
    expect(existsSync(path.join(home, 'bus.db'))).toBe(false)
  })
})
