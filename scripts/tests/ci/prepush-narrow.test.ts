import type { GateRun } from '../../ci/gate-runs.js'
import type { Graph } from '../../ci/layers.js'
import type { PrepushParts, Suite } from '../../ci/prepush.js'
import type { VitestRun } from '../../ci/test-command.js'
import type { LayerMap } from '../../core/quality/layer-map.js'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { witnessTestsOf } from '../../ci/card-runs.js'
import { GATE_RUN_SPOOL, gateRunEvent, spoolGateRun, workingTreeHash } from '../../ci/gate-runs.js'
import { LAYERS_WHY, MODULE_FILES, selectRun, sessionRun } from '../../ci/layers.js'
import { CI_DIFF, gateRecorder, gateSelection, greenGateOfCard, prepush, recordedGreenOfTree, recordGateRun, ROUND_FLAG, sessionRecord, testStep } from '../../ci/prepush.js'
import { runSummary } from '../../ci/select.js'
import { GATE_RUN } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { checkCatalogsOf } from '../../core/repositories/check-catalog-repository.js'
import { busContractOnFakeStore, busOnFakeStore } from '../bus/bus-fake.js'
import { contract } from '../bus/merge-detection.js'

const { openBus } = busOnFakeStore(DatabaseSync, Rejection)
const CATALOGS = checkCatalogsOf(busContractOnFakeStore(DatabaseSync, Rejection, contract))

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const ERRORS = 'scripts/core/layout/errors.ts'
const ERRORS_TEST = 'scripts/tests/core/errors.test.ts'
const ERRORS_TAKEN_TEST = 'scripts/tests/core/errors-taken.test.ts'
const QUEUE = 'scripts/core/queue.ts'
const QUEUE_TEST = 'scripts/tests/core/queue.test.ts'
const NODE = 'scripts/core/node.ts'
const NODE_TEST = 'scripts/tests/core/node.test.ts'
const WITNESS = 'scripts/tests/ci/prepush-narrow.test.ts'
const PRINT = 'scripts/notes/print.ts'
const PRINT_TEST = 'scripts/tests/notes/print.test.ts'
const HEAD = 'a'.repeat(40)
const READ_ONLY = 0o444
const WRITABLE = 0o644

const MAP: LayerMap = { files: {}, folders: { 'scripts/core/': 'core', 'scripts/notes/': 'notes' } }

const GRAPH: Graph = new Map<string, string[]>([
  [ERRORS, []],
  [ERRORS_TEST, [ERRORS]],
  [ERRORS_TAKEN_TEST, [ERRORS, QUEUE]],
  [QUEUE, [ERRORS]],
  [QUEUE_TEST, [QUEUE]],
  [NODE, [QUEUE]],
  [NODE_TEST, [NODE]],
  [WITNESS, []],
  [PRINT, []],
  [PRINT_TEST, [PRINT]],
])

const CARD_TEXT = [
  'Owner. The session gate runs the tests CI selects.',
  `witnesses: ${JSON.stringify([
    { id: 'W1', run: `pnpm exec vitest run ${WITNESS}`, test: 'narrow', head: 'pass', base: 'fail', proves: 'items 1 and 4' },
    { id: 'W2', run: `pnpm exec vitest run ${WITNESS}`, test: 'recorded', head: 'pass', base: 'fail', proves: 'item 3' },
  ])}`,
].join('\n')

const RUN: GateRun = { source: 'prepush', mode: 'layered', reason: LAYERS_WHY, seconds: 4, round: HEAD, card: null, moduleFiles: false, tests: 3 }

const roots: string[] = []

function freshRoot(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'prepush-narrow-'))
  roots.push(root)
  return root
}

function busFilesMode(root: string, mode: number): void {
  for (const file of readdirSync(root).filter(name => name.startsWith('bus.db')))
    chmodSync(path.join(root, file), mode)
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    busFilesMode(root, WRITABLE)
    rmSync(root, { recursive: true, force: true })
  }
})

