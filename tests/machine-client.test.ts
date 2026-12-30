import type { ClientRecord } from '../src/client-record.js'
import type { ClientGiven, ClientResult } from '../src/commands/client.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CLIENTS_FILE_NAME } from '../src/client-record.js'
import { runAttach, runAttachUpgrade } from '../src/commands/attach/index.js'
import { CLIENT_EXIT, printClient, runClient } from '../src/commands/client.js'
import { runDoctor } from '../src/commands/doctor/index.js'
import { runInit } from '../src/commands/init.js'
import { LIMIT_DIR_VARIABLE } from '../src/commands/limit.js'
import { CLIENT_DESCRIPTIONS_DIR, MANIFEST_FILE, MANIFEST_VERSION } from '../src/manifest.js'
import { createUi } from '../src/ui/console.js'
import { LORE, PLAIN_LORE } from '../src/ui/lore/index.js'
import { resolveTheme } from '../src/ui/theme.js'

const FOREIGN = {
  'other-client': { home: '/homes/other' },
  'checkouts': { '/somewhere/else': { id: 'other-client', provider: 'far', model: 'm', roles: { review: 'claude' } } },
  'providers': { far: { host: 'api.example.com', keyVariable: 'FAR_KEY' } },
}
const SHARED: ClientRecord = { id: 'codex', model: 'some-model', roles: { window: 'claude' } }
const IDENTITY = '[user]\n\tname = A Person\n\temail = "person@example.invalid" # work\n'
const HOSTS = 'github.com:\n    user: a-person\n    git_protocol: https\n'

let scratch = ''
let home = ''
let machine = ''
let root = ''
let printed = ''

const ui = createUi(resolveTheme({ plain: true }), (text) => {
  printed += text
})

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'machine-client-')))
  home = path.join(scratch, 'home')
  machine = path.join(scratch, 'machine')
  root = path.join(scratch, 'repository')
  mkdirSync(home)
  mkdirSync(root)
  execFileSync('git', ['init', '-q'], { cwd: root })
  vi.stubEnv('HOME', home)
  vi.stubEnv(LIMIT_DIR_VARIABLE, machine)
  printed = ''
})

afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(scratch, { recursive: true, force: true })
})

function env(more: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return { [LIMIT_DIR_VARIABLE]: machine, GIT_CONFIG_SYSTEM: path.join(scratch, 'no-system-config'), ...more }
}

function client(given: ClientGiven = {}, more: NodeJS.ProcessEnv = {}): ClientResult {
  return runClient(root, given, { env: env(more), home })
}

function reasonOf(result: ClientResult): string {
  return result.kind === 'refused' ? result.reasonIn(PLAIN_LORE) : `not refused: ${result.kind}`
}

function printedBy(result: ClientResult): string {
  printed = ''
  printClient(ui, result)
  return printed
}

function file(): string {
  return path.join(machine, CLIENTS_FILE_NAME)
}

function stored(): Record<string, unknown> {
  return JSON.parse(readFileSync(file(), 'utf8')) as Record<string, unknown>
}

function entry(): unknown {
  return (stored().checkouts as Record<string, unknown>)[root]
}

function machineHolds(content: unknown): void {
  mkdirSync(machine, { recursive: true })
  writeFileSync(file(), typeof content === 'string' ? content : JSON.stringify(content))
}

function repositoryNames(record: unknown): string {
  const text = JSON.stringify({ manifestVersion: MANIFEST_VERSION, client: record }, null, 2)
  writeFileSync(path.join(root, MANIFEST_FILE), text)
  return text
}

describe('construct client shows what is in force and where it comes from', () => {
  it('writes nothing with no flag, and names the file, the checkout and the default', () => {
    const result = client()
    expect(result.kind).toBe('shown')
    const output = printedBy(result)
    for (const said of [file(), 'not there yet', root, 'claude — from the default', 'auto — from the default'])
      expect(output).toContain(said)
    expect(existsSync(machine)).toBe(false)
  })

  it('names each source: the entry, construct.json and a role that differs', () => {
    repositoryNames(SHARED)
    expect(printedBy(client())).toContain('Client: codex — from the client branch of construct.json')
    machineHolds({ checkouts: { [root]: { id: 'claude', roles: { review: 'codex' } } }, codex: { home: '/homes/codex' }, claude: { home: '/homes/here' } })
    const output = printedBy(client())
    expect(output).toContain('Client: claude — from this checkout\'s entry')
    expect(output).toContain('Client for review: codex — from this checkout\'s entry')
    expect(output).toContain('Model: auto — from the default')
    expect(output).toContain('Model for review: some-model — from the client branch of construct.json')
    expect(output).toContain('/homes/here')
    expect(output).not.toContain('Client for launch')
  })
})

