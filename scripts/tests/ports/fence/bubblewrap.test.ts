import type { ProgramAnswer, ProgramCall } from '../../../ports/child-process.js'
import type { FenceParts, FenceSpec } from '../../../ports/fence/fence-run.js'
import type { FencePolicy } from '../../../ports/fence/policy.js'
import type { FencePlace } from '../../../ports/fence/profile.js'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { InMemoryPrograms } from '../../../ports/child-process.js'
import { fenceBackendOf } from '../../../ports/fence/backend.js'
import { bubblewrapMounts, HIDDEN_ROOTS, makeMountPoints, PACKAGES_SCRATCH } from '../../../ports/fence/bubblewrap.js'
import { NOT_STARTED_EXIT, runFence } from '../../../ports/fence/fence-run.js'

const RELAY = realpathSync.native(path.resolve(import.meta.dirname, '../../../ports/fence/relay.mjs'))
const NODE = realpathSync.native(process.execPath)
const PORT = 4321
const CLIENT_EXIT = 7

let root = ''
let tree = ''
let home = ''
let bin = ''
let policy: FencePolicy
let place: FencePlace
let said: string[]

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'bubblewrap-')))
  ;[tree, home, bin] = ['tree', 'home', 'bin'].map(folder => path.join(root, folder)) as [string, string, string]
  for (const folder of ['tree/a/b/c', 'git', 'home/client', 'home/store', 'home/tool/bin', 'bin', 'run', 'temporary/session'])
    mkdirSync(path.join(root, folder), { recursive: true })
  for (const program of ['bin/bwrap', 'home/tool/bin/tool']) {
    writeFileSync(path.join(root, program), '')
    chmodSync(path.join(root, program), 0o755)
  }
  policy = { tree, treeWritable: true, writes: [path.join(root, 'git')], protectedPaths: [{ path: path.join(tree, 'a/b/c'), kind: 'folder' }], reads: [path.join(home, 'store'), path.join(home, 'absent')], hosts: ['api.example.com'], sockets: [], localConnections: true }
  place = { home, clientHome: path.join(home, 'client'), temporary: path.join(root, 'temporary/session'), tools: [path.join(home, 'tool')], proxyPort: PORT }
  said = []
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

function mounted(over: Partial<FencePolicy> = {}, programs: readonly string[] = []): string[][] {
  const words = bubblewrapMounts({ ...policy, ...over }, place, programs, ['run', 'temporary'].map(folder => path.join(root, folder)))
  const mounts: string[][] = []
  while (words.length > 0) {
    const [option, , last] = words
    const taken = words.splice(0, option!.endsWith('bind') ? 3 : 2)
    if (taken.length === 3)
      expect(last).toBe(taken[1])
    mounts.push([option!, path.relative(root, taken[1]!)])
  }
  return mounts
}