function passing(files: readonly string[]): VitestRun {
  return { status: 0, error: null, report: { testResults: files.map(file => ({ name: path.join(REPO_ROOT, file), status: 'passed', assertionResults: [{ ancestorTitles: [], title: 'passes', status: 'passed', failureMessages: [] }] })) } }
}

function suiteOf(lines: string[], record?: Suite['record']): Suite {
  return { vitest: vi.fn((args: readonly string[]) => passing(args.filter(arg => !arg.startsWith('-')))), liveness: () => [], queue: vi.fn(async (step: () => Promise<number>) => step()), log: line => lines.push(line), ...(record === undefined ? {} : { record }) }
}

function gateRunsOn(busPath: string): { payload: Record<string, unknown> }[] {
  const db = openBus(busPath)
  try {
    return (db.prepare('SELECT payload FROM events WHERE type = ? ORDER BY id').all(GATE_RUN) as { payload: string }[]).map(row => ({ payload: JSON.parse(row.payload) as Record<string, unknown> }))
  }
  finally {
    db.close()
  }
}

const SELECTED = [ERRORS_TEST, ERRORS_TAKEN_TEST, NODE_TEST, QUEUE_TEST, WITNESS].sort()
const NO_LISTS = { failing: [], slow: [] }

function cardOf(witnesses: readonly string[]): { reading: { layers: string[], paths: string[], tests: string[] }, witnesses: string[] } {
  return { reading: { layers: [], paths: [], tests: [] }, witnesses: [...witnesses] }
}

