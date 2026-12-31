import type { ClientRecord } from '../../../src/client-record.js'
import type { Invocation, Refusal, SessionSpec, WindowCommand } from '../../ports/client/contract.js'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { text } from 'node:stream/consumers'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { CLIENT_DESCRIPTIONS_DIR } from '../../../src/client-record.js'
import { MANIFEST_FILE, MANIFEST_VERSION } from '../../../src/manifest.js'
import { policyOf } from '../../policy/role-contract.js'
import { PROJECT_VARIABLE, WINDOW_COMMAND_VARIABLE, windowCommand } from '../../ports/client/claude/adapter.js'
import { codexAdapter, WINDOW_CENSUS_GAPS } from '../../ports/client/codex/adapter.js'
import { wakeUpOf } from '../../window/compact-start.js'
import { clientConfigIn, windowCommandIn } from '../../window/loop.js'
import { ENTRYPOINT_VARIABLE, HEADLESS_ENTRYPOINT } from '../../window/tab.js'
import { claudeClient } from './claude-client.js'
import { CLAUDE_VARIABLE, claudeCommand, DEFAULT_CLAUDE } from './claude-window.js'
import { rawDescription, verifiedClient } from './described-clients.js'

const LOOP_SOURCE = path.join(import.meta.dirname, '..', '..', 'window', 'loop.ts')
const LOOP_ROOT = path.join(import.meta.dirname, '..', '..', 'window', 'loop-root.ts')
const ADAPTER_FILE = /\/ports\/client\/[^/]+\/adapter\.js$/
const CLIENT_INDEX = '../ports/client/index.js'
const ADAPTER_BUILDER = 'claudeAdapterWith'
const CENSUS_ROWS_THE_TURN_FORM_LEAVES_OPEN = [8, 9, 15]
const CLIENT_INDEX_FILE = path.join(import.meta.dirname, '..', '..', 'ports', 'client', 'index.ts')
const CHILD_LIMIT_MS = 60_000
const WINDOW = path.join(import.meta.dirname, '..', '..', 'window')
const WINDOWLESS_CLIENT = verifiedClient('described-opencode').id
const WINDOW_CURE = 'construct client --role window=claude'

interface WindowRoot {
  file: string
  args: string[]
  exit: number
}

const WINDOW_ROOTS: readonly WindowRoot[] = [
  { file: 'turn-watch-root.ts', args: [], exit: 0 },
  { file: 'compact-start-root.ts', args: [], exit: 0 },
  { file: 'pre-compact-root.ts', args: [], exit: 0 },
  { file: 'watch-root.ts', args: ['--once'], exit: 1 },
  { file: 'window-requests-root.ts', args: ['board'], exit: 1 },
  { file: 'exit-root.ts', args: [], exit: 1 },
  { file: 'handoff-write-root.ts', args: [], exit: 1 },
]

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function repositoryWith(client: ClientRecord | null): string {
  const root = mkdtempSync(path.join(tmpdir(), 'window-from-contract-'))
  roots.push(root)
  if (client !== null)
    writeFileSync(path.join(root, MANIFEST_FILE), JSON.stringify({ manifestVersion: MANIFEST_VERSION, client }))
  return root
}

