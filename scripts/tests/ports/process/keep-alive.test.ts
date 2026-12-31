import type { SystemCommand } from '../../../ports/process/contract.js'
import type { KeepAliveParts } from '../../../supervisor/launchd/install-process.js'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { agentLabel, BUS_DB_VARIABLE, GH_ACCOUNT_VARIABLE, LAUNCH_AGENTS, OWNER_AGENT, OWNER_AGENT_FILE } from '../../../core/layout/bus-path.js'
import { LAUNCHD, SYSTEMS } from '../../../ports/process/index.js'
import { SYSTEMD } from '../../../ports/process/linux.js'
import { TASK_SCHEDULER } from '../../../ports/process/windows.js'
import { clientHomesIn, installKeepAlive, keepAliveJob, recallAccount, runAgentCommand, startedMarkOf, startKeepAliveParts } from '../../../supervisor/launchd/install-process.js'

const REPO = path.resolve(import.meta.dirname, '../../../..')
const INSTALLED = '/installed/package'
const HOME = '/home/some one'
const CLIENT_HOME = '/home/some one/100% codex'
const BUS_DIR = '/home/some one/.construct/bus'
const TOKENS = { GH_TOKEN: 'secret-gh', CODEX_API_KEY: 'secret-key', ANTHROPIC_API_KEY: 'secret-anthropic', CODEX_THREAD_ID: 'secret-thread' }

function jobIn(env: NodeJS.ProcessEnv): ReturnType<typeof keepAliveJob> {
  return keepAliveJob({ label: 'dev.shop', repository: '/work/shop', home: HOME, clientHomes: clientHomesIn(env), path: '/usr/bin:/bin', busDb: `${BUS_DIR}.db`, log: `${BUS_DIR}/keep.log`, account: 'octo', startedMark: startedMarkOf(BUS_DIR) })
}

