import type { Answerer } from '../../nodes/answer/answerer-contract.js'
import type { CardTreeTools } from '../../nodes/answer/card-tree.js'
import type { LauncherStarter, NativeLoader } from '../../ports/native-files.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED, CARD_STARTED, CARD_STOPPED, OWNER_WAIT_OPENED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { loadsInAChild, nativeFiles, ownNativeFiles, refusedNativeFiles, refusedNativesLine, startsInAChild, treeRefusesLine } from '../../ports/native-files.js'
import { PREPARE_TREE, prepareTree, readyForSession, sessionReadiness, TreePackagesBroken } from '../../ports/prepare-tree.js'
import { pnpmInstall } from '../../ports/worktree.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { AnswerExecutorOnTheFake as AnswerExecutor } from '../bus/answer-detection.js'
import { busOnFakeStore } from '../bus/bus-fake.js'
import { sha } from '../bus/github-fake.js'
import { cardTransitionsOnTheFake, eventsOf, mergeBench } from '../bus/merge-bench.js'

const { appendEvent, leaseNext, queueTask } = busOnFakeStore(DatabaseSync, Rejection)

const CARD = 3147
const HERE = `${process.platform}-${process.arch}`
const ELSEWHERE = process.platform === 'win32' ? 'linux-x64' : 'win32-x64'
const OTHER_ARCH = `${process.platform}-${process.arch === 'x64' ? 'arm64' : 'x64'}`
const LOCKFILE = 'pnpm-lock.yaml'
const PLAIN = PREPARE_TREE.slice(1)
const FORCE = [...PLAIN, '--force']
const REFUSED = 'library load denied by system policy'

const ADDON = `@rolldown+binding-${HERE}@1.0.0/node_modules/@rolldown/binding-${HERE}/rolldown-binding.${HERE}.node`
const UNNAMED = 'fsevents@2.3.3/node_modules/fsevents/fsevents.node'
const PREBUILD = `node-pty@1.1.0/node_modules/node-pty/prebuilds/${HERE}/pty.node`
const ESBUILD = `@esbuild+${HERE}@0.28.2/node_modules/@esbuild/${HERE}/bin/esbuild`
const ESBUILD_SCRIPT = 'esbuild@0.28.2/node_modules/esbuild/bin/esbuild'
const FOREIGN_PREBUILD = `node-pty@1.1.0/node_modules/node-pty/prebuilds/${ELSEWHERE}/pty.node`
const OTHER_ARCH_PREBUILD = `node-pty@1.1.0/node_modules/node-pty/prebuilds/${OTHER_ARCH}/pty.node`
const FOREIGN_ESBUILD = `@esbuild+${ELSEWHERE}@0.28.2/node_modules/@esbuild/${ELSEWHERE}/bin/esbuild`
const SCRIPT = 'tool@1.0.0/node_modules/tool/bin/tool.sh'
const SOURCE = 'tool@1.0.0/node_modules/tool/index.js'

const NATIVE = [ADDON, UNNAMED, PREBUILD, ESBUILD]
const LINKED = [ESBUILD_SCRIPT, FOREIGN_PREBUILD, OTHER_ARCH_PREBUILD, FOREIGN_ESBUILD, SCRIPT, SOURCE]
const EXECUTABLE = [ESBUILD, ESBUILD_SCRIPT, FOREIGN_ESBUILD, SCRIPT]
const SCRIPTS = [ESBUILD_SCRIPT, SCRIPT]

const roots: string[] = []
const benches: MergeBench[] = []

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  for (const made of benches.splice(0))
    made.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function scratch(): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'native-files-')))
  roots.push(dir)
  return dir
}

function inStore(tree: string, file: string): string {
  return path.join(tree, 'node_modules', '.pnpm', file)
}

function contentOf(file: string): string {
  return SCRIPTS.includes(file) ? '#!/bin/sh\nexit 0\n' : `bytes of ${file}`
}