function importsOf(source: string): string[] {
  return [...source.matchAll(/^import\s[^'"]*['"]([^'"]+)['"]/gm)].map(match => match[1]!)
}

function namesImportedFrom(source: string, file: RegExp): string[] {
  return [...source.matchAll(/^import \{([^}]*)\} from ['"]([^'"]+)['"]/gm)].filter(match => file.test(match[2]!)).flatMap(match => match[1]!.split(',').map(name => name.trim()).filter(name => name !== ''))
}

function opened(window: WindowCommand | Refusal): WindowCommand {
  if ('kind' in window)
    throw new Error(window.reason)
  return window
}

function windowSpec(): SessionSpec {
  return { kind: 'start', role: 'window', session: 'window-2155', cwd: '/tree', prompt: '', addDirs: [], pick: { model: null }, policy: policyOf('window') }
}

function windowInvocation(): Invocation {
  const result = claudeClient.invocation(windowSpec())
  if ('kind' in result)
    throw new Error(result.reason)
  return result
}

async function runRoot({ file, args }: WindowRoot, client: ClientRecord): Promise<{ status: number | null, stdout: string, stderr: string }> {
  const cwd = repositoryWith(client)
  mkdirSync(path.join(cwd, CLIENT_DESCRIPTIONS_DIR))
  writeFileSync(path.join(cwd, CLIENT_DESCRIPTIONS_DIR, `${WINDOWLESS_CLIENT}.json`), JSON.stringify(rawDescription('described-opencode')))
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', import.meta.resolve('tsx'), realpathSync(path.join(WINDOW, file)), ...args], { cwd, timeout: CHILD_LIMIT_MS, env: { ...process.env, HOME: cwd, CONSTRUCT_BUS_DB: path.join(cwd, 'bus.db'), CONSTRUCT_HANDOFF_DIR: cwd } })
  child.stdin.end()
  const [stdout, stderr, [status]] = await Promise.all([text(child.stdout), text(child.stderr), once(child, 'close') as Promise<[number | null]>])
  return { status, stdout, stderr }
}

function loopEntryWithTheWindow(command: string, variable: string): { status: number | null, stderr: string } {
  const root = repositoryWith(null)
  const actual = pathToFileURL(CLIENT_INDEX_FILE).href
  const port = path.join(root, 'port.mjs')
  const hook = path.join(root, 'hook.mjs')
  writeFileSync(port, `import { ClientPort as Actual } from ${JSON.stringify(actual)}
export * from ${JSON.stringify(actual)}
export class ClientPort extends Actual {
  windowCommandIn() { return { command: () => ${JSON.stringify(command)}, variable: ${JSON.stringify(variable)} } }
}
`)
  writeFileSync(hook, `import { registerHooks } from 'node:module'
registerHooks({ resolve: (specifier, context, next) => specifier === ${JSON.stringify(CLIENT_INDEX)} && context.parentURL?.split('?')[0].endsWith('/window/loop.ts')
  ? { url: ${JSON.stringify(pathToFileURL(port).href)}, shortCircuit: true }
  : next(specifier, context) })
`)
  const { status, stderr } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', import.meta.resolve('tsx'), '--import', pathToFileURL(hook).href, realpathSync(LOOP_ROOT)], { cwd: root, encoding: 'utf8', timeout: CHILD_LIMIT_MS, env: { ...process.env, HOME: root } })
  return { status, stderr }
}

describe('the window takes its command from the client contract', () => {
  it('loop takes the window command from the adapter client.roles.window names and takes nothing from an adapter file but the builder of the adapter its root hands down', () => {
    const source = readFileSync(LOOP_SOURCE, 'utf8')
    expect(namesImportedFrom(source, ADAPTER_FILE)).toEqual([])
    expect(importsOf(source)).toContain(CLIENT_INDEX)
    expect(namesImportedFrom(readFileSync(LOOP_ROOT, 'utf8'), ADAPTER_FILE)).toEqual([ADAPTER_BUILDER])

    const noWindow = { kind: 'refused', reason: expect.stringContaining((codexAdapter.window() as Refusal).reason) }
    expect(windowCommandIn(claudeClient, repositoryWith({ roles: { window: codexAdapter.id } }))).toEqual(noWindow)
    expect(opened(windowCommandIn(claudeClient, repositoryWith({ id: codexAdapter.id, roles: { window: claudeClient.id } }))).command).toBe(opened(claudeClient.window()).command)
    expect(windowCommandIn(claudeClient, repositoryWith({ id: codexAdapter.id }))).toEqual(noWindow)
    expect(opened(windowCommandIn(claudeClient, repositoryWith(null))).command).toBe(opened(claudeClient.window()).command)
    expect(windowCommandIn(claudeClient, repositoryWith({ roles: { window: 'no-such-client' } }))).toEqual({ kind: 'refused', reason: expect.stringContaining('no client adapter for id "no-such-client"') })
  })

  it('the window opens with the model the record names, and a recorded model that is not offered refuses it', () => {
    const recorded = opened(windowCommandIn(claudeClient, repositoryWith({ model: 'opus' })))
    expect(recorded.command({})).toBe(`${DEFAULT_CLAUDE} --model opus`)
    expect(recorded.command({ [CLAUDE_VARIABLE]: '/opt/the-owners-client' })).toBe('/opt/the-owners-client')
    expect(opened(claudeClient.window({ model: null, effort: 'high' })).command({})).toBe(`${DEFAULT_CLAUDE} --effort high`)
    expect(windowCommandIn(claudeClient, repositoryWith({ model: 'no-such-model' }))).toEqual({ kind: 'refused', reason: expect.stringContaining('the model no-such-model is not offered') })
  })

  it('every window root asks the port for the role window', async () => {
    const runs = await Promise.all(WINDOW_ROOTS.map(async root => ({ ...root, ...await runRoot(root, { id: claudeClient.id, roles: { window: WINDOWLESS_CLIENT } }) })))
    for (const { file, exit, status, stdout, stderr } of runs) {
      expect(namesImportedFrom(readFileSync(path.join(WINDOW, file), 'utf8'), ADAPTER_FILE), file).toEqual([])
      expect(stderr, file).toContain(WINDOW_CURE)
      expect([status, stdout], file).toEqual([exit, ''])
    }
  }, CHILD_LIMIT_MS)

  it('a hook root goes on when the record moves only another role off the window client', async () => {
    const hooks = WINDOW_ROOTS.filter(({ exit }) => exit === 0)
    const runs = await Promise.all(hooks.map(async root => ({ ...root, ...await runRoot(root, { roles: { launch: codexAdapter.id } }) })))
    for (const { file, status, stderr } of runs) {
      expect(status, file).toBe(0)
      expect(stderr, file).not.toContain(WINDOW_CURE)
    }
  }, CHILD_LIMIT_MS)

  it('the project root, the headless mark and the wake words are what each adapter states', () => {
    expect(claudeClient.projectRoot({ [PROJECT_VARIABLE]: '/repo' })).toBe('/repo')
    expect([{}, { [PROJECT_VARIABLE]: '' }].map(env => claudeClient.projectRoot(env))).toEqual([null, null])
    expect(claudeClient.isHeadless({ [ENTRYPOINT_VARIABLE]: HEADLESS_ENTRYPOINT })).toBe(true)
    expect([{}, { [ENTRYPOINT_VARIABLE]: 'cli' }].map(env => claudeClient.isHeadless(env))).toEqual([false, false])
    expect(wakeUpOf(claudeClient)).toContain('CronCreate on */15 * * * * with the prompt "D-275 pass", and Monitor on ')
    expect([codexAdapter.projectRoot({ [PROJECT_VARIABLE]: '/repo' }), wakeUpOf(codexAdapter)]).toEqual([null, null])
  })

  it('the root reader hands the port the model construct.json records, and auto when it records none', () => {
    expect(clientConfigIn(repositoryWith({ id: codexAdapter.id, model: 'opus' }), 'window')).toEqual({ id: codexAdapter.id, model: 'opus' })
    expect(clientConfigIn(repositoryWith({ roles: { launch: codexAdapter.id }, model: 'sonnet' }), 'launch')).toEqual({ id: codexAdapter.id, model: 'sonnet' })
    expect(clientConfigIn(repositoryWith(null), 'review')).toEqual({ id: null, model: 'auto' })
  })

  it('an unreadable construct.json refuses the window and names the record, never falling back to the default client', () => {
    const root = repositoryWith(null)
    writeFileSync(path.join(root, MANIFEST_FILE), '{ "manifestVersion": ')
    expect(() => windowCommandIn(claudeClient, root)).not.toThrow()
    expect(windowCommandIn(claudeClient, root)).toEqual({ kind: 'refused', reason: expect.stringContaining(`the client record of ${root} is unreadable: `) })
  })

  it('a client branch that is present but malformed refuses and names its field, while an empty one names no client', () => {
    const malformed: [unknown, string][] = [
      [null, 'client is not an object'],
      [codexAdapter.id, 'client is not an object'],
      [[codexAdapter.id], 'client is not an object'],
      [{ id: 7 }, 'client.id is not a non-empty text'],
      [{ id: ' ' }, 'client.id is not a non-empty text'],
      [{ model: false }, 'client.model is not a non-empty text'],
      [{ clientId: codexAdapter.id }, 'client.clientId is not a field of the record'],
      [{ roles: codexAdapter.id }, 'client.roles is not an object'],
      [{ roles: { launch: null } }, 'client.roles.launch is not a non-empty text'],
      [{ roles: { lunch: codexAdapter.id } }, 'client.roles.lunch is not a field of the record'],
    ]
    for (const [branch, reason] of malformed) {
      const root = repositoryWith(branch === null ? null : branch as ClientRecord)
      if (branch === null)
        writeFileSync(path.join(root, MANIFEST_FILE), JSON.stringify({ manifestVersion: MANIFEST_VERSION, client: null }))
      expect(() => clientConfigIn(root, 'launch'), reason).toThrow(reason)
      expect(windowCommandIn(claudeClient, root), reason).toEqual({ kind: 'refused', reason: expect.stringContaining(reason) })
    }
    expect(clientConfigIn(repositoryWith({}), 'launch')).toEqual({ id: null, model: 'auto' })
  })

  it('the loop entrypoint refuses a compound window command under the variable its client names, not the claude default', () => {
    const secondClientVariable = 'THE_SECOND_CLIENT_WINDOW'
    expect(secondClientVariable).not.toBe(CLAUDE_VARIABLE)
    const run = loopEntryWithTheWindow('first-client; second-client', secondClientVariable)
    expect(run.status).toBe(1)
    const errors = run.stderr.split('\n').filter(line => line !== '')
    expect(errors).toEqual([expect.stringContaining(`${secondClientVariable} contains shell syntax (first-client; second-client)`)])
    expect(errors.join('\n')).not.toContain(CLAUDE_VARIABLE)
  })

  it('the claude adapter gives the window command of today', () => {
    const window = opened(claudeClient.window())
    const invocation = windowInvocation()
    expect(window.command({})).toBe([invocation.command, ...invocation.args].join(' '))
    expect(window.command).toBe(windowCommand)
    expect(window.variable).toBe(WINDOW_COMMAND_VARIABLE)
    expect(window.command({ [window.variable]: '/opt/the-owners-client' })).toBe('/opt/the-owners-client')
    expect(DEFAULT_CLAUDE).toBe(window.command({}))
    expect(claudeCommand).toBe(window.command)
    expect(CLAUDE_VARIABLE).toBe(window.variable)
  })

  it('the second adapter refuses the interactive window naming the census rows it lacks, not with the general refusal', () => {
    const refusal = codexAdapter.window()
    expect(refusal).toEqual({ kind: 'refused', reason: expect.any(String) })
    const { reason } = refusal as Refusal
    expect(WINDOW_CENSUS_GAPS.map(gap => gap.row)).toEqual(CENSUS_ROWS_THE_TURN_FORM_LEAVES_OPEN)
    for (const row of CENSUS_ROWS_THE_TURN_FORM_LEAVES_OPEN)
      expect(reason).toContain(`row ${row} (`)
    expect(reason).not.toMatch(/read-only review/)
    expect(codexAdapter.invocation(windowSpec())).toEqual(refusal)
  })
})
