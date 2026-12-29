import type { ChildAnswer, ChildOrder, MutantTask } from '../../ci/mutants/run.js'
import type { MutantProcess, MutantReply } from '../../ports/mutant-process.js'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { KILLED_AT_THE_DEADLINE, mutantChild, NO_TEST_LOADS_IT, runMutants } from '../../ci/mutants/run.js'
import { endGroupWithTheParent, startMutantProcess } from '../../ports/mutant-process.js'

const REPOSITORY = path.resolve(import.meta.dirname, '..', '..', '..')
const FILE = 'code/sum.ts'
const TEST = 'tests/sum.test.ts'
const OTHER_TEST = 'tests/other.test.ts'
const RED_TEST = 'tests/red.test.ts'
const SOURCE = 'export const sum = (a: number, b: number): number => a + b\nexport const unread = 1\n'
const LOOPS = 'export const sum = (): number => { for (;;) {} }\n'
const SHORT_DEADLINE_MS = 4000
const SECONDS = 120
const LOADED_MACHINE_MS = 120_000
const ONE_LANE = { lanes: 1, seconds: SECONDS, leastDeadlineMs: SECONDS * 1000 }
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function fixture(): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'mutants-run-')))
  roots.push(root)
  const files: Record<string, string> = {
    'package.json': '{ "type": "module" }',
    'vitest.config.mjs': 'export default { test: { include: ["tests/**/*.test.ts"] } }',
    [FILE]: SOURCE,
    [TEST]: 'import { expect, it } from "vitest"\nimport { sum } from "../code/sum.js"\nit("adds", () => expect(sum(2, 3)).toBe(5))\nit("starts at nothing", () => expect(sum(0, 0)).toBe(0))\n',
    [OTHER_TEST]: 'import { expect, it } from "vitest"\nit("reads nothing", () => expect(1).toBe(1))\n',
    [RED_TEST]: 'import { expect, it } from "vitest"\nit("is red", () => expect(1).toBe(2))\n',
  }
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  symlinkSync(path.join(REPOSITORY, 'node_modules'), path.join(root, 'node_modules'))
  return root
}

function treeOf(root: string): string[] {
  return ['.', 'code', 'tests'].flatMap(folder => readdirSync(path.join(root, folder)).filter(name => name !== 'node_modules').map((name) => {
    const file = path.join(root, folder, name)
    const { mtimeMs } = statSync(file)
    return `${folder}/${name} ${mtimeMs} ${statSync(file).isFile() ? readFileSync(file, 'utf8') : ''}`
  }))
}

function task(code: string, tests: Partial<Pick<MutantTask, 'screen' | 'confirm'>> = {}, rest: Partial<MutantTask> = {}): MutantTask {
  return { file: FILE, code, gap: code, rank: 0, cost: 1, screen: [TEST], confirm: [TEST], ...tests, ...rest }
}

function counted(root: string): { start: () => MutantProcess, started: () => number } {
  let started = 0
  return {
    start: () => {
      started += 1
      return mutantChild(root)
    },
    started: () => started,
  }
}

function gone(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return false
  }
  catch {
    return true
  }
}

type Judge = (order: Extract<ChildOrder, { order: 'mutant' }>, tests: readonly string[]) => MutantReply

const SURVIVED: MutantReply = { kind: 'answer', answer: { outcome: 'survived', why: null, ms: 1 } satisfies ChildAnswer }
const KILLED: MutantReply = { kind: 'answer', answer: { outcome: 'killed', why: 'a test', ms: 1 } satisfies ChildAnswer }
const UNTESTED: MutantReply = { kind: 'answer', answer: { outcome: 'untested', why: 'no test', ms: 1 } satisfies ChildAnswer }
const LATE: MutantReply = { kind: 'late' }

function inMemory(judge: Judge, opening: MutantReply = SURVIVED): { start: () => MutantProcess, log: string[], within: number[] } {
  const log: string[] = []
  const within: number[] = []
  return {
    log,
    within,
    start: () => {
      let tests: readonly string[] = []
      return {
        ask: async (message, withinMs) => {
          const order = message as ChildOrder
          within.push(withinMs)
          if (order.order === 'open') {
            tests = order.tests
            log.push(`open ${tests.join(' ')}`)
            return opening
          }
          if (order.order !== 'mutant')
            return SURVIVED
          log.push(order.code)
          return judge(order, tests)
        },
        stop: async (_, withinMs) => {
          within.push(withinMs)
          log.push('stop')
        },
      }
    },
  }
}

