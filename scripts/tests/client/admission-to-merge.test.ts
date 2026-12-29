import type { ProcessControl } from '../../nodes/restart/chain-process.js'
import type { ClientAdapter, Role, SessionSpec } from '../../ports/client/contract.js'
import type { IsolationReader } from '../../ports/isolation.js'
import type { MergeBench } from '../bus/merge-bench.js'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parkingFileText } from '../../../src/card/parking.js'
import { textSha } from '../../../src/card/text-sha.js'
import { cardBodyText } from '../../core/card/card-bodies.js'
import { cardReadsOf } from '../../core/card/card-reads.js'
import { CARD_ADMITTED, CARD_STARTED, MERGE_DONE, PR_OPENED, REVIEW_RECORDED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { ShiftCardStarter, spawnDetached } from '../../nodes/launch/launch-starter.js'
import { LaunchDuty } from '../../nodes/launch/launch-worker.js'
import { fullReview } from '../../nodes/review/review-depth.js'
import { ReviewTrees } from '../../nodes/review/review-trees.js'
import { claudeReviewer as reviewerOver } from '../../nodes/review/reviewer.js'
import { ClientPort } from '../../ports/client/index.js'
import { DISK_FLOOR_BYTES } from '../../ports/disk.js'
import { sessionEnv } from '../../ports/session.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { busOnFakeStore, LaunchNodeOnFakeStore, nodeSupplyOnFakeStore, ReviewWorkerOnFakeStore } from '../bus/bus-fake.js'
import { cardTransitionsOnTheFake, eventsOf, LAUNCH_BUS, liveBench } from '../bus/merge-bench.js'
import { journalOf } from '../bus/merge-detection.js'
import { REVIEW_NODE_WIRING } from '../bus/review-detection.js'
import { environmentSeenBy, FAKE_CLIENT, FAKE_WORK, fakeClient, installFakeClient } from './fake-client.js'

const { appendEvent } = busOnFakeStore(DatabaseSync, Rejection)
const CARDS = cardTransitionsOnTheFake()

const CARD = 3551
const PR = 3451
const TOUCHED = 'scripts/supervisor/card-3551.ts'
const BRANCH = 'feat/card-3551'
const CARD_LINE = `#${CARD} card-${CARD} [implement/netwatch/S/cheap/auto] · depends — · blocks —`
const HEAD = 'a'.repeat(40)
const BASE = 'b'.repeat(40)
const SYSTEM_PATH = ['/usr/bin', '/bin']
const CLAUDE_COMMAND = 'claude'
const CLAUDE_DIRECTORY = '.claude'
const OF_CLAUDE = /^(?:CLAUDE|ANTHROPIC)_?/
const FENCED: IsolationReader = () => ({ level: 'full', mechanism: 'construct-fence', gaps: [] })

interface Machine {
  root: string
  home: string
  bin: string
  asked: SessionSpec[]
  client: (role: Role) => ClientAdapter
}

const benches: MergeBench[] = []
const roots: string[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  for (const made of benches.splice(0))
    made.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function machineWithoutClaude(): Machine {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'admission-to-merge-')))
  roots.push(root)
  const [home, bin] = [path.join(root, 'home'), path.join(root, 'bin')]
  mkdirSync(home)
  installFakeClient(bin)
  writeFileSync(path.join(bin, 'tree-pr'), `#!/bin/sh\nprintf '%s %s' "$1" "$2" > "${root}/published"\n`, { mode: 0o755 })
  for (const name of Object.keys(process.env).filter(each => OF_CLAUDE.test(each)))
    vi.stubEnv(name, undefined)
  vi.stubEnv('HOME', home)
  vi.stubEnv('PATH', [bin, ...SYSTEM_PATH].join(path.delimiter))
  const asked: SessionSpec[] = []
  const recording: ClientAdapter = { ...fakeClient, invocation: (spec) => {
    if (spec.session !== '')
      asked.push(spec)
    return fakeClient.invocation(spec)
  } }
  const port = new ClientPort(recording, () => ({ id: FAKE_CLIENT, model: 'auto' }))
  return { root, home, bin, asked, client: (role) => {
    const choice = port.clientForRoleIn(root, role)
    if ('kind' in choice)
      throw new Error(choice.reason)
    return choice.adapter
  } }
}

function expectNoClaudeOn({ home }: Machine): void {
  expect(process.env.PATH!.split(path.delimiter).filter(folder => existsSync(path.join(folder, CLAUDE_COMMAND)))).toEqual([])
  expect(Object.keys(process.env).filter(name => OF_CLAUDE.test(name))).toEqual([])
  expect(existsSync(path.join(home, CLAUDE_DIRECTORY))).toBe(false)
  expect(readdirSync(home)).toEqual([])
}

