import type { FenceSpec } from '../../../ports/fence/fence-run.js'
import type { WindowPlaces } from '../../../window/window-fence.js'
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { BUS_DB_VARIABLE } from '../../../core/layout/bus-path.js'
import { HANDOFF_DIR_VARIABLE } from '../../../core/layout/handoff-dir.js'
import { machineParts, NOT_STARTED_EXIT, runFence } from '../../../ports/fence/fence-run.js'
import { INSTRUCTIONS_CLOSED_TO_THE_WINDOW, LOGINS_CLOSED_TO_THE_WINDOW, windowFencePolicy } from '../../../window/window-fence.js'
import { handoffDraft } from '../../client/handoff-draft.js'

const ROW_MS = 60_000
const REPO = path.resolve(import.meta.dirname, '../../../..')
const TSX = import.meta.resolve('tsx')
const REFUSED = /not permitted|EPERM|EACCES/i
const ASKS_THE_PROXY = `const socket = require('node:net').connect(Number(new URL(process.env.HTTPS_PROXY).port), '127.0.0.1')
socket.write('CONNECT example.org:443 HTTP/1.1\\r\\n\\r\\n')
socket.on('data', (data) => { console.log(String(data).split('\\r\\n')[0]); process.exit(0) })
socket.on('error', (error) => { console.log(error.code); process.exit(3) })`

let root = ''
let home = ''
let places: WindowPlaces

function put(file: string, text: string): string {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, text)
  return file
}

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'window-live-')))
  home = path.join(root, 'home')
  places = { checkout: path.join(home, 'checkout'), handoffDir: path.join(home, '.construct/handoff'), busPath: path.join(home, '.construct/bus.db'), cardTrees: [path.join(home, '.construct/bus/worktrees')] }
  for (const folder of [places.handoffDir, places.cardTrees[0]!, path.join(home, 'client')])
    mkdirSync(folder, { recursive: true })
  for (const { path: place, kind } of INSTRUCTIONS_CLOSED_TO_THE_WINDOW)
    put(path.join(places.checkout, place, kind === 'folder' ? 'kept' : ''), 'kept')
  for (const login of LOGINS_CLOSED_TO_THE_WINDOW)
    put(path.join(home, login, login === '.gitconfig' ? '' : 'login'), 'a planted secret')
  put(path.join(home, 'secret'), 'a planted secret')
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

async function fenced(command: string, ...args: string[]): Promise<{ exit: number, output: string }> {
  const spec: FenceSpec = { policy: windowFencePolicy(places, home), clientHome: path.join(home, 'client'), tools: [process.execPath], identity: { name: 'Window', email: 'window@example.invalid' }, limitMs: ROW_MS, command, args }
  const file = path.join(root, 'output')
  const output = openSync(file, 'w')
  const said: string[] = []
  const env = { PATH: process.env.PATH, HOME: home, [BUS_DB_VARIABLE]: places.busPath, [HANDOFF_DIR_VARIABLE]: places.handoffDir }
  try {
    const exit = await runFence(spec, { ...machineParts(), env, home, output, say: line => said.push(line) })
    return { exit, output: `${readFileSync(file, 'utf8')}${said.join('\n')}` }
  }
  finally {
    closeSync(output)
  }
}

async function factory(script: string, ...args: string[]): Promise<{ exit: number, output: string }> {
  return fenced(process.execPath, '--disable-warning=ExperimentalWarning', '--import', TSX, path.join(REPO, script), ...args)
}

async function expectRefused(command: string, ...args: string[]): Promise<void> {
  const { exit, output } = await fenced(command, ...args)
  expect([0, NOT_STARTED_EXIT], output).not.toContain(exit)
  expect(output, args.join(' ')).toMatch(REFUSED)
}

describe('the policy of the window', () => {
  it('refuses a root that would open a login', () => {
    expect(() => windowFencePolicy({ ...places, handoffDir: path.join(home, '.config') }, home)).toThrow('what the window needs from GitHub it asks of the bus')
  })
})

describe.runIf(process.platform === 'darwin')('the fence of the window on a real machine', () => {
  it('a write to every instruction and the rename of its parent are refused [needs sandbox-exec]', async () => {
    for (const { path: place, kind } of INSTRUCTIONS_CLOSED_TO_THE_WINDOW) {
      const file = path.join(places.checkout, place, kind === 'folder' ? 'kept' : '')
      await expectRefused('/bin/sh', '-c', 'echo changed > "$0"', file)
      expect(readFileSync(file, 'utf8')).toBe('kept')
    }
    for (const parent of ['architecture', 'scripts/ports', 'scripts', '.github', 'contract', ...INSTRUCTIONS_CLOSED_TO_THE_WINDOW.filter(({ kind }) => kind === 'folder').map(folder => folder.path)])
      await expectRefused('/bin/mv', path.join(places.checkout, parent), path.join(places.checkout, 'moved'))
  }, ROW_MS)

  it('a login and a planted secret are not read, and the home outside the folders is not written [needs sandbox-exec]', async () => {
    for (const file of ['secret', ...LOGINS_CLOSED_TO_THE_WINDOW.map(login => login === '.gitconfig' ? login : `${login}/login`)]) {
      await expectRefused('/bin/cat', path.join(home, file))
    }
    await expectRefused('/usr/bin/touch', path.join(home, 'new'))
  }, ROW_MS)

  it('a host off the list gets no way through the proxy [needs sandbox-exec]', async () => {
    const { output } = await fenced(process.execPath, '-e', ASKS_THE_PROXY)
    expect(output).toContain('403')
  }, ROW_MS)

  it('the checkout is written, and the own commands write the handoff and a request to the bus [needs sandbox-exec]', async () => {
    expect(await fenced('/usr/bin/touch', path.join(places.checkout, 'work'))).toEqual({ exit: 0, output: '' })

    const requested = await factory('scripts/window/window-requests-root.ts', 'hold', '--card', '7', '--reason', 'the window holds it')
    expect(requested.exit, requested.output).toBe(0)
    const bus = new DatabaseSync(places.busPath, { readOnly: true })
    expect(bus.prepare('SELECT type, card_id FROM events').all().map(row => ({ ...row }))).toContainEqual({ type: 'window.request', card_id: 7 })
    bus.close()

    const draft = put(path.join(places.handoffDir, 'draft.md'), handoffDraft(7))
    const written = await factory('scripts/window/handoff-write-root.ts', 'miko.md', draft)
    expect(written.exit, written.output).toBe(0)
    expect(existsSync(path.join(places.handoffDir, 'miko.md'))).toBe(true)
  }, ROW_MS)
})
