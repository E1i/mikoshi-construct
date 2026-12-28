import type { BusEventDraft, BusLease } from '../../core/ports/bus-contract.js'
import type { CardStarter } from '../../nodes/launch/launch-executor.js'
import type { DetachedSpawn, StarterPorts } from '../../nodes/launch/launch-starter.js'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parkingFileText } from '../../../src/card/parking.js'
import { CARD_ADMITTED, CARD_STARTED, POLICY_DENIED } from '../../core/events/events.js'
import { BUS_DB_VARIABLE } from '../../core/layout/bus-path.js'
import { LaunchExecutor } from '../../nodes/launch/launch-executor.js'
import { ShiftCardStarter } from '../../nodes/launch/launch-starter.js'
import { DISK_FLOOR_BYTES } from '../../ports/disk.js'
import { claudeClient } from '../client/claude-client.js'
import { launchesInMemory } from './launch/launches-in-memory.js'

const NODE_DIR = path.join(import.meta.dirname, '../../nodes/launch')
const HOLDS_NO_CONNECTION = ['launch-executor.ts', 'launch-worker.ts', 'launch-root.ts']
const TAKES_THE_ENVIRONMENT = ['launch-executor.ts', 'launch-starter.ts']
const TS = '2026-12-25T10:00:00.000Z'
const [CARD, PID] = [3153, 4242]
const ROOT_ENV = { [BUS_DB_VARIABLE]: '/bus/of-the-root.db' }
const LEASE: BusLease = { taskKey: `launch:${CARD}`, queue: 'launch', cardId: CARD, pr: null, head: null, leaseGen: 1, actor: 'worker:launch:s1' }
const NO_CARDS = { appendedOnCard: () => false }
const TEXT = parkingFileText({ card: `#${CARD} a-card [implement/launch/S/cheap/auto] · depends — · blocks —`, branch: 'feat/a-card', touches: ['scripts/a.ts'], continue: 'stop', who: 'shift', body: 'Do the card.' })

const source = (file: string): string => readFileSync(path.join(NODE_DIR, file), 'utf8')

const roots: string[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function admittedRow(): Parameters<typeof launchesInMemory>[0][number] {
  const data = { text: TEXT, depends: [], contour: 'cheap' }
  return { id: 1, ts: TS, type: CARD_ADMITTED, actor: 'intake:s1', card_id: CARD, pr: null, head: null, dedupe_key: `admit-${CARD}`, payload: JSON.stringify(data), legacy: false, data }
}

const STARTS: CardStarter = {
  start: () => ({ kind: 'started', card: { session: 's', worktree: '/tree', branch: 'feat/a-card', base: 'b'.repeat(40), pid: PID, pgid: PID } }),
  stop: () => {},
  identify: pid => ({ pid, pgid: pid, lstart: 'now' }),
}

function executorOver(launches: ReturnType<typeof launchesInMemory>['launches'], starter: CardStarter = STARTS): LaunchExecutor {
  return new LaunchExecutor({ launches, env: ROOT_ENV, cards: NO_CARDS, starter, clock: () => new Date(TS), silentMs: 1, disk: () => ({ bavail: 1, bsize: DISK_FLOOR_BYTES }), isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }) })
}

const typesOf = (events: readonly BusEventDraft[]): string[] => events.map(event => event.type)

describe('the launch node is given a repository', () => {
  it('neither the executor, the worker nor the root of the launch node imports node:sqlite', () => {
    expect(HOLDS_NO_CONNECTION.filter(file => /['"](?:node:)?sqlite['"]/.test(source(file)))).toEqual([])
  })

  it('the composition hands on the bus of the launch node as its own file declares it', () => {
    const composition = readFileSync(path.join(NODE_DIR, '../../supervisor/composition.ts'), 'utf8')
    expect(composition).toMatch(/^export \{ LAUNCH_BUS, .*\} from '\.\/composition-launch\.js'$/m)
    expect(composition).not.toMatch(/\bconst LAUNCH_BUS\b/)
  })

  it('the launch executor works over a repository that has no database behind it', () => {
    const queued = launchesInMemory([admittedRow()])
    expect(executorOver(queued.launches).launch(LEASE)).toMatchObject({ kind: 'started', card: { pid: PID } })
    expect(typesOf(queued.appended)).toEqual([CARD_STARTED])

    const replaced = launchesInMemory([admittedRow()], { replacingAdmission: () => 'admission-2' })
    expect(executorOver(replaced.launches).launch(LEASE)).toMatchObject({ kind: 'denied', denial: { reason: 'stale_admission' }, next: 'withdrawn' })
    expect(typesOf(replaced.appended)).toEqual([POLICY_DENIED])

    const gone = launchesInMemory([])
    expect(executorOver(gone.launches).launch(LEASE)).toMatchObject({ kind: 'denied', denial: { reason: 'card_not_queued' } })
  })

  it('the launch executor and the starter take the environment from the root', () => {
    vi.stubEnv(BUS_DB_VARIABLE, '/bus/of-the-process.db')
    expect(TAKES_THE_ENVIRONMENT.filter(file => source(file).includes('process.env'))).toEqual([])

    const handed: NodeJS.ProcessEnv[] = []
    const { launches } = launchesInMemory([admittedRow()], {
      recordChildStarted: (_ts, _actor, env) => handed.push(env) > 0,
      recordChildEnded: (_ts, _actor, env) => handed.push(env) > 0,
    })
    const ends: (() => void)[] = []
    executorOver(launches, { ...STARTS, start: (card, ended) => {
      ends.push(() => ended?.(0, null))
      return STARTS.start(card)
    } }).launch(LEASE)
    ends.forEach(end => end())
    expect(handed).toEqual([ROOT_ENV, ROOT_ENV])

    const root = mkdtempSync(path.join(tmpdir(), 'launch-env-'))
    roots.push(root)
    writeFileSync(path.join(root, 'construct.json'), '{"harness":{"command":"pnpm run quality"},"shift":{"prepush":["pnpm lint"]}}\n')
    const spawned: DetachedSpawn[] = []
    const ports: StarterPorts = {
      client: claudeClient,
      read: () => TEXT,
      cut: () => root,
      base: () => 'b'.repeat(40),
      spawnDetached: run => spawned.push(run) + PID,
      pgidOf: pid => pid,
      identityOf: pid => ({ pid, pgid: pid, lstart: 'now' }),
      kill: () => {},
      uuid: () => 's',
      envOf: () => ({}),
      prompt: task => task.body,
      changedPaths: () => [],
      readReport: () => null,
      cardSessions: () => [],
      readTranscript: () => null,
      treeFile: () => null,
      admissionOf: () => ({ closure: [], ownerPlan: [] }),
    }
    expect(new ShiftCardStarter({ launchDir: root, treePr: 'true' }, ports, ROOT_ENV).start({ cardId: CARD, lane: null })).toMatchObject({ kind: 'started' })
    expect(spawned.map(run => run.env[BUS_DB_VARIABLE])).toEqual([ROOT_ENV[BUS_DB_VARIABLE]])
  })
})