describe('construct client writes only the entry of this checkout', () => {
  it('keeps every entry it does not own and leaves the repository clean', () => {
    machineHolds(FOREIGN)
    expect(client({ id: 'codex', model: 'gpt', roles: 'window=claude,review=claude' })).toMatchObject({ kind: 'written', switched: false })
    expect(entry()).toEqual({ id: 'codex', model: 'gpt', roles: { window: 'claude', review: 'claude' } })
    expect(client({ provider: 'far', home: '/homes/codex' }).kind).toBe('written')
    expect(stored()).toEqual({
      ...FOREIGN,
      codex: { home: '/homes/codex' },
      checkouts: { ...FOREIGN.checkouts, [root]: { id: 'codex', provider: 'far', model: 'gpt', roles: { window: 'claude', review: 'claude' } } },
    })
    expect(readdirSync(machine)).toEqual([CLIENTS_FILE_NAME])
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' })).toBe('')
  })

  it('a home alone names the client in force and adds no entry of the checkout', () => {
    client({ home: '/homes/here' })
    expect(stored()).toEqual({ claude: { home: '/homes/here' }, checkouts: {}, providers: {} })
  })

  it('a move to another client drops the model of the earlier one, says so and keeps the roles', () => {
    client({ model: 'opus', roles: 'review=codex' })
    const moved = client({ id: 'codex' })
    expect(entry()).toEqual({ id: 'codex', roles: { review: 'codex' } })
    expect(printedBy(moved)).toContain('dropped')
    client({ model: 'gpt' })
    client({ id: 'codex' })
    expect(entry()).toMatchObject({ model: 'gpt' })
  })

  it('takes a client that is described beside construct.json', () => {
    mkdirSync(path.join(root, CLIENT_DESCRIPTIONS_DIR))
    writeFileSync(path.join(root, CLIENT_DESCRIPTIONS_DIR, 'described.json'), '{}')
    expect(client({ id: 'described' }).kind).toBe('written')
  })

  const REFUSED: [string, ClientGiven, string][] = [
    ['an unknown client', { id: 'no-such-client' }, 'no-such-client'],
    ['an unknown client of a role', { roles: 'review=no-such-client' }, 'no-such-client'],
    ['the name of a branch', { id: 'checkouts' }, 'names a branch'],
    ['the name of the other branch', { roles: 'review=providers' }, 'names a branch'],
    ['an unknown role', { roles: 'lunch=codex' }, 'launch, answer, review, window'],
    ['a role with no client', { roles: 'review' }, '--role takes'],
    ['an empty value', { model: '' }, '--model takes a value'],
    ['a relative home', { home: 'homes/x' }, 'absolute'],
    ['a provider with no model', { provider: 'far' }, 'with no model'],
    ['a carry-over with another value', { carryOver: true, id: 'codex' }, '--carry-over'],
  ]

  it.each(REFUSED)('refuses %s and writes nothing', (_what, given, why) => {
    const result = client(given)
    expect(reasonOf(result)).toContain(why)
    expect(printClient(ui, result)).toBe(CLIENT_EXIT.refused)
    expect(existsSync(file())).toBe(false)
  })

  it('refuses a malformed file by its path and field and does not write over it', () => {
    const broken = JSON.stringify({ checkouts: { [root]: { modle: 'x' } } })
    machineHolds(broken)
    for (const given of [{}, { id: 'codex' }, { carryOver: true }])
      expect(reasonOf(client(given))).toMatch(/clients\.json is refused: checkouts\[.*\]\.modle is not a field/)
    expect(readFileSync(file(), 'utf8')).toBe(broken)
  })

  it('refuses a malformed client branch of construct.json instead of showing the default', () => {
    repositoryNames({ clientId: 'codex' })
    expect(reasonOf(client())).toContain('client.clientId is not a field')
  })

  it('takes the sentence of every refusal from the lore it prints with, and both twins hold it', () => {
    const given = REFUSED.map(([, value]) => client(value))
    repositoryNames({ clientId: 'codex' })
    const malformedBranch = client()
    machineHolds('{')
    const malformedMachineFile = client()
    expect(reasonOf(malformedMachineFile)).toContain(`${file()} is refused: it is not valid JSON`)
    for (const result of [...given, malformedBranch, malformedMachineFile]) {
      const asked: string[] = []
      const watched = new Proxy(PLAIN_LORE, {
        get: (lore, key, receiver) => {
          asked.push(String(key))
          return Reflect.get(lore, key, receiver) as unknown
        },
      })
      expect(result.kind === 'refused' && result.reasonIn(watched)).toBeTypeOf('string')
      expect(asked).toHaveLength(1)
      expect(LORE).toHaveProperty(asked[0]!)
    }
  })
})

