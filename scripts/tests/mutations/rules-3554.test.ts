/* eslint-disable test/prefer-lowercase-title -- card #3554 asks each title to be the id of its mutation */
import type { MergeVerdict, PatchedFile } from '../../policy/policy.js'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { BUS_DB_VARIABLE } from '../../core/layout/bus-path.js'
import { pushPolicyOf } from '../../core/rules/push-policy.js'
import { mergePolicy } from '../../policy/policy.js'
import { PORT_START, portStartsOn } from '../../policy/port-starts.js'

const REPO = path.resolve(import.meta.dirname, '../../..')
const SHARD_ROOT = path.join(REPO, 'scripts/cli/shard-root.ts')
const OLD_HOME = 'scripts/nodes/launch/old-home.ts'
const NEW_HOME = 'scripts/nodes/launch/new-home.ts'
const OWNER_MERGES = [
  '| kind | paths | merges under a shard |',
  '|---|---|---|',
  '| workflow | `.github/workflows/**` | no |',
].join('\n')
const NEW_COMMAND = { kind: 'denied', rule: 'unsandboxed_command' }
const SUBSTITUTION_OPENS = '$' + '{'
const INSTALL = '[\'install\']'

let world: string

beforeEach(() => {
  world = mkdtempSync(path.join(tmpdir(), 'rules-3554-'))
})

afterEach(() => rmSync(world, { recursive: true, force: true }))

function shardScript(...argv: string[]): { status: number | null, stdout: string, stderr: string } {
  return spawnSync(process.execPath, ['--import', 'tsx', SHARD_ROOT, ...argv], { cwd: REPO, encoding: 'utf8', env: { ...process.env, [BUS_DB_VARIABLE]: path.join(world, 'bus.db') } })
}

function verdictOn(patched: PatchedFile[]): MergeVerdict {
  return mergePolicy({
    cardId: 3554,
    description: '#3554 card [implement/construct/S/cheap/auto] · depends — · blocks —',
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

function movedToTheNewHome(removed: string, added = removed, context: string[] = []): MergeVerdict {
  const patchOf = (line: string): string => ['@@ -10,9 +20,9 @@', ...context.map(shown => ` ${shown}`), line].join('\n')
  return verdictOn([
    { filename: OLD_HOME, patch: patchOf(`-${removed}`) },
    { filename: NEW_HOME, patch: patchOf(`+${added}`) },
  ])
}

function startOf(program: string, args = INSTALL): string[] {
  const added = `outputOf(${program}, ${args})`.split('\n').map(line => `+${line}`)
  const hunk = ['@@ -1,1 +1,9 @@', ' import { outputOf } from \'../../ports/child-process.js\'', ...added].join('\n')
  return portStartsOn([hunk], '+').map(({ start }) => start)
}

function read(program: string, args = INSTALL): string[] {
  return [[PORT_START, 'outputOf', program, args].join('\u0000')]
}

const UNREAD = [[PORT_START, 'outputOf', 'unread on +'].join('\u0000')]

it('M3e5b7fc958cdcdf16064137c11accfb679cf0c8dcf57ebea28ac6410ee39e003', () => {
  expect(shardScript('--window', '--by', 'Eli')).toMatchObject({ status: 0, stderr: '' })
  expect(shardScript('--stop')).toMatchObject({ status: 0, stdout: expect.stringMatching(/^\[shard\] shard \S+ revoked\n$/) as unknown, stderr: '' })
})

it('M29276d4562230c11b13cf34055e9ac8f949d3e94a371ba12db280642d8077deb', () => {
  mkdirSync(path.join(world, '.construct'))
  writeFileSync(path.join(world, '.construct/attach.json'), JSON.stringify({ push: 'none' }))
  expect(pushPolicyOf(() => `\n${path.join(world, '.git')}\n`, world)).toBe('none')
})

it('M0190f98c6ae8d5003e5fe312b88d7f6d6861a2e5d606533a1dc74730d7da2143', () => {
  expect(movedToTheNewHome('dangerouslyDisableSandbox: true, note: "goes on \\')).toMatchObject(NEW_COMMAND)
})

it('M1da9d8de4bb1adebe837641c8034c08d7fcaf4b04544c48a06b600c427d5f1be', () => {
  expect(movedToTheNewHome('const dangerouslyDisableSandbox =')).toMatchObject(NEW_COMMAND)
})

it('M999b009963bde6e79f803d462ce28f83866e5a4fec322e46d3dc59e44947cf9d', () => {
  expect(movedToTheNewHome('dangerouslyDisableSandbox: true, /* goes on')).toMatchObject(NEW_COMMAND)
})

it('M6eadcea1235d1af861f55bb7bb14998251444cca2e0bd4c0ef5f42925035e305', () => {
  const list = ['excludedCommands: [']
  expect(movedToTheNewHome('\'git\', \'curl\',', '\'git\', \'curl\',', list)).toMatchObject({ kind: 'allowed' })
  expect(movedToTheNewHome('\'git\', \'curl\',', '\'curl\',', list)).toMatchObject(NEW_COMMAND)
})

it('M52b9227fb17f8b3195e3ca5a146ebf7b28bd02243a10ee1fea6e08ef5e78aa67', () => {
  const program = `\`${SUBSTITUTION_OPENS}tool}\``
  expect(startOf(program)).toEqual(read(program))
})

it('Mf282f2b6bfbbd8c6e36ecc8dc090a65377063167139c73d8a54d86a032a741f4', () => {
  const program = `\`bin/${SUBSTITUTION_OPENS}names['tool']}\``
  expect(startOf(program)).toEqual(read(program))
})

it('M37fc4c802bbfcaea77bbfd8fd42f808592c75f19e3a2841e64e3da076f74c427', () => {
  const program = `'${SUBSTITUTION_OPENS}'`
  expect(startOf(program)).toEqual(read(program))
})

it('M183a2475af659b9e8f201d1820f976fcfb39dbdd9dcb7fe1504adfcac527d76e', () => {
  const program = `\`${SUBSTITUTION_OPENS}folder}/${SUBSTITUTION_OPENS}tool}\``
  expect(startOf(program)).toEqual(read(program))
})

it('M44a7a6de3349c0d3d614df84913fe28d868d203d3249614be5aef93f87fd808d', () => {
  expect(startOf(`\`${SUBSTITUTION_OPENS}toolOf({ name })}\``)).toEqual(UNREAD)
})

it('M82870e7e1419e846d526048ae66f6ec1a8916259a28ace0b0137106821f172ab', () => {
  expect(startOf('tools[count / 2]')).toEqual(UNREAD)
})

it('M083b229cf8fa68c58367bb209c389fd45f43cd93a21ee04671dc816e82a27335', () => {
  const program = '`first\n    second`'
  expect(startOf(program)).toEqual(read(program))
})

it('M1c6350ba5ac7a98fc524ba7d36564629a493f2860f534cab33ff9ee5a29f9d6e', () => {
  expect(startOf('\'pnpm\'', '[`install`]')).toEqual(read('\'pnpm\'', '[`install`]'))
})