describe('the mounts of bubblewrap', () => {
  it('empty the home and the two folders of sockets, then show what is granted, bind every parent onto itself and close the protected path last', () => {
    expect(HIDDEN_ROOTS).toEqual(['/tmp', '/run'])
    expect(mounted({}, [path.join(root, 'relay')])).toEqual([
      ['--tmpfs', 'home'],
      ['--tmpfs', 'run'],
      ['--tmpfs', 'temporary'],
      ['--ro-bind', 'home/store'],
      ['--ro-bind', 'home/tool'],
      ['--bind', 'tree'],
      ['--bind', 'git'],
      ['--bind', 'home/client'],
      ['--bind', 'temporary/session'],
      ['--bind', 'tree/a'],
      ['--bind', 'tree/a/b'],
      ['--ro-bind', 'relay'],
      ['--ro-bind', 'tree/a/b/c'],
      ['--remount-ro', 'home'],
      ['--remount-ro', 'run'],
      ['--remount-ro', 'temporary'],
    ])
  })

  it('a tree the role does not write is shown read-only, and nothing in it needs closing', () => {
    const mounts = mounted({ treeWritable: false })
    expect(mounts).toContainEqual(['--ro-bind', 'tree'])
    expect(mounts.filter(([, folder]) => folder!.startsWith('tree'))).toHaveLength(1)
  })

  it('a protected path outside every writable path is not shown, and one that holds a writable path closes it', () => {
    mkdirSync(path.join(home, 'lab/out'), { recursive: true })
    const lab = { protectedPaths: [{ path: path.join(home, 'lab'), kind: 'folder' as const }] }
    expect(mounted(lab).filter(([, folder]) => folder!.includes('lab'))).toEqual([])
    expect(mounted({ ...lab, writes: [path.join(home, 'lab/out')] }).filter(([, folder]) => folder!.includes('lab'))).toEqual([['--bind', 'home/lab/out'], ['--ro-bind', 'home/lab/out']])
  })

  it('a protected path behind a link is closed at its real place, once', () => {
    symlinkSync(path.join(tree, 'a/b'), path.join(tree, 'a/linked'))
    const both = { protectedPaths: ['a/b/c', 'a/linked/c', 'a/b/c/inner'].map(file => ({ path: path.join(tree, file), kind: 'folder' as const })) }
    expect(mounted(both).filter(([, folder]) => folder!.startsWith('tree'))).toEqual([['--bind', 'tree'], ['--ro-bind', 'tree/a'], ['--bind', 'tree/a/b'], ['--ro-bind', 'tree/a/b/c']])
  })

  function linkedPackages(...names: string[]): Partial<FencePolicy> {
    mkdirSync(path.join(tree, 'node_modules/.pnpm/pkg'), { recursive: true })
    symlinkSync('.pnpm/pkg', path.join(tree, 'node_modules/pkg'))
    symlinkSync('.pnpm/gone', path.join(tree, 'node_modules/broken'))
    return { protectedPaths: names.map(name => ({ path: path.join(tree, 'node_modules', name), kind: 'folder' as const })) }
  }

  it('a protected link itself cannot be replaced: its folder is read-only, and what is not protected beside it stays writable', () => {
    const packages = linkedPackages('.pnpm', 'pkg')
    for (const folder of ['.vite', 'own'])
      mkdirSync(path.join(tree, 'node_modules', folder))
    expect(mounted(packages).filter(([, folder]) => folder!.startsWith('tree'))).toEqual([
      ['--bind', 'tree'],
      ['--ro-bind', 'tree/node_modules'],
      ['--bind', 'tree/node_modules/.vite'],
      ['--bind', 'tree/node_modules/own'],
      ['--ro-bind', 'tree/node_modules/.pnpm'],
    ])
  })

  it('the caches of the tools are there before the folder of a protected link is closed, and go again when empty', () => {
    const packages = linkedPackages('.pnpm', 'pkg')
    const caches = PACKAGES_SCRATCH.map(name => path.join(tree, 'node_modules', name))
    const remove = makeMountPoints({ ...policy, ...packages }, place)
    expect(caches.filter(cache => !existsSync(cache))).toEqual([])
    const shown = mounted(packages)
    for (const cache of caches)
      expect(shown).toContainEqual(['--bind', path.relative(root, cache)])
    remove()
    expect(caches.filter(cache => existsSync(cache))).toEqual([])
  })

  it('names the same caches as the settings of a card session', () => {
    const [, listed] = /TOOL_SCRATCH: ReadonlySet<string> = new Set\(\[(.*?)\]\)/.exec(readFileSync(path.resolve(import.meta.dirname, '../../../ports/shift-settings.ts'), 'utf8'))!
    expect(listed!.split(', ').map(name => name.slice(1, -1))).toEqual([...PACKAGES_SCRATCH])
  })

  it('a broken protected link stops no start: nothing is made or bound behind it, and the link itself is held', () => {
    const packages = linkedPackages('broken', 'broken/inner')
    makeMountPoints({ ...policy, ...packages }, place)()
    const shown = mounted(packages)
    expect(shown).toContainEqual(['--ro-bind', 'tree/node_modules'])
    expect(shown.filter(([, folder]) => /broken|gone/.test(folder!))).toEqual([])
    expect(existsSync(path.join(tree, 'node_modules/.pnpm/gone'))).toBe(false)
  })

  it('a protected link straight in a writable folder is refused by name, and no mount point is left', () => {
    const elsewhere = path.join(root, 'elsewhere')
    mkdirSync(elsewhere)
    symlinkSync(elsewhere, path.join(tree, 'node_modules'))
    const question = path.join(root, 'question.json')
    const loose = { ...policy, writes: [question], protectedPaths: [{ path: path.join(tree, 'node_modules/pkg'), kind: 'folder' as const }] }
    expect(() => makeMountPoints(loose, place)).toThrow(`the protected path ${path.join(tree, 'node_modules')} is a link straight in the writable folder`)
    expect(existsSync(question)).toBe(false)
  })

  it('a missing mount point is made by its kind and removed again only while it is empty', () => {
    const [question, verdict, logs, packages] = ['answers/question.json', 'verdict.json', 'git/logs', 'tree/node_modules'].map(file => path.join(root, file)) as [string, string, string, string]
    const remove = makeMountPoints({ ...policy, writes: [question, verdict, logs], protectedPaths: [{ path: packages, kind: 'folder' }, { path: path.join(tree, 'store.yaml'), kind: 'file' }] }, place)
    expect([question, verdict, logs, packages].map(file => statSync(file).isDirectory())).toEqual([false, false, true, true])
    writeFileSync(verdict, '{}')
    remove()
    expect([question, path.dirname(question), logs, packages, path.join(tree, 'store.yaml')].filter(file => existsSync(file))).toEqual([])
    expect(readFileSync(verdict, 'utf8')).toBe('{}')
  })

  it('a mount point that cannot be made leaves none behind', () => {
    const question = path.join(root, 'question.json')
    writeFileSync(path.join(root, 'a-file'), '')
    expect(() => makeMountPoints({ ...policy, writes: [question, path.join(root, 'a-file/below/verdict.json')] }, place)).toThrow()
    expect(existsSync(question)).toBe(false)
  })
})