describe('the session prepush runs the CI selection and records every run', () => {
  it('a change to scripts/core/layout/errors.ts selects the tests CI selects plus the witnesses and not the whole suite', async () => {
    const witnesses = witnessTestsOf(CARD_TEXT)
    expect(witnesses).toEqual([WITNESS])

    const ci = selectRun([ERRORS], GRAPH, () => '', MAP)
    expect(ci).toMatchObject({ kind: 'layers', tests: [ERRORS_TEST, ERRORS_TAKEN_TEST, NODE_TEST, QUEUE_TEST].sort() })

    const selection = gateSelection([ERRORS], GRAPH, cardOf(witnesses), () => '', MAP, NO_LISTS)
    expect(selection.run.tests).toEqual(SELECTED)
    expect(selection.why).toBe(LAYERS_WHY)
    expect(selection.run.tests).not.toContain(PRINT_TEST)

    const lines: string[] = []
    const suite = suiteOf(lines)
    expect(await testStep(selection, suite)).toBe(0)
    const args = vi.mocked(suite.vitest).mock.calls[0]![0]
    expect(args.filter(arg => !arg.startsWith('-') && arg.endsWith('.ts'))).toEqual(selection.run.tests)
    expect(lines).toContain(runSummary(selection.run))
    expect(vi.mocked(suite.queue)).not.toHaveBeenCalled()

    const changedTest = gateSelection([PRINT_TEST, 'scripts/tests/gone.test.ts'], GRAPH, cardOf(['scripts/tests/gone-witness.test.ts']), () => '', MAP, NO_LISTS)
    expect(changedTest.run.tests).toEqual([PRINT_TEST])
  })

  it('a gate.run event is written per prepush run', async () => {
    const root = freshRoot()
    const busPath = path.join(root, 'bus.db')
    const spool = path.join(root, GATE_RUN_SPOOL)
    openBus(busPath).close()
    const lines: string[] = []
    let at = 0
    const record = gateRecorder(null, HEAD, null, run => lines.push(recordGateRun(run, new Date(Date.UTC(2026, 10, 17, 0, 0, at++)).toISOString(), CATALOGS, busPath, spool)))
    const selection = gateSelection([ERRORS], GRAPH, cardOf([WITNESS]), () => '', MAP, NO_LISTS)

    busFilesMode(root, READ_ONLY)
    expect(await testStep(selection, suiteOf([], record))).toBe(0)
    expect(await testStep(selection, suiteOf([], record))).toBe(0)
    expect(lines).toHaveLength(2)
    expect(lines.every(line => line.startsWith(`prepush: ${GATE_RUN} kept in ${GATE_RUN_SPOOL}`))).toBe(true)
    expect(readFileSync(spool, 'utf8').trim().split('\n')).toHaveLength(2)

    busFilesMode(root, WRITABLE)
    expect(gateRunsOn(busPath)).toEqual([])
    expect(await testStep(selection, suiteOf([], record))).toBe(0)
    expect(lines).toHaveLength(3)
    expect(lines[2]).toMatch(new RegExp(`recorded on the bus .*; 2 earlier runs kept in ${GATE_RUN_SPOOL.replaceAll('.', '\\.')} recorded with it$`))
    expect(existsSync(spool)).toBe(false)

    const events = gateRunsOn(busPath)
    expect(events).toHaveLength(3)
    expect(events.map(event => [event.payload.source, event.payload.mode, event.payload.reason, event.payload.tests])).toEqual(Array.from({ length: 3 }, () => ['prepush', 'layered', LAYERS_WHY, selection.run.tests.length]))

    expect(await testStep(selection, suiteOf([], record))).toBe(0)
    expect(gateRunsOn(busPath)).toHaveLength(4)
  })

  it('the session gate selects the closure CI selects, not only the direct importers', () => {
    const selection = gateSelection([ERRORS], GRAPH, cardOf([WITNESS]), () => '', MAP)
    expect(selection.why).toBe(LAYERS_WHY)
    expect(selection.run.tests).toEqual(expect.arrayContaining([QUEUE_TEST, NODE_TEST]))
    expect(selection.run.tests).toEqual(SELECTED)
    expect(gateSelection([ERRORS], GRAPH, null, () => '', MAP).run.tests).toEqual(SELECTED.filter(test => test !== WITNESS))
  })

  it('the session recorder keeps a run the bus refuses in the spool of its repository', () => {
    const root = freshRoot()
    const busPath = path.join(root, 'bus.db')
    openBus(busPath).close()
    busFilesMode(root, READ_ONLY)
    const lines: string[] = []
    sessionRecord(line => lines.push(line), root, CATALOGS, busPath)(RUN)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(new RegExp(`^prepush: ${GATE_RUN} kept in ${GATE_RUN_SPOOL.replaceAll('.', '\\.')}`))
    expect(readFileSync(path.join(root, GATE_RUN_SPOOL), 'utf8').trim().split('\n')).toHaveLength(1)
  })

  it('a green line in the tree\'s spool does not skip the gate where the bus is readable; a green run on the bus does', () => {
    const root = freshRoot()
    const busPath = path.join(root, 'bus.db')
    openBus(busPath).close()
    const tree = 'd'.repeat(40)
    const green: GateRun = { ...RUN, card: 2564, tree, verdict: 'green' }
    const card = { kind: 'card' as const, card: 2564, touches: [], ...cardOf([]) }
    spoolGateRun(path.join(root, GATE_RUN_SPOOL), gateRunEvent(green, '2026-11-17T00:00:00.000Z'))
    const recordedGreen = recordedGreenOfTree(CATALOGS, busPath)

    expect(recordedGreen(tree, card)).toBe(false)
    recordGateRun(green, '2026-11-17T00:00:01.000Z', CATALOGS, busPath)
    expect(recordedGreen(tree, card)).toBe(true)
    expect(recordedGreen('e'.repeat(40), card)).toBe(false)
  })

  it('a node reading the green gate drains a green run the bus refused into the bus, sees it on its tree and leaves the spool empty', () => {
    const root = freshRoot()
    const tree = path.join(root, 'tree')
    mkdirSync(tree)
    writeFileSync(path.join(tree, '.gitignore'), '.construct/\n')
    writeFileSync(path.join(tree, 'a.ts'), 'export const a = 1\n')
    execFileSync('git', ['-C', tree, 'init', '-q', '-b', 'main'], { stdio: 'ignore' })
    const hash = workingTreeHash(tree)!
    const busPath = path.join(root, 'bus.db')
    openBus(busPath).close()
    const spool = path.join(tree, GATE_RUN_SPOOL)
    spoolGateRun(spool, gateRunEvent({ ...RUN, card: 2564, tree: hash, verdict: 'green' }, '2026-11-17T00:00:00.000Z'))

    expect(gateRunsOn(busPath)).toEqual([])
    expect(greenGateOfCard(tree, 2564, CATALOGS, busPath)).toBe(hash)
    expect(existsSync(spool)).toBe(false)
    expect(gateRunsOn(busPath)).toHaveLength(1)
  })

  it('a run with no bus file is printed and not spooled', () => {
    const root = freshRoot()
    const spool = path.join(root, GATE_RUN_SPOOL)
    const line = recordGateRun(RUN, '2026-11-17T00:00:00.000Z', CATALOGS, path.join(root, 'missing.db'), spool)
    expect(line).toMatch(new RegExp(`^prepush: ${GATE_RUN} not recorded, no bus is reachable from here: `))
    expect(existsSync(spool)).toBe(false)
  })

  it('a recorded run with an empty spool names no earlier runs', () => {
    const root = freshRoot()
    const busPath = path.join(root, 'bus.db')
    openBus(busPath).close()
    expect(recordGateRun(RUN, '2026-11-17T00:00:00.000Z', CATALOGS, busPath, path.join(root, GATE_RUN_SPOOL))).toBe(`prepush: ${GATE_RUN} recorded on the bus — prepush, layered, 4 s`)
    expect(gateRunsOn(busPath)).toHaveLength(1)
  })

  it('the prepush entry runs the CI selection and spools a run the bus refuses', async () => {
    const root = freshRoot()
    const busPath = path.join(root, 'bus.db')
    openBus(busPath).close()
    busFilesMode(root, READ_ONLY)
    const answers = new Map<string, string>([
      ['status --porcelain', ` M ${ERRORS}`],
      ['rev-list --count HEAD --not --remotes=origin', '1'],
      [[...CI_DIFF, HEAD].join(' '), `${ERRORS}\0`],
      ['ls-files --others --exclude-standard -z', ''],
      ['rev-parse HEAD', `${HEAD}\n`],
    ])
    const git = (args: readonly string[]): string => {
      const answer = answers.get(args.join(' '))
      if (answer === undefined)
        throw new Error(`unexpected git ${args.join(' ')}`)
      return answer
    }
    const lines: string[] = []
    const suite = suiteOf(lines)
    const parts: PrepushParts = {
      argv: [ROUND_FLAG, HEAD],
      git,
      ci: { successfulRunsOnMain: () => { throw new Error('a round reads no CI runs') } },
      cruise: () => GRAPH,
      card: () => ({ kind: 'card', card: 1994, touches: [], reading: { layers: [], paths: [], tests: [] }, witnesses: [WITNESS] }),
      testText: () => '',
      exists: () => false,
      lint: () => { throw new Error('no file to lint') },
      suite: { vitest: suite.vitest, liveness: suite.liveness, queue: suite.queue },
      log: line => lines.push(line),
      root,
      catalogs: CATALOGS,
      busPath,
      map: MAP,
    }
    expect(await prepush(parts)).toBe(0)

    const ran = vi.mocked(suite.vitest).mock.calls[0]![0].filter(arg => !arg.startsWith('-') && arg.endsWith('.ts'))
    expect(ran).toEqual(SELECTED)
    expect(ran).not.toContain(PRINT_TEST)

    expect(lines.some(line => line.startsWith(`prepush: ${GATE_RUN} kept in ${GATE_RUN_SPOOL}`))).toBe(true)
    const spooled = readFileSync(path.join(root, GATE_RUN_SPOOL), 'utf8').trim().split('\n')
    expect(spooled).toHaveLength(1)
    expect(JSON.parse(spooled[0]!)).toMatchObject({ type: GATE_RUN, cardId: 1994, head: HEAD, payload: { source: 'gate', reason: LAYERS_WHY, tests: SELECTED.length } })
  })

  it('a card text with two witnesses lines names no witness tests', () => {
    const line = CARD_TEXT.split('\n')[1]!
    expect(witnessTestsOf(`${CARD_TEXT}\n${line}`)).toEqual([])
    expect(witnessTestsOf('no witnesses here')).toEqual([])
  })
})

