import type { StoredEvent } from '../../../core/stored.js'
import type { NewBusTestFilesResult } from '../../../nodes/merge/new-bus-test-files.js'
import type { GhResponse, GitHub, GitHubPut } from '../../../ports/github.js'
import type { MergeBench } from '../../bus/merge-bench.js'
import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { appendEvent } from '../../../core/db.js'
import { BOARD_ALARM, CARD_ADMITTED, MERGE_DONE, WITNESS_RECORDED } from '../../../core/events.js'
import { STORED_COLUMNS } from '../../../core/stored.js'
import { GATE_BUS_COMMAND, MergeExecutor } from '../../../nodes/merge/merge-executor.js'
import { MergeNode } from '../../../nodes/merge/merge-worker.js'
import { MEASURE_TREE, newBusTestFilesAt, RATCHET_SCRIPT } from '../../../nodes/merge/new-bus-test-files.js'
import { GATE_BUS_RECORD, GATE_BUS_ROW } from '../../../policy/derived-files.js'
import { busContract, candidateRules, cardTransitions, requiredCheckAt } from '../../../supervisor/composition.js'
import { SILENT_MS } from '../../../supervisor/liveness-sites.js'
import { MAIN_1, MAIN_2, REPO, sha } from '../../bus/github-fake.js'
import { eventsOf, liveBench, RUN } from '../../bus/merge-bench.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const ON_MAIN = 699
const RATCHET_ENDPOINT = `${REPO}/contents/${GATE_BUS_RECORD}`
const WITNESS = 'scripts/tests/bus/witness-of-2574.test.ts'
const CARD = 2574
const PR = 2113
const NEXT_CARD = 2575
const NEXT_PR = 2114
const HEAD = sha('b')
const NEXT_HEAD = sha('c')
const NEXT_WITNESS = 'scripts/tests/bus/witness-of-2575.test.ts'
const OUTSIDE_PR = 2200

const benches: MergeBench[] = []
const roots: string[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function rendered(gateBus: number): string {
  return `${JSON.stringify({ 'boundary:a->b': 3, [GATE_BUS_ROW]: gateBus, 'threshold': 800 }, null, 2)}\n`
}

function ok(body: unknown, status = 200): GhResponse {
  return { status, headers: { 'x-ratelimit-remaining': '4000' }, body }
}

class MainRatchet {
  text = rendered(ON_MAIN)
  blob = 1
  writes: string[] = []
  measureAnswer: NewBusTestFilesResult = { files: [WITNESS] }
  measuredAt: string[] = []

  gateBus(): number {
    return (JSON.parse(this.text) as Record<string, number>)[GATE_BUS_ROW]!
  }
}

class HandoverNode extends MergeNode {
  deliverTheLatestMerge(): void {
    const done = this.db.prepare(`SELECT ${STORED_COLUMNS} FROM events WHERE type = ? ORDER BY id DESC LIMIT 1`).get(MERGE_DONE) as unknown as StoredEvent
    this.detectOn(done)
  }

  queued(): number[] {
    return this.candidates().map(task => task.pr!)
  }
}

function cardLine(card: number): string {
  return `#${card} owed-raise-fixture-${card} [implement/netwatch/S/cheap/auto] · depends — · blocks —`
}

function admitted(made: MergeBench, card: number, pr: number, head: string, witness: string): void {
  const witnesses = [{ id: 'W1', run: `pnpm exec vitest run ${witness}`, test: null, head: 'pass', base: 'fail', proves: 'the new witness' }]
  const text = `card: ${cardLine(card)}\nbranch: feat/card-${card}\ntouches: ${witness}\ncontinue: stop\nwho: shift\n\nwitnesses: ${JSON.stringify(witnesses)}\n`
  const ts = made.clock.now().toISOString()
  appendEvent(made.db, { ts, type: CARD_ADMITTED, actor: 'policy', cardId: card, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${card}`, payload: { lane: `lane-${card}`, decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${card}`, bodySha: `body-${card}`, text }, legacy: false })
  appendEvent(made.db, { ts, type: WITNESS_RECORDED, actor: 'worker:witness:witness-1', cardId: card, pr, head, dedupeKey: `${WITNESS_RECORDED}:${card}`, payload: { head, base: MAIN_1, cardBody: `body-${card}`, verdict: 'green', detail: 'green' }, legacy: false })
  made.gitHub.open({ number: pr, head, review: 'success', files: [witness], body: cardLine(card) })
  made.tick()
}

