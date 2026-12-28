import type { MergeVerdict, PatchedFile } from '../../policy/policy.js'
import { describe, expect, it } from 'vitest'
import { mergePolicy } from '../../policy/policy.js'

const OWNER_MERGES = [
  '| kind | paths | merges under a shard |',
  '|---|---|---|',
  '| workflow | `.github/workflows/**` | no |',
].join('\n')

const FROM = 'scripts/nodes/launch/old-home.ts'
const TO = 'scripts/nodes/launch/new-home.ts'
const THIRD = 'scripts/nodes/launch/third-home.ts'
const IMPORT = 'import { execFileSync } from \'node:child_process\''
const BARE_IMPORT = 'import \'node:child_process\''
const CALL = 'execFileSync(\'pnpm\', [\'install\'])'
const NEW_COMMAND = { kind: 'denied', rule: 'unsandboxed_command' }

function hunk(...lines: string[]): string {
  return ['@@ -1,9 +1,9 @@', ' const unrelated = 1', ...lines].join('\n')
}

function removed(filename: string, ...lines: string[]): PatchedFile {
  return { filename, patch: hunk(...lines.map(line => `-${line}`)) }
}

function added(filename: string, ...lines: string[]): PatchedFile {
  return { filename, patch: hunk(...lines.map(line => `+${line}`)) }
}

function verdictOn(...patched: PatchedFile[]): MergeVerdict {
  return mergePolicy({
    cardId: 3023,
    description: '#3023 card [implement/construct/S/cheap/auto] · depends — · blocks —',
    headRef: 'feat/card',
    title: 'feat: card',
    files: patched.map(file => file.filename),
    patched,
    ownerMergesText: OWNER_MERGES,
    shardActive: false,
    shardUnder: null,
    windowShard: null,
    decisions: [],
  })
}

describe('a moved line is not a new command', () => {
  it('a command line moved unchanged from one file to another is not a new command', () => {
    const moves = [
      [IMPORT, CALL],
      [IMPORT, 'execFileSync(\'echo\', [\'(\', \'it // is\'])'],
      [BARE_IMPORT],
      ['allowUnsandboxedCommands: true'],
      ['excludedCommands: [\'pnpm install *\', \'gh *\'],'],
    ]
    for (const lines of moves) {
      expect(verdictOn(removed(FROM, ...lines), added(TO, ...lines)), lines.join('\n')).toMatchObject({ kind: 'allowed' })
      expect(verdictOn(added(TO, ...lines), removed(FROM, ...lines)), lines.join('\n')).toMatchObject({ kind: 'allowed' })
    }
  })

  it('a copied, changed or twice added command line is still a new command', () => {
    const copied = [{ filename: FROM, patch: hunk(` ${IMPORT}`, ` ${CALL}`, '+const other = 2') }, added(TO, IMPORT, CALL)]
    const changedCall = [removed(FROM, IMPORT, CALL), added(TO, IMPORT, 'execFileSync(\'pnpm\', [\'publish\'])')]
    const changedImport = [removed(FROM, IMPORT), added(TO, 'import { execFileSync as run } from \'node:child_process\'')]
    const changedArray = [removed(FROM, 'excludedCommands: [', '\'gh *\', \'pnpm *\',', ']'), added(TO, 'excludedCommands: [', '\'gh *\',', ']')]
    const secondCopy = [removed(FROM, IMPORT, CALL), added(TO, IMPORT, CALL), added(THIRD, IMPORT, CALL)]
    const secondCall = [removed(FROM, IMPORT, CALL), added(TO, IMPORT, CALL, CALL)]
    for (const patched of [copied, changedCall, changedImport, changedArray, secondCopy, secondCall])
      expect(verdictOn(...patched), JSON.stringify(patched)).toMatchObject(NEW_COMMAND)
    expect(verdictOn(...secondCopy)).toMatchObject({ detail: expect.stringContaining(`the diff of ${THIRD} adds`) as unknown })
  })

  it('a call that does not close on its own line never covers another file, whatever its next lines hold', () => {
    const openings = ['execFileSync(', '), execFileSync(', 'execFileSync( // )', 'execFileSync(`a)', 'const out = [execFileSync(\'ls\'),']
    for (const opening of openings) {
      const patched = [removed(FROM, IMPORT, opening, '\'ls\',', ')'), added(TO, IMPORT, opening, '\'curl\', [\'https://example.com\'],', ')')]
      expect(verdictOn(...patched), opening).toMatchObject({ ...NEW_COMMAND, detail: expect.stringContaining(`the diff of ${TO} adds a spawn call`) as unknown })
    }
    expect(verdictOn(removed(FROM, 'dangerouslyDisableSandbox:', 'false'), added(TO, 'dangerouslyDisableSandbox:', 'true'))).toMatchObject(NEW_COMMAND)
  })

  it('a file that rewrites its own import and keeps the symbol adds no command', () => {
    const rewritten = 'import { execFileSync, type ExecFileSyncOptions } from \'node:child_process\''
    expect(verdictOn({ filename: FROM, patch: hunk(`-${IMPORT}`, `+${rewritten}`) })).toMatchObject({ kind: 'allowed' })
  })

  it('a bare import of child_process that no removed line holds is a new command', () => {
    expect(verdictOn(added(TO, BARE_IMPORT))).toMatchObject({ ...NEW_COMMAND, detail: expect.stringContaining('an import of child_process') as unknown })
  })

  it('a line its own file adds back is spent and does not cover another file', () => {
    const reordered: PatchedFile = { filename: FROM, patch: hunk(`-${IMPORT}`, `-${CALL}`, `+${IMPORT}`, `+${CALL}`) }
    const importStays: PatchedFile = { filename: TO, patch: hunk(` ${IMPORT}`, `+${CALL}`) }
    expect(verdictOn(reordered)).toMatchObject({ kind: 'allowed' })
    expect(verdictOn(reordered, added(TO, IMPORT, CALL))).toMatchObject({ ...NEW_COMMAND, detail: expect.stringContaining(`the diff of ${TO} adds an import of child_process (execFileSync) that no line removed in the same diff holds`) as unknown })
    expect(verdictOn(reordered, importStays)).toMatchObject({ ...NEW_COMMAND, detail: expect.stringContaining('a spawn call') as unknown })
  })

  it('a line removed from a test or from prose does not cover a command added to code', () => {
    for (const filename of ['scripts/tests/bus/old.test.ts', 'docs/cli.md'])
      expect(verdictOn(removed(filename, IMPORT, CALL), added(TO, IMPORT, CALL)), filename).toMatchObject(NEW_COMMAND)
  })
})
