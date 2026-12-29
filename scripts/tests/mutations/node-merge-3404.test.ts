/* eslint-disable test/prefer-lowercase-title -- card #3404 asks each title to be the id of its mutation */
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { beforeAll, expect, it } from 'vitest'
import { STAMP_ENV } from '../../supervisor/stamp.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const MERGE_ROOT = path.join(REPO_ROOT, 'scripts/nodes/merge/merge-root.ts')
const PROGRAM_LIMIT_MS = 60_000
const SETUP_LIMIT_MS = 150_000
const STAMPED_SWITCHED_OFF = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z .*switched off/

function outputOf(args: readonly string[], env: NodeJS.ProcessEnv = {}): string {
  const { stdout, stderr, status } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', ...args], { cwd: REPO_ROOT, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS, env: { ...process.env, ...env } })
  if (status !== 0)
    throw new Error(`the merge root did not run: ${stderr}`)
  return stdout
}

let saidByTheProgram = ''

beforeAll(() => {
  saidByTheProgram = outputOf([MERGE_ROOT], { [STAMP_ENV]: '1' })
}, SETUP_LIMIT_MS)

it('M38c101f48d764fe7a50a39278db1664912b23ac629bcd9cf480ad6656460c344', () => {
  expect(saidByTheProgram).toMatch(STAMPED_SWITCHED_OFF)
})