describe.each(SYSTEMS.map(system => [system.platform, system] as const))('the keep-alive on %s', (_, { keepAlive }) => {
  const textOf = (env: NodeJS.ProcessEnv): string => keepAlive.files(jobIn(env)).map(file => file.text).join('\n')

  it('carries HOME, a set CODEX_HOME, PATH, the bus and the account, and no token', () => {
    const { text } = keepAlive.files(jobIn({ ...TOKENS, CODEX_HOME: CLIENT_HOME }))[0]!
    const values = { HOME, CODEX_HOME: CLIENT_HOME, PATH: '/usr/bin:/bin', [BUS_DB_VARIABLE]: `${BUS_DIR}.db`, [GH_ACCOUNT_VARIABLE]: 'octo' }
    for (const [name, value] of Object.entries(values))
      expect(keepAlive.valueIn(text, name), name).toBe(value)
    const whole = textOf({ ...TOKENS, CODEX_HOME: CLIENT_HOME })
    for (const [name, secret] of Object.entries(TOKENS)) {
      expect(whole).not.toContain(name)
      expect(whole).not.toContain(secret)
    }
  })

  it('names no CODEX_HOME that is not set or is not a folder path', () => {
    for (const env of [{}, { CODEX_HOME: '' }, { CODEX_HOME: 'sk-a-token' }])
      expect(textOf(env)).not.toContain('CODEX_HOME')
  })

  it('runs the one shared command, only while the start mark stands', () => {
    const text = textOf({})
    expect(text.replaceAll(/["<>/]|string|\s+/g, ' ')).toMatch(/construct-factory\s+--hold/)
    expect(text).toContain(startedMarkOf(BUS_DIR))
  })
})

describe('the files and the commands of each keeper', () => {
  it('launchd takes one agent, in the folder of agents the owner checkout names too', () => {
    expect(LAUNCHD.files(jobIn({})).map(({ file }) => file)).toEqual([path.join(HOME, LAUNCH_AGENTS, 'dev.shop.plist')])
    expect(LAUNCHD.load('dev.shop', HOME, 501).map(({ program, args }) => [program, args[0]])).toEqual([['launchctl', 'enable'], ['launchctl', 'bootout'], ['launchctl', 'bootstrap']])
  })

  it('systemd takes a user service raised again after its exit and a path unit that starts it at the mark', () => {
    const [service, mark] = SYSTEMD.files(jobIn({})) as [{ file: string, text: string }, { file: string, text: string }]
    expect([service.file, mark.file]).toEqual([`${HOME}/.config/systemd/user/dev.shop.service`, `${HOME}/.config/systemd/user/dev.shop.path`])
    expect(service.text.split('\n')).toEqual(expect.arrayContaining(['ExecStart=/usr/bin/env "construct-factory" "--hold"', 'WorkingDirectory=/work/shop', `ConditionPathExists=${BUS_DIR}/factory.started`, 'Restart=always', 'RestartSec=20', 'KillMode=process', `Environment="HOME=${HOME}"`]))
    expect(mark.text.split('\n')).toEqual(expect.arrayContaining([`PathExists=${BUS_DIR}/factory.started`, 'Unit=dev.shop.service', 'WantedBy=default.target']))
    expect(SYSTEMD.load('dev.shop', HOME, 501).map(({ program, args }) => [program, ...args].join(' '))).toEqual(['systemctl --user daemon-reload', 'systemctl --user enable dev.shop.path', 'systemctl --user restart dev.shop.path', 'systemctl --user try-restart dev.shop.service'])
  })

  it('systemd is removed by stopping and disabling both units, deleting both files and a reload, as the documentation says', () => {
    const { beforeItsFilesGo, afterItsFilesGo } = SYSTEMD.removal('<label>', 501)
    const deleted = `rm ${SYSTEMD.files({ ...jobIn({}), label: '<label>', home: '~' }).map(({ file }) => file).sort().join(' ')}`
    const lineOf = ({ program, args }: SystemCommand): string => [program, ...args].join(' ')
    expect(beforeItsFilesGo.map(lineOf)).toEqual(['systemctl --user stop <label>.path <label>.service', 'systemctl --user disable <label>.path <label>.service'])
    expect(readFileSync(path.join(REPO, 'docs/cli.md'), 'utf8')).toContain([...beforeItsFilesGo.map(lineOf), deleted, ...afterItsFilesGo.map(lineOf)].join('\n'))
  })

  it('systemd reads a percent sign, a quotation mark and a backslash as they were given', () => {
    const odd = '/home/50% "of\\it"'
    const { text } = SYSTEMD.files(jobIn({ CODEX_HOME: odd }))[0]!
    expect(text).toContain('Environment="CODEX_HOME=/home/50%% \\"of\\\\it\\""')
    expect(SYSTEMD.valueIn(text, 'CODEX_HOME')).toBe(odd)
  })

  it('the task scheduler takes a script and a task that runs it every minute and never twice at once', () => {
    const [script, task] = TASK_SCHEDULER.files(jobIn({ CODEX_HOME: CLIENT_HOME })) as [{ file: string, text: string }, { file: string, text: string }]
    expect(script.text.split('\r\n')).toEqual(expect.arrayContaining([`if not exist "${BUS_DIR}/factory.started" exit /b 0`, `set "HOME=${HOME}"`, 'set "CODEX_HOME=/home/some one/100%% codex"', `call construct-factory --hold >>"${BUS_DIR}/keep.log" 2>&1`]))
    expect(task.text).toContain('<Interval>PT1M</Interval>')
    expect(task.text).toContain('<MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>')
    expect(task.text).toContain('dev.shop.cmd')
    expect(TASK_SCHEDULER.load('dev.shop', HOME, 0).map(({ program, args }) => [program, args[0]])).toEqual([['schtasks', '/Create'], ['schtasks', '/Run']])
    expect(TASK_SCHEDULER.load('dev.shop', HOME, 0)[0]!.args).toContain(task.file)
  })

  it('a value that would open a second line or leave its quotes is refused', () => {
    expect(() => SYSTEMD.files(jobIn({ CODEX_HOME: '/home/a\nExecStart=/bin/other' }))).toThrow('control character')
    expect(() => TASK_SCHEDULER.files(jobIn({ CODEX_HOME: '/home/a\r\nother' }))).toThrow('control character')
    expect(() => TASK_SCHEDULER.files(jobIn({ CODEX_HOME: '/home/a" & other' }))).toThrow('quotation mark')
  })
})

describe('installing the keep-alive', () => {
  let home: string
  let repository: string
  let ran: SystemCommand[]

  beforeEach(() => {
    const root = mkdtempSync(path.join(tmpdir(), 'keep-alive-'))
    home = path.join(root, 'home')
    repository = path.join(root, 'shop')
    mkdirSync(home)
    mkdirSync(repository)
    ran = []
  })

  afterEach(() => rmSync(path.dirname(home), { recursive: true, force: true }))

  function partsOf(over: Partial<KeepAliveParts> = {}): KeepAliveParts {
    return {
      platform: 'linux',
      home,
      uid: 501,
      path: '/usr/bin:/bin',
      busDb: path.join(home, '.construct', 'bus.db'),
      busDir: path.join(home, '.construct', 'bus'),
      env: { CODEX_HOME: CLIENT_HOME },
      launchctl: () => {
        throw new Error('launchctl was run on another system')
      },
      run: (command) => {
        ran.push(command)
        return { status: 0, stderr: '' }
      },
      ...over,
    }
  }

  const unit = (): string => SYSTEMD.fileOf(agentLabel(repository), home)

  it('on Linux writes the units, loads them, and a second install only finds them loaded', () => {
    expect(installKeepAlive(repository, INSTALLED, partsOf())).toMatchObject({ exitCode: 0, stderr: [] })
    expect(SYSTEMD.valueIn(readFileSync(unit(), 'utf8'), 'HOME')).toBe(home)
    expect(ran).toEqual(SYSTEMD.load(agentLabel(repository), home, 501))
    ran = []
    expect(installKeepAlive(repository, INSTALLED, partsOf()).stdout.join('\n')).toContain('already installed')
    expect(ran).toEqual([SYSTEMD.loaded(agentLabel(repository), 501)])
  })

  it('with no runner for the keeper nothing is written, and the start says that no keep-alive is installed', () => {
    const { run: _, ...withoutRunner } = partsOf()
    const result = installKeepAlive(repository, INSTALLED, withoutRunner)
    expect(result).toMatchObject({ exitCode: 0, stderr: [] })
    expect(result.stdout.join('\n')).toContain('no keep-alive is installed on linux')
    expect(existsSync(unit())).toBe(false)
  })

  it('construct-factory hands a runner to a keeper only when its row of the security invariants allows the programs of that keeper', () => {
    const row = readFileSync(path.join(REPO, 'architecture/security-invariants.md'), 'utf8').split('\n').find(line => line.startsWith('| `construct-factory`'))!
    const allowed = [.../Spawns only: ([^.]*)\./.exec(row)![1]!.matchAll(/`([^`]+)`/g)].map(match => match[1]!)
    expect(allowed).toContain('launchctl')
    for (const { platform, keepAlive } of SYSTEMS.filter(system => system.keepAlive !== LAUNCHD)) {
      const started = [...keepAlive.load('dev.shop', HOME, 501), keepAlive.loaded('dev.shop', 501)].map(({ program }) => program)
      const { run } = startKeepAliveParts(platform, 501, path.join(home, 'bus.db'), {})
      expect(run !== undefined, platform).toBe(started.every(program => allowed.includes(program)))
    }
  })

  it('a keeper that refuses is named, and the start of the factory is not called failed for it', () => {
    const refused = installKeepAlive(repository, INSTALLED, partsOf({ run: () => ({ status: 1, stderr: 'Failed to connect to bus\n' }) }))
    expect(refused.exitCode).toBe(0)
    expect(refused.stderr.join('\n')).toMatch(/systemctl --user daemon-reload was refused \(exit 1\): Failed to connect to bus; no keep-alive is loaded/)
  })

  it('on Linux a start keeps the recorded account, and an account in its environment replaces it', () => {
    installKeepAlive(repository, INSTALLED, partsOf({ env: { [GH_ACCOUNT_VARIABLE]: 'recorded' } }))
    const later: NodeJS.ProcessEnv = {}
    recallAccount(repository, partsOf({ env: later }))
    expect(later[GH_ACCOUNT_VARIABLE]).toBe('recorded')
    const chosen: NodeJS.ProcessEnv = { [GH_ACCOUNT_VARIABLE]: 'chosen' }
    recallAccount(repository, partsOf({ env: chosen }))
    expect(chosen[GH_ACCOUNT_VARIABLE]).toBe('chosen')
  })

  it('the agent of the owner checkout carries the folders it is given', () => {
    const installed = path.join(home, LAUNCH_AGENTS, `${OWNER_AGENT}.plist`)
    const result = runAgentCommand({ factoryDir: REPO, tokenSource: 'gh auth token', apply: true }, {
      template: readFileSync(path.join(REPO, OWNER_AGENT_FILE), 'utf8'),
      home,
      uid: 501,
      clientFolders: { HOME: home, CODEX_HOME: CLIENT_HOME },
      startedMarkOf: () => '/mark',
      diff: () => ({ status: 1, stdout: '', stderr: '' }),
      launchctl: () => ({ status: 0, stderr: '' }),
    })
    expect(result.exitCode, result.stderr.join('\n')).toBe(0)
    const text = readFileSync(installed, 'utf8')
    expect(text).toContain(`<key>HOME</key>\n\t\t<string>${home}</string>`)
    expect(text).toContain(`<key>CODEX_HOME</key>\n\t\t<string>${CLIENT_HOME}</string>`)
    expect(text).toContain('<string>/bin/zsh</string>')
  })
})
