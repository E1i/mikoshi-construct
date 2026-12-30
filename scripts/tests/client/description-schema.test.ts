import type { ClientAdapter, Refusal } from '../../ports/client/contract.js'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CLIENT_DESCRIPTIONS_DIR, DEFAULT_CLIENT_MODEL } from '../../../src/client-record.js'
import { MANIFEST_FILE } from '../../../src/manifest.js'
import { checkoutOfLinkedTree } from '../../core/layout/bus-path.js'
import { codexAdapter } from '../../ports/client/codex/adapter.js'
import { BUILT_IN_DESCRIPTIONS, describedClientsIn } from '../../ports/client/described/descriptions.js'
import { ENV_NAMES_OF_THE_CORE, parsedDescription } from '../../ports/client/described/schema.js'
import { ClientPort, describedClientsOf, isVariableOfAnyClient, sessionOfAnyClient } from '../../ports/client/index.js'
import { PREPARE_ENV_KEYS } from '../../ports/session.js'
import { shiftFencePolicy } from '../../ports/shift-settings.js'
import { clientPortOf } from '../../window/loop.js'
import { claudeClient } from './claude-client.js'
import { descriptionOf, rawDescription } from './described-clients.js'

type Raw = Record<string, unknown>

const OPENCODE = rawDescription('described-opencode')
const STREAM = OPENCODE.stream as Raw
const USAGE = STREAM.usage as Raw

function refusalOf(raw: unknown): string {
  const parsed = parsedDescription(raw)
  return 'kind' in parsed ? parsed.reason : 'not refused'
}

function withVariable(name: string, subfolder = 'data'): Raw {
  return { folder: { path: '.a', variables: [{ name, subfolder }] } }
}

describe('what a description may say', () => {
  it('both fixtures are taken, and no built-in one ships yet', () => {
    expect(refusalOf(OPENCODE)).toBe('not refused')
    expect(refusalOf(rawDescription('described-codex'))).toBe('not refused')
    expect(BUILT_IN_DESCRIPTIONS).toEqual([])
  })

  it.each<[string, Raw]>([
    ['script', { script: 'x' }],
    ['folder.home', { folder: { path: '.a', variables: [{ name: 'A_HOME', subfolder: '' }], home: '/' } }],
    ['stream.regex', { stream: { ...STREAM, regex: '.*' } }],
    ['stream.usage.expression', { stream: { ...STREAM, usage: { ...USAGE, expression: 'a+b' } } }],
    ['stream.usage.counts.total', { stream: { ...STREAM, usage: { ...USAGE, counts: { ...(USAGE.counts as Raw), total: 'a' } } } }],
  ])('refuses the unknown key %s by its name', (field, over) => {
    expect(refusalOf({ ...OPENCODE, ...over })).toMatch(new RegExp(`^${field.replaceAll('.', '\\.')} is not a field of a description`))
  })

  it.each<[string, Raw, string]>([
    ['start[0]', { start: ['run;ls', '{prompt}'] }, 'holds a shell character'],
    ['start[0]', { start: ['$(ls)', '{prompt}'] }, 'holds a shell character'],
    ['start[0]', { start: ['a b', '{prompt}'] }, 'holds a shell character'],
    ['start[0]', { start: ['`ls`', '{prompt}'] }, 'holds a shell character'],
    ['start[0]', { start: ['>out', '{prompt}'] }, 'holds a shell character'],
    ['start[0]', { start: ['{home}', '{prompt}'] }, 'names the place {home}'],
    ['start', { start: ['run'] }, 'holds no word with {prompt}'],
    ['start', { start: ['-s', '{session}', '{prompt}'] }, 'names its session itself'],
    ['start[1]', { start: ['-m', '{model}', '{prompt}'] }, 'stands in a group'],
    ['start[0]', { start: [['{prompt}']] }, 'is a group'],
    ['resume', { resume: ['run', '{prompt}'] }, 'holds no word with {session}'],
    ['version[0]', { version: ['{tree}'] }, 'is not a plain word'],
    ['sandboxOff', { sandboxOff: ['--yolo'] }, 'which start does not hold'],
    ['program', { program: '/usr/bin/opencode' }, 'with no path'],
    ['program', { program: '../opencode' }, 'with no path'],
    ['program', { program: 'zsh' }, 'a shell or a program that runs another'],
    ['program', { program: 'npx' }, 'a shell or a program that runs another'],
    ['folder.path', { folder: { path: '../elsewhere', variables: [{ name: 'A_HOME', subfolder: '' }] } }, 'leaves the folder'],
    ['folder.path', { folder: { path: '.', variables: [{ name: 'A_HOME', subfolder: '' }] } }, 'leaves the folder'],
    ['folder.path', { folder: { path: '/etc', variables: [{ name: 'A_HOME', subfolder: '' }] } }, 'is not a folder under'],
    ['folder.variables[0].subfolder', withVariable('A_HOME', 'data/../../..'), 'leaves the folder'],
    ['folder.variables[0].subfolder', withVariable('A_HOME', '/etc'), 'is not a folder under'],
    ['folder.variables[0].name', withVariable('PATH'), 'which the core sets itself'],
    ['folder.variables[0].name', withVariable('CONSTRUCT_BUS_DB'), 'which the core sets itself'],
    ['hosts[0]', { hosts: ['https://opencode.ai'] }, 'is not a plain host name'],
    ['hosts[0]', { hosts: ['*.opencode.ai'] }, 'is not a plain host name'],
    ['hosts[0]', { hosts: ['opencode.ai:443'] }, 'is not a plain host name'],
    ['hosts[0]', { hosts: ['127.0.0.1'] }, 'is not a plain host name'],
    ['prefixes[0]', { prefixes: ['P_'] }, 'takes in PATH'],
    ['prefixes[0]', { prefixes: ['CONSTRUCT_BUS_'] }, 'takes in CONSTRUCT_'],
    ['prefixes[0]', { prefixes: ['OPENCODE'] }, 'is not a prefix'],
    ['stream.end[0]', { stream: { ...STREAM, end: [{}] } }, 'names no condition'],
    ['stream.end[0].part.reason', { stream: { ...STREAM, end: [{ 'part.reason': ['stop'] }] } }, 'is not equal to'],
    ['stream.session.path', { stream: { ...STREAM, session: { when: {}, path: 'a[0]' } } }, 'is not a path of field names'],
    ['stream.usage.take', { stream: { ...STREAM, usage: { ...USAGE, take: 'first' } } }, 'is not one of last, sum'],
    ['stream.usage.cached', { stream: { ...STREAM, usage: { ...USAGE, cached: undefined } } }, 'is not given'],
    ['stream.limit.reset', { stream: { ...STREAM, limit: { openings: ['a'], reset: '(.*)' } } }, 'is not one of try-again-at'],
    ['id', { id: undefined }, 'is not given'],
    ['id', { id: '../x' }, 'is not an id'],
  ])('refuses %s: %j', (field, over, why) => {
    const refusal = refusalOf({ ...OPENCODE, ...over })
    expect(refusal.startsWith(`${field} `), refusal).toBe(true)
    expect(refusal).toContain(why)
  })

  it.each([null, [], 'text', 7])('refuses %j, which is no object', (raw) => {
    expect(refusalOf(raw)).toBe('the description is not an object')
  })

  it('a value it does not give is unmeasured and names its field', () => {
    const described = descriptionOf({ id: 'bare', program: 'bare', stream: {} })
    const { id: _id, program: _program, stream, ...rest } = described
    for (const [field, value] of Object.entries(rest))
      expect(value, field).toEqual({ unmeasured: `the description gives no ${field}` })
    for (const [field, value] of Object.entries(stream))
      expect(value, field).toEqual({ unmeasured: `the description gives no stream.${field}` })
  })

  it('the names of the core hold every variable a session is prepared with', () => {
    const own: readonly string[] = ENV_NAMES_OF_THE_CORE
    expect(PREPARE_ENV_KEYS.map(name => name.toUpperCase()).filter(name => !own.includes(name))).toEqual([])
  })
})

