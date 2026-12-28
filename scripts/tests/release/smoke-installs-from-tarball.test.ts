import type { ConsumerShell, ConsumerSmokeOptions, RoleSession, SmokeRole, SmokeStep, StepRecord } from '../../release/consumer-smoke.js'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { PACKED_CHECKOUT_FLAG, smokeArgs } from '../../nodes/merge/version-smoke.js'
import { constructBinOf, consumerSmoke, installFromTarball, NATIVE_INSTALL_SCRIPTS, packedTarballOf, prepareConsumer } from '../../release/consumer-smoke.js'

const HEAD = 'fedcba9876543210fedcba9876543210fedcba98'
const CHECKOUT = '/factory/checkout'
const TARBALL_NAME = 'mikoshi-construct-0.50.0.tgz'
const CHECKOUT_CLI = path.join('dist', 'cli.js')

interface ShellCall { command: string, args: string[], cwd: string }

const scratch: string[] = []

function scratchRoot(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'smoke-tarball-'))
  scratch.push(root)
  return root
}

afterEach(() => vi.unstubAllEnvs())

afterAll(() => scratch.forEach(root => rmSync(root, { recursive: true, force: true })))

function flagValue(args: readonly string[], flag: string): string {
  return args[args.indexOf(flag) + 1]!
}

function checkoutWithKilledLauncher(kills: number, prepack = 'pnpm --silent build --silent'): { checkout: string, root: string, launcher: string, runs: () => number } {
  const base = realpathSync(scratchRoot())
  const [checkout, root, tools] = ['checkout', 'root', 'tools'].map(name => path.join(base, name)) as [string, string, string]
  const launcher = path.join(checkout, 'node_modules', '.bin', 'bundler')
  const runs = path.join(base, 'runs')
  for (const directory of [path.dirname(launcher), root, tools])
    mkdirSync(directory, { recursive: true })
  writeFileSync(runs, '')
  writeFileSync(launcher, `#!/bin/sh\necho run >> '${runs}'\n[ "$(wc -l < '${runs}')" -gt ${kills} ] || kill -9 $$\n`, { mode: 0o755 })
  writeFileSync(path.join(checkout, 'package.json'), JSON.stringify({ name: 'mikoshi-construct', version: '0.50.0', scripts: { build: 'bundler', prepack } }))
  writeFileSync(path.join(tools, 'npm'), '#!/bin/sh\nmkdir -p "$4/bin" && : > "$4/bin/construct"\n', { mode: 0o755 })
  vi.stubEnv('PATH', `${tools}${path.delimiter}${process.env.PATH ?? ''}`)
  return { checkout, root, launcher, runs: () => readFileSync(runs, 'utf8').split('\n').length - 1 }
}

class PackingShell {
  readonly calls: ShellCall[] = []

  constructor(private readonly installsBin = true) {}

  readonly shell: ConsumerShell = (command, args, cwd) => {
    this.calls.push({ command, args, cwd })
    if (command === 'pnpm' && args[0] === 'pack')
      writeFileSync(path.join(flagValue(args, '--pack-destination'), TARBALL_NAME), '')
    if (command === 'npm' && this.installsBin) {
      const bin = constructBinOf(flagValue(args, '--prefix'))
      mkdirSync(path.dirname(bin), { recursive: true })
      writeFileSync(bin, '')
    }
    return ''
  }
}

class GreenSession implements RoleSession {
  run(_role: SmokeRole, steps: SmokeStep[]): StepRecord[] {
    return steps.map(step => ({ ...step, exit: 0, output: 'ok' }))
  }
}