function world(): { made: MergeBench, main: MainRatchet, ports: { client: GitHub, put: GitHubPut, measure: (commit: string) => NewBusTestFilesResult } } {
  const made = liveBench()
  benches.push(made)
  const main = new MainRatchet()
  const client: GitHub = (endpoint) => {
    if (endpoint.startsWith(`${RATCHET_ENDPOINT}?ref=`))
      return ok({ content: Buffer.from(main.text).toString('base64'), sha: `blob-${main.blob}` })
    if (endpoint.startsWith(`${REPO}/commits?path=${GATE_BUS_RECORD}&sha=main`))
      return ok(main.writes.map(message => ({ commit: { message } })))
    const response = made.gitHub.client(endpoint)
    if (!/\/pulls\/\d+\/files\?/.test(endpoint))
      return response
    return { ...response, body: (response.body as { filename: string }[]).map(file => ({ ...file, status: 'added' })) }
  }
  const put: GitHubPut = (endpoint, fields) => {
    if (endpoint !== RATCHET_ENDPOINT)
      return made.gitHub.put(endpoint, fields)
    if (fields.sha !== `blob-${main.blob}`)
      return ok({ message: 'is at a newer sha' }, 409)
    main.text = Buffer.from(fields.content!, 'base64').toString('utf8')
    main.blob += 1
    main.writes.push(fields.message!)
    return ok({ commit: { sha: sha('e') } }, 201)
  }
  const measure = (commit: string): NewBusTestFilesResult => {
    main.measuredAt.push(commit)
    return main.measureAnswer
  }
  return { made, main, ports: { client, put, measure } }
}

function executorOf(made: MergeBench, ports: ReturnType<typeof world>['ports']): MergeExecutor {
  return new MergeExecutor({ bus: busContract(), cards: cardTransitions(), rules: candidateRules(), silentMs: SILENT_MS, db: made.db, gitHub: ports.client, put: ports.put, publish: made.gitHub.publish, clock: made.clock.now, run: RUN, overlaps: () => false, requiredCheck: () => requiredCheckAt(), newBusTestFiles: ports.measure })
}

function nextWorker(made: MergeBench, ports: ReturnType<typeof world>['ports']): HandoverNode {
  return new HandoverNode({ silentMs: SILENT_MS, db: made.db, gitHub: ports.client, put: ports.put, publish: made.gitHub.publish, clock: made.clock.now, session: 'next-generation', run: RUN, overlaps: () => false, newBusTestFiles: ports.measure, mode: 'live', env: {} })
}

function repoWhoseRatchetIs(script: (marker: string) => string): { root: string, commit: string, marker: string } {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'owed-raise-repo-')))
  roots.push(root)
  const marker = path.join(root, '..', `${path.basename(root)}-cwd`)
  roots.push(marker)
  const git = (...args: string[]): string => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
  git('init', '-q')
  mkdirSync(path.dirname(path.join(root, RATCHET_SCRIPT)), { recursive: true })
  writeFileSync(path.join(root, RATCHET_SCRIPT), script(marker))
  git('add', '-A')
  git('commit', '-q', '-m', 'merge commit')
  symlinkSync(path.join(ROOT, 'node_modules'), path.join(root, 'node_modules'))
  return { root, marker, commit: git('rev-parse', 'HEAD') }
}

function mergedThenTheWorkerStops(): ReturnType<typeof world> {
  const built = world()
  admitted(built.made, CARD, PR, HEAD, WITNESS)
  admitted(built.made, NEXT_CARD, NEXT_PR, NEXT_HEAD, NEXT_WITNESS)
  expect(executorOf(built.made, built.ports).merge(built.made.lease()!)).toMatchObject({ kind: 'merged', commit: MAIN_2 })
  return built
}