function sharedStore(root: string): string {
  const store = path.join(root, 'store')
  if (existsSync(store))
    return store
  mkdirSync(store)
  for (const [at, file] of [...NATIVE, ...LINKED].entries())
    writeFileSync(path.join(store, String(at)), contentOf(file), { mode: EXECUTABLE.includes(file) ? 0o755 : 0o644 })
  return store
}

function installedFrom(store: string, tree: string): void {
  for (const [at, file] of [...NATIVE, ...LINKED].entries()) {
    const placed = inStore(tree, file)
    if (existsSync(placed))
      continue
    const modules = file.slice(0, file.indexOf('/node_modules/') + '/node_modules/'.length)
    const [first, second] = file.slice(modules.length).split('/')
    const packageDir = inStore(tree, `${modules}${first!.startsWith('@') ? `${first}/${second}` : first}`)
    mkdirSync(path.dirname(placed), { recursive: true })
    writeFileSync(path.join(packageDir, 'package.json'), '{}')
    linkSync(path.join(store, String(at)), placed)
  }
}

function lockedTree(root: string, name = 'tree'): string {
  const tree = path.join(root, name)
  mkdirSync(tree)
  writeFileSync(path.join(tree, LOCKFILE), 'lockfileVersion: 9.0\n')
  installedFrom(sharedStore(root), tree)
  return tree
}

function installing(root: string, runs: (readonly string[])[] = []): (tree: string, args: readonly string[]) => void {
  return (tree, args) => {
    runs.push(args)
    if (args.includes('--force'))
      rmSync(path.join(tree, 'node_modules'), { recursive: true, force: true })
    installedFrom(sharedStore(root), tree)
  }
}

function links(tree: string, files: readonly string[]): number[] {
  return files.map(file => statSync(inStore(tree, file)).nlink)
}

function inode(tree: string, file: string): number {
  return statSync(inStore(tree, file)).ino
}

function refusing(inodes: readonly number[], asked: string[] = []): NativeLoader {
  return (file) => {
    asked.push(file)
    return inodes.includes(statSync(file).ino) ? REFUSED : null
  }
}

const REFUSES_ALWAYS: NativeLoader = file => file.endsWith('fsevents.node') ? REFUSED : null

const GATE = ['vitest', 'tsc', 'eslint']
const LAUNCHER_TEXT = '#!/bin/sh\nexit 0\n'
const KILLED = 'exit 137'

function launcher(tree: string, name: string): string {
  return path.join(tree, 'node_modules', '.bin', name)
}

function placeLaunchers(tree: string, names: readonly string[]): void {
  mkdirSync(path.join(tree, 'node_modules', '.bin'), { recursive: true })
  for (const name of names)
    writeFileSync(launcher(tree, name), LAUNCHER_TEXT, { mode: 0o755 })
}

function startingAll(asked: string[]): LauncherStarter {
  return (file) => {
    asked.push(file)
    return null
  }
}

function fakePnpm(root: string, script: string): void {
  const bin = path.join(root, 'bin')
  mkdirSync(bin)
  writeFileSync(path.join(bin, 'pnpm'), `#!/bin/sh\n${script}\n`, { mode: 0o755 })
  vi.stubEnv('PATH', `${bin}${path.delimiter}${process.env.PATH}`)
}

