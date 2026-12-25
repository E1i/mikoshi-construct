/* eslint-disable no-template-curly-in-string */
import type { MergeVerdict, PatchedFile } from '../../policy/policy.js'
import { describe, expect, it } from 'vitest'
import { mergePolicy } from '../../policy/policy.js'

const OWNER_MERGES = [
  '| kind | paths | merges under a shard |',
  '|---|---|---|',
  '| workflow | `.github/workflows/**` | no |',
].join('\n')

const FILE = 'scripts/nodes/launch/tree-pr-process.ts'
const OTHER = 'scripts/nodes/launch/new-home.ts'
const PORT_IMPORT = 'import { outputOf, processPrograms } from \'../../ports/child-process.js\''
const NEW_START = { kind: 'denied', rule: 'unsandboxed_command' }
const ALLOWED = { kind: 'allowed' }

const PR_2625_HUNKS = [
  '@@ -1,7 +1,5 @@',
  '-import type { DatabaseSync } from \'node:sqlite\'',
  ' import type { BusCatalog } from \'../../ci/card-runs.js\'',
  ' import type { Programs } from \'../../ports/child-process.js\'',
  ' import type { ClientAdapter } from \'../../ports/client/contract.js\'',
  '@@ -15,14 +13,10 @@ import { readShiftGate } from \'../../../src/manifest.js\'',
  ' import { cardDecisionCommand } from \'../../policy/shards.js\'',
  ' import { processPrograms } from \'../../ports/child-process.js\'',
  '@@ -137,127 +106,85 @@ export function busTouchesFollowed(shift: PrOpenedBus): NonNullable<TreePrCliPor',
  '-export function claudeResume(bus: TreePrBus, client: ClientAdapter, busPath: string, binary?: string, ceilingMs = RETURN_CEILING_MINUTES * 60_000, programs: Programs = processPrograms): TreePrCliPorts[\'resume\'] {',
  '+export function claudeResume(bus: TreePullRequests, client: ClientAdapter, busPath: string, env: NodeJS.ProcessEnv, binary?: string, ceilingMs = RETURN_CEILING_MINUTES * 60_000, programs: Programs = processPrograms): TreePrCliPorts[\'resume\'] {',
  '   return (cardId, worktree, prompt) => {',
  '     if (session === undefined)',
  '       return false',
  '     const invocation = clientInvocation(client, { kind: \'resume\', role: \'launch\', session, cwd: worktree, prompt, addDirs: [], pick: { model: null }, policy: policyOf(\'launch\', { gateCommands: readShiftGate(worktree).prepush, tools: cardToolsOf(`${cardId}.md`, cardText) }) })',
  '-    const { exitCode, startError, runError } = programs.runInTerminal(binary ?? invocation.command, invocation.args, { cwd: worktree, env: { ...withAccountToken(sessionEnv(client, process.env, cardId)), ...invocation.env }, input: \'dropped\', timeoutMs: ceilingMs, endSignal: \'SIGKILL\' })',
  '+    const { exitCode, startError, runError } = programs.runInTerminal(binary ?? invocation.command, invocation.args, { cwd: worktree, env: { ...withAccountToken(sessionEnv(client, env, cardId)), ...invocation.env }, input: \'dropped\', timeoutMs: ceilingMs, endSignal: \'SIGKILL\' })',
  '     return startError === null && runError === null && exitCode === 0',
  '   }',
  ' }',
].join('\n')

function patchOf(filename: string, ...lines: string[]): PatchedFile {
  return { filename, patch: ['@@ -10,9 +20,9 @@', ` ${PORT_IMPORT}`, ...lines].join('\n') }
}

function swapped(before: readonly string[], after: readonly string[]): PatchedFile {
  return patchOf(FILE, ...before.map(line => `-${line}`), ...after.map(line => `+${line}`))
}

function verdictOn(...patched: PatchedFile[]): MergeVerdict {
  return mergePolicy({
    cardId: 3240,
    description: '#3240 card [implement/construct/S/cheap/auto] · depends — · blocks —',
    headRef: 'feat/card',
    title: 'feat: card',
    files: patched.map(file => file.filename),
    patched,
    ownerMergesText: OWNER_MERGES,
    shardActive: true,
    shardUnder: null,
    windowShard: null,
    decisions: [],
  })
}

function runLine(program: string, args: string, options = '{ env: process.env }'): string {
  return `processPrograms.run(${program}, ${args}, ${options})`
}