describe('the two steps of a run', () => {
  const both = { screen: [TEST], confirm: [OTHER_TEST, TEST] }

  it('confirms one mutant of every gap before a second one of any, ordinary code and the cheapest files first', async () => {
    const { start, log } = inMemory(() => SURVIVED)
    const tasks = [
      task('regex', both, { rank: 1, gap: 'r' }),
      task('dear', { screen: [TEST], confirm: [RED_TEST, TEST] }, { gap: 'd', cost: 9 }),
      task('a1', both, { gap: 'a' }),
      task('a2', both, { gap: 'a' }),
      task('b1', both, { gap: 'b' }),
    ]

    await runMutants(tasks, { ...ONE_LANE, start })

    expect(log).toEqual([
      `open ${TEST}`,
      'regex',
      'dear',
      'a1',
      'a2',
      'b1',
      'stop',
      `open ${OTHER_TEST} ${TEST}`,
      'a1',
      'b1',
      'a2',
      'stop',
      `open ${RED_TEST} ${TEST}`,
      'dear',
      'stop',
      `open ${OTHER_TEST} ${TEST}`,
      'regex',
      'stop',
    ])
  })

  it('confirms the mutants of one set of test files together, in one process', async () => {
    const { start, log } = inMemory(() => SURVIVED)

    await runMutants([task('one', both), task('other', { screen: [TEST], confirm: [RED_TEST, TEST] }), task('two', both)], { ...ONE_LANE, start })

    expect(log.slice(5)).toEqual([`open ${OTHER_TEST} ${TEST}`, 'one', 'two', 'stop', `open ${RED_TEST} ${TEST}`, 'other', 'stop'])
  })

  it('takes a survivor of the screen as confirmed when its witnesses are all the tests it has, and one with no test as unchecked', async () => {
    const { start, log } = inMemory(() => SURVIVED)

    const results = await runMutants([task('own'), task('none', { screen: [], confirm: [] })], { ...ONE_LANE, start })

    expect(results).toEqual([{ outcome: 'survived', why: null, screened: true }, { outcome: 'unchecked', why: NO_TEST_LOADS_IT, screened: false }])
    expect(log).toEqual([`open ${TEST}`, 'own', 'stop'])
  })

  it('confirms at once a mutant no witness reaches, and one the witnesses never run on', async () => {
    const { start, log } = inMemory((_, tests) => tests.length === 1 && tests[0] === TEST ? UNTESTED : KILLED)

    const results = await runMutants([task('unreached', { screen: [], confirm: [OTHER_TEST] }), task('untested', both)], { ...ONE_LANE, start })

    expect(results.map(({ outcome }) => outcome)).toEqual(['killed', 'killed'])
    expect(log).toEqual([`open ${TEST}`, 'untested', 'stop', `open ${OTHER_TEST}`, 'unreached', 'stop', `open ${OTHER_TEST} ${TEST}`, 'untested', 'stop'])
  })

  it('a process that ends on its own leaves its mutant unchecked with the reason, and a new one takes the next', async () => {
    const { start, log } = inMemory(({ code }) => code === 'dies' ? { kind: 'ended', why: 'out of memory' } : KILLED)

    const results = await runMutants([task('dies'), task('next')], { ...ONE_LANE, start })

    expect(results).toEqual([{ outcome: 'unchecked', why: 'its process ended: out of memory', screened: false }, { outcome: 'killed', why: 'a test', screened: true }])
    expect(log).toEqual([`open ${TEST}`, 'dies', `open ${TEST}`, 'next', 'stop'])
  })

  it('a process that cannot open its tests is opened once for them, and every mutant of theirs says why', async () => {
    const { start, log } = inMemory(() => KILLED, { kind: 'ended', why: 'no vitest' })

    const results = await runMutants([task('one'), task('two')], { ...ONE_LANE, start })

    expect(results.map(({ outcome, why }) => `${outcome} ${why}`)).toEqual(Array.from({ length: 2 }).fill('unchecked the unmutated file is not green: no vitest'))
    expect(log).toEqual([`open ${TEST}`, 'stop'])
  })

  it('runs three lanes when it is told no other number', async () => {
    let started = 0
    const { start } = inMemory(() => KILLED)
    const results = await runMutants(Array.from({ length: 9 }, (_, at) => task(String(at))), {
      seconds: SECONDS,
      start: () => {
        started += 1
        return start()
      },
    })

    expect(started).toBe(3)
    expect(results.every(({ outcome }) => outcome === 'killed')).toBe(true)
  })

  it('starts nothing with no time left', async () => {
    const { start, log } = inMemory(() => KILLED)

    expect(await runMutants([task('late')], { ...ONE_LANE, start, seconds: 0 })).toEqual([{ outcome: 'unchecked', why: null, screened: false }])
    expect(log).toEqual([])
  })
})