describe('an install leaves the native files of a tree as its own copies', () => {
  it('an install leaves executables and .node files as copies and the other files linked', () => {
    const root = scratch()
    const tree = lockedTree(root)
    const stored = readdirSync(sharedStore(root)).map(name => readFileSync(path.join(sharedStore(root), name), 'utf8'))
    fakePnpm(root, 'exit 0')
    expect(links(tree, NATIVE)).toEqual(NATIVE.map(() => 2))

    pnpmInstall(tree, ['install'])

    expect(links(tree, NATIVE)).toEqual(NATIVE.map(() => 1))
    expect(links(tree, LINKED)).toEqual(LINKED.map(() => 2))
    expect(NATIVE.map(file => readFileSync(inStore(tree, file), 'utf8'))).toEqual(NATIVE.map(contentOf))
    expect(NATIVE.map(file => statSync(inStore(tree, file)).mode & 0o777)).toEqual(NATIVE.map(file => EXECUTABLE.includes(file) ? 0o755 : 0o644))
    expect(readdirSync(sharedStore(root)).map(name => readFileSync(path.join(sharedStore(root), name), 'utf8'))).toEqual(stored)
    expect(readdirSync(path.dirname(inStore(tree, UNNAMED))).sort()).toEqual(['fsevents.node', 'package.json'])
  })

  it('a script with an execute bit and a prebuild of another platform stay hard links', () => {
    const root = scratch()
    const tree = lockedTree(root)
    const before = LINKED.map(file => inode(tree, file))

    prepareTree(tree, installing(root), () => null)

    expect(LINKED.map(file => inode(tree, file))).toEqual(before)
    expect(links(tree, LINKED)).toEqual(LINKED.map(() => 2))
  })

  it('a copy the tree already owns is not written again', () => {
    const tree = lockedTree(scratch())
    ownNativeFiles(tree)
    const owned = NATIVE.map(file => inode(tree, file))
    ownNativeFiles(tree)
    expect(NATIVE.map(file => inode(tree, file))).toEqual(owned)
  })

  it('a copy that cannot be put in place leaves no temporary file and the old file as it was', () => {
    const tree = lockedTree(scratch())
    const dir = path.dirname(inStore(tree, ADDON))
    mkdirSync(`${inStore(tree, ADDON)}.${process.pid}.tmp`)
    writeFileSync(path.join(`${inStore(tree, ADDON)}.${process.pid}.tmp`, 'held'), '')
    expect(() => ownNativeFiles(tree)).toThrow()
    expect(readFileSync(path.join(dir, path.basename(ADDON)), 'utf8')).toBe(contentOf(ADDON))
  })

  it('a node_modules or a store the tree links from elsewhere is not written', () => {
    for (const linked of ['node_modules', path.join('node_modules', '.pnpm')]) {
      const root = scratch()
      const neighbour = lockedTree(root, 'neighbour')
      const tree = path.join(root, 'tree')
      mkdirSync(path.dirname(path.join(tree, linked)), { recursive: true })
      symlinkSync(path.join(neighbour, linked), path.join(tree, linked))
      expect(ownNativeFiles(tree), linked).toEqual([])
      expect(links(neighbour, NATIVE), linked).toEqual(NATIVE.map(() => 2))
    }
  })

  it('a universal addon is native here and one named for another platform beside this one is not', () => {
    const tree = scratch()
    const named = [`a@1.0.0/node_modules/a/a.${process.platform}-universal.node`, `a@1.0.0/node_modules/a/prebuilds/${process.platform}-x64+arm64/a.node`, `a@1.0.0/node_modules/a/${HERE}/${ELSEWHERE}/a.node`]
    for (const file of named) {
      mkdirSync(path.dirname(inStore(tree, file)), { recursive: true })
      writeFileSync(inStore(tree, file), '')
    }
    expect(nativeFiles(tree)).toEqual(named.slice(0, 2).map(file => inStore(tree, file)).sort())
  })

  it('a file under a directory of another platform or architecture is not native, and one under the directories of this host is', () => {
    const tree = scratch()
    const [otherPlatform, itsArch] = ELSEWHERE.split('-') as [string, string]
    const otherArch = OTHER_ARCH.split('-')[1]!
    const placed = (...dirs: string[]): string => ['a@1.0.0/node_modules/a/bin/napi-v3', ...dirs, 'a.node'].join('/')
    const own = placed(process.platform, process.arch)
    for (const file of [own, placed(otherPlatform, itsArch), placed(otherPlatform, process.arch), placed(process.platform, otherArch), placed(otherPlatform), placed(otherArch)]) {
      mkdirSync(path.dirname(inStore(tree, file)), { recursive: true })
      writeFileSync(inStore(tree, file), '')
    }
    expect(nativeFiles(tree)).toEqual([inStore(tree, own)])
  })

  it('a name that only ends in the name of another platform is native here', () => {
    const tree = scratch()
    const file = inStore(tree, `a@1.0.0/node_modules/a/build/not${ELSEWHERE}.node`)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, '')
    expect(nativeFiles(tree)).toEqual([file])
  })

  it('an install a build fails is copied and repeated once with no build, and a file the repeat links again is copied after it', () => {
    const root = scratch()
    const tree = lockedTree(root)
    const said = path.join(root, 'said')
    const stored = path.join(sharedStore(root), String(NATIVE.indexOf(ESBUILD)))
    const esbuild = inStore(tree, ESBUILD)
    fakePnpm(root, `echo "$*" >> ${said}\nls -ln ${esbuild} | awk '{ print $2 }' >> ${said}\ncase "$*" in *--ignore-scripts*) ln -f ${stored} ${esbuild};; *) exit 1;; esac`)

    pnpmInstall(tree, ['install'])

    const linked = '--config.packageImportMethod=hardlink'
    expect(readFileSync(said, 'utf8')).toBe(`install ${linked}\n2\ninstall --ignore-scripts ${linked}\n1\n`)
    expect(links(tree, NATIVE)).toEqual(NATIVE.map(() => 1))
  })

  it('an install that fails twice throws and is not run a third time', () => {
    const root = scratch()
    const tree = lockedTree(root)
    const count = path.join(root, 'count')
    fakePnpm(root, `echo run >> ${count}\nexit 1`)
    expect(() => pnpmInstall(tree, ['install'])).toThrow()
    expect(readFileSync(count, 'utf8')).toBe('run\nrun\n')
  })
})