describe('the gate:bus raise is owed by the merge commit and settled by whoever next holds the merge queue', () => {
  it('a merge whose worker stops between merge.done and any raise is raised by the next generation, measured on the merge commit', () => {
    const { made, main, ports } = mergedThenTheWorkerStops()
    expect(main.measuredAt).toEqual([])
    expect(main.gateBus()).toBe(ON_MAIN)

    nextWorker(made, ports).deliverTheLatestMerge()

    expect(main.measuredAt).toEqual([MAIN_2])
    expect(main.gateBus()).toBe(ON_MAIN + 1)
    expect(main.writes).toEqual([expect.stringContaining(`${GATE_BUS_ROW} 699 → 700 at the merge of #${PR} under D-883`)])
  })

  it('a raise settled once is not written again by a later generation', () => {
    const { made, main, ports } = mergedThenTheWorkerStops()
    nextWorker(made, ports).deliverTheLatestMerge()
    nextWorker(made, ports).deliverTheLatestMerge()
    expect(main.writes).toHaveLength(1)
    expect(main.measuredAt).toEqual([MAIN_2])
  })

  it('a raise already on main by its mark is settled without a second write', () => {
    const { made, main, ports } = mergedThenTheWorkerStops()
    main.writes.push(`ratchet: ${GATE_BUS_ROW} 699 → 700 at the merge of #${PR} under D-883, one per new bus-reaching test file: ${WITNESS}`)
    nextWorker(made, ports).deliverTheLatestMerge()
    expect(main.writes).toHaveLength(1)
    expect(main.measuredAt).toEqual([])
  })

  it('the measurement runs in a detached tree at the merge commit, never in the main checkout', () => {
    const { root, marker, commit: real } = repoWhoseRatchetIs(marker => `process.getBuiltinModule('node:fs').writeFileSync(${JSON.stringify(marker)}, process.cwd())\nprocess.stdout.write(JSON.stringify([${JSON.stringify(WITNESS)}]))\n`)

    const { made, main, ports } = mergedThenTheWorkerStops()
    nextWorker(made, { ...ports, measure: () => newBusTestFilesAt(real, root) }).deliverTheLatestMerge()

    const measuredIn = readFileSync(marker, 'utf8')
    expect(measuredIn).not.toBe(root)
    expect(realpathSync(path.dirname(measuredIn))).toBe(realpathSync(tmpdir()))
    expect(main.gateBus()).toBe(ON_MAIN + 1)
  })

  it('a measurement that fails raises an alarm carrying its exit code and stderr, and the queue takes no next merge until the raise lands', () => {
    const { made, main, ports } = mergedThenTheWorkerStops()
    main.measureAnswer = { cause: { exit: 2, signal: null, timedOut: false, stderrTail: 'tsx: cannot resolve' } }
    const node = nextWorker(made, ports)

    expect(node.queued()).toEqual([])
    expect(eventsOf(made.db, BOARD_ALARM)).toEqual([expect.objectContaining({ reason: GATE_BUS_COMMAND, detail: expect.stringContaining('exit 2, stderr: tsx: cannot resolve') })])
    expect(main.gateBus()).toBe(ON_MAIN)

    expect(node.queued()).toEqual([])
    expect(eventsOf(made.db, BOARD_ALARM)).toHaveLength(1)

    main.measureAnswer = { files: [WITNESS] }
    expect(node.queued()).toContain(NEXT_PR)
    expect(main.gateBus()).toBe(ON_MAIN + 1)
  })

  it('a measurement that times out names the timeout, and a changed cause is a new alarm', () => {
    const { made, main, ports } = mergedThenTheWorkerStops()
    const node = nextWorker(made, ports)
    main.measureAnswer = { cause: { exit: null, signal: 'SIGTERM', timedOut: true, stderrTail: '' } }
    expect(node.queued()).toEqual([])
    main.measureAnswer = { cause: { exit: 1, signal: null, timedOut: false, stderrTail: 'out of memory' } }
    expect(node.queued()).toEqual([])
    expect(eventsOf(made.db, BOARD_ALARM)).toEqual([
      expect.objectContaining({ detail: expect.stringContaining('timed out') }),
      expect.objectContaining({ detail: expect.stringContaining('out of memory') }),
    ])
  })

  it('a raise GitHub refuses holds the queue with the status in the alarm, and lands when GitHub takes it', () => {
    const { made, main, ports } = mergedThenTheWorkerStops()
    let refusing = true
    const node = nextWorker(made, { ...ports, put: (endpoint, fields) => refusing && endpoint === RATCHET_ENDPOINT ? ok({ message: 'refused' }, 422) : ports.put(endpoint, fields) })
    expect(node.queued()).toEqual([])
    expect(eventsOf(made.db, BOARD_ALARM)).toEqual([expect.objectContaining({ detail: expect.stringContaining('GitHub answered 422') })])
    refusing = false
    expect(node.queued()).toContain(NEXT_PR)
    expect(main.gateBus()).toBe(ON_MAIN + 1)
  })

  it('a measurement whose stderr names its random tree raises one alarm across ticks, the tree named by a stable mark', () => {
    const { root, commit } = repoWhoseRatchetIs(() => `process.stderr.write(process.cwd() + '/${RATCHET_SCRIPT}: boom')\nprocess.exit(1)\n`)
    const { made, main, ports } = mergedThenTheWorkerStops()
    const node = nextWorker(made, { ...ports, measure: () => newBusTestFilesAt(commit, root) })
    expect(node.queued()).toEqual([])
    expect(node.queued()).toEqual([])
    const alarms = eventsOf(made.db, BOARD_ALARM)
    expect(alarms).toEqual([expect.objectContaining({ reason: GATE_BUS_COMMAND, detail: expect.stringContaining(`stderr: ${MEASURE_TREE}/${RATCHET_SCRIPT}: boom`) })])
    expect(String(alarms[0]!.detail)).not.toContain('new-bus-test-files-')
    expect(main.gateBus()).toBe(ON_MAIN)
  })

  it('an outside merge whose changed files cannot be read holds the queue until they can', () => {
    const { made, main, ports } = world()
    admitted(made, NEXT_CARD, NEXT_PR, NEXT_HEAD, NEXT_WITNESS)
    made.gitHub.open({ number: OUTSIDE_PR, head: sha('d'), review: 'success', files: [WITNESS], body: 'merged by hand' })
    made.tick()
    made.gitHub.close(OUTSIDE_PR, true)
    made.tick()
    let unreadable = true
    const node = nextWorker(made, { ...ports, client: endpoint => unreadable && endpoint.includes(`/pulls/${OUTSIDE_PR}/files`) ? ok({ message: 'unavailable' }, 502) : ports.client(endpoint) })
    expect(node.queued()).toEqual([])
    expect(eventsOf(made.db, BOARD_ALARM)).toEqual([expect.objectContaining({ reason: GATE_BUS_COMMAND, detail: expect.stringContaining('could not be read') })])
    unreadable = false
    expect(node.queued()).toContain(NEXT_PR)
    expect(main.gateBus()).toBe(ON_MAIN + 1)
  })

  it('a merge adding no bus-reaching test file is settled once and not measured again on the next tick', () => {
    const { made, main, ports } = mergedThenTheWorkerStops()
    main.measureAnswer = { files: [] }
    const node = nextWorker(made, ports)
    expect(node.queued()).toContain(NEXT_PR)
    expect(node.queued()).toContain(NEXT_PR)
    expect(main.measuredAt).toEqual([MAIN_2])
    expect(main.writes).toEqual([])
  })

  it('an owed raise whose commit is not a full sha is an alarm that holds the queue, never measured', () => {
    const { made, main, ports } = world()
    expect(executorOf(made, ports).settleOwedRaises([{ taskKey: `merge:${PR}`, cardId: CARD, pr: PR, head: HEAD, commit: 'abc1234' }])).toEqual({ held: true })
    expect(main.measuredAt).toEqual([])
    expect(eventsOf(made.db, BOARD_ALARM)).toEqual([expect.objectContaining({ reason: GATE_BUS_COMMAND, detail: expect.stringContaining('names no merge commit') })])
  })
})