function runLines(program: string, args: readonly string[], options: string): string[] {
  return ['processPrograms.run(', `  ${program},`, '  [', ...args.map(arg => `    ${arg},`), '  ],', `  ${options},`, ')']
}

describe('an edited line beside a start through the port', () => {
  it('the diff of PR #2625 passes under a shard', () => {
    expect(verdictOn({ filename: FILE, patch: PR_2625_HUNKS })).toMatchObject(ALLOWED)
    expect(verdictOn({ filename: FILE, patch: PR_2625_HUNKS.replace(/^(\+.*)invocation\.args/m, '$1otherArgs') })).toMatchObject(NEW_START)
  })

  it('changed options close, on one line or on many, and with a new indentation', () => {
    const edited = [
      [[runLine('bin', '[\'a\', `#${id}`]')], [runLine('bin', '[\'a\', `#${id}`]', '{ env, cwd: tree }')]],
      [[runLine('bin', '[]')], ['processPrograms.run(bin, [])']],
      [runLines('bin', ['\'a\'', '\'b, )\''], '{ env: process.env }'), runLines('bin', ['\'a\'', '\'b, )\''], '{ env }')],
      [runLines('bin', ['\'a\''], '{}'), runLines('bin', ['\'a\''], '{}').map(line => `  ${line}`)],
      [['outputOf(\'ls\', [first(a, b), { c, d }], one)'], ['outputOf(\'ls\', [first(a, b), { c, d }], two)']],
    ]
    for (const [before, after] of edited)
      expect(verdictOn(swapped(before!, after!)), after!.join('\n')).toMatchObject(ALLOWED)
  })

  it('a changed program or a changed argument goes to the owner', () => {
    const before = runLine('bin', '[\'a\', \'b\']')
    for (const after of [runLine('other', '[\'a\', \'b\']'), runLine('bin', '[\'a\', \'c\']'), before.replace('.run(', '.start('), runLine('bin', '[\'a\',  \'b\']')])
      expect(verdictOn(swapped([before], [after])), after).toMatchObject(NEW_START)

    const spread = runLines('bin', ['\'a\'', '\'b\''], '{ env }')
    for (const after of [runLines('other', ['\'a\'', '\'b\''], '{ env }'), runLines('bin', ['\'a\'', '\'c\''], '{ env }')])
      expect(verdictOn(swapped(spread, after)), after.join('\n')).toMatchObject(NEW_START)
  })

  it('a program or an argument changed under an unchanged opening line goes to the owner, and an option does not', () => {
    const opened = ' processPrograms.run('
    expect(verdictOn(patchOf(FILE, opened, '-  bin,', '+  other,', '   [],', ' )'))).toMatchObject(NEW_START)
    expect(verdictOn(patchOf(FILE, opened, '   bin,', '   [', '     \'a\',', '+    \'b\',', '   ],', ' )'))).toMatchObject(NEW_START)
    expect(verdictOn(patchOf(FILE, opened, '   bin,', '   [', '     \'a\',', '-    \'b\',', '   ],', ' )'))).toMatchObject(NEW_START)
    expect(verdictOn(patchOf(FILE, opened, '   bin,', '   [\'a\'],', '-  { env: process.env },', '+  { env },', ' )'))).toMatchObject(ALLOWED)
  })

  it('two added starts for one removed go to the owner', () => {
    const before = runLine('bin', '[\'a\']')
    const after = runLine('bin', '[\'a\']', '{ env }')
    expect(verdictOn(swapped([before], [after]))).toMatchObject(ALLOWED)
    expect(verdictOn(swapped([before], [after, after]))).toMatchObject(NEW_START)
    expect(verdictOn(swapped([before], [before, after]))).toMatchObject(NEW_START)
    expect(verdictOn(swapped([before, before], [after, after]))).toMatchObject(ALLOWED)
  })

  it('a start moved to another file with its line changed goes to the owner', () => {
    const before = runLine('bin', '[\'a\']')
    const after = runLine('bin', '[\'a\']', '{ env }')
    expect(verdictOn(swapped([before], [after]))).toMatchObject(ALLOWED)
    expect(verdictOn(patchOf(FILE, `-${before}`), patchOf(OTHER, `+${before}`))).toMatchObject(ALLOWED)
    expect(verdictOn(patchOf(FILE, `-${before}`), patchOf(OTHER, `+${after}`))).toMatchObject(NEW_START)
  })

  it('a line kept in its file closes itself before it closes an edited one, so a move beside it still passes', () => {
    const kept = runLine('bin', '[\'a\']', 'kept')
    const moved = runLine('bin', '[\'a\']', 'moved')
    expect(verdictOn(patchOf(FILE, `-${moved}`, `-${kept}`, ' const between = 1', `+${kept}`), patchOf(OTHER, `+${moved}`))).toMatchObject(ALLOWED)
  })

  it('a call the hunk cuts off or the reader cannot split goes to the owner', () => {
    const cut = ['processPrograms.run(', '  bin,', '  [\'a\'']
    expect(verdictOn(swapped([], [])), 'no start').toMatchObject(ALLOWED)
    expect(verdictOn(patchOf(FILE, '-processPrograms.run(', '+processPrograms.run( ', ...cut.slice(1).map(line => ` ${line}`)))).toMatchObject(NEW_START)
    for (const args of ['...pair, []', 'bin, text.split(/,/)', 'bin, read<A, B>(all)', 'bin, [`${one(`x`, 2)}`]', 'bin, [one / two]']) {
      const [before, after] = [`processPrograms.run(${args}, one)`, `processPrograms.run(${args}, two)`]
      expect(verdictOn(swapped([before], [after])), args).toMatchObject(NEW_START)
    }
  })

  it('an argument changed behind a nested template goes to the owner, wherever its braces and brackets stand', () => {
    for (const program of ['`${pick({ a }).join(`, `)}`', '`${f({}, `)`)}`', '`${x[\'}\'](`, `)}`', '`${f(/}/, `, `)}`', '`${a}${f(`, `)}`']) {
      const [before, after] = [`outputOf(${program}, ['a'])`, `outputOf(${program}, ['rm'])`]
      expect(verdictOn(swapped([before], [after])), program).toMatchObject(NEW_START)
      expect(verdictOn(swapped([before], [before])), program).toMatchObject(ALLOWED)
      expect(verdictOn(patchOf(FILE, ` outputOf(${program},`, '-  [\'a\'],', '+  [\'rm\'],', ' )')), program).toMatchObject(NEW_START)
    }
    for (const program of ['`${a}-${b.c(d)}`', '`${ok ? \'a\' : "b"}`'])
      expect(verdictOn(swapped([`outputOf(${program}, ['a'], one)`], [`outputOf(${program}, ['a'], two)`])), program).toMatchObject(ALLOWED)
  })

  it('an argument changed under the unchanged opening line of a call the reader cannot split goes to the owner', () => {
    const edits = [
      [' processPrograms.run(pick<A, B>(all),', '-  [\'a\'],', '+  [\'rm\'],', ' )'],
      [' processPrograms.run(bin, list<A, B>(', '-  \'a\',', '+  \'rm\',', ' ))'],
      [' processPrograms.run(...pair, [', '-  \'a\',', '+  \'rm\',', ' ])'],
      [' processPrograms.run(bin, text.replace(/[,)]/g, one).concat(', '-  \'a\',', '+  \'rm\',', ' ))'],
      [' processPrograms.run(pick<A, B>(all), text.split(/[)]/),', '-  [\'a\'],', '+  [\'rm\'],', ' )'],
      [' const line = `${processPrograms.run(bin, [', '-  \'a\',', '+  \'rm\',', ' ])}`'],
    ]
    for (const lines of edits)
      expect(verdictOn(patchOf(FILE, ...lines)), lines.join('\n')).toMatchObject(NEW_START)
    expect(verdictOn(patchOf(FILE, ' processPrograms.run(pick<A, B>(all), [])', '-const a = 1', '+const a = 2'))).toMatchObject(ALLOWED)
  })

  it('a mention of a start in a comment is no open call, and a moved mention closes itself', () => {
    const mention = '// processPrograms.run(bin, [])'
    expect(verdictOn(patchOf(FILE, ` ${mention}`, '-const a = 1', '+const a = 2'))).toMatchObject(ALLOWED)
    expect(verdictOn(patchOf(FILE, `-${mention}`, ' const between = 1', `+  ${mention}`))).toMatchObject(ALLOWED)
    expect(verdictOn(swapped(['// processPrograms.run('], ['// processPrograms.run(']))).toMatchObject(NEW_START)
  })

  it('an import of child_process beside an edited start goes to the owner', () => {
    const [before, after] = [runLine('bin', '[]'), runLine('bin', '[]', '{ env }')]
    expect(verdictOn(swapped([before], ['import { spawn } from \'node:child_process\'', after]))).toMatchObject(NEW_START)
  })
})