describe('a tree proves that its native files load before a session starts', () => {
  it('a native file that does not load is replaced by a fresh copy before the session starts', () => {
    const root = scratch()
    const tree = lockedTree(root)
    ownNativeFiles(tree)
    const refusedInode = inode(tree, UNNAMED)
    const kept = inode(tree, ADDON)
    const runs: (readonly string[])[] = []
    const load = refusing([refusedInode])

    expect(readyForSession(tree, at => prepareTree(at, installing(root, runs), load), () => {}, load)).toBeNull()

    expect(inode(tree, UNNAMED)).not.toBe(refusedInode)
    expect(readFileSync(inStore(tree, UNNAMED), 'utf8')).toBe(contentOf(UNNAMED))
    expect(inode(tree, ADDON)).toBe(kept)
    expect(runs).toEqual([PLAIN])
  })

  it('a prebuild of another platform is not asked to load', () => {
    const tree = lockedTree(scratch())
    mkdirSync(inStore(tree, 'node_modules'))
    symlinkSync(path.dirname(inStore(tree, UNNAMED)), inStore(tree, 'node_modules/fsevents'))
    const asked: string[] = []
    expect(refusedNativeFiles(tree, refusing([], asked))).toEqual([])
    expect(asked).toEqual(NATIVE.map(file => inStore(tree, file)).sort())
  })

  it('a tree whose install failed still proves its native files', () => {
    const root = scratch()
    const tree = lockedTree(root)
    ownNativeFiles(tree)
    const refusedInode = inode(tree, ADDON)
    const said = readyForSession(tree, () => {
      throw new Error('ERR_PNPM_OUTDATED_LOCKFILE')
    }, () => {}, refusing([refusedInode]))
    expect(said).toContain('ERR_PNPM_OUTDATED_LOCKFILE')
    expect(inode(tree, ADDON)).not.toBe(refusedInode)
  })

  it('a review tree whose fresh copy is refused is installed by force, and a file that stays refused is named', () => {
    const root = scratch()
    const tree = lockedTree(root)
    const runs: (readonly string[])[] = []
    expect(() => prepareTree(tree, installing(root, runs), REFUSES_ALWAYS)).toThrow(`${path.join('node_modules', '.pnpm', UNNAMED)}: ${REFUSED}`)
    expect(runs).toEqual([PLAIN, FORCE])
  })

  it('a tree the forced install repairs is ready with no rebuild', () => {
    const root = scratch()
    const tree = lockedTree(root)
    const runs: (readonly string[])[] = []
    const load: NativeLoader = () => runs.length > 1 ? null : REFUSED
    expect(readyForSession(tree, at => prepareTree(at, installing(root, runs), load), () => {}, load)).toBeNull()
    expect(runs).toEqual([PLAIN, FORCE])
  })

  it('a tree still refused has its node_modules rebuilt from nothing, and only its node_modules', () => {
    const root = scratch()
    const tree = lockedTree(root)
    writeFileSync(path.join(tree, 'change.ts'), 'the change of the card\n')
    const found: boolean[] = []
    const prepare = (at: string): void => {
      found.push(existsSync(path.join(at, 'node_modules')))
      installedFrom(sharedStore(root), at)
    }
    expect(readyForSession(tree, prepare, () => {}, () => found.length > 1 ? null : REFUSED)).toBeNull()
    expect(found).toEqual([true, false])
    expect(readFileSync(path.join(tree, 'change.ts'), 'utf8')).toBe('the change of the card\n')
    expect(() => readyForSession(tree, prepare, () => {}, REFUSES_ALWAYS)).toThrow(TreePackagesBroken)
    expect(readFileSync(path.join(tree, 'change.ts'), 'utf8')).toBe('the change of the card\n')
  })

  it('a refused tree with no lockfile keeps its node_modules and starts no session', () => {
    const tree = lockedTree(scratch())
    rmSync(path.join(tree, LOCKFILE))
    expect(() => readyForSession(tree, () => {}, () => {}, REFUSES_ALWAYS)).toThrow(`has no ${LOCKFILE}`)
    expect(existsSync(inStore(tree, UNNAMED))).toBe(true)
  })

  it('every refused file is named with its error, and a tree that loads says nothing', () => {
    const tree = lockedTree(scratch())
    expect(refusedNativesLine(tree, () => null)).toBeNull()
    const line = refusedNativesLine(tree, () => REFUSED)!
    for (const file of NATIVE)
      expect(line).toContain(`${path.join('node_modules', '.pnpm', file)}: ${REFUSED}`)
  })
})

