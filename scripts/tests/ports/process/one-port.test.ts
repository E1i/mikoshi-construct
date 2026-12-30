import type { ProcessRow } from '../../../ports/process-table.js'
import type { SystemProcesses } from '../../../ports/process/contract.js'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { InMemoryPrograms } from '../../../ports/child-process.js'
import { InMemoryProcessTable } from '../../../ports/process-table.js'
import { endStarted, systemNamed, SYSTEMS, thisSystem } from '../../../ports/process/index.js'
import { linuxProcesses } from '../../../ports/process/linux.js'
import { macosProcesses } from '../../../ports/process/macos.js'
import { windowsProcesses } from '../../../ports/process/windows.js'

const SCRIPTS = path.resolve(import.meta.dirname, '../../..')
const PORT = 'ports/process/'
const TESTS = 'tests/'
const SOURCE = /\.(?:[cm]?[jt]s|plist|sh)$/

const BOUNDARIES: readonly { path: string, reason: string }[] = [
  { path: 'construct/', reason: 'its files are carriers that run in other repositories, where this port is not installed' },
  { path: 'ports/isolation.ts', reason: 'the owner merges it; the Linux fence card moves it onto the port and removes this row' },
]
const MOST_BOUNDARIES = 2

const FORMS: Readonly<Record<string, RegExp>> = {
  'names a platform': /\bprocess\.platform\b|\bos\.platform\(|['"`](?:darwin|linux|win32)['"`]/,
  'starts a shell by name': /['"`](?:\/(?:usr\/)?bin\/)?(?:ba|z|da)?sh(?:\.exe)?['"`]\s*,\s*[[a-z(]|[:=]\s*['"`](?:\/(?:usr\/)?bin\/)?(?:ba|z|da)?sh['"`]|\/bin\/(?:ba|z|da)?sh\b|\b(?:ba|z|da)?sh -c\b|\bshell:\s*true\b|['"`](?:cmd\.exe|powershell)['"`]/,
  'signals a process group': /\bkill\w*\(\s*-|\bkill\w*\([^)\n]*\?\s*-|\bkillpg\b|\bkill -\w+ -/,
}

function sourcesUnder(folder: string): string[] {
  return readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .map(file => file.split(path.sep).join('/'))
    .filter(file => SOURCE.test(file) && !file.includes('node_modules/') && !file.startsWith(PORT) && !file.startsWith(TESTS))
}

function formsIn(text: string): string[] {
  return Object.entries(FORMS).filter(([, form]) => form.test(text)).map(([name]) => name)
}

function breaches(): string[] {
  return sourcesUnder(SCRIPTS).flatMap(file => formsIn(readFileSync(path.join(SCRIPTS, file), 'utf8')).map(form => `${file} ${form}`))
}

function isBounded(breach: string): boolean {
  return BOUNDARIES.some(boundary => breach.startsWith(boundary.path))
}

describe('one port for the processes of this system', () => {
  it('outside the port no file of the factory names a platform, starts a shell by name or signals a process group', () => {
    expect(sourcesUnder(SCRIPTS)).toEqual(expect.arrayContaining(['nodes/witness/witness-executor.ts', 'supervisor/launchd/dev.mikoshi.bus.plist']))
    expect(breaches().filter(breach => !isBounded(breach))).toEqual([])
  })

  it('each boundary still holds a breach and states its reason, and their number only falls', () => {
    const found = breaches()
    for (const boundary of BOUNDARIES) {
      expect(found.some(breach => breach.startsWith(boundary.path)), boundary.path).toBe(true)
      expect(boundary.reason).not.toBe('')
    }
    expect(BOUNDARIES.length).toBeLessThanOrEqual(MOST_BOUNDARIES)
  })

  it.each([
    [`if (process.platform === MACOS) return`, 'names a platform'],
    [`const adapter = { platform: 'darwin' }`, 'names a platform'],
    [`spawnSync('bash', ['-c', command])`, 'starts a shell by name'],
    [`spawnSync('sh', args)`, 'starts a shell by name'],
    [`run({ command: 'sh', args })`, 'starts a shell by name'],
    [`<string>/bin/zsh</string>`, 'starts a shell by name'],
    ['const script = `bash -c "$1"`', 'starts a shell by name'],
    [`spawn(command, { shell: true })`, 'starts a shell by name'],
    [`process.kill(-leader, 'SIGKILL')`, 'signals a process group'],
    [`this.ports.kill(card.pgid === card.pid ? -card.pid : card.pid)`, 'signals a process group'],
  ])('%s breaks the law', (line, form) => {
    expect(formsIn(line)).toEqual([form])
  })

  it.each([
    `const TLDS = ['ai', 'sh', 'app']`,
    `process.kill(pid, 'SIGTERM')`,
    `programs.start(thisSystem.shell, ['-c', command])`,
    `const NAMES = ['SHELL', 'TERM']`,
    `const TOOL = 'Bash'`,
  ])('%s keeps the law', (line) => {
    expect(formsIn(line)).toEqual([])
  })
})

const LEADER = 500_001
const CHILD = 500_002
const OWN_SESSION = 500_003
const UNDER_IT = 500_004
const STRANGER = 500_005
const STARTED = 'Wed Dec 30 10:00:00 2026'

function row(pid: number, ppid: number, pgid: number, command = 'node'): ProcessRow {
  return { pid, ppid, pgid, started: STARTED, command }
}

const FAMILY = [row(LEADER, 1, LEADER), row(CHILD, LEADER, LEADER), row(OWN_SESSION, CHILD, OWN_SESSION), row(UNDER_IT, 1, OWN_SESSION), row(STRANGER, 1, STRANGER)]

function killsSeen(answer: (target: number) => string | null = () => null): [number, unknown][] {
  const seen: [number, unknown][] = []
  vi.spyOn(process, 'kill').mockImplementation((target, signal) => {
    seen.push([target, signal])
    const code = answer(target)
    if (code !== null)
      throw Object.assign(new Error(`kill ${code}`), { code })
    return true
  })
  return seen
}

afterEach(() => {
  vi.restoreAllMocks()
})

const POSIX = [['macOS', macosProcesses], ['Linux', linuxProcesses]] as const

describe.each(POSIX)('the port on %s', (_, make) => {
  const over = (rows: readonly ProcessRow[] | { unreadable: string }): SystemProcesses => make(new InMemoryProcessTable({ rows }))

  it('ends the group and every process of the tree, by whatever group it stands in, and nothing else', () => {
    const kills = killsSeen()
    const end = over(FAMILY).endTree(LEADER, 'SIGKILL')
    expect(kills).toEqual([[-LEADER, 'SIGKILL'], [OWN_SESSION, 'SIGKILL'], [UNDER_IT, 'SIGKILL']])
    expect(end).toMatchObject({ kind: 'ended', refused: [] })
    expect(end.kind === 'ended' && end.marks.map(mark => mark.pid)).toEqual([LEADER, CHILD, OWN_SESSION, UNDER_IT])
  })

  it('a table that cannot be read is a named failure, and the group is signalled all the same', () => {
    const kills = killsSeen()
    expect(over({ unreadable: 'spawnSync ps EPERM' }).endTree(LEADER, 'SIGKILL')).toEqual({ kind: 'unread', reason: 'spawnSync ps EPERM' })
    expect(kills).toEqual([[-LEADER, 'SIGKILL']])
    expect(over({ unreadable: 'spawnSync ps EPERM' }).stateOf(LEADER)).toEqual({ kind: 'unread', reason: 'spawnSync ps EPERM' })
  })

  it('with an unread table a leader known to have exited is not signalled by its pid, which another process may hold', () => {
    const kills = killsSeen(() => 'ESRCH')
    over({ unreadable: 'EPERM' }).endTree(LEADER, 'SIGKILL', { leaderExited: true })
    expect(kills).toEqual([[-LEADER, 'SIGKILL']])
  })

  it('a leader whose pid was taken again is not signalled, and what is known to be its child is', () => {
    const kills = killsSeen()
    over(FAMILY).endTree(LEADER, 'SIGTERM', { marks: [{ pid: LEADER, started: 'Wed Dec 30 09:00:00 2026' }, { pid: OWN_SESSION, started: STARTED }] })
    expect(kills).toEqual([[OWN_SESSION, 'SIGTERM'], [UNDER_IT, 'SIGTERM']])
  })

  it('a process that ends itself signals its group last', () => {
    const kills = killsSeen()
    over([row(process.pid, 1, process.pid), row(OWN_SESSION, process.pid, OWN_SESSION)]).endTree(process.pid, 'SIGKILL')
    expect(kills).toEqual([[OWN_SESSION, 'SIGKILL'], [-process.pid, 'SIGKILL']])
  })

  it('a leader with no group of its own is signalled by its pid, and a refused signal is named', () => {
    const kills = killsSeen(target => target < 0 ? 'ESRCH' : target === CHILD ? 'EPERM' : null)
    const end = over([row(LEADER, 1, 7), row(CHILD, LEADER, 7)]).endTree(LEADER, 'SIGTERM')
    expect(kills).toEqual([[-LEADER, 'SIGTERM'], [LEADER, 'SIGTERM'], [CHILD, 'SIGTERM']])
    expect(end).toMatchObject({ kind: 'ended', refused: [CHILD] })
  })

  it('a leader the table does not hold and no signal reaches is gone', () => {
    killsSeen(() => 'ESRCH')
    expect(over([row(STRANGER, 1, STRANGER)]).endTree(LEADER, 'SIGKILL')).toEqual({ kind: 'gone' })
  })
})

describe('the port on Windows', () => {
  it('ends the tree of the leader by its pid', () => {
    const programs = new InMemoryPrograms()
    expect(windowsProcesses(programs).endTree(LEADER, 'SIGKILL')).toMatchObject({ kind: 'ended' })
    expect(programs.calls).toEqual([{ form: 'run', program: 'taskkill', args: ['/PID', String(LEADER), '/T', '/F'], options: {} }])
  })

  it('tells a gone leader from an end the system refused', () => {
    expect(windowsProcesses(new InMemoryPrograms(() => ({ exitCode: 128 }))).endTree(LEADER, 'SIGKILL')).toEqual({ kind: 'gone' })
    expect(windowsProcesses(new InMemoryPrograms(() => ({ exitCode: 1, errors: 'Access is denied.\n' }))).endTree(LEADER, 'SIGKILL')).toEqual({ kind: 'unread', reason: 'Access is denied.' })
  })

  it('reads the state of a process with its start time', () => {
    const started = '2026-12-30T10:00:00.0000000Z'
    const system = windowsProcesses(new InMemoryPrograms(() => ({ output: `${started}\r\n` })))
    expect(system.stateOf(LEADER, '2026-12-30T10:00:01.000Z')).toEqual({ kind: 'running', mark: { pid: LEADER, started } })
    expect(system.stateOf(LEADER, '2026-12-30T09:00:00.000Z')).toEqual({ kind: 'gone' })
    expect(windowsProcesses(new InMemoryPrograms()).stateOf(LEADER)).toEqual({ kind: 'gone' })
    expect(windowsProcesses(new InMemoryPrograms(() => ({ exitCode: 1, errors: 'refused' }))).stateOf(LEADER)).toEqual({ kind: 'unread', reason: 'refused' })
  })
})

describe('the choice of the system', () => {
  it('each of the three systems answers the whole contract', () => {
    expect(SYSTEMS.map(system => system.platform)).toEqual(['darwin', 'linux', 'win32'])
    const asked = Object.keys(SYSTEMS[0]!).sort()
    for (const system of SYSTEMS) {
      expect(Object.keys(system).sort(), system.platform).toEqual(asked)
      expect(system.limitedByNode('exit 0', 1000).slice(-2), system.platform).toEqual(['1000', 'exit 0'])
      expect(system.outliving(['node', 'run.js']).slice(-2), system.platform).toEqual(['node', 'run.js'])
      expect(system.keepAlive.load('label', '/home', 501).length, system.platform).toBeGreaterThan(0)
      expect([system.shell, system.commandShell], system.platform).not.toContain('')
    }
  })

  it('is made once from the platform of this machine, and an unknown one takes the Linux row', () => {
    expect(thisSystem).toBe(systemNamed(process.platform))
    expect(systemNamed('freebsd').platform).toBe('linux')
  })

  it('an end the port could not finish is said, and a finished one is not', () => {
    const said: string[] = []
    const end = vi.spyOn(thisSystem, 'endTree')
    for (const answer of [{ kind: 'unread', reason: 'EPERM' }, { kind: 'ended', marks: [], refused: [CHILD] }, { kind: 'ended', marks: [], refused: [] }, { kind: 'gone' }] as const) {
      end.mockReturnValueOnce(answer)
      endStarted(LEADER, 'SIGKILL', {}, line => said.push(line))
    }
    expect(said).toEqual([expect.stringContaining('could not be read (EPERM)'), expect.stringContaining(`refused the signal to ${CHILD}`)])
  })
})