describe('the factory certifies the package pnpm pack makes, installed into its own npm prefix', () => {
  it('packs the checkout, installs the tarball globally into a separate prefix with node-pty allowed to build, and hands back that prefix\'s construct bin', () => {
    const root = scratchRoot()
    const packing = new PackingShell()

    const bin = installFromTarball(CHECKOUT, root, packing.shell)

    const [pack, install] = packing.calls
    expect(pack).toEqual({ command: 'pnpm', args: ['pack', '--pack-destination', path.join(root, 'pack')], cwd: CHECKOUT })
    expect(install).toEqual({ command: 'npm', args: ['i', '-g', '--prefix', path.join(root, 'prefix'), path.join(root, 'pack', TARBALL_NAME), NATIVE_INSTALL_SCRIPTS], cwd: root })
    expect(NATIVE_INSTALL_SCRIPTS).toBe('--allow-scripts=node-pty')
    expect(bin).toBe(path.join(root, 'prefix', 'bin', 'construct'))
    expect(bin).not.toContain(CHECKOUT_CLI)
  })

  it('a pack whose prepack launcher the host kills once is repaired and packs the tarball', () => {
    const { checkout, root, launcher, runs } = checkoutWithKilledLauncher(1)
    const inode = statSync(launcher).ino
    expect(installFromTarball(checkout, root)).toBe(constructBinOf(path.join(root, 'prefix')))
    expect(packedTarballOf(path.join(root, 'pack'))).toBe(path.join(root, 'pack', TARBALL_NAME))
    expect(runs()).toBe(2)
    expect(statSync(launcher).ino).not.toBe(inode)
  })

  it('a prepack that starts the launcher itself is repaired as well', () => {
    const { checkout, root, runs } = checkoutWithKilledLauncher(1, 'bundler')
    expect(installFromTarball(checkout, root)).toBe(constructBinOf(path.join(root, 'prefix')))
    expect(runs()).toBe(2)
  })

  it('a prepack that fails by itself is run once and keeps its exit code', () => {
    const { checkout, root, runs } = checkoutWithKilledLauncher(0, 'bundler && exit 3')
    expect(() => installFromTarball(checkout, root)).toThrow(/\(exit 1\): [\s\S]*exit\s+status:\s+3/)
    expect(runs()).toBe(1)
  })

  it('a pack whose prepack launcher the host kills again fails with the exit code and the launcher', () => {
    const { checkout, root, launcher, runs } = checkoutWithKilledLauncher(100)
    const install = (): string => installFromTarball(checkout, root)
    expect(install).toThrow(new RegExp(`failed in ${checkout} \\(exit 137\\): [\\s\\S]*the host killed the launcher ${launcher} \\(exit 137\\)[\\s\\S]*check it with: pnpm --dir '${checkout}' exec bundler --version`))
    expect(runs()).toBe(2)
  })

  it('refuses a tarball whose install leaves no construct bin in the prefix', () => {
    const root = scratchRoot()

    expect(() => installFromTarball(CHECKOUT, root, new PackingShell(false).shell)).toThrow(`holds no construct bin at ${constructBinOf(path.join(root, 'prefix'))}`)
  })

  it('refuses a pack directory holding two tarballs instead of installing either, and one holding none', () => {
    const packs = scratchRoot()

    expect(() => packedTarballOf(packs)).toThrow('left 0 tarballs')
    writeFileSync(path.join(packs, TARBALL_NAME), '')
    expect(packedTarballOf(packs)).toBe(path.join(packs, TARBALL_NAME))
    writeFileSync(path.join(packs, 'mikoshi-construct-0.49.0.tgz'), '')
    expect(() => packedTarballOf(packs)).toThrow('left 2 tarballs')
  })

  it('the consumer smoke inits the consumer with the construct bin of the installed prefix, never <checkout>/dist/cli.js', () => {
    const root = scratchRoot()
    const packing = new PackingShell()
    const options: ConsumerSmokeOptions = { head: HEAD, scratchRepo: 'o/scratch', remote: 'https://github.com/o/scratch.git', browserLab: '/opt/browser-lab/cli.js', url: 'https://example.com', checkout: CHECKOUT, preset: 'node-backend', out: path.join(scratchRoot(), 'smoke.json') }

    const { smoke } = consumerSmoke(options, {
      root: () => root,
      install: (checkout, at) => installFromTarball(checkout, at, packing.shell),
      prepare: (head, run, consumer) => prepareConsumer(head, run, consumer, packing.shell),
      sessionOf: () => new GreenSession(),
      secondClientOf: () => role => role,
    })

    const init = packing.calls.find(call => call.args.includes('init'))!
    expect(smoke.verdict.passed).toBe(true)
    expect(init.command).toBe(process.execPath)
    expect(init.args[0]).toBe(constructBinOf(path.join(root, 'prefix')))
    expect(packing.calls.flatMap(call => call.args).some(arg => arg.endsWith(CHECKOUT_CLI))).toBe(false)
    expect(packing.calls.findIndex(call => call.command === 'npm')).toBeLessThan(packing.calls.indexOf(init))
  })

  it('the version smoke hands the smoke the checkout to pack, never --construct nor <checkout>/dist/cli.js', () => {
    const args = smokeArgs(HEAD, { scratchRepo: 'o/scratch', remote: 'https://github.com/o/scratch.git', browserLab: '/opt/browser-lab/cli.js', url: null }, 'owner/product', CHECKOUT)

    expect(flagValue(args, PACKED_CHECKOUT_FLAG)).toBe(CHECKOUT)
    expect(args).not.toContain('--construct')
    expect(args.some(arg => arg.endsWith(CHECKOUT_CLI))).toBe(false)
  })
})
