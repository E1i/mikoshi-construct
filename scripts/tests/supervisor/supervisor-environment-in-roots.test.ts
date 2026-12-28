import type { RunningProcess } from '../../supervisor/bg.js'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { debtFiles } from '../../contract/debt-counters.js'
import { FACTORY_RUNTIME } from '../../core/layout/factory-paths.js'
import { formerEntryOf, runningBus, servingBus } from '../../supervisor/bg.js'
import { REDUCER_THREAD } from '../../supervisor/reducer-loop.js'
import { FACTORY_START_WORD, mikoRoute } from '../../window/miko.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const SUPERVISOR_ENVIRONMENT = 'debt:env:scripts/supervisor'
const MIKO = path.join(REPO_ROOT, 'scripts/window/miko.ts')
const STARTING_SCRIPTS = ['bus:agent', 'bus:bg', 'bus:review:bg', 'bus:run', 'factory:start']
const FACTORY_BIN = 'construct-factory'
const LAST_WORD = /\S+$/
const BUILT_FILE = /^dist\/(.+)\.js$/
const ROOT_FILE = /^scripts\/supervisor\/(?:launchd\/)?[\w-]+-root\.ts$/
const MEASURE_TIMEOUT = 180_000

const MANIFEST = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string>, bin: Record<string, string> }

function startedFiles(): Record<string, string> {
  return {
    ...Object.fromEntries(STARTING_SCRIPTS.map(name => [name, LAST_WORD.exec(MANIFEST.scripts[name]!)![0]])),
    [FACTORY_BIN]: MANIFEST.bin[FACTORY_BIN]!.replace(BUILT_FILE, '$1.ts'),
    busRunEntry: FACTORY_RUNTIME.busRunEntry,
    busSupervisor: FACTORY_RUNTIME.busSupervisor,
    reducerThread: REDUCER_THREAD,
    mikoStart: path.relative(REPO_ROOT, mikoRoute([FACTORY_START_WORD], MIKO).script),
  }
}

describe('the supervisor reads its environment only in its roots', () => {
  it('no file of scripts/supervisor outside a root reads process.env', () => {
    expect(debtFiles(REPO_ROOT).get(SUPERVISOR_ENVIRONMENT) ?? []).toEqual([])
  }, MEASURE_TIMEOUT)

  it('every command that starts the supervisor names a root file that exists', () => {
    const wrong = Object.entries(startedFiles()).filter(([, file]) => !ROOT_FILE.test(file) || !existsSync(path.join(REPO_ROOT, file)))
    expect(wrong).toEqual([])
  })
})

describe('a bus started before the entries were renamed is still recognised', () => {
  it('the former entry of a root is the file without the root suffix, and any other file is its own', () => {
    expect(formerEntryOf('scripts/supervisor/run-root.ts')).toBe('scripts/supervisor/run.ts')
    expect(formerEntryOf('scripts/supervisor/run.ts')).toBe('scripts/supervisor/run.ts')
  })

  it.each(['run', 'run-root'])('a process of %s is the running bus, from the source and from the build', (name) => {
    expect(runningBus([{ pid: 1, args: `node --import tsx scripts/supervisor/${name}.ts` }])?.pid).toBe(1)
    expect(runningBus([{ pid: 1, args: `node /p/dist/scripts/supervisor/${name}.js` }])?.pid).toBe(1)
  })
})

describe('the root narrows the process list to its own bus', () => {
  const own: RunningProcess = { pid: 1, args: 'node a', bus: '/x/bus.db' }
  const foreign: RunningProcess = { pid: 2, args: 'node b', bus: '/y/bus.db' }
  const unread: RunningProcess = { pid: 3, args: 'node c' }

  it('keeps the processes of the bus and those whose bus is not read, and drops those of another bus', () => {
    expect(servingBus(() => [own, foreign, unread], '/x/bus.db')()).toEqual([own, unread])
  })

  it('keeps every process when the environment names no bus, and reads the list anew at each call', () => {
    const listed = [own]
    const serving = servingBus(() => listed, undefined)
    listed.push(foreign)
    expect(serving()).toEqual([own, foreign])
  })
})
