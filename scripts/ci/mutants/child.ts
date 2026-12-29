import type { ChildAnswer, ChildOrder } from './run.js'
import path from 'node:path'
import process from 'node:process'
import { messageOf } from '../../core/layout/errors.js'
import { endGroupWithTheParent } from '../../ports/mutant-process.js'
import { loadedFromProject, VITEST } from './import-graph.js'

interface Applied { target: string, code: string }

endGroupWithTheParent()

const root = process.cwd()
let current: Applied | null = null
let loaded = false
let changedOnDisk: string | null = null

const mutant = {
  name: 'mutant',
  enforce: 'pre' as const,
  transform(_code: string, id: string) {
    if (current === null || id.split('?')[0] !== current.target)
      return null
    loaded = true
    return { code: current.code, map: null }
  },
}

async function opened({ tests, skipping, toTheEnd = false }: Extract<ChildOrder, { order: 'open' }>) {
  const { createVitest } = await loadedFromProject<typeof import('vitest/node')>(root, VITEST)
  const vitest = await createVitest('test', { root, watch: false, reporters: [{}], maxWorkers: 1, bail: toTheEnd ? 0 : 1, cache: false, silent: true, ...(skipping === null ? {} : { testNamePattern: skipping }) }, { plugins: [mutant] })
  const wanted = new Set(tests.map(test => path.join(root, test)))
  const specifications = (await vitest.globTestSpecifications([...tests])).filter(specification => wanted.has(specification.moduleId))
  return { vitest, specifications }
}

type Opened = Awaited<ReturnType<typeof opened>>

async function runOf({ vitest, specifications }: Opened, stale: readonly (string | null)[]) {
  for (const file of stale) {
    if (file !== null)
      vitest.invalidateFile(file)
  }
  const started = performance.now()
  const { testModules, unhandledErrors } = await vitest.runTestSpecifications(specifications, false)
  return {
    ms: Math.round(performance.now() - started),
    tests: testModules.flatMap(module => [...module.children.allTests()]),
    suiteErrors: testModules.flatMap(module => [...module.children.allSuites()]).flatMap(suite => suite.errors()),
    unloadable: testModules.flatMap(module => module.errors())[0],
    unhandledErrors,
  }
}

async function outcomeOf(open: Opened, next: Applied | null): Promise<ChildAnswer> {
  const stale = [current?.target ?? null, next?.target ?? null]
  current = next
  loaded = next === null
  const { ms, tests, suiteErrors, unloadable, unhandledErrors } = await runOf(open, stale)
  const failed = tests.find(test => test.result().state === 'failed')
  const ran = tests.some(test => test.result().state === 'passed')
  if (failed !== undefined || suiteErrors.length > 0 || (ran && unhandledErrors.length > 0))
    return { outcome: 'killed', why: failed?.fullName ?? 'an error outside a test', ms }
  if (unloadable !== undefined)
    return { outcome: 'broken', why: `it does not load: ${unloadable.message.split('\n')[0]}`, ms }
  if (!ran || !loaded)
    return { outcome: 'untested', why: ran ? 'no test loads its file' : 'no test runs on it', ms }
  return { outcome: 'survived', why: null, ms }
}

function firstLineOf(error: unknown): string {
  return String((error as { message?: unknown } | null)?.message ?? error).split('\n')[0]!
}

async function outcomeOnDisk(open: Opened, target: string, title: string): Promise<ChildAnswer> {
  const stale = [changedOnDisk, target]
  changedOnDisk = target
  const { ms, tests, suiteErrors, unloadable, unhandledErrors } = await runOf(open, stale)
  const states = tests.filter(({ name }) => name === title).map(test => test.result().state)
  if (states.includes('failed'))
    return { outcome: 'killed', why: title, ms }
  const redElsewhere = tests.find(test => test.result().state === 'failed')?.fullName ?? [...suiteErrors, ...(unloadable === undefined ? [] : [unloadable]), ...unhandledErrors].map(firstLineOf)[0]
  if (redElsewhere !== undefined)
    return { outcome: 'broken', why: `the test of its id is not red, only this is: ${redElsewhere}`, ms }
  return states.includes('passed') ? { outcome: 'survived', why: null, ms } : { outcome: 'untested', why: 'the test of its id did not run', ms }
}

let open: Opened | null = null

async function answerTo(order: ChildOrder): Promise<ChildAnswer> {
  if (order.order === 'open') {
    open = await opened(order)
    return outcomeOf(open, null)
  }
  if (order.order === 'mutant')
    return outcomeOf(open!, { target: path.join(root, order.file), code: order.code })
  if (order.order === 'on-disk')
    return outcomeOnDisk(open!, path.join(root, order.file), order.title)
  await open?.vitest.close()
  return { outcome: 'closed', why: null, ms: 0 }
}

process.on('message', (order: ChildOrder) => {
  void (async () => {
    try {
      process.send!(await answerTo(order))
    }
    catch (error) {
      process.send!({ outcome: 'broken', why: messageOf(error).split('\n')[0]!, ms: 0 } satisfies ChildAnswer)
    }
  })()
})
