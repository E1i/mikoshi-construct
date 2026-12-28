import type { Question } from '../../core/ports/question.js'
import type { Answerer } from '../../nodes/answer/answerer-contract.js'
import type { CardTreeTools } from '../../nodes/answer/card-tree.js'
import type { AnswerOutcome } from '../../nodes/answer/duties/index.js'
import type { ShardDeps } from '../../policy/shard.js'
import type { BusEvent } from '../../ports/bus-shapes.js'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CARD_STARTED, CARD_STOPPED, DECISION_RECORDED, QUESTION_OWNER, SHARD_DECIDED, SHARD_EXPIRED, SHARD_ISSUED, SHARD_REVOKED } from '../../core/events/events.js'
import { OPEN_WAIT, Rejection } from '../../core/events/stored-event.js'
import { BUS_DB_VARIABLE } from '../../core/layout/bus-path.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { OWNER_MERGES } from '../../policy/policy.js'
import { runShard, USAGE } from '../../policy/shard.js'
import { DECISIONS_SCOPE } from '../../policy/shards.js'
import { readOwnerMergeKinds } from '../../policy/shredder/reader.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { OWNER_BOUNDARIES } from '../../window/handoff-write.js'
import { AnswerExecutorOnTheFake as AnswerExecutor } from '../bus/answer-detection.js'
import { busOnFakeStore, OWNER_WAITS_TABLE as OWNER_WAITS, runShardCliOnFakeStore, shardReadsOnFakeStore } from '../bus/bus-fake.js'
import { projectionsOnTheFake as busProjections, cardTransitionsOnTheFake as cardTransitions } from '../bus/merge-bench.js'
import { activeWindowShards, expiredWindowShards } from '../bus/rules-on.js'
import { asking } from '../nodes/question-report.js'