describe('the starter of the fence on Linux', () => {
  function specOf(over: Partial<FencePolicy> = {}): FenceSpec {
    return { policy: { ...policy, ...over }, clientHome: place.clientHome, tools: [path.join(home, 'tool/bin/tool')], identity: { name: 'Fence', email: 'fence@example.invalid' }, limitMs: 60_000, command: '/bin/echo', args: ['ok'] }
  }

  const sockets: (string | undefined)[] = []

  function partsWith(programs: InMemoryPrograms, over: Partial<FenceParts> = {}): FenceParts {
    return {
      platform: 'linux',
      home,
      env: { PATH: bin },
      programs,
      proxy: async (_hosts, _observe, socket) => {
        sockets.push(socket)
        return { port: PORT, close: async () => {} }
      },
      stopGroup: () => {},
      onStop: () => () => {},
      output: 'dropped',
      setting: () => null,
      say: line => said.push(line),
      ...over,
    }
  }

  function starts(programs: InMemoryPrograms): ProgramCall[] {
    return programs.calls.filter(call => call.form === 'start')
  }

  it('starts the client behind the relay in namespaces of its own that end with the starter, after a rehearsal in the same mounts', async () => {
    const question = path.join(root, 'question.json')
    let duringTheSession = false
    const programs = new InMemoryPrograms((call): ProgramAnswer => {
      duringTheSession ||= call.form === 'start' && existsSync(question)
      return { exitCode: call.form === 'start' ? CLIENT_EXIT : 0 }
    })
    expect(await runFence(specOf({ writes: [question] }), partsWith(programs))).toBe(CLIENT_EXIT)
    const [rehearsal, client] = programs.calls as [ProgramCall, ProgramCall]
    const inside = client.args.indexOf('--')
    const temporary = client.options.env!.TMPDIR!
    expect(client.program).toBe(path.join(bin, 'bwrap'))
    expect(client.args.slice(0, 11)).toEqual(['--unshare-all', '--unshare-user', '--die-with-parent', '--new-session', '--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc'])
    expect(client.args.slice(inside)).toEqual(['--', NODE, RELAY, String(PORT), path.join(temporary, 'proxy.sock'), '/bin/echo', 'ok'])
    expect(client.args).not.toContain('--share-net')
    expect(sockets.at(-1)).toBe(path.join(temporary, 'proxy.sock'))
    expect(rehearsal.args.slice(0, inside)).toEqual(client.args.slice(0, inside))
    expect(rehearsal.args.slice(-2)).toEqual([process.execPath, '--version'])
    expect(client.options.env).toMatchObject({ HTTPS_PROXY: `http://127.0.0.1:${PORT}` })
    expect({ duringTheSession, after: existsSync(question) }).toEqual({ duringTheSession: true, after: false })
  })

  it('a client and a node installed as links in the home are found inside: every link on the way is rebuilt in the empty home', async () => {
    for (const folder of ['home/.global/bin', 'home/.global/lib/node_modules/cli/bin', 'home/versions/1/bin'])
      mkdirSync(path.join(root, folder), { recursive: true })
    for (const program of ['home/.global/lib/node_modules/cli/bin/cli.js', 'home/versions/1/bin/node']) {
      writeFileSync(path.join(root, program), '')
      chmodSync(path.join(root, program), 0o755)
    }
    const client = path.join(home, '.global/bin/cli')
    symlinkSync('../lib/node_modules/cli/bin/cli.js', client)
    symlinkSync('versions/1', path.join(home, 'current'))
    const programs = new InMemoryPrograms()
    const env = { PATH: [bin, path.join(home, 'current/bin')].join(path.delimiter) }
    expect(await runFence({ ...specOf(), tools: [client], command: client }, partsWith(programs, { env }))).toBe(0)
    const [{ args }] = starts(programs) as [ProgramCall]
    const at = (...words: string[]): number => args.findIndex((_, index) => words.every((word, step) => args[index + step] === word))
    const places = [
      at('--tmpfs', home),
      at('--symlink', '../lib/node_modules/cli/bin/cli.js', client),
      at('--symlink', 'versions/1', path.join(home, 'current')),
      at('--ro-bind', path.join(home, '.global/lib/node_modules')),
      at('--remount-ro', home),
    ]
    expect(places).not.toContain(-1)
    expect(places).toEqual([...places].sort((one, other) => one - other))
  })

  it('a client home and granted paths spelled through links in the home are found inside, and the real client home is writable', async () => {
    for (const folder of ['dotfiles/client', 'data/store', 'data/answers', 'data/trees/one'])
      mkdirSync(path.join(home, folder), { recursive: true })
    const links = { '.client': 'dotfiles/client', 'packages': path.join(home, 'data/store'), 'answers': 'data/answers', 'trees': 'data/trees' }
    for (const [name, target] of Object.entries(links))
      symlinkSync(target, path.join(home, name))
    const programs = new InMemoryPrograms()
    const spec = { ...specOf({ tree: path.join(home, 'trees/one'), protectedPaths: [], reads: [path.join(home, 'packages')], writes: [path.join(home, 'answers')] }), clientHome: path.join(home, '.client') }
    expect(await runFence(spec, partsWith(programs))).toBe(0)
    const [{ args }] = starts(programs) as [ProgramCall]
    const at = (...words: string[]): number => args.findIndex((_, index) => words.every((word, step) => args[index + step] === word))
    for (const [name, target] of Object.entries(links)) {
      expect(at('--symlink', target, path.join(home, name)), name).toBeGreaterThan(at('--tmpfs', home))
      expect(at('--symlink', target, path.join(home, name)), name).toBeLessThan(at('--remount-ro', home))
    }
    const real = path.join(home, 'dotfiles/client')
    expect(at('--bind', real, real)).toBeGreaterThan(-1)
  })

  async function refusedWith(programs: InMemoryPrograms, over: Partial<FenceParts>, spec = specOf()): Promise<string> {
    expect(await runFence(spec, partsWith(programs, over))).toBe(NOT_STARTED_EXIT)
    expect(starts(programs)).toEqual([])
    return said.join('\n')
  }

  it('a missing bubblewrap is refused with the package to install, and nothing is run', async () => {
    const programs = new InMemoryPrograms()
    expect(await refusedWith(programs, { env: { PATH: `relative${path.delimiter}${path.join(root, 'git')}` } })).toMatch(/bwrap is not found on PATH; install the package bubblewrap/)
    expect(programs.calls).toEqual([])
  })

  it('a bubblewrap the client could write, by its folder or behind a link, is not taken', async () => {
    const own = path.join(tree, 'own')
    mkdirSync(own)
    writeFileSync(path.join(own, 'bwrap'), '')
    chmodSync(path.join(own, 'bwrap'), 0o755)
    const linking = path.join(root, 'linking')
    mkdirSync(linking)
    symlinkSync(path.join(own, 'bwrap'), path.join(linking, 'bwrap'))
    for (const folder of [own, linking])
      expect(await refusedWith(new InMemoryPrograms(), { env: { PATH: folder } })).toContain('outside the folders the client may write')
    const programs = new InMemoryPrograms()
    expect(await runFence(specOf(), partsWith(programs, { env: { PATH: [own, linking, bin].join(path.delimiter) } }))).toBe(0)
    expect(starts(programs)[0]!.program).toBe(path.join(bin, 'bwrap'))
  })

  it.each([
    ['kernel/apparmor_restrict_unprivileged_userns', '1', 'kernel.apparmor_restrict_unprivileged_userns=0'],
    ['kernel/unprivileged_userns_clone', '0', 'kernel.unprivileged_userns_clone=1'],
    ['user/max_user_namespaces', '0', 'user.max_user_namespaces=15000'],
  ])('a rehearsal that fails while %s is %s is refused with the setting to allow', async (name, value, allow) => {
    const programs = new InMemoryPrograms(() => ({ exitCode: 1, errors: 'bwrap: setting up uid map: Permission denied\n' }))
    const line = await refusedWith(programs, { setting: file => file === `/proc/sys/${name}` ? value : null })
    expect(line).toContain(`/proc/sys/${name} is ${value}`)
    expect(line).toContain(allow)
    expect(line).toContain('setting up uid map: Permission denied')
  })

  it('a rehearsal no setting explains is refused with what bubblewrap said, and a mount that fails alone is not blamed on the namespaces', async () => {
    const open = (file: string): string => file.endsWith('userns') ? '0' : '1'
    expect(await refusedWith(new InMemoryPrograms(() => ({ exitCode: 1, errors: 'bwrap: No such device\n' })), { setting: open })).toMatch(/did not start: bwrap: No such device$/)
    said = []
    const onlyTheMounts = new InMemoryPrograms(call => call.args.includes('--tmpfs') ? { exitCode: 1, errors: 'bwrap: Can\'t bind mount\n' } : {})
    expect(await refusedWith(onlyTheMounts, { setting: () => '1' })).toMatch(/did not start: bwrap: Can't bind mount$/)
  })

  it('a refused start removes the mount points it made', async () => {
    const question = path.join(root, 'question.json')
    await refusedWith(new InMemoryPrograms(() => ({ exitCode: 1 })), {}, specOf({ writes: [question] }))
    expect(existsSync(question)).toBe(false)
  })
})

describe('the table of backends', () => {
  it('gives each system its program, and none to a system without one', () => {
    expect(['darwin', 'linux', 'win32'].map(platform => fenceBackendOf(platform)?.program ?? null)).toEqual(['/usr/bin/sandbox-exec', 'bwrap', null])
  })
})
