import type { ProgramAnswer, ProgramCall } from '../../../ports/child-process.js'
import type { FenceParts, FenceSpec } from '../../../ports/fence/fence-run.js'
import type { FencePolicy } from '../../../ports/fence/policy.js'
import type { FencePlace } from '../../../ports/fence/profile.js'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { build } from 'tsup'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { factoryBuild, factoryGraph } from '../../../../tsup.config.js'
import { InMemoryPrograms } from '../../../ports/child-process.js'
import { fenceInvocation, gitConfigOf, machineParts, NOT_STARTED_EXIT, runFence, TIME_LIMIT_EXIT, toolFolder } from '../../../ports/fence/fence-run.js'
import { holds, renderProfile } from '../../../ports/fence/profile.js'
import { InMemoryProcessTable } from '../../../ports/process-table.js'
import { thisSystem } from '../../../ports/process/index.js'
import { posixProcesses } from '../../../ports/process/posix.js'

const STARTER = 'scripts/ports/fence/fence-run.ts'
const POLICY: FencePolicy = { tree: '/w/tree', treeWritable: true, writes: ['/w/git'], protectedPaths: [{ path: '/w/tree/a/b/c', kind: 'folder' }], reads: ['/h/store'], hosts: ['api.example.com'], sockets: [], localConnections: false }
const PLACE: FencePlace = { home: '/h', clientHome: '/h/client', temporary: '/t', tools: ['/h/tool'], proxyPort: 4321 }

describe('the profile of the fence', () => {
  it('is rendered in the order that held, with every value in a parameter', () => {
    const { text, parameters } = renderProfile(POLICY, PLACE)
    const readable = '(subpath (param "READ_0")) (subpath (param "READ_1")) (subpath (param "READ_2")) (subpath (param "CLIENT_HOME")) (subpath (param "TMP")) (subpath (param "TOOL_DIR_0"))'
    const writable = '(subpath (param "WRITE_0")) (subpath (param "WRITE_1")) (subpath (param "CLIENT_HOME")) (subpath (param "TMP"))'
    expect(text.trimEnd().split('\n')).toEqual([
      '(version 1)',
      '(allow default)',
      '(deny signal)',
      '(allow signal (target same-sandbox))',
      '(deny file-read-data (subpath (param "HOME_DIR")))',
      `(allow file-read-data ${readable})`,
      '(deny file-clone (subpath (param "HOME_DIR")))',
      `(allow file-clone ${readable})`,
      '(deny file-write*)',
      `(allow file-write* ${writable} (literal "/dev/null") (literal "/dev/tty") (literal "/dev/dtracehelper"))`,
      '(deny file-link)',
      `(allow file-link ${writable})`,
      '(deny file-write* (subpath (param "PROTECTED_0")))',
      '(deny file-link (subpath (param "PROTECTED_0")))',
      '(deny file-write* (literal (param "PROTECTED_PARENT_0")))',
      '(deny file-write* (literal (param "PROTECTED_PARENT_1")))',
      '(deny file-write* (literal (param "PROTECTED_PARENT_2")))',
      '(deny network*)',
      '(allow network-bind (local ip "localhost:*"))',
      '(allow network-inbound (local ip "localhost:*"))',
      '(allow network-outbound (remote ip (string-append "localhost:" (param "PROXY_PORT"))))',
    ])
    expect(parameters).toEqual([
      ['HOME_DIR', '/h'],
      ['CLIENT_HOME', '/h/client'],
      ['TMP', '/t'],
      ['READ_0', '/w/tree'],
      ['READ_1', '/h/store'],
      ['READ_2', '/w/git'],
      ['TOOL_DIR_0', '/h/tool'],
      ['WRITE_0', '/w/tree'],
      ['WRITE_1', '/w/git'],
      ['PROTECTED_0', '/w/tree/a/b/c'],
      ['PROTECTED_PARENT_0', '/w/tree/a/b'],
      ['PROTECTED_PARENT_1', '/w/tree/a'],
      ['PROTECTED_PARENT_2', '/w/tree'],
      ['PROXY_PORT', '4321'],
    ])
  })

  it('a quote or a bracket in a path does not change the profile', () => {
    const odd = '/w/tr"ee) (allow network*'
    const { text, parameters } = renderProfile({ ...POLICY, tree: odd, protectedPaths: [] }, PLACE)
    expect(text).toBe(renderProfile({ ...POLICY, protectedPaths: [] }, PLACE).text)
    expect(parameters).toContainEqual(['WRITE_0', odd])
  })

  it('opens local connections and sockets only where the policy names them', () => {
    const closed = renderProfile(POLICY, PLACE).text
    const open = renderProfile({ ...POLICY, localConnections: true, sockets: ['/s'] }, PLACE).text
    expect(open.replace(closed, '')).toBe('(allow network-outbound (remote ip "localhost:*"))\n(allow network-bind network-outbound (subpath (param "SOCKET_0")))\n')
  })

  it('a protected path outside every writable root has no parent to close', () => {
    const { text } = renderProfile({ ...POLICY, protectedPaths: [{ path: '/elsewhere/x', kind: 'folder' }] }, PLACE)
    expect(text).toContain('(deny file-write* (subpath (param "PROTECTED_0")))')
    expect(text).not.toContain('PROTECTED_PARENT')
  })

  it.each([['/a', '/a', true], ['/a', '/a/b', true], ['/a', '/ab', false], ['/a/b', '/a', false], ['/', '/a', true], ['/a', '/a/..b', true]])('%s holds %s: %s', (folder, file, held) => {
    expect(holds(folder, file)).toBe(held)
  })
})