describe('a tree proves that its launchers start before a session starts', () => {
  it('every launcher of a tree is a fresh copy before the session starts', () => {
    const root = scratch()
    const tree = lockedTree(root)
    const names = [...GATE, 'tsx']
    placeLaunchers(tree, names)
    chmodSync(launcher(tree, 'tsx'), 0o744)
    const outside = path.join(root, 'playwright-core')
    writeFileSync(outside, LAUNCHER_TEXT, { mode: 0o755 })
    symlinkSync(outside, launcher(tree, 'playwright-core'))
    const before = names.map(name => statSync(launcher(tree, name)).ino)
    const outsideInode = statSync(outside).ino
    const asked: string[] = []

    expect(readyForSession(tree, () => {}, () => {}, () => null, startingAll(asked))).toBeNull()

    names.forEach((name, at) => expect(statSync(launcher(tree, name)).ino, name).not.toBe(before[at]))
    expect(names.map(name => readFileSync(launcher(tree, name), 'utf8'))).toEqual(names.map(() => LAUNCHER_TEXT))
    expect(names.map(name => statSync(launcher(tree, name)).mode & 0o777)).toEqual([0o755, 0o755, 0o755, 0o744])
    expect(readlinkSync(launcher(tree, 'playwright-core'))).toBe(outside)
    expect(statSync(outside).ino).toBe(outsideInode)
    expect(readdirSync(path.dirname(launcher(tree, 'tsx'))).sort()).toEqual([...names, 'playwright-core'].sort())
    expect(asked).toEqual(GATE.map(name => launcher(tree, name)))
  })

  it('a node_modules or a .bin the tree links from elsewhere is not written', () => {
    for (const linked of ['node_modules', path.join('node_modules', '.bin')]) {
      const root = scratch()
      const neighbour = path.join(root, 'neighbour')
      const tree = path.join(root, 'tree')
      placeLaunchers(neighbour, GATE)
      const before = GATE.map(name => statSync(launcher(neighbour, name)).ino)
      mkdirSync(path.dirname(path.join(tree, linked)), { recursive: true })
      symlinkSync(path.join(neighbour, linked), path.join(tree, linked))
      expect(treeRefusesLine(tree, () => null, () => null), linked).toBeNull()
      expect(GATE.map(name => statSync(launcher(neighbour, name)).ino), linked).toEqual(before)
    }
  })

  it('a tree whose vitest, tsc or eslint does not start gets no session', () => {
    for (const dead of GATE) {
      const root = scratch()
      const tree = lockedTree(root)
      placeLaunchers(tree, GATE)
      const runs: (readonly string[])[] = []
      const install = installing(root, runs)
      const start: LauncherStarter = file => path.basename(file) === dead ? KILLED : null
      const prepare = (at: string): void => prepareTree(at, (into, args) => {
        install(into, args)
        placeLaunchers(into, GATE)
      }, () => null, start)

      const refused = (): unknown => readyForSession(tree, prepare, () => {}, () => null, start)

      expect(refused, dead).toThrow(TreePackagesBroken)
      expect(runs, dead).toEqual([PLAIN, FORCE, FORCE])
      expect(refused, dead).toThrow(`${path.join('node_modules', '.bin', dead)}: ${KILLED}`)
      expect(sessionReadiness(tree, prepare, () => null, start), dead).toEqual({ said: null, broken: expect.stringContaining(KILLED) as string })
    }
  })

  it('a tree whose launchers start again after the forced install is ready with no rebuild', () => {
    const root = scratch()
    const tree = lockedTree(root)
    placeLaunchers(tree, GATE)
    const runs: (readonly string[])[] = []
    const install = installing(root, runs)
    const start: LauncherStarter = () => runs.length > 1 ? null : KILLED
    const prepare = (at: string): void => prepareTree(at, (into, args) => {
      install(into, args)
      placeLaunchers(into, GATE)
    }, () => null, start)
    expect(readyForSession(tree, prepare, () => {}, () => null, start)).toBeNull()
    expect(runs).toEqual([PLAIN, FORCE])
  })

  it('a launcher the tree does not have is not asked, and one that is a link is asked', () => {
    const root = scratch()
    const tree = lockedTree(root)
    placeLaunchers(tree, ['tsc', 'tsx'])
    symlinkSync(path.join(root, 'missing'), launcher(tree, 'eslint'))
    const asked: string[] = []
    expect(treeRefusesLine(tree, () => null, startingAll(asked))).toBeNull()
    expect(asked).toEqual([launcher(tree, 'tsc'), launcher(tree, 'eslint')])
  })

  it('a refused native file and a refused launcher are named together', () => {
    const tree = lockedTree(scratch())
    placeLaunchers(tree, GATE)
    const line = treeRefusesLine(tree, REFUSES_ALWAYS, () => KILLED)!
    expect(line).toContain(`${path.join('node_modules', '.pnpm', UNNAMED)}: ${REFUSED}`)
    for (const name of GATE)
      expect(line).toContain(`${path.join('node_modules', '.bin', name)}: ${KILLED}`)
  })

  it('with no starter given the launcher itself is started', () => {
    const tree = lockedTree(scratch())
    placeLaunchers(tree, GATE)
    expect(treeRefusesLine(tree, () => null)).toBeNull()
    writeFileSync(launcher(tree, 'tsc'), '#!/bin/sh\nexit 137\n')
    expect(treeRefusesLine(tree, () => null)).toContain(`${path.join('node_modules', '.bin', 'tsc')}: exit 137`)
  })
})

