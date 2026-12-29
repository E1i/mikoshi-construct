/* eslint-disable test/prefer-lowercase-title -- card #3570 asks each title to be the id of its mutation */
import type { MergeVerdict, PatchedFile } from '../../policy/policy.js'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { BUS_DB_VARIABLE } from '../../core/layout/bus-path.js'
import { mergePolicy } from '../../policy/policy.js'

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

let world: string

beforeEach(() => {
  world = mkdtempSync(path.join(tmpdir(), 'rules-3570-'))
})

afterEach(() => rmSync(world, { recursive: true, force: true }))

function shardScript(...argv: string[]): { status: number | null, stdout: string, stderr: string } {
  return spawnSync(process.execPath, ['--import', 'tsx', SHARD_ROOT, ...argv], { cwd: REPO, encoding: 'utf8', env: { ...process.env, [BUS_DB_VARIABLE]: path.join(world, 'bus.db') } })
}

function verdictOn(patched: PatchedFile[]): MergeVerdict {
  return mergePolicy({
    cardId: 3570,
    description: '#3570 card [implement/construct/S/cheap/auto] · depends — · blocks —',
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

it('M3e5b7fc958cdcdf16064137c11accfb679cf0c8dcf57ebea28ac6410ee39e003', () => {
  expect(shardScript('--window', '--by', 'Eli')).toMatchObject({ status: 0, stderr: '' })
  expect(shardScript('--stop')).toMatchObject({ status: 0, stdout: expect.stringMatching(/^\[shard\] shard \S+ revoked\n$/) as unknown, stderr: '' })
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
