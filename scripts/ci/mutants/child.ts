import type { TestSpecification } from 'vitest/node'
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

async function opened(tests: readonly string[], skipping: string | null) {
  const { createVitest } = await loadedFromProject<typeof import('vitest/node')>(root, VITEST)
  const vitest = await createVitest('test', { root, watch: false, reporters: [{}], maxWorkers: 1, bail: 1, cache: false, silent: true, ...(skipping === null ? {} : { testNamePattern: skipping }) }, { plugins: [mutant] })
  const wanted = new Set(tests.map(test => path.join(root, test)))
  const specifications = (await vitest.globTestSpecifications([...tests])).filter(specification => wanted.has(specification.moduleId))
  return { vitest, specifications }
}

type Opened = Awaited<ReturnType<typeof opened>>

async function outcomeOf({ vitest, specifications }: { vitest: Opened['vitest'], specifications: TestSpecification[] }, next: Applied | null): Promise<ChildAnswer> {
  for (const stale of [current, next]) {
    if (stale !== null)
      vitest.invalidateFile(stale.target)
  }
  current = next
  loaded = next === null
  const started = performance.now()
  const { testModules, unhandledErrors } = await vitest.runTestSpecifications(specifications, false)
  const ms = Math.round(performance.now() - started)
  const tests = testModules.flatMap(module => [...module.children.allTests()])
  const failed = tests.find(test => test.result().state === 'failed')
  const suiteErrors = testModules.flatMap(module => [...module.children.allSuites()]).flatMap(suite => suite.errors())
  const ran = tests.some(test => test.result().state === 'passed')
  const unloadable = testModules.flatMap(module => module.errors())[0]
  if (failed !== undefined || suiteErrors.length > 0 || (ran && unhandledErrors.length > 0))
    return { outcome: 'killed', why: failed?.fullName ?? 'an error outside a test', ms }
  if (unloadable !== undefined)
    return { outcome: 'broken', why: `it does not load: ${unloadable.message.split('\n')[0]}`, ms }
  if (!ran || !loaded)
    return { outcome: 'untested', why: ran ? 'no test loads its file' : 'no test runs on it', ms }
  return { outcome: 'survived', why: null, ms }
}

let open: Opened | null = null

async function answerTo(order: ChildOrder): Promise<ChildAnswer> {
  if (order.order === 'open') {
    open = await opened(order.tests, order.skipping)
    return outcomeOf(open, null)
  }
  if (order.order === 'mutant')
    return outcomeOf(open!, { target: path.join(root, order.file), code: order.code })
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