describe('the carry-over of the client branch', () => {
  it('copies it once, leaves construct.json as it is and prints the lines a person may remove', () => {
    const before = repositoryNames(SHARED)
    machineHolds(FOREIGN)
    const carried = client({ carryOver: true })
    expect(carried.kind).toBe('carried')
    expect(entry()).toEqual(SHARED)
    expect(stored()).toMatchObject({ 'other-client': FOREIGN['other-client'], 'providers': FOREIGN.providers })
    const output = printedBy(carried)
    for (const line of ['"client": {', '"id": "codex"', '"window": "claude"'])
      expect(output).toContain(line)
    client({ id: 'claude' })
    const again = client({ carryOver: true })
    expect(again.kind).toBe('kept')
    expect(printedBy(again)).toContain('was not overwritten')
    expect(entry()).toMatchObject({ id: 'claude' })
    expect(readFileSync(path.join(root, MANIFEST_FILE), 'utf8')).toBe(before)
  })

  it('finds construct.json in a subfolder, from the folder itself, from below it and from a card tree', () => {
    const app = path.join(root, 'packages', 'app')
    mkdirSync(path.join(app, 'src'), { recursive: true })
    writeFileSync(path.join(app, MANIFEST_FILE), JSON.stringify({ manifestVersion: MANIFEST_VERSION, client: { id: 'codex' } }))
    const tree = path.join(scratch, 'tree')
    const git = (...args: string[]): unknown => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: root })
    git('add', '-A')
    git('commit', '-qm', 'base')
    git('worktree', 'add', '-q', tree)
    writeFileSync(path.join(tree, 'packages', 'app', MANIFEST_FILE), JSON.stringify({ manifestVersion: MANIFEST_VERSION, client: { id: 'claude' } }))
    for (const dir of [app, path.join(app, 'src'), path.join(tree, 'packages', 'app')])
      expect(runClient(dir, {}, { env: env(), home }), dir).toMatchObject({ reading: { here: { client: { id: 'codex', idFrom: 'repository' } } } })
    expect(client()).toMatchObject({ reading: { here: { client: { id: 'claude', idFrom: 'default' } } } })
    expect(runClient(app, { carryOver: true }, { env: env(), home }).kind).toBe('carried')
    expect(entry()).toEqual({ id: 'codex' })
  })

  it('has nothing to carry where construct.json names no client', () => {
    expect(client({ carryOver: true }).kind).toBe('nothing-to-carry')
    expect(existsSync(file())).toBe(false)
  })
})

describe('init and attach take --client', () => {
  const init = { preset: 'node-library', yes: true, dryRun: false } as const

  it('init writes the entry of the machine and nothing of it into construct.json', async () => {
    expect((await runInit(ui, { ...init, dir: root, client: 'codex' })).status).toBe('done')
    expect(entry()).toEqual({ id: 'codex' })
    expect(JSON.parse(readFileSync(path.join(root, MANIFEST_FILE), 'utf8'))).not.toHaveProperty('client')
    expect(printed).toContain(file())
  })

  it('attach writes the same entry, and so does its upgrade', async () => {
    writeFileSync(path.join(root, 'package.json'), '{"name":"x","scripts":{"quality":"true"}}')
    expect((await runAttach(ui, { dir: root, harness: 'none', yes: true, client: 'codex' })).status).toBe('done')
    expect(entry()).toEqual({ id: 'codex' })
    expect((await runAttachUpgrade(ui, { dir: root, yes: true, client: 'claude' })).status).toBe('done')
    expect(entry()).toEqual({ id: 'claude' })
  })

  it('without the flag, on a dry run and after a refusal neither writes the machine file', async () => {
    await runInit(ui, { ...init, dir: root, client: 'codex', dryRun: true })
    await runInit(ui, { ...init, dir: root })
    expect((await runAttach(ui, { dir: path.join(scratch, 'home'), harness: 'none', yes: true, client: 'codex' })).status).toBe('refused')
    expect(existsSync(file())).toBe(false)
  })

  it('an unknown client stops both before they write anything', async () => {
    await expect(runInit(ui, { ...init, dir: root, client: 'no-such-client' })).rejects.toThrow('no-such-client')
    await expect(runAttach(ui, { dir: root, harness: 'none', yes: true, client: 'no-such-client' })).rejects.toThrow('no-such-client')
    expect(readdirSync(root)).toEqual(['.git'])
  })
})