describe('where a description stands', () => {
  let root = ''
  let main = ''
  let cardTree = ''

  beforeEach(() => {
    root = realpathSync(mkdtempSync(path.join(tmpdir(), 'client-descriptions-')))
    main = path.join(root, 'main')
    cardTree = path.join(root, 'card')
    const git = (...args: string[]): unknown => execFileSync('git', ['-C', main, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { stdio: 'ignore' })
    mkdirSync(main)
    git('init', '-q')
    git('commit', '-q', '--allow-empty', '-m', 'first')
    git('worktree', 'add', '-q', cardTree)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    rmSync(root, { recursive: true, force: true })
  })

  function described(checkout: string, file: string, raw: unknown): void {
    mkdirSync(path.join(checkout, CLIENT_DESCRIPTIONS_DIR), { recursive: true })
    writeFileSync(path.join(checkout, CLIENT_DESCRIPTIONS_DIR, file), typeof raw === 'string' ? raw : JSON.stringify(raw))
  }

  function own(id: string, over: Raw = {}): Raw {
    return { ...OPENCODE, id, program: id, prefixes: [`${id.toUpperCase()}_`], ...over }
  }

  function clientOf(id: string, place = main): ClientAdapter | Refusal | undefined {
    return describedClientsOf(place).find(each => each.id === id)?.client
  }

  it('is read from the main checkout, also when the asker stands in a card tree', () => {
    described(main, 'mine.json', own('mine'))
    expect(clientOf('mine')).toMatchObject({ id: 'mine' })
    expect(clientOf('mine', cardTree)).toMatchObject({ id: 'mine' })
  })

  it('the settings of a session and the descriptions take the main checkout from one reading of the linked tree', () => {
    expect(checkoutOfLinkedTree(cardTree)).toBe(main)
    expect(checkoutOfLinkedTree(main)).toBeNull()
    expect(shiftFencePolicy(cardTree).reads).toContain(path.join(main, '.git', 'config'))
    for (const reader of ['shift-settings.ts', 'client/described/descriptions.ts'])
      expect(readFileSync(path.join(import.meta.dirname, '../../ports', reader), 'utf8'), reader).not.toMatch(/commondir|gitdir/)
  })

  it('is never read from a card tree', () => {
    described(cardTree, 'planted.json', own('planted'))
    expect(describedClientsOf(cardTree)).toEqual([])
    expect(clientPortOf(claudeClient).clientAdapterById('planted', cardTree)).toMatchObject({ kind: 'refused', reason: expect.stringContaining('no client adapter for id "planted"') as string })
  })

  it('may not take the id of an adapter or of a built-in client, nor stand under another name', () => {
    for (const id of [claudeClient.id, codexAdapter.id])
      described(main, `${id}.json`, own(id))
    described(main, 'other.json', own('mine'))
    for (const id of [claudeClient.id, codexAdapter.id])
      expect(clientOf(id)).toEqual({ kind: 'refused', reason: expect.stringContaining(`id is ${id}, which a client of the package already has`) as string })
    expect(clientOf('other')).toEqual({ kind: 'refused', reason: expect.stringContaining('id is mine') as string })
    described(main, 'shipped.json', own('shipped'))
    const withBuiltIn = describedClientsIn(main, [], { builtIn: [descriptionOf(own('shipped'))] })
    expect(withBuiltIn.filter(each => each.id === 'shipped').map(({ client }) => 'kind' in client)).toEqual([false, true])
    expect(clientPortOf(claudeClient).clientAdapterById(codexAdapter.id, main)).toBe(codexAdapter)
  })

  it('a malformed one is refused by its file and field and stops no other client', () => {
    described(main, 'bad.json', own('bad', { hosts: ['*'] }))
    described(main, 'cut.json', '{ "id": ')
    described(main, 'mine.json', own('mine'))
    expect(clientOf('bad')).toEqual({ kind: 'refused', reason: expect.stringContaining(`${CLIENT_DESCRIPTIONS_DIR}/bad.json is refused: hosts[0] `) as string })
    expect(clientOf('cut')).toMatchObject({ kind: 'refused', reason: expect.stringContaining('cut.json') as string })
    const port = clientPortOf(claudeClient)
    expect(port.clientAdapterById('mine', main)).toMatchObject({ id: 'mine' })
    expect(port.clientAdapterById('bad', main)).toMatchObject({ kind: 'refused', reason: expect.stringContaining('hosts[0]') as string })
    expect(port.clientForRoleIn(main, 'launch')).toMatchObject({ adapter: { id: claudeClient.id } })
  })

  it('a folder that cannot be listed is refused by its name and stops no adapter', () => {
    writeFileSync(path.join(main, CLIENT_DESCRIPTIONS_DIR), '')
    expect(describedClientsOf(main)).toEqual([{ id: CLIENT_DESCRIPTIONS_DIR, client: { kind: 'refused', reason: expect.stringContaining(CLIENT_DESCRIPTIONS_DIR) as string } }])
    expect(clientPortOf(claudeClient).clientForRoleIn(main, 'launch')).toMatchObject({ adapter: { id: claudeClient.id } })
  })

  it('the record of the checkout names it for a role, with its model and its process', () => {
    described(main, 'mine.json', own('mine'))
    writeFileSync(path.join(main, MANIFEST_FILE), JSON.stringify({ client: { model: 'a/b', roles: { answer: 'mine' } } }))
    const port = clientPortOf(claudeClient)
    expect(port.clientForRoleIn(main, 'answer')).toMatchObject({ adapter: { id: 'mine', recordedModel: 'a/b' }, model: 'a/b' })
    expect(port.processNamesIn(main)).toContain('mine')
    const unreadable = new ClientPort(claudeClient, () => ({ id: 'no-such-client', model: DEFAULT_CLIENT_MODEL }), undefined, describedClientsOf)
    expect(unreadable.processNamesIn(main)).toEqual(expect.arrayContaining([codexAdapter.id, 'mine']))
    expect(unreadable.clientForRoleIn(main, 'launch')).toMatchObject({ reason: expect.stringContaining('known: claude, codex, mine') as string })
  })

  it('the questions about any client take it as well', () => {
    vi.spyOn(process, 'cwd').mockReturnValue(cardTree)
    expect([isVariableOfAnyClient('MINE_KEY'), sessionOfAnyClient({ MINE_KEY: 'x' })]).toEqual([false, null])
    described(main, 'mine.json', own('mine'))
    expect(isVariableOfAnyClient('MINE_KEY')).toBe(true)
    expect(sessionOfAnyClient({ MINE_KEY: 'x' })).toContain('MINE_KEY')
    expect(isVariableOfAnyClient('PATH')).toBe(false)
  })
})