describe('the time of a run', () => {
  const HALF_MS = SECONDS * 1000 / 2
  const STARTED_AT = 1_000_000
  let now = STARTED_AT

  beforeEach(() => {
    now = STARTED_AT
    vi.spyOn(Date, 'now').mockImplementation(() => now)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  function opensIn(ms: number): MutantReply {
    return { kind: 'answer', answer: { outcome: 'survived', why: null, ms } satisfies ChildAnswer }
  }

  it.each([
    ['five seconds after a fast clean run', 1, 5000],
    ['three clean runs after a slow one', 4000, 12_000],
    ['the rest of the step after a very slow one', 90_000, HALF_MS],
  ])('the screen has half of the time, a mutant has %s, and a process five seconds to close', async (_, cleanMs, deadlineMs) => {
    const { start, within } = inMemory(() => KILLED, opensIn(cleanMs))

    await runMutants([task('one')], { lanes: 1, seconds: SECONDS, start })

    expect(within).toEqual([HALF_MS, deadlineMs, 5000])
  })

  it.each([
    ['with a millisecond left the next mutant still runs', HALF_MS - 1, [`open ${TEST}`, 'first', 'second', 'stop']],
    ['with nothing left the next mutant waits for the next screen', HALF_MS, [`open ${TEST}`, 'first', 'stop', `open ${TEST}`, 'second', 'stop']],
  ])('%s', async (_, spentMs, expected) => {
    const { start, log } = inMemory(({ code }) => {
      now += code === 'first' ? spentMs : 0
      return KILLED
    })

    const results = await runMutants([task('first'), task('second')], { ...ONE_LANE, start })

    expect(log).toEqual(expected)
    expect(results.map(({ outcome }) => outcome)).toEqual(['killed', 'killed'])
  })

  it.each([
    ['its whole deadline is killed by it', HALF_MS, { outcome: 'killed', why: KILLED_AT_THE_DEADLINE, screened: true }],
    ['less than its deadline is unchecked', HALF_MS + 1, { outcome: 'unchecked', why: null, screened: false }],
  ])('a mutant that hangs after %s', async (_, leastDeadlineMs, expected) => {
    const { start } = inMemory(() => LATE)

    expect(await runMutants([task('hangs')], { ...ONE_LANE, leastDeadlineMs, start })).toEqual([expected])
  })

  it('a clean run cut by the end of the time leaves its mutants unchecked and says no reason', async () => {
    const { start, log } = inMemory(() => KILLED, LATE)

    expect(await runMutants([task('one')], { ...ONE_LANE, start })).toEqual([{ outcome: 'unchecked', why: null, screened: false }])
    expect(log).toEqual([`open ${TEST}`])
  })

  it('closes a process within what is left of the time, not past it', async () => {
    const { start, within } = inMemory(() => {
      now += HALF_MS - 100
      return KILLED
    })
    await runMutants([task('one')], { ...ONE_LANE, start })

    expect(within.at(-1)).toBe(100)
  })

  it('closes a process that could not open its tests within what is left of the time too', async () => {
    const { start, within } = inMemory(() => KILLED, { kind: 'ended', why: 'no vitest' })
    await runMutants([task('one')], { ...ONE_LANE, start, seconds: 4 })

    expect(within).toEqual([2000, 2000])
  })

  it('a survivor of the screen with no time for its confirmation is unchecked, not survived', async () => {
    const { start, log } = inMemory(() => {
      now += SECONDS * 1000
      return SURVIVED
    })

    expect(await runMutants([task('one', { confirm: [OTHER_TEST, TEST] })], { ...ONE_LANE, start })).toEqual([{ outcome: 'unchecked', why: null, screened: true }])
    expect(log).toEqual([`open ${TEST}`, 'one', 'stop'])
  })
})

const ECHO = 'process.on("message", order => process.send({ ...order, pid: process.pid }))\n'

function plainProcess(script: string): MutantProcess {
  const root = fixture()
  const file = path.join(root, 'plain.mjs')
  writeFileSync(file, script)
  return startMutantProcess({ file, loader: [] }, root)
}

async function answerOf(asked: Promise<MutantReply>): Promise<Record<string, unknown>> {
  const reply = await asked
  if (reply.kind !== 'answer')
    throw new Error(`expected an answer, got ${JSON.stringify(reply)}`)
  return reply.answer as Record<string, unknown>
}

describe('the process of the port', { timeout: LOADED_MACHINE_MS }, () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('answers with the environment of the gate, but without what names the Vitest around it', async () => {
    vi.stubEnv('VITEST_OUTER', '1')
    const child = plainProcess('process.on("message", () => process.send(Object.fromEntries(Object.entries(process.env))))\n')
    const env = await answerOf(child.ask({}, LOADED_MACHINE_MS))
    await child.stop({}, LOADED_MACHINE_MS)
    vi.unstubAllEnvs()

    expect(env.PATH).toBe(process.env.PATH)
    expect(Object.keys(env).filter(name => name.startsWith('VITEST'))).toEqual([])
  })

  it('an answer in time leaves no deadline behind, and a stop leaves no process', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const child = plainProcess(ECHO)
    const { said, pid } = await answerOf(child.ask({ said: 'one' }, SHORT_DEADLINE_MS))

    expect(said).toBe('one')
    expect(vi.getTimerCount()).toBe(0)
    await child.stop({}, SHORT_DEADLINE_MS)
    expect(gone(pid as number)).toBe(true)
  })

  it('a stop lets the process take its farewell before it ends the group', async () => {
    const root = fixture()
    const file = path.join(root, 'plain.mjs')
    writeFileSync(file, 'import { writeFileSync } from "node:fs"\nprocess.on("message", ({ note }) => { writeFileSync("note", note); process.send({}) })\n')
    await startMutantProcess({ file, loader: [] }, root).stop({ note: 'closed' }, LOADED_MACHINE_MS)

    expect(readFileSync(path.join(root, 'note'), 'utf8')).toBe('closed')
  })

  it('a process past its deadline is late and killed', async () => {
    const child = plainProcess(`${ECHO}process.on("message", ({ hang }) => { while (hang) {} })\n`)
    const { pid } = await answerOf(child.ask({}, LOADED_MACHINE_MS))
    await answerOf(child.ask({ hang: true }, LOADED_MACHINE_MS))

    expect(await child.ask({}, 50)).toEqual({ kind: 'late' })
    await vi.waitUntil(() => gone(pid as number), { timeout: LOADED_MACHINE_MS / 4, interval: 20 })
  })

  it('a process that ends takes its group with it, and is signalled no more after that', async () => {
    const child = plainProcess([
      'import { spawn } from "node:child_process"',
      'const below = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" })',
      'process.on("message", ({ leave }) => leave ? process.exit(3) : process.send({ below: below.pid }))',
    ].join('\n'))
    const { below } = await answerOf(child.ask({}, LOADED_MACHINE_MS))

    expect(gone(below as number)).toBe(false)
    expect(await child.ask({ leave: true }, LOADED_MACHINE_MS)).toEqual({ kind: 'ended', why: 'it exited with 3' })
    await vi.waitUntil(() => gone(below as number), { timeout: LOADED_MACHINE_MS / 4, interval: 20 })

    const kill = vi.spyOn(process, 'kill')
    expect(await child.ask({}, LOADED_MACHINE_MS)).toEqual({ kind: 'ended', why: 'it exited with 3' })
    await child.stop({}, LOADED_MACHINE_MS)
    expect(kill).not.toHaveBeenCalled()
  })

  it.each([
    ['the line that names its error', 'throw new TypeError("no binding")\n', 'TypeError: no binding'],
    ['two thousand characters of its errors at the most', `process.stderr.write("Error: " + "x".repeat(3000), () => process.exit(1))\n`, `Error: ${'x'.repeat(1993)}`],
    ['its signal', 'process.kill(process.pid, "SIGTERM")\nsetInterval(() => {}, 1000)\n', 'it exited with SIGTERM'],
  ])('a process that falls says %s', async (_, script, why) => {
    expect(await plainProcess(script).ask({}, LOADED_MACHINE_MS)).toEqual({ kind: 'ended', why })
  })

  it('a process that cannot start says why', async () => {
    const reply = await startMutantProcess({ file: 'plain.mjs', loader: [] }, path.join(fixture(), 'nowhere')).ask({}, LOADED_MACHINE_MS)

    expect(reply.kind === 'ended' && reply.why).toContain('ENOENT')
  })

  it.each([
    ['a child ends its group when the gate goes away', true, 0],
    ['a child the gate left before it listened ends its group at once', false, 1],
  ])('%s', (_, connected, atOnce) => {
    const kept = Object.getOwnPropertyDescriptor(process, 'connected')
    Object.defineProperty(process, 'connected', { value: connected, configurable: true, writable: true })
    try {
      const kill = vi.spyOn(process, 'kill').mockReturnValue(true)
      const on = vi.spyOn(process, 'on').mockReturnValue(process)
      endGroupWithTheParent()
      const [event, listener] = on.mock.calls[0] as unknown as [string, () => void]

      expect(event).toBe('disconnect')
      expect(kill).toHaveBeenCalledTimes(atOnce)
      listener()
      expect(kill.mock.calls).toEqual(Array.from({ length: atOnce + 1 }).fill([-process.pid, 'SIGKILL']))
    }
    finally {
      if (kept === undefined)
        Reflect.deleteProperty(process, 'connected')
      else
        Object.defineProperty(process, 'connected', kept)
    }
  })
})