describe('what is missing under another HOME is named with its step', () => {
  const STEPS = { name: 'git config --global user.name', email: 'git config --global user.email', login: 'gh auth login' }

  function stepsNamed(more: NodeJS.ProcessEnv = {}): string[] {
    const output = printedBy(client({}, more))
    return Object.entries(STEPS).filter(([, step]) => output.includes(step)).map(([name]) => name)
  }

  it('an empty HOME misses the name, the email and the login, and gets none of them', () => {
    expect(stepsNamed()).toEqual(['name', 'email', 'login'])
    expect(readdirSync(home)).toEqual([])
  })

  it('reads them where git and gh do: the home, an included file, the checkout and the variables', () => {
    writeFileSync(path.join(home, '.gitconfig'), '[include]\n\tpath = ~/work.config\n')
    writeFileSync(path.join(home, 'work.config'), IDENTITY)
    mkdirSync(path.join(home, '.config', 'gh'), { recursive: true })
    writeFileSync(path.join(home, '.config', 'gh', 'hosts.yml'), HOSTS)
    expect(stepsNamed()).toEqual([])
    expect(stepsNamed({ GIT_CONFIG_GLOBAL: path.join(scratch, 'none'), GH_CONFIG_DIR: scratch })).toEqual(['name', 'email', 'login'])
    writeFileSync(path.join(root, '.git', 'config'), '[user] name = Local\n[user "x"]\n[other]\n\temail = a@b\n')
    expect(stepsNamed({ GIT_CONFIG_GLOBAL: '', GH_TOKEN: 't' })).toEqual(['email'])
    expect(stepsNamed({ GIT_CONFIG_GLOBAL: '', GIT_AUTHOR_EMAIL: 'a@b', GIT_COMMITTER_EMAIL: 'a@b', GH_TOKEN: 't' })).toEqual([])
  })

  it('names the variable of the provider while it is not set, and a provider the file does not hold', () => {
    machineHolds({ ...FOREIGN, checkouts: { [root]: { provider: 'far', model: 'm' } } })
    const unset = printedBy(client())
    expect(unset).toContain('export FAR_KEY')
    expect(unset).toContain('far at api.example.com')
    const set = printedBy(client({}, { FAR_KEY: 'the-key-itself' }))
    expect(set).not.toContain('export FAR_KEY')
    expect(set).not.toContain('the-key-itself')
    machineHolds({ checkouts: { [root]: { provider: 'near' } } })
    const unknown = printedBy(client())
    expect(unknown).toContain('the provider near is not in')
    expect(unknown).toContain('the provider near stands with no model')
  })

  it('names a client of construct.json that nothing here carries', () => {
    repositoryNames({ id: 'gone' })
    expect(printedBy(client())).toContain('no adapter and no description for the client gone')
  })

  it('the machine folder follows HOME when the variable is not set', () => {
    const result = runClient(root, {}, { env: {}, home })
    expect(result).toMatchObject({ reading: { here: { file: path.join(home, '.construct', 'machine', CLIENTS_FILE_NAME) } } })
  })
})

describe('doctor names the source of the client', () => {
  it('reads the entry, then construct.json, and names a refused machine file without failing the repository', async () => {
    await runInit(ui, { dir: root, preset: 'node-library', yes: true, dryRun: false })
    const read = (): unknown => {
      const report = runDoctor(root)
      return report === null || 'state' in report ? report : { ok: report.ok, client: report.client, unknown: report.unknownClients }
    }
    const { ok } = read() as { ok: boolean }
    expect(read()).toMatchObject({ client: { name: 'claude', from: 'default' }, unknown: [] })
    machineHolds({ checkouts: { [root]: { id: 'gone' } } })
    expect(read()).toMatchObject({ ok, client: { name: 'gone', from: 'machine', file: file() }, unknown: ['gone'] })
    machineHolds('{')
    expect(read()).toMatchObject({ ok, client: { kind: 'refused', file: file(), why: 'it is not valid JSON' } })
  })
})