describe('the starter asks a child process', () => {
  function launcherThat(script: string): string {
    const file = path.join(scratch(), 'vitest')
    writeFileSync(file, `#!/bin/sh\n${script}\n`, { mode: 0o755 })
    return file
  }

  it('a launcher that finds no node has not started', () => {
    const file = launcherThat('exec node "$@"')
    expect(startsInAChild(file)).toBeNull()
    vi.stubEnv('PATH', scratch())
    expect(startsInAChild(file)).toMatch(/^exit 127: .*node/)
  })

  it('only exit code 0 of --version is a start', () => {
    expect(startsInAChild(launcherThat('[ "$1" = --version ]'))).toBeNull()
    expect(startsInAChild(launcherThat('exit 3'))).toBe('exit 3')
    expect(startsInAChild(launcherThat('kill -9 $$'))).toBe('killed by SIGKILL')
    const unstartable = launcherThat('exit 0')
    chmodSync(unstartable, 0o644)
    expect(startsInAChild(unstartable)).toContain('EACCES')
  })

  it('a launcher that does not end within its limit has not started', () => {
    expect(startsInAChild(launcherThat('exec /bin/sleep 20'), 200)).toContain('ETIMEDOUT')
  })

  it('the launcher gets PATH and no other variable of the process that asks', () => {
    vi.stubEnv('CONSTRUCT_ASKING_PROCESS', 'the bus')
    expect(startsInAChild(launcherThat(`[ "$PATH" = '${process.env.PATH}' ] && [ -z "$CONSTRUCT_ASKING_PROCESS$HOME" ]`))).toBeNull()
  })
})