describe('the runner of mutants', { timeout: LOADED_MACHINE_MS }, () => {
  it('one process runs many mutants and leaves the tree unwritten', async () => {
    const root = fixture()
    const before = treeOf(root)
    const { start, started } = counted(root)

    const results = await runMutants([
      task(SOURCE.replace('a + b', 'a - b')),
      task(SOURCE.replace('unread = 1', 'unread = 2')),
      task(SOURCE.replace('a + b', 'a +')),
      task(SOURCE.replace('a + b', 'a * b')),
      task(`${SOURCE}Promise.reject(new Error("late"))\n`),
    ], { ...ONE_LANE, start })

    expect(results.map(({ outcome }) => outcome)).toEqual(['killed', 'survived', 'unchecked', 'killed', 'killed'])
    expect(results[0]!.why).toBe('adds')
    expect(results[2]!.why).toContain('it does not load: ')
    expect(started()).toBe(1)
    expect(treeOf(root)).toEqual(before)
  })

  it('a mutant runs no test after the first that fails', async () => {
    const root = fixture()
    const ran = path.join(root, 'ran')
    writeFileSync(path.join(root, TEST), `import { appendFileSync } from "node:fs"\nimport { expect, it } from "vitest"\nimport { sum } from "../code/sum.js"\nit("adds", () => expect(sum(2, 3)).toBe(5))\nit("comes after", () => appendFileSync(${JSON.stringify(ran)}, String(sum(1, 1))))\n`)

    const results = await runMutants([task(SOURCE.replace('a + b', 'a * b'))], { ...ONE_LANE, start: () => mutantChild(root) })

    expect(results[0]).toMatchObject({ outcome: 'killed', why: 'adds' })
    expect(readFileSync(ran, 'utf8')).toBe('2')
  })

  it('a mutant that only fails the hook of a suite is killed', async () => {
    const root = fixture()
    writeFileSync(path.join(root, TEST), 'import { beforeAll, describe, expect, it } from "vitest"\nimport { sum } from "../code/sum.js"\nit("reads nothing", () => expect(1).toBe(1))\ndescribe("a suite", () => {\n  beforeAll(() => {\n    if (sum(2, 3) !== 5)\n      throw new Error("no sum")\n  })\n  it("stands on its hook", () => expect(1).toBe(1))\n})\n')

    expect(await runMutants([task(SOURCE.replace('a + b', 'a * b'))], { ...ONE_LANE, start: () => mutantChild(root) })).toEqual([{ outcome: 'killed', why: 'an error outside a test', screened: true }])
  })

  it('an error outside the tests of one mutant is not held against the next', async () => {
    const root = fixture()

    const results = await runMutants([task(`${SOURCE}Promise.reject(new Error("late"))\n`), task(SOURCE.replace('unread = 1', 'unread = 2'))], { ...ONE_LANE, start: () => mutantChild(root) })

    expect(results.map(({ outcome }) => outcome)).toEqual(['killed', 'survived'])
  })

  it('a mutant that loops forever is killed at its deadline and the next one still runs', async () => {
    const { start, started } = counted(fixture())

    const results = await runMutants([task(LOOPS), task(SOURCE.replace('unread = 1', 'unread = 2'))], { ...ONE_LANE, leastDeadlineMs: SHORT_DEADLINE_MS, start })

    expect(results).toEqual([
      { outcome: 'killed', why: KILLED_AT_THE_DEADLINE, screened: true },
      { outcome: 'survived', why: null, screened: true },
    ])
    expect(started()).toBe(2)
  })

  it('a mutant whose tests are red without it, never load it or are all left out is unchecked with the reason', async () => {
    const root = fixture()
    const change = SOURCE.replace('a + b', 'a - b')
    const run = (tests: string[], skipping: string | null = null) => runMutants([task(change, { screen: [], confirm: tests })], { ...ONE_LANE, start: () => mutantChild(root), skipping })

    const [red, unloaded, leftOut, killedByTheOther] = await Promise.all([run([RED_TEST]), run([OTHER_TEST]), run([TEST], '^(?!(?:adds|starts at nothing)$)'), run([TEST], '^(?!(?:starts at nothing)$)')])

    expect(red).toEqual([{ outcome: 'unchecked', why: 'the unmutated file is not green: is red', screened: false }])
    expect(unloaded).toEqual([{ outcome: 'unchecked', why: NO_TEST_LOADS_IT, screened: false }])
    expect(leftOut).toEqual([{ outcome: 'unchecked', why: 'the unmutated file is not green: no test runs on it', screened: false }])
    expect(killedByTheOther).toEqual([{ outcome: 'killed', why: 'adds', screened: false }])
  })

  it('a gate stopped in the middle of a mutant leaves no process of it alive', async () => {
    const root = fixture()
    const pids = path.join(root, 'pids')
    const looping = `import { writeFileSync } from "node:fs"\nimport process from "node:process"\nwriteFileSync(${JSON.stringify(pids)}, [process.pid, process.ppid].join(" "))\n${LOOPS}`
    writeFileSync(path.join(root, 'gate.mjs'), [
      `import { mutantChild, runMutants } from ${JSON.stringify(pathToFileURL(path.join(REPOSITORY, 'scripts/ci/mutants/run.ts')).href)}`,
      `await runMutants([${JSON.stringify(task(looping))}], { lanes: 1, seconds: ${SECONDS}, leastDeadlineMs: ${SECONDS * 1000}, start: () => mutantChild(${JSON.stringify(root)}) })`,
    ].join('\n'))
    const gate = spawn(process.execPath, ['--import', 'tsx', 'gate.mjs'], { cwd: root, stdio: 'ignore' })
    await vi.waitUntil(() => existsSync(pids) && readFileSync(pids, 'utf8').includes(' '), { timeout: LOADED_MACHINE_MS / 2, interval: 50 })
    const alive = readFileSync(pids, 'utf8').split(' ').map(Number)

    expect(alive.map(gone)).toEqual([false, false])
    gate.kill('SIGKILL')

    await vi.waitUntil(() => alive.every(gone), { timeout: LOADED_MACHINE_MS / 4, interval: 50 })
  })
})