function admit(made: MergeBench): void {
  const text = parkingFileText({ card: CARD_LINE, branch: BRANCH, touches: [TOUCHED], continue: 'stop', who: 'shift', body: 'Do the card.' })
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD}`, payload: { card: CARD_LINE, lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: 'first', text, textSha: textSha(text) }, legacy: false })
}

async function launched(made: MergeBench, { root, client }: Machine): Promise<string> {
  const tree = path.join(root, 'tree')
  let exited: (code: number | null) => void
  const exit = new Promise<number | null>((resolve) => {
    exited = resolve
  })
  const adapter = client('launch')
  const starter = new ShiftCardStarter({ launchDir: path.join(root, 'launch'), treePr: path.join(root, 'bin', 'tree-pr') }, {
    client: adapter,
    read: cardId => cardBodyText(made.db, cardId),
    cut: () => {
      mkdirSync(tree)
      return tree
    },
    base: () => BASE,
    spawnDetached: run => spawnDetached({ ...run, ended: (code, signal) => {
      run.ended?.(code, signal)
      exited(code)
    } }),
    pgidOf: pid => pid,
    identityOf: pid => ({ pid, pgid: pid, lstart: 'now' }),
    kill: () => {},
    uuid: () => 'session-of-the-card',
    envOf: cardId => sessionEnv(adapter, process.env, cardId),
    prompt: task => task.body,
    changedPaths: () => [],
    readReport: () => null,
    cardSessions: () => [],
    readTranscript: () => null,
    treeFile: () => null,
  }, process.env)
  const running: ProcessControl = { commandLine: () => null, signalGroup: () => {} }
  const node = new LaunchNodeOnFakeStore({ rejection: Rejection, bus: LAUNCH_BUS, duty: LaunchDuty }, { silentMs: SILENT_MS, db: made.db, starter, continuer: starter, clock: made.clock.now, session: 'node-1', mode: 'live', env: {}, processes: running, resulted: () => true, handedOff: () => false, atContextLine: () => false, collected: () => null, reportOf: () => null, buildHandoff: () => {}, disk: () => ({ bavail: 1, bsize: DISK_FLOOR_BYTES }), isolation: FENCED })
  const controller = new AbortController()
  await node.run({ pause: async () => controller.abort(), signal: controller.signal, supply: nodeSupplyOnFakeStore(CARDS) })
  expect(eventsOf(made.db, CARD_STARTED)).toMatchObject([{ session: 'session-of-the-card', worktree: tree, branch: BRANCH }])
  expect(await exit).toBe(0)
  return tree
}

function pullRequestOpened(made: MergeBench, worktree: string): void {
  made.gitHub.open({ number: PR, head: HEAD, ref: BRANCH, body: CARD_LINE, files: [TOUCHED] })
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: PR_OPENED, actor: 'worker:launch:tree-pr', cardId: CARD, pr: PR, head: HEAD, dedupeKey: `${PR_OPENED}:${PR}`, payload: { pr: PR, worktree, branch: BRANCH }, legacy: false })
}

async function reviewed(made: MergeBench, { root, client }: Machine): Promise<void> {
  const trees = new ReviewTrees(root, path.join(root, 'reviews'), { git: () => {}, worktrees: () => [], prepare: () => {}, state: () => ({ head: HEAD, status: [] }) })
  const reviewer = reviewerOver(client('review'), trees, { env: process.env, gate: { start: async () => true, release: () => {} }, keep: () => true, joinWorkers: () => 1, leaveWorkers: () => {} })
  const worker = new ReviewWorkerOnFakeStore({ ...REVIEW_NODE_WIRING, rejection: Rejection, cards: CARDS }, { silentMs: SILENT_MS, db: made.db, gitHub: made.gitHub.client, publish: made.gitHub.publish, reviewer, plan: () => fullReview('a fixed plan'), clock: made.clock.now, session: 'reviewer-1', isolation: FENCED })
  expect(await worker.step()).toMatchObject({ kind: 'recorded' })
}

function stateOfTheCard(made: MergeBench): string | null {
  return cardReadsOf(made.db, journalOf(made.db)).cardStatesAmong([CARD]).get(CARD) ?? null
}

it('a card goes from admission to merge with a fake client and no trace of Claude on the machine', async () => {
  const machine = machineWithoutClaude()
  expectNoClaudeOn(machine)
  const made = liveBench()
  benches.push(made)

  admit(made)
  made.tick()
  const tree = await launched(made, machine)
  expect(readFileSync(path.join(tree, FAKE_WORK), 'utf8')).toContain('Do the card.')
  expect(readFileSync(path.join(machine.root, 'published'), 'utf8')).toBe(`${CARD} ${tree}`)

  pullRequestOpened(made, tree)
  made.tick()
  expect(made.lease()).toBeNull()
  await reviewed(made, machine)
  expect(eventsOf(made.db, REVIEW_RECORDED)).toMatchObject([{ head: HEAD, verdict: 'pass' }])

  made.tick()
  expect(made.merge(made.lease()!)).toMatchObject({ kind: 'merged' })
  made.tick()

  expect(made.gitHub.puts.map(each => each.endpoint)).toEqual([`repos/{owner}/{repo}/pulls/${PR}/merge`])
  expect(eventsOf(made.db, MERGE_DONE)).toHaveLength(1)
  expect(stateOfTheCard(made)).toBe('merged')
  expect(pullRequests(made.db)).toMatchObject([{ pr: PR, state: 'merged' }])
  expect(machine.asked.map(spec => spec.role)).toEqual(['launch', 'review'])
  for (const role of ['launch', 'review'])
    expect(environmentSeenBy(machine.bin, role).filter(name => OF_CLAUDE.test(name)), role).toEqual([])
  expectNoClaudeOn(machine)
})