const { appendEvent, leaseNext, openBus, queueTask, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const RULE_READS = shardReadsOnFakeStore(Rejection)
const runShardCli = runShardCliOnFakeStore(runShard)

const REPO = path.resolve(import.meta.dirname, '../../..')
const SHARD_ROOT = path.join(REPO, 'scripts/cli/shard-root.ts')
const WINDOW_DOC = 'architecture/window.md'
const SHARD_RULE_OPENING = 'Under an active shard'
const SHARD = '5a4d0000-0000-4000-8000-000000000650'

interface World {
  handoff: string
  shift: string
}

interface Captured {
  out: string[]
  err: string[]
}

function initWorld(): World {
  const root = mkdtempSync(path.join(tmpdir(), 'shard-'))
  return { handoff: root, shift: path.join(root, 'shift') }
}

function captured(): Captured {
  return { out: [], err: [] }
}

function shardDeps(world: World, io: Captured, record: ShardDeps['record'] = () => {}): ShardDeps {
  return { record, activeWindows: () => [], inForce: () => false, now: () => new Date('2026-10-08T09:00:00.000Z'), uuid: () => SHARD, by: () => '', out: line => io.out.push(line), err: line => io.err.push(line) }
}

function busEvents(db: DatabaseSync): Record<string, unknown>[] {
  return db.prepare('SELECT type, actor, card_id, pr, payload FROM events ORDER BY id').all().map(row => ({ ...row, payload: JSON.parse(String(row.payload)) as unknown }))
}

interface Asked {
  outcome: AnswerOutcome
  grounds: string[]
  waits: unknown[]
}

async function askedUnderADecisionsShard(question: { record: Question }): Promise<Asked> {
  const world = initWorld()
  const db = openBus(path.join(world.handoff, 'bus.db'))
  expect(runShardCli(['--window', '--hours', '2', '--scope', DECISIONS_SCOPE, '--by', 'Eli'], shardDeps(world, captured(), event => appendEvent(db, event)))).toBe(0)
  const now = new Date('2026-10-08T09:30:00.000Z')
  const ts = now.toISOString()
  const worktree = path.join(world.handoff, 'mc-905')
  mkdirSync(worktree)
  appendEvent(db, { ts, type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: 905, pr: null, head: null, dedupeKey: `${CARD_STARTED}:905`, payload: { session: 'card-session-1', worktree, branch: 'feat/card-905', base: '1'.repeat(40) }, legacy: false })
  appendEvent(db, { ts, type: CARD_STOPPED, actor: 'worker:launch:launch-1', cardId: 905, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:905`, payload: { reason: 'question.agent', detail: 'a question on card #905' }, legacy: false })
  const stop = Number((db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(CARD_STOPPED) as { id: number }).id)
  queueTask(db, ts, { queue: 'answer', cardId: 905, stop })
  let asked = false
  const answerer: Answerer = async () => {
    const owner = asked ? null : question
    asked = true
    return { session: 'card-session-1', resumed: true, before: 'a'.repeat(40), after: 'a'.repeat(40), owner }
  }
  const trees: CardTreeTools = { home: world.handoff, exists: existsSync, branchOf: pr => `feat/card-${pr}`, recreate: () => {}, bringTo: () => {} }
  const executor = new AnswerExecutor({ liveSession: () => null, cards: cardTransitions(), silentMs: SILENT_MS, db, answerer, ownerMerges: () => readFileSync('architecture/owner-merges.md', 'utf8'), clock: () => now, trees, isolation: () => ({ level: 'partial', mechanism: 'claude-code-sandbox', gaps: [] }), shardDecider: () => ({ answer: 'finish inside the touches' }) })
  const outcome = await executor.answer(leaseNext(db, pullRequests(db), ts, 'answer', 'worker:answer:worker-1')!)
  reduce(db, 'pending', busProjections())
  const grounds = busEvents(db).filter(event => event.type === SHARD_DECIDED).map(event => (event.payload as { ground: string }).ground)
  const waits = db.prepare(`SELECT need, text, command, card_id, state FROM ${OWNER_WAITS}`).all().map(row => ({ ...row }))
  db.close()
  return { outcome, grounds, waits }
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('a shard delegates one owner merge', () => {
  it('pnpm shard writes shard.issued to the bus for the card and pull request it names', () => {
    const world = initWorld()
    const db = openBus(path.join(world.handoff, 'bus.db'))
    const io = captured()
    const deps = shardDeps(world, io, event => appendEvent(db, event))
    expect(runShardCli(['--card', '726', '--pr', '626', '--by', 'Eli'], { ...deps, uuid: () => `${SHARD}-card` })).toBe(0)
    expect(busEvents(db)).toEqual([
      { type: SHARD_ISSUED, actor: 'owner', card_id: 726, pr: 626, payload: { id: `${SHARD}-card`, by: 'Eli', run: null } },
    ])
    expect(io.out.at(-1)).toContain('card #726 and PR #626')
    db.close()
  })

  it('pnpm shard names a card or a pull request, refuses a shift run, and writes nothing otherwise', () => {
    const world = initWorld()
    const io = captured()
    const recorded: unknown[] = []
    const deps = shardDeps(world, io, event => recorded.push(event))
    for (const argv of [[], [world.shift], [world.shift, '--card', '726'], ['--card', 'x'], ['--pr', '0'], ['--card'], ['--card', '726', '--by']])
      expect(runShardCli(argv, deps)).toBe(1)
    expect(recorded).toEqual([])
    expect(io.err.every(line => line.includes(USAGE))).toBe(true)
  })

  it('pnpm shard --under D-N issues a card or pull request shard only while D-N is in force, and names the decision when it refuses', () => {
    const world = initWorld()
    const io = captured()
    const recorded: BusEvent[] = []
    const deps = { ...shardDeps(world, io, event => recorded.push(event)), inForce: (decisionId: number) => decisionId === 82 }
    expect(runShardCli(['--pr', '626', '--under', 'D-82', '--by', 'Eli'], deps)).toBe(0)
    expect(recorded).toMatchObject([{ type: SHARD_ISSUED, pr: 626, payload: { id: SHARD, by: 'Eli', run: null, under: 82 } }])
    expect(runShardCli(['--pr', '626', '--under', 'D-80', '--by', 'Eli'], deps)).toBe(1)
    expect(io.err.at(-1)).toContain('D-80 is not in force')
    for (const argv of [[world.shift, '--under', 'D-82'], ['--pr', '626', '--under', '82'], ['--pr', '626', '--under']])
      expect(runShardCli(argv, deps)).toBe(1)
    expect(recorded).toHaveLength(1)
  })

  it('pnpm shard --window issues a window shard for six hours of merges by default, or the term and scope named', () => {
    vi.stubEnv('TZ', 'Asia/Bangkok')
    const world = initWorld()
    const db = openBus(path.join(world.handoff, 'bus.db'))
    const io = captured()
    const deps = shardDeps(world, io, event => appendEvent(db, event))
    expect(runShardCli(['--window', '--by', 'Eli'], deps)).toBe(0)
    expect(runShardCli(['--window', '--hours', '2', '--scope', 'merge+decisions', '--by', 'Eli'], { ...deps, uuid: () => `${SHARD}-all` })).toBe(0)
    expect(busEvents(db)).toEqual([
      { type: SHARD_ISSUED, actor: 'owner', card_id: null, pr: null, payload: { id: SHARD, by: 'Eli', run: null, window: true, scope: 'merge', until: '2026-10-08T15:00:00.000Z' } },
      { type: SHARD_ISSUED, actor: 'owner', card_id: null, pr: null, payload: { id: `${SHARD}-all`, by: 'Eli', run: null, window: true, scope: 'merge+decisions', until: '2026-10-08T11:00:00.000Z' } },
    ])
    expect(io.out[0]).toContain('for the window, scope merge, until 2026-10-08T22:00:00.000+07:00;')
    expect(activeWindowShards(db, RULE_READS, new Date('2026-10-08T12:00:00.000Z')).map(shard => shard.id)).toEqual([SHARD])
    db.close()
  })

  it('pnpm shard --window refuses a target, a term that is not a whole number of hours and an unknown scope, and writes nothing', () => {
    const world = initWorld()
    const io = captured()
    const recorded: unknown[] = []
    const deps = shardDeps(world, io, event => recorded.push(event))
    for (const argv of [['--window', '--card', '726'], ['--window', world.shift], ['--window', '--hours', '0'], ['--window', '--hours', '1.5'], ['--window', '--scope', 'all'], ['--card', '726', '--hours', '2'], ['--stop', '--window'], ['--stop', '--hours', '2']])
      expect(runShardCli([...argv, '--by', 'Eli'], deps)).toBe(1)
    expect(recorded).toEqual([])
    expect(io.err.every(line => line.includes(USAGE))).toBe(true)
  })

  it('stop revokes the shard and the revocation is a bus event', () => {
    const world = initWorld()
    const db = openBus(path.join(world.handoff, 'bus.db'))
    const io = captured()
    const deps = { ...shardDeps(world, io, event => appendEvent(db, event)), activeWindows: (now: Date) => activeWindowShards(db, RULE_READS, now) }
    expect(runShardCli(['--window', '--by', 'Eli'], deps)).toBe(0)
    expect(runShardCli(['--stop'], deps)).toBe(0)
    expect(busEvents(db).at(-1)).toEqual({ type: SHARD_REVOKED, actor: 'owner', card_id: null, pr: null, payload: { id: SHARD } })
    expect(io.out.at(-1)).toBe(`[shard] shard ${SHARD} revoked`)
    expect(activeWindowShards(db, RULE_READS, new Date('2026-10-08T09:30:00.000Z'))).toEqual([])
    expect(runShardCli(['--stop'], deps)).toBe(1)
    expect(io.err.at(-1)).toBe('[shard] no active window shard to revoke')
    db.close()
  })

  it('a window shard past its term expires as a bus event once, and is no longer active', () => {
    const world = initWorld()
    const db = openBus(path.join(world.handoff, 'bus.db'))
    expect(runShardCli(['--window', '--hours', '1', '--by', 'Eli'], shardDeps(world, captured(), event => appendEvent(db, event)))).toBe(0)
    expect(expiredWindowShards(db, RULE_READS, new Date('2026-10-08T09:59:00.000Z'), 'worker:merge:1')).toEqual([])
    const late = new Date('2026-10-08T10:00:00.000Z')
    expect(activeWindowShards(db, RULE_READS, late)).toEqual([])
    const expired = expiredWindowShards(db, RULE_READS, late, 'worker:merge:1')
    expect(expired).toMatchObject([{ type: SHARD_EXPIRED, actor: 'worker:merge:1', payload: { id: SHARD } }])
    for (const event of expired)
      appendEvent(db, event)
    expect(expiredWindowShards(db, RULE_READS, late, 'worker:merge:1')).toEqual([])
    db.close()
  })

  it('the shard script records on the bus it is given, issues only under a decision in force there, and revokes only the window shards still active', () => {
    const { handoff } = initWorld()
    const file = path.join(handoff, 'bus.db')
    const script = (...argv: string[]): { status: number | null, stdout: string, stderr: string } =>
      spawnSync(process.execPath, ['--import', 'tsx', SHARD_ROOT, ...argv], { cwd: REPO, encoding: 'utf8', env: { ...process.env, [BUS_DB_VARIABLE]: file } })
    try {
      const seeded = openBus(file)
      expect(runShardCli(['--window', '--by', 'Eli'], shardDeps({ handoff, shift: handoff }, captured(), event => appendEvent(seeded, event)))).toBe(0)
      appendEvent(seeded, { ts: '2026-10-08T09:00:00.000Z', type: DECISION_RECORDED, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: `${DECISION_RECORDED}:82`, payload: { decision_id: 82, text: '[owner] merge it', scope: [], source: 'owner' }, legacy: false })
      reduce(seeded, 'pending', busProjections())
      const before = busEvents(seeded).length
      seeded.close()

      const refused = script('--pr', '626', '--under', 'D-80', '--by', 'Eli')
      expect(refused.stderr).toContain('D-80 is not in force')
      expect(refused.status).toBe(1)
      expect(script('--pr', '626', '--under', 'D-82', '--by', 'Eli')).toMatchObject({ status: 0, stderr: '' })
      expect(script('--window', '--hours', '1', '--by', 'Eli')).toMatchObject({ status: 0, stderr: '' })
      expect(script('--stop')).toMatchObject({ status: 0, stderr: '' })

      const db = openBus(file)
      const recorded = busEvents(db).slice(before)
      db.close()
      const live = (recorded[1]!.payload as { id: string }).id
      expect(recorded).toMatchObject([
        { type: SHARD_ISSUED, pr: 626, payload: { by: 'Eli', under: 82 } },
        { type: SHARD_ISSUED, pr: null, payload: { by: 'Eli', window: true } },
        { type: SHARD_REVOKED, payload: { id: live } },
      ])
      expect(live).not.toBe(SHARD)
    }
    finally {
      rmSync(handoff, { recursive: true, force: true })
    }
  })

  it('a question in the owner boundary opens an owner wait instead of a shard decision', async () => {
    vi.stubEnv('TZ', 'Asia/Bangkok')
    const r1 = 'may the owner push 03c463cd, which changes .github/workflows/ci.yml?'
    const r1Detail = `${r1} (.github/workflows/ci.yml is R1 and stays the owner's under any shard)`
    const owner = await askedUnderADecisionsShard(asking(r1, { paths: ['.github/workflows/ci.yml'] }))
    expect(owner.outcome).toMatchObject({ kind: 'stopped', reason: QUESTION_OWNER, detail: r1Detail })
    expect(owner.grounds).toEqual([])
    expect(owner.waits).toEqual([{ need: 'decision', text: `card #905 asks: ${r1Detail}`, command: 'construct-answer decide #905 "<decision>"', card_id: 905, state: OPEN_WAIT }])
    const windowOwn = 'may the card also touch .claude/settings.json?'
    const decided = await askedUnderADecisionsShard(asking(windowOwn, { kind: 'claude-config' }))
    expect(decided.outcome).toMatchObject({ kind: 'decided', shard: SHARD, question: windowOwn })
    expect(decided.grounds).toEqual([`window shard ${SHARD} (${DECISIONS_SCOPE}, by Eli, until 2026-10-08T18:00:00.000+07:00) under partial isolation`])
    expect(decided.waits).toEqual([])
  })
})

describe('the window under a shard', () => {
  it('window.md names the owner boundaries under a shard and says R1 does not widen them', () => {
    const rule = readFileSync(path.join(REPO, WINDOW_DOC), 'utf8').split(/\n\s*\n/).find(paragraph => paragraph.startsWith(SHARD_RULE_OPENING))
    expect(rule).toBeDefined()
    const kinds = readOwnerMergeKinds(readFileSync(path.join(REPO, OWNER_MERGES), 'utf8')).map(kind => kind.kind)
    expect(kinds.length).toBeGreaterThan(0)
    for (const name of [...OWNER_BOUNDARIES, ...kinds])
      expect(rule).toContain(`\`${name}\``)
    expect(rule).toContain('version pull request')
    expect(rule).toContain('npm')
    expect(rule).toContain('R1 does not widen these boundaries')
  })
})
