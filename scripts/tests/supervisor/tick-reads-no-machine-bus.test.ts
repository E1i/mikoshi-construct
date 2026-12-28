import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { machineBusPath, snapshotPathOf } from '../../core/layout/bus-path.js'
import { RUN_ROOT_VARIABLE } from '../../scratch/run-root.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const VITEST = path.join(REPO_ROOT, 'node_modules/vitest/vitest.mjs')
const TIMING_TEST = 'scripts/tests/supervisor/tick-step-timing.test.ts'
const SNAPSHOT_TEST = 'deriveQueues on a copy of the bus snapshot finishes under 2 s with the same queues as before'
const CHILD_KILLED_AFTER_MS = 180_000
const TEST_LIMIT_MS = CHILD_KILLED_AFTER_MS + 30_000
const NEEDED_VARIABLES = ['PATH', 'TMPDIR', RUN_ROOT_VARIABLE]

interface Report {
  testResults: { assertionResults: { title: string, status: string }[] }[]
}

let home: string

beforeEach(() => {
  home = mkdtempSync(path.join(os.tmpdir(), 'no-machine-bus-'))
  const snapshot = snapshotPathOf(machineBusPath(home))
  mkdirSync(path.dirname(snapshot), { recursive: true })
  writeFileSync(snapshot, 'no database\n')
})

afterEach(() => {
  rmSync(home, { recursive: true, force: true })
})

function environmentOfTheChild(): NodeJS.ProcessEnv {
  const needed = NEEDED_VARIABLES.flatMap(name => process.env[name] === undefined ? [] : [[name, process.env[name]]])
  return { ...Object.fromEntries(needed), HOME: home }
}

describe('the gate times no live bus', () => {
  it('the timing test of the tick never opens the bus snapshot of the machine', () => {
    const file = path.join(home, 'report.json')
    const child = spawnSync(process.execPath, [VITEST, 'run', TIMING_TEST, '--reporter=default', '--reporter=json', `--outputFile.json=${file}`], { cwd: REPO_ROOT, env: environmentOfTheChild(), encoding: 'utf8', timeout: CHILD_KILLED_AFTER_MS })
    expect(child.status, `${child.stdout}${child.stderr}`).toBe(0)
    const outcomes = (JSON.parse(readFileSync(file, 'utf8')) as Report).testResults.flatMap(each => each.assertionResults)
    expect(outcomes.filter(each => each.status !== 'passed').map(each => each.title)).toEqual([SNAPSHOT_TEST])
    expect(outcomes.length).toBeGreaterThan(1)
  }, TEST_LIMIT_MS)
})