describe('the loader asks a child process', () => {
  function esbuildOf(script: string): string {
    const file = path.join(scratch(), 'esbuild')
    writeFileSync(file, `#!/bin/sh\n${script}\n`)
    chmodSync(file, 0o755)
    return file
  }

  it('a binary that exits with a code of its own has loaded, and one a signal kills or the host refuses to start has not', () => {
    expect(loadsInAChild(esbuildOf('exit 3'))).toBeNull()
    expect(loadsInAChild(esbuildOf('[ "$1" = --version ] || kill -9 $$'))).toBeNull()
    expect(loadsInAChild(esbuildOf('kill -9 $$'))).toBe('killed by SIGKILL')
    const unstartable = esbuildOf('exit 0')
    chmodSync(unstartable, 0o644)
    expect(loadsInAChild(unstartable)).toContain('EACCES')
  })

  it('a child that does not end within its limit has not loaded', () => {
    expect(loadsInAChild(esbuildOf('exec /bin/sleep 20'), 200)).toContain('ETIMEDOUT')
  })

  it('the child inherits no variable of the process that asks', () => {
    vi.stubEnv('CONSTRUCT_ASKING_PROCESS', 'the bus')
    expect(loadsInAChild(esbuildOf('[ -z "$CONSTRUCT_ASKING_PROCESS" ] || kill -9 $$'))).toBeNull()
  })

  it('an addon that keeps the event loop alive has loaded', () => {
    const addon = path.join(scratch(), 'alive.node')
    mkdirSync(addon)
    writeFileSync(path.join(addon, 'index.js'), 'setInterval(() => {}, 1000)\n')
    expect(loadsInAChild(addon, 20_000)).toBeNull()
  })

  it('a .node file that is no library is refused with the error of the load', () => {
    const file = path.join(scratch(), 'broken.node')
    writeFileSync(file, 'not a library')
    expect(loadsInAChild(file)).toMatch(/^Error: .*broken\.node/)
  })

  it('the rollup or rolldown addon of this repository loads from a fresh copy of its bytes', () => {
    const addon = nativeFiles(path.resolve(import.meta.dirname, '..', '..', '..')).find(file => /roll(?:up|down)[^/]*\.node$/.test(file))!
    const copy = path.join(scratch(), path.basename(addon))
    writeFileSync(copy, readFileSync(addon))
    expect(loadsInAChild(copy)).toBeNull()
  })
})