const REGISTRY_ROUND = 'c'.repeat(40)
const TOUCH_SCOPE = 'scripts/policy/touch-scope.ts'
const LADDER_PROBE = 'scripts/ladder/probe.ts'
const LADDER_TEST = 'scripts/tests/ladder/probe.test.ts'
const REGISTRY_WIDE_TEST = 'scripts/tests/bus/policy.test.ts'
const REGISTRY_GRAPH: Graph = new Map<string, string[]>([
  [TOUCH_SCOPE, []],
  [QUEUE, [TOUCH_SCOPE]],
  [REGISTRY_WIDE_TEST, [QUEUE]],
  [LADDER_PROBE, []],
  [LADDER_TEST, [LADDER_PROBE]],
])
const REGISTRY_BEFORE = { ladder: [] }
const REGISTRY_AFTER = { ladder: [LADDER_PROBE] }

function registryText(file: string): string {
  if (file === MODULE_FILES)
    return JSON.stringify(REGISTRY_AFTER)
  return file === TOUCH_SCOPE ? `const moduleFiles = '${MODULE_FILES}'` : ''
}

describe('the prepush reads the registry base at the revision it diffs from', () => {
  it('a round whose change is a registry edit runs the scoped selection, not the registry\'s reverse closure', async () => {
    const base = (file: string): string | null => file === MODULE_FILES ? JSON.stringify(REGISTRY_BEFORE) : null
    const scoped = selectRun([MODULE_FILES], REGISTRY_GRAPH, registryText, undefined, base)
    expect(scoped.kind === 'layers' ? scoped.tests : []).not.toContain(REGISTRY_WIDE_TEST)
    expect(sessionRun([MODULE_FILES], REGISTRY_GRAPH, registryText).run.tests).toContain(REGISTRY_WIDE_TEST)

    const root = freshRoot()
    const answers = new Map<string, string>([
      ['status --porcelain', ` M ${MODULE_FILES}`],
      ['rev-list --count HEAD --not --remotes=origin', '1'],
      [[...CI_DIFF, REGISTRY_ROUND].join(' '), `${MODULE_FILES}\0`],
      ['ls-files --others --exclude-standard -z', ''],
      ['rev-parse HEAD', `${REGISTRY_ROUND}\n`],
      [`show ${REGISTRY_ROUND}:${MODULE_FILES}`, JSON.stringify(REGISTRY_BEFORE)],
    ])
    const git = (args: readonly string[]): string => {
      const answer = answers.get(args.join(' '))
      if (answer === undefined)
        throw new Error(`unexpected git ${args.join(' ')}`)
      return answer
    }
    const suite = suiteOf([])
    const parts: PrepushParts = {
      argv: [ROUND_FLAG, REGISTRY_ROUND],
      git,
      ci: { successfulRunsOnMain: () => { throw new Error('a round reads no CI runs') } },
      cruise: () => REGISTRY_GRAPH,
      card: () => null,
      testText: registryText,
      exists: () => false,
      lint: () => { throw new Error('no file to lint') },
      suite: { vitest: suite.vitest, liveness: suite.liveness, queue: suite.queue },
      log: () => {},
      root,
      catalogs: CATALOGS,
      busPath: path.join(root, 'missing.db'),
    }
    expect(await prepush(parts)).toBe(0)
    const ran = vi.mocked(suite.vitest).mock.calls[0]![0].filter(arg => !arg.startsWith('-') && arg.endsWith('.ts'))
    expect(ran).toEqual(scoped.kind === 'layers' ? scoped.tests : [])
    expect(ran).not.toContain(REGISTRY_WIDE_TEST)
  })
})