describe('the starter of the fence', () => {
  let root = ''
  let spec: FenceSpec
  let said: string[]
  let closed: number
  let stopped: number[]

  beforeEach(() => {
    root = realpathSync(mkdtempSync(path.join(tmpdir(), 'fence-start-')))
    for (const folder of ['home/client', 'home/tools/node/bin', 'home/bin', 'tree/node_modules/.pnpm'])
      mkdirSync(path.join(root, folder), { recursive: true })
    writeFileSync(path.join(root, 'home/tools/node/bin/node'), '')
    writeFileSync(path.join(root, 'home/bin/tool'), '')
    const tree = path.join(root, 'tree')
    said = []
    closed = 0
    stopped = []
    spec = {
      policy: { tree, treeWritable: true, writes: [], protectedPaths: [{ path: path.join(tree, 'node_modules/.pnpm'), kind: 'folder' }], reads: [], hosts: ['api.example.com'], sockets: [], localConnections: false },
      clientHome: path.join(root, 'home/client'),
      tools: [path.join(root, 'home/tools/node/bin/node')],
      identity: { name: 'A "quoted" name', email: 'a@example.invalid' },
      limitMs: 60_000,
      command: '/bin/echo',
      args: ['ok'],
    }
  })

  afterEach(() => {
    vi.restoreAllMocks()
    rmSync(root, { recursive: true, force: true })
  })

  function partsWith(programs: InMemoryPrograms, over: Partial<FenceParts> = {}): FenceParts {
    return {
      platform: 'darwin',
      home: path.join(root, 'home'),
      env: { KEPT: 'yes', GIT_CONFIG_GLOBAL: '/h/.gitconfig' },
      programs,
      proxy: async () => ({ port: 4321, close: async () => {
        closed += 1
      } }),
      stopGroup: leader => stopped.push(leader),
      onStop: () => () => {},
      output: 'dropped',
      say: line => said.push(line),
      ...over,
    }
  }

  function clientStarts(programs: InMemoryPrograms): ProgramCall[] {
    return programs.calls.filter(call => call.form === 'start')
  }

  it('starts the client in its own group behind the proxy, ends the group and gives its exit code', async () => {
    let config = ''
    const programs = new InMemoryPrograms((call): ProgramAnswer => {
      if (call.form === 'start')
        config = readFileSync(call.options.env!.GIT_CONFIG_GLOBAL!, 'utf8')
      return { exitCode: call.form === 'start' ? 7 : 0 }
    })
    expect(await runFence(spec, partsWith(programs))).toBe(7)
    const [client] = clientStarts(programs)
    const { env, cwd, ...options } = client!.options
    expect({ program: client!.program, cwd, options }).toEqual({ program: '/usr/bin/sandbox-exec', cwd: spec.policy.tree, options: { detached: true, input: 'terminal', output: 'dropped', errors: 'dropped' } })
    expect(client!.args.slice(-2)).toEqual(['/bin/echo', 'ok'])
    expect(client!.args).toContain(`TOOL_DIR_0=${path.join(root, 'home/tools/node')}`)
    expect(env).toMatchObject({ KEPT: 'yes', HTTPS_PROXY: 'http://127.0.0.1:4321', https_proxy: 'http://127.0.0.1:4321', NO_PROXY: 'localhost,127.0.0.1' })
    expect(client!.args).toContain(`TMP=${env!.TMPDIR}`)
    expect(config).toBe('[user]\n\tname = "A \\"quoted\\" name"\n\temail = "a@example.invalid"\n')
    expect({ closed, stopped, left: existsSync(env!.TMPDIR!) }).toEqual({ closed: 1, stopped: [programs.calls.length], left: false })
  })

  it.each<[string, (spec: FenceSpec) => FenceSpec, Partial<FenceParts>, RegExp]>([
    ['another platform', given => given, { platform: 'linux' }, /needs \/usr\/bin\/sandbox-exec of macOS, and this machine is linux/],
    ['a proxy that does not listen', given => given, { proxy: async () => Promise.reject(new Error('EPERM listen')) }, /EPERM listen/],
    ['a tool folder that holds the home', given => ({ ...given, tools: [path.join(root, 'home/bin/tool')] }), {}, /tool folder .* would hold the whole home/],
    ['a client home that is the home', given => ({ ...given, clientHome: path.join(root, 'home') }), {}, /client home .* would hold the whole home/],
    ['a read that holds the home', given => ({ ...given, policy: { ...given.policy, reads: ['/'] } }), {}, /granted folder \/ would hold the whole home/],
    ['a relative write', given => ({ ...given, policy: { ...given.policy, writes: ['here'] } }), {}, /not an absolute path/],
    ['a tool that is not there', given => ({ ...given, tools: ['/nowhere/bin/tool'] }), {}, /ENOENT/],
    ['a time limit of zero', given => ({ ...given, limitMs: 0 }), {}, /time limit 0 ms/],
    ['a time limit past the longest timer', given => ({ ...given, limitMs: 2 ** 31 }), {}, /time limit 2147483648 ms/],
    ['a line break in the git name', given => ({ ...given, identity: { name: 'a\n[core]', email: 'b' } }), {}, /control character/],
  ])('%s starts no client', async (_, changed, over, reason) => {
    const programs = new InMemoryPrograms()
    expect(await runFence(changed(spec), partsWith(programs, over))).toBe(NOT_STARTED_EXIT)
    expect(said.join('\n')).toMatch(reason)
    expect(clientStarts(programs)).toEqual([])
  })

  it('a sandbox that refuses the rehearsal starts no client and closes the proxy', async () => {
    const programs = new InMemoryPrograms(() => ({ exitCode: 71, errors: 'sandbox_apply: Operation not permitted\n' }))
    expect(await runFence(spec, partsWith(programs))).toBe(NOT_STARTED_EXIT)
    expect(said).toEqual(['no client was started: /usr/bin/sandbox-exec did not start: sandbox_apply: Operation not permitted'])
    expect({ starts: clientStarts(programs), closed }).toEqual({ starts: [], closed: 1 })
  })

  it('ends the group at the time limit and at a stop signal, each with its own exit code', async () => {
    const running = (over: Partial<FenceParts>): Promise<number> => {
      let end: (value: { exitCode: null, signal: string, startError: null, runError: null }) => void = () => {}
      const exited = new Promise<Parameters<typeof end>[0]>((resolve) => {
        end = resolve
      })
      const programs = new InMemoryPrograms()
      programs.start = () => ({ pid: 99, input: null, output: null, errors: null, exited, ended: exited })
      const stopGroup = (leader: number): void => {
        stopped.push(leader)
        end({ exitCode: null, signal: 'SIGKILL', startError: null, runError: null })
      }
      return runFence({ ...spec, limitMs: over.onStop === undefined ? 1 : 60_000 }, partsWith(programs, { stopGroup, ...over }))
    }
    expect(await running({})).toBe(TIME_LIMIT_EXIT)
    expect(await running({ onStop: (stop) => {
      queueMicrotask(() => stop('SIGTERM'))
      return () => {}
    } })).toBe(143)
    expect(new Set(stopped)).toEqual(new Set([99]))
  })

  it('a client that exited is not signalled by its pid when the table cannot be read, and a running one is', async () => {
    const unread = posixProcesses({ ...thisSystem, table: new InMemoryProcessTable({ rows: { unreadable: 'spawnSync ps EPERM' } }) })
    vi.spyOn(thisSystem, 'endTree').mockImplementation(unread.endTree)
    const kills: number[] = []
    vi.spyOn(process, 'kill').mockImplementation((target) => {
      kills.push(target)
      throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' })
    })
    const { stopGroup } = machineParts()
    const programs = new InMemoryPrograms()
    expect(await runFence(spec, partsWith(programs, { stopGroup }))).toBe(0)
    const client = programs.calls.length
    expect(kills).toEqual([-client])
    kills.length = 0
    stopGroup(client, { leaderExited: false })
    expect(kills).toEqual([-client, client])
  })

  it('protects a linked packages folder by its name in the tree and by its real place', async () => {
    const { tree } = spec.policy
    const real = path.join(root, 'packages')
    mkdirSync(path.join(real, '.pnpm'), { recursive: true })
    rmSync(path.join(tree, 'node_modules'), { recursive: true })
    symlinkSync(real, path.join(tree, 'node_modules'))
    const programs = new InMemoryPrograms()
    await runFence(spec, partsWith(programs))
    expect(clientStarts(programs)[0]!.args).toEqual(expect.arrayContaining([`PROTECTED_0=${tree}/node_modules/.pnpm`, `PROTECTED_1=${real}/.pnpm`, `PROTECTED_PARENT_0=${tree}/node_modules`]))
  })

  it('takes the folder above the real bin folder of a linked tool', () => {
    symlinkSync(path.join(root, 'home/tools/node/bin/node'), path.join(root, 'linked'))
    expect(toolFolder(path.join(root, 'linked'), path.join(root, 'home'))).toBe(path.join(root, 'home/tools/node'))
    expect(gitConfigOf({ name: 'back\\slash', email: 'e' })).toContain('"back\\\\slash"')
  })

  it('takes the outermost packages folder that holds the program, and still never the whole home', () => {
    const home = path.join(root, 'home')
    const nested = path.join(home, 'lib/node_modules/client/node_modules/client-darwin/bin')
    mkdirSync(nested, { recursive: true })
    writeFileSync(path.join(nested, 'client'), '')
    symlinkSync(path.join(nested, 'client'), path.join(home, 'bin/client'))
    expect(toolFolder(path.join(home, 'bin/client'), home)).toBe(path.join(home, 'lib/node_modules'))
    const inPackages = path.join(root, 'node_modules/somebody')
    mkdirSync(path.join(inPackages, 'a/bin'), { recursive: true })
    writeFileSync(path.join(inPackages, 'a/bin/client'), '')
    expect(() => toolFolder(path.join(inPackages, 'a/bin/client'), inPackages)).toThrow('would hold the whole home')
  })

  it('is built into the package, and its built twin starts without a loader', async () => {
    const outDir = path.join(root, 'dist')
    const graph = factoryGraph([])
    expect(factoryGraph()).toContain(STARTER)
    await build({ ...factoryBuild, entry: graph, outDir, clean: false, config: false, silent: true, onSuccess: undefined })
    writeFileSync(path.join(root, 'package.json'), '{"type":"module"}')
    const run = spawnSync(process.execPath, [path.join(outDir, STARTER.replace(/\.ts$/, '.js')), JSON.stringify({ ...spec, limitMs: 0 })], { encoding: 'utf8' })
    expect({ status: run.status, said: run.stderr.trim().split('\n').at(-1) }).toEqual({ status: NOT_STARTED_EXIT, said: expect.stringMatching(/^\[fence\] no client was started: /) })
    const source = fenceInvocation(spec)
    expect(source.args.slice(0, 2)).toEqual(['--import', expect.stringMatching(/^file:\/\/.*\/tsx\/.*\.mjs$/)])
    expect(source.args[2]).toMatch(/scripts\/ports\/fence\/fence-run\.ts$/)
  }, 120_000)
})
