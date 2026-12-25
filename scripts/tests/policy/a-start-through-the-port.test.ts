import type { MergeVerdict, PatchedFile } from '../../policy/policy.js'
import { describe, expect, it } from 'vitest'
import { mergePolicy } from '../../policy/policy.js'
import { PORT_START, portStartsOn } from '../../policy/port-starts.js'

const OWNER_MERGES = [
  '| kind | paths | merges under a shard |',
  '|---|---|---|',
  '| workflow | `.github/workflows/**` | no |',
].join('\n')

const FILE = 'scripts/nodes/launch/old-home.ts'
const OTHER = 'scripts/nodes/launch/new-home.ts'
const DIRECT_IMPORT = 'import { execFileSync } from \'node:child_process\''
const DIRECT = 'execFileSync(\'pnpm\', [\'install\'])'
const PORT_IMPORT = 'import { outputOf, processPrograms } from \'../../ports/child-process.js\''
const TYPE_IMPORT = 'import type { Programs } from \'../../ports/child-process.js\''
const OUTPUT = 'outputOf(\'pnpm\', [\'install\'])'
const RUN = 'processPrograms.run(\'pnpm\', [\'install\'])'
const NEW_COMMAND = { kind: 'denied', rule: 'unsandboxed_command' }
const ALLOWED = { kind: 'allowed' }

function patchOf(filename: string, ...lines: string[]): PatchedFile {
  return { filename, patch: ['@@ -10,9 +20,9 @@', ' const unrelated = 1', ...lines].join('\n') }
}

function removed(filename: string, ...lines: string[]): PatchedFile {
  return patchOf(filename, ...lines.map(line => `-${line}`))
}

function added(filename: string, ...lines: string[]): PatchedFile {
  return patchOf(filename, ...lines.map(line => `+${line}`))
}

function verdictOn(patched: PatchedFile[], underShard = false): MergeVerdict {
  return mergePolicy({
    cardId: 3220,
    description: '#3220 card [implement/construct/S/cheap/auto] · depends — · blocks —',
    headRef: 'feat/card',
    title: 'feat: card',
    files: patched.map(file => file.filename),
    patched,
    ownerMergesText: OWNER_MERGES,
    shardActive: underShard,
    shardUnder: null,
    windowShard: null,
    decisions: [],
  })
}

function refusalNaming(filename: string, line: number): object {
  return { ...NEW_COMMAND, detail: expect.stringContaining(`the diff of ${filename} adds a start through the program port at line ${line} (`) as unknown }
}