function answeringCard(load: NativeLoader, start: LauncherStarter = () => null): { made: MergeBench, executor: AnswerExecutor, sessions: string[] } {
  const made = mergeBench()
  benches.push(made)
  const dir = scratch()
  const tree = lockedTree(dir, `mc-${CARD}`)
  const sessions: string[] = []
  const ts = made.clock.now().toISOString()
  const text = `card: #${CARD} card-${CARD} [implement/construct/M/cheap/auto] · depends — · blocks —\nbranch: feat/card-${CARD}\ntouches: scripts/a.ts\ncontinue: stop\nwho: shift\n\nAnswer it.\n`
  const event = { ts, cardId: CARD, pr: null, head: null, legacy: false }
  appendEvent(made.db, { ...event, type: CARD_ADMITTED, actor: 'worker:intake:by-hand', dedupeKey: `${CARD_ADMITTED}:body:${CARD}`, payload: { card: `#${CARD}`, lane: 'lane-1', text, textSha: textSha(text) } })
  appendEvent(made.db, { ...event, type: CARD_STARTED, actor: 'worker:launch:launch-1', dedupeKey: `${CARD_STARTED}:${CARD}`, payload: { session: 'card-session-1', worktree: tree, branch: `feat/card-${CARD}`, base: sha('1') } })
  appendEvent(made.db, { ...event, type: CARD_STOPPED, actor: 'worker:launch:launch-1', dedupeKey: `${CARD_STOPPED}:${CARD}`, payload: { reason: 'question.agent', detail: `a question on card #${CARD}` } })
  made.tick()
  const stop = Number((made.db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(CARD_STOPPED) as { id: number }).id)
  queueTask(made.db, ts, { queue: 'answer', cardId: CARD, stop })
  const trees: CardTreeTools = { home: dir, exists: existsSync, branchOf: pr => `feat/card-${pr}`, recreate: () => {}, bringTo: () => {} }
  const answerer: Answerer = async () => {
    sessions.push('session')
    return { session: 'answer-session-1', resumed: true, before: sha('a'), after: sha('b'), owner: null }
  }
  const executor = new AnswerExecutor({ cards: cardTransitionsOnTheFake(), silentMs: SILENT_MS, db: made.db, answerer, ownerMerges: () => '', clock: made.clock.now, trees, dirty: () => false, liveSession: () => null, prepare: (at) => {
    installedFrom(sharedStore(dir), at)
    placeLaunchers(at, GATE)
  }, ready: (at, prepare) => sessionReadiness(at, prepare, load, start) })
  return { made, executor, sessions }
}

describe('an answer round starts only on a tree whose native files load', () => {
  it('an answer round on a tree whose native files stay refused starts no session and opens no owner wait', async () => {
    const card = answeringCard(REFUSES_ALWAYS)
    const lease = leaseNext(card.made.db, pullRequests(card.made.db), card.made.clock.now().toISOString(), 'answer', 'worker:answer:worker-1')!

    const outcome = await card.executor.answer(lease)

    expect(outcome).toMatchObject({ kind: 'denied', next: 'queued', denial: { kind: 'technical', reason: 'answer_failed', detail: expect.stringContaining(`${UNNAMED}: ${REFUSED}`) } })
    expect(card.sessions).toEqual([])
    expect(eventsOf(card.made.db, OWNER_WAIT_OPENED)).toEqual([])
  })

  it('an answer round on a tree whose launcher stays refused starts no session and opens no owner wait', async () => {
    const card = answeringCard(() => null, file => path.basename(file) === 'vitest' ? KILLED : null)
    const lease = leaseNext(card.made.db, pullRequests(card.made.db), card.made.clock.now().toISOString(), 'answer', 'worker:answer:worker-1')!

    const outcome = await card.executor.answer(lease)

    expect(outcome).toMatchObject({ kind: 'denied', next: 'queued', denial: { kind: 'technical', reason: 'answer_failed', detail: expect.stringContaining(`${path.join('node_modules', '.bin', 'vitest')}: ${KILLED}`) } })
    expect(card.sessions).toEqual([])
    expect(eventsOf(card.made.db, OWNER_WAIT_OPENED)).toEqual([])
  })

  it('an answer round on a tree whose native files load starts its session', async () => {
    const card = answeringCard(() => null)
    const lease = leaseNext(card.made.db, pullRequests(card.made.db), card.made.clock.now().toISOString(), 'answer', 'worker:answer:worker-1')!
    expect(await card.executor.answer(lease)).toMatchObject({ kind: 'answered' })
    expect(card.sessions).toEqual(['session'])
  })
})
