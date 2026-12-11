import type { ConsumerShell, ConsumerSmokeOptions, RoleSession, SmokeRole, SmokeStep, StepRecord } from '../../release/consumer-smoke.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterAll, describe, expect, it } from 'vitest'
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

afterAll(() => scratch.forEach(root => rmSync(root, { recursive: true, force: true })))

function flagValue(args: readonly string[], flag: string): string {
  return args[args.indexOf(flag) + 1]!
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