describe('a start through the port is a command', () => {
  it('a new start through the port in an ordinary file goes to the owner', () => {
    for (const start of [OUTPUT, RUN, 'processPrograms.runInTerminal(\'pnpm\', [])', 'processPrograms.start(\'pnpm\', [])']) {
      expect(verdictOn([added(FILE, PORT_IMPORT, start)]), start).toMatchObject(refusalNaming(FILE, 22))
      expect(verdictOn([added(FILE, PORT_IMPORT, start)], true), start).toMatchObject(NEW_COMMAND)
      expect(verdictOn([patchOf(FILE, ` ${PORT_IMPORT}`, `+${start}`)]), start).toMatchObject(refusalNaming(FILE, 22))
    }
  })

  it('a start under a local alias, a namespace or spread over lines is seen', () => {
    const forms = [
      ['import { outputOf as read } from \'../../ports/child-process.js\'', 'read(\'pnpm\', [])'],
      ['import { processPrograms as real } from \'../../ports/child-process.js\'', 'real.run(\'pnpm\', [])'],
      ['import * as port from \'../../ports/child-process.js\'', 'port.outputOf(\'pnpm\', [])'],
      ['import * as port from \'../../ports/child-process.js\'', 'port.processPrograms.run(\'pnpm\', [])'],
      ['import {', '  outputOf,', '} from \'./child-process\'', 'const all = [...outputOf(\'pnpm\', [])]'],
      [PORT_IMPORT, 'processPrograms', '  .run(\'pnpm\', [])'],
      [PORT_IMPORT, 'outputOf?.(\'pnpm\', [])'],
    ]
    for (const lines of forms)
      expect(verdictOn([added(FILE, ...lines)]), lines.join('\n')).toMatchObject(NEW_COMMAND)
    expect(verdictOn([patchOf(FILE, ` ${PORT_IMPORT}`, ' processPrograms', '+  .run(\'pnpm\', [])')])).toMatchObject(refusalNaming(FILE, 22))
  })

  it('a start names its line on the side it stands on, also after an empty first line', () => {
    const hunk = ['@@ -10,3 +20,3 @@', ' ', ` ${PORT_IMPORT}`, `-${OUTPUT}`, `+${RUN}`].join('\n')
    const startOf = (method: string): string => [PORT_START, method, '\'pnpm\'', '[\'install\']'].join('\u0000')
    expect(portStartsOn([hunk], '-')).toEqual([{ form: PORT_START, text: OUTPUT, line: OUTPUT, at: 12, start: startOf('outputOf') }])
    expect(portStartsOn([hunk], '+')).toEqual([{ form: PORT_START, text: RUN, line: RUN, at: 22, start: startOf('run') }])
  })

  it('a direct call on a default import that stands beside named ones is still a spawn call', () => {
    const patch = patchOf(FILE, ' import cp, { execFileSync } from \'node:child_process\'', '+cp.execSync(\'ls\')')
    expect(verdictOn([patch])).toMatchObject({ ...NEW_COMMAND, detail: expect.stringContaining('a spawn call') as unknown })
  })

  it('a start on a name typed as Programs or given processPrograms as its default is seen', () => {
    const forms = [
      [TYPE_IMPORT, 'function list(programs: Programs): void {', 'programs.run(\'ls\', [])'],
      ['  programs?: Programs', 'options.programs?.run(\'ls\', [])'],
      ['constructor(private readonly programs: Programs) {}', 'this.programs.start(\'ls\', [])'],
      ['  readonly #programs: Programs', 'this.#programs.start(\'ls\', [])'],
      ['import type { Programs as Runner } from \'../../ports/child-process.js\'', 'function list(runner: Runner): void {', 'runner.run(\'ls\', [])'],
      ['import { outputOf, type Programs as Runner } from \'../../ports/child-process.js\'', 'function list(runner: Runner): void {', 'runner.run(\'ls\', [])'],
      ['import { processPrograms as $real } from \'../../ports/child-process.js\'', 'const { runner = $real } = options', 'runner.run(\'ls\', [])'],
      [PORT_IMPORT, 'const { runner = processPrograms } = options', 'runner.runInTerminal(\'ls\', [])'],
      [PORT_IMPORT, 'const { programs: runner = processPrograms } = options', 'runner.run(\'curl\', [])'],
      [PORT_IMPORT, 'function list(runner: Runner = processPrograms): void {', 'runner.run(\'ls\', [])'],
      [PORT_IMPORT, 'this.runner = options.runner ?? processPrograms', 'this.runner.run(\'ls\', [])'],
    ]
    for (const lines of forms)
      expect(verdictOn([added(FILE, ...lines)]), lines.join('\n')).toMatchObject(NEW_COMMAND)
  })

  it('an import of the port, a type or a call of another name is no start', () => {
    const harmless = [
      [PORT_IMPORT],
      [TYPE_IMPORT, 'function list(programs: Programs): void {'],
      [PORT_IMPORT, 'runner.run(\'ls\', [])', 'run(\'ls\', [])', 'cache.outputOf(\'ls\')', 'processPrograms.toString()'],
      ['import { outputOf } from \'../text.js\'', 'outputOf(\'ls\', [])'],
      ['export { outputOf } from \'../../ports/child-process.js\'', 'outputOf(\'ls\', [])'],
      [PORT_IMPORT, 'processPrograms.outputOf(\'ls\')'],
      ['const runner = {}', 'runner.run(\'ls\')'],
      ['function list(runner: ProgramsConfig): void {', 'runner.run(\'ls\', [])'],
      [PORT_IMPORT, 'const { runner = processProgramsFake } = options', 'runner.run(\'ls\', [])'],
      [PORT_IMPORT, 'const runner = processPrograms()', 'runner.run(\'ls\', [])'],
      [PORT_IMPORT, 'make().outputOf(\'ls\', [])'],
      ['let run: Programs[\'run\']', 'run.start()'],
      [PORT_IMPORT, 'const ended = processPrograms.name', 'ended.start()'],
    ]
    for (const lines of harmless)
      expect(verdictOn([added(FILE, ...lines)]), lines.join('\n')).toMatchObject(ALLOWED)
    expect(verdictOn([patchOf(FILE, ` ${PORT_IMPORT}`, ` ${OUTPUT}`, '+const other = 2')])).toMatchObject(ALLOWED)
    expect(verdictOn([patchOf(FILE, `+${PORT_IMPORT}`, ` ${OUTPUT}`)])).toMatchObject(ALLOWED)
    expect(verdictOn([added('scripts/tests/ports/some.test.ts', PORT_IMPORT, OUTPUT)])).toMatchObject(ALLOWED)
  })

  it('starts through the port are covered one for one by the direct starts removed from the same file', () => {
    const moves = [
      [removed(FILE, DIRECT_IMPORT, DIRECT), added(FILE, PORT_IMPORT, OUTPUT)],
      [removed(FILE, DIRECT_IMPORT, 'execFileSync(', '  \'pnpm\',', ')'), added(FILE, PORT_IMPORT, 'processPrograms.run(', '  \'pnpm\',', ')')],
      [removed(FILE, DIRECT_IMPORT, `${DIRECT} || ${DIRECT}`), added(FILE, PORT_IMPORT, OUTPUT, RUN)],
    ]
    for (const [before, after] of moves) {
      const patch = `${before!.patch}\n${after!.patch}`
      expect(verdictOn([{ filename: FILE, patch }]), patch).toMatchObject(ALLOWED)
    }
  })

  it('one start more than the direct ones removed from the same file goes to the owner', () => {
    const swap = [`-${DIRECT_IMPORT}`, `-${DIRECT}`, `+${PORT_IMPORT}`, `+${OUTPUT}`]
    expect(verdictOn([patchOf(FILE, ...swap)])).toMatchObject(ALLOWED)
    expect(verdictOn([patchOf(FILE, ...swap, `+${RUN}`)])).toMatchObject(refusalNaming(FILE, 23))
    expect(verdictOn([patchOf(FILE, ...swap.slice(0, 3), `+${OUTPUT} || ${RUN}`)])).toMatchObject(refusalNaming(FILE, 22))
  })

  it('a removed import, or a direct start its own file adds back, covers no start through the port', () => {
    expect(verdictOn([patchOf(FILE, `-${DIRECT_IMPORT}`, `+${PORT_IMPORT}`, `+${OUTPUT}`)])).toMatchObject(refusalNaming(FILE, 22))
    expect(verdictOn([patchOf(FILE, ` ${DIRECT_IMPORT}`, `-${DIRECT}`, `+${PORT_IMPORT}`, `+${DIRECT}`, `+${OUTPUT}`)])).toMatchObject(refusalNaming(FILE, 24))
  })

  it('a removed mention of a direct start in a string or a comment covers no start through the port', () => {
    const mentions = [
      ['const hint = \'never execFileSync() here\''],
      ['const hint = "never execFileSync() here"'],
      ['const hint = `', 'never execFileSync() here', '`'],
      ['const hint = \'it\\\'s execFileSync()\''],
      ['const now = 1 // execFileSync()'],
      ['/* execFileSync()', 'execFileSync() */'],
      [' * execFileSync()'],
      ['const hint = \'first\\n execFileSync()\''],
      ['const hint = "first\\n execFileSync()"'],
      ['const hint = `first\\n execFileSync()`'],
      ['/* execFileSync()'],
      ['const hint = `execFileSync()'],
    ]
    const swapped = (...lines: string[]): PatchedFile => patchOf(FILE, `-${DIRECT_IMPORT}`, ...lines.map(line => `-${line}`), `+${PORT_IMPORT}`, `+${RUN}`)
    for (const lines of mentions)
      expect(verdictOn([swapped(...lines)]), lines.join('\n')).toMatchObject(refusalNaming(FILE, 22))
    for (const lines of [[`${DIRECT} // execFileSync()`], ['/* why */', DIRECT], ['const url = \'https://example.com\'', DIRECT]]) {
      expect(verdictOn([swapped(...lines)]), lines.join('\n')).toMatchObject(ALLOWED)
      const { filename, patch } = swapped(...lines)
      expect(verdictOn([{ filename, patch: `${patch}\n+${OUTPUT}` }]), lines.join('\n')).toMatchObject(refusalNaming(FILE, 23))
    }
  })

  it('a direct start removed from one file does not cover a start through the port in another', () => {
    expect(verdictOn([removed(FILE, DIRECT_IMPORT, DIRECT), added(OTHER, PORT_IMPORT, OUTPUT)])).toMatchObject(refusalNaming(OTHER, 22))
  })

  it('a direct start that moved to another file does not also cover a start through the port', () => {
    const replaced = patchOf(FILE, `-${DIRECT_IMPORT}`, `-${DIRECT}`, `+${PORT_IMPORT}`, `+${OUTPUT}`)
    expect(verdictOn([replaced, added(OTHER, DIRECT_IMPORT, DIRECT)])).toMatchObject(refusalNaming(FILE, 22))
  })

  it('a start whose callee is spread over lines is read and paired by the text of all of them', () => {
    const spread = (program: string): string[] => [PORT_IMPORT, 'processPrograms', `  .run('${program}', [])`]
    expect(portStartsOn([added(FILE, ...spread('ls')).patch!], '+')).toEqual([expect.objectContaining({ text: 'processPrograms .run(\'ls\', [])', at: 22 })])
    expect(verdictOn([removed(FILE, ...spread('ls')), added(OTHER, ...spread('ls'))])).toMatchObject(ALLOWED)
    expect(verdictOn([removed(FILE, ...spread('ls')), added(OTHER, ...spread('curl'))])).toMatchObject(refusalNaming(OTHER, 22))
  })

  it('a start through the port that moves unchanged is paired by its text', () => {
    const inside = patchOf(FILE, ` ${PORT_IMPORT}`, `-${OUTPUT}`, ' const between = 1', `+  ${OUTPUT}`)
    expect(verdictOn([inside])).toMatchObject(ALLOWED)
    expect(verdictOn([removed(FILE, PORT_IMPORT, OUTPUT), added(OTHER, PORT_IMPORT, OUTPUT)])).toMatchObject(ALLOWED)
    expect(verdictOn([removed(FILE, PORT_IMPORT, OUTPUT), added(OTHER, PORT_IMPORT, 'outputOf(\'curl\', [])')])).toMatchObject(refusalNaming(OTHER, 22))
    expect(verdictOn([patchOf(FILE, ` ${PORT_IMPORT}`, `-${OUTPUT}`, '+outputOf(\'curl\', [])')])).toMatchObject(NEW_COMMAND)
    expect(verdictOn([removed(FILE, PORT_IMPORT, 'outputOf(', '\'ls\')'), added(OTHER, PORT_IMPORT, 'outputOf(', '\'curl\')')])).toMatchObject(NEW_COMMAND)
  })
})
