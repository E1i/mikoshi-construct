import type { CardTreeTools } from '../../nodes/answer/card-tree.js'
import type { AnswerOutcome } from '../../nodes/answer/duties/index.js'
import type { Lease } from './bus-fake.js'
import type { MergeBench } from './merge-bench.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parkingFileText } from '../../../src/card/parking.js'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_STARTED, CARD_STOPPED, SCOPE_WIDENED, SHARD_ISSUED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { FreshBaseConflict } from '../../nodes/answer/answer-publication.js'
import { claudeAnswerer } from '../../nodes/answer/answerer.js'
import { CONCEPT_WIDENING_REASON } from '../../nodes/answer/concept-scope.js'
import { DECISIONS_SCOPE } from '../../policy/shards.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { claudeClient } from '../client/claude-client.js'
import { AnswerExecutorOnTheFake as AnswerExecutor } from './answer-detection.js'
import { busOnFakeStore } from './bus-fake.js'
import { ranTheGreenGate } from './gate-stream.js'
import { sha } from './github-fake.js'
import { cardTransitionsOnTheFake, eventsOf, mergeBench } from './merge-bench.js'

const { appendEvent, leaseNext, queueTask } = busOnFakeStore(DatabaseSync, Rejection)

const CARD_ID = 905
const OWNER_MERGES = readFileSync('architecture/owner-merges.md', 'utf8')
const TOUCHED = 'scripts/nodes/answer/answerer.ts'
const IMPORTER = 'scripts/nodes/answer/answer-executor.ts'
const R1_IMPORTER = 'scripts/nodes/close/close-executor.ts'
const FIXTURE = 'scripts/tests/ghosts/watch-fixtures/world.sh'
const TEST_KEYED_RECORD = 'scripts/ci/sandbox-failing.jsonl'
const CLAUDE_FILE = '.claude/rules/answer.md'
const OWNER_IMPORTER = 'scripts/ports/isolation.ts'
const UNRELATED = 'scripts/core/unrelated.ts'
const CREATED = 'scripts/nodes/answer/concept-made.ts'
const CREATED_IMPORTER = 'scripts/nodes/answer/made-reader.ts'
const CREATED_ON_THE_BRANCH = 'scripts/nodes/answer/standalone.ts'
const REGISTRY = ['declarations/modules/node-answer.json', 'scripts/contract/factory/modules.ts']
const Q211_SHAPE = [IMPORTER, FIXTURE, TEST_KEYED_RECORD]

const REPOSITORY: Record<string, string> = {
  'construct.json': `${JSON.stringify({ harness: { command: 'pnpm run quality' }, shift: { prepush: [] } })}\n`,
  [TOUCHED]: 'export const answer = 1\n',
  [IMPORTER]: 'import { answer } from \'./answerer.js\'\n\nexport const executor = answer\n',
  [R1_IMPORTER]: 'import { answer } from \'../answer/answerer.js\'\n\nexport const close = answer\n',
  [FIXTURE]: 'echo world\n',
  [TEST_KEYED_RECORD]: '{}\n',
  [CLAUDE_FILE]: 'rule\n',
  [OWNER_IMPORTER]: 'import { answer } from \'../nodes/answer/answerer.js\'\n\nexport const isolation = answer\n',
  [UNRELATED]: 'export const unrelated = 1\n',
  [CREATED]: 'export const made = 1\n',
  [CREATED_IMPORTER]: 'import { made } from \'./concept-made.js\'\n\nexport const reader = made\n',
}

const benches: MergeBench[] = []
const roots: string[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const made of benches.splice(0))
    made.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function writeInto(worktree: string, files: Record<string, string>): void {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(worktree, file)), { recursive: true })
    writeFileSync(path.join(worktree, file), text)
  }
}

function cardTree(home: string): string {
  const worktree = path.join(home, `mc-${CARD_ID}`)
  writeInto(worktree, REPOSITORY)
  execFileSync('git', ['init', '-q', worktree])
  execFileSync('git', ['-C', worktree, 'add', '-A'])
  execFileSync('git', ['-C', worktree, '-c', 'user.name=bus', '-c', 'user.email=bus@example.invalid', 'commit', '-q', '-m', 'base'])
  execFileSync('git', ['-C', worktree, 'update-ref', 'refs/remotes/origin/main', 'HEAD'])
  return worktree
}

const CARD_TEXT = parkingFileText({ card: `#${CARD_ID} answer-concept [implement/construct/M/cheap/owner] · depends — · blocks —`, branch: `feat/card-${CARD_ID}`, touches: [TOUCHED], creates: [CREATED, CREATED_ON_THE_BRANCH], continue: 'auto', who: 'window', body: 'the answer card' })

interface Answering {
  outcome: AnswerOutcome
  published: string[]
  made: MergeBench
  lease: Lease
}

function FRESH_BASE_CONFLICT(): never {
  throw new FreshBaseConflict({ files: [IMPORTER], failure: null })
}

function eventOf(made: MergeBench, type: string, cardId: number | null, payload: Record<string, unknown>, key: string): void {
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type, actor: 'worker:launch:launch-1', cardId, pr: null, head: null, dedupeKey: key, payload, legacy: false })
}

async function answerLeaving(changed: readonly string[], shard: boolean, publish?: () => void, edits: (spawned: number) => Record<string, string> = () => ({})): Promise<Answering> {
  const made = mergeBench()
  benches.push(made)
  const home = mkdtempSync(path.join(tmpdir(), 'bus-answer-concept-'))
  roots.push(home)
  const worktree = cardTree(home)
  const now = made.clock.now()
  if (shard)
    eventOf(made, SHARD_ISSUED, null, { id: 'ws-1', by: 'Eli', scope: DECISIONS_SCOPE, until: new Date(now.getTime() + 3_600_000).toISOString(), window: 1 }, `${SHARD_ISSUED}:ws-1`)
  eventOf(made, CARD_ADMITTED, CARD_ID, { card: `#${CARD_ID}`, lane: 'lane-1', text: CARD_TEXT, textSha: textSha(CARD_TEXT) }, `${CARD_ADMITTED}:body:${CARD_ID}`)
  eventOf(made, CARD_STARTED, CARD_ID, { session: 'card-session-1', worktree, branch: `feat/card-${CARD_ID}`, base: sha('1') }, `${CARD_STARTED}:${CARD_ID}`)
  eventOf(made, CARD_STOPPED, CARD_ID, { reason: 'question.agent', detail: 'the importers follow the renamed exports' }, `${CARD_STOPPED}:${CARD_ID}`)
  const stop = Number((made.db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(CARD_STOPPED) as { id: number }).id)
  made.tick()
  const reduced = made.clock.now().toISOString()
  queueTask(made.db, reduced, { queue: 'answer', cardId: CARD_ID, stop })
  const lease = leaseNext(made.db, pullRequests(made.db), reduced, 'answer', 'worker:answer:worker-1') as Lease
  const published: string[] = []
  let spawned = 0
  const answerer = claudeAnswerer(path.join(home, 'answers'), {
    client: claudeClient,
    cardText: () => CARD_TEXT,
    available: () => true,
    remoteHead: () => published.length === 0 ? sha('a') : sha('e'),
    spawn: async (run) => {
      writeInto(worktree, Object.fromEntries([TOUCHED, ...changed].map(file => [file, `${REPOSITORY[file] ?? ''}// answered\n`])))
      spawned += 1
      writeInto(worktree, edits(spawned))
      ranTheGreenGate(run)
      writeFileSync(run.stdoutPath, `${JSON.stringify({ type: 'result', subtype: 'success', result: 'answered' })}\n`)
      return 0
    },
    newSession: () => 'new-session',
    now: Date.now,
    publish: (card) => {
      publish?.()
      published.push(card.branch)
    },
    pending: () => [TOUCHED, ...changed],
  })
  const trees: CardTreeTools = { home, exists: existsSync, branchOf: card => `feat/card-${card}`, recreate: () => {}, bringTo: () => {} }
  const executor = new AnswerExecutor({ cards: cardTransitionsOnTheFake(), silentMs: SILENT_MS, db: made.db, answerer, ownerMerges: () => OWNER_MERGES, clock: made.clock.now, trees, dirty: () => false, liveSession: () => null, prepare: () => {} })
  return { outcome: await executor.answer(lease), published, made, lease }
}

function widenedKeys(made: MergeBench): string[] {
  return (made.db.prepare('SELECT dedupe_key FROM events WHERE type = ?').all(SCOPE_WIDENED) as { dedupe_key: string }[]).map(row => row.dedupe_key)
}

describe('an answer widens within the card\'s concept (D-360, D-371, D-441 (1))', () => {
  it('under a window shard the Q211 shape commits, pushes and records scope.widened without a stop', async () => {
    const { outcome, published, made } = await answerLeaving(Q211_SHAPE, true)

    expect(outcome).toMatchObject({ kind: 'answered', head: sha('e') })
    expect(published).toEqual([`feat/card-${CARD_ID}`])
    expect(eventsOf(made.db, SCOPE_WIDENED)).toEqual([{ paths: Q211_SHAPE, admission: expect.any(Number) as unknown, detail: CONCEPT_WIDENING_REASON }])
    expect(eventsOf(made.db, CARD_ANSWERED)).toHaveLength(1)
    expect(eventsOf(made.db, CARD_STOPPED)).toHaveLength(1)
  })

  it('the concept widening is recorded once per lease, keyed by its task and lease generation', async () => {
    const { made, lease } = await answerLeaving(Q211_SHAPE, true)

    expect(widenedKeys(made)).toEqual([`${SCOPE_WIDENED}:concept:${lease.taskKey}:${lease.leaseGen}`])
  })

  it('an importer of a file the card creates is within the concept', async () => {
    const { outcome, published, made } = await answerLeaving([CREATED_IMPORTER], true)

    expect(outcome).toMatchObject({ kind: 'answered' })
    expect(published).toEqual([`feat/card-${CARD_ID}`])
    expect(eventsOf(made.db, SCOPE_WIDENED)).toEqual([{ paths: [CREATED_IMPORTER], admission: expect.any(Number) as unknown, detail: CONCEPT_WIDENING_REASON }])
  })

  it('the registry row of a file the card creates widens once the change adds that file, whatever it imports', async () => {
    const standalone = { [CREATED_ON_THE_BRANCH]: 'export const standalone = 1\n' }
    const { outcome, made } = await answerLeaving(REGISTRY, true, undefined, () => standalone)

    expect(outcome).toMatchObject({ kind: 'answered' })
    expect(eventsOf(made.db, SCOPE_WIDENED)).toEqual([{ paths: REGISTRY, admission: expect.any(Number) as unknown, detail: CONCEPT_WIDENING_REASON }])
  })

  it('the registry row and a file that imports no touch widen too, with or without a window shard', async () => {
    for (const shard of [true, false]) {
      const { outcome, published, made } = await answerLeaving([...REGISTRY, UNRELATED], shard)

      expect(outcome).toMatchObject({ kind: 'answered' })
      expect(published).toEqual([`feat/card-${CARD_ID}`])
      expect(eventsOf(made.db, SCOPE_WIDENED)).toEqual([{ paths: [...REGISTRY, UNRELATED], admission: expect.any(Number) as unknown, detail: CONCEPT_WIDENING_REASON }])
    }
  })

  it('a push that hits a fresh-base conflict records no concept widening', async () => {
    const { published, made } = await answerLeaving(Q211_SHAPE, true, FRESH_BASE_CONFLICT)

    expect(published).toEqual([])
    expect(eventsOf(made.db, SCOPE_WIDENED)).toEqual([])
  })

  it('under a window shard a .claude file, an owner path or an R1 path still stops the answer', async () => {
    for (const refused of [CLAUDE_FILE, OWNER_IMPORTER, R1_IMPORTER]) {
      const { outcome, published, made } = await answerLeaving([...Q211_SHAPE, refused], true)

      expect(outcome).toMatchObject({ kind: 'stopped', reason: 'question.owner' })
      expect((outcome as { detail: string }).detail).toContain(`left changes to ${refused}, outside`)
      expect(published).toEqual([])
      expect(eventsOf(made.db, SCOPE_WIDENED)).toEqual([])
    }
  })

  it('without a window shard the Q211 shape widens the same way (D-441 (1))', async () => {
    const { outcome, published, made } = await answerLeaving(Q211_SHAPE, false)

    expect(outcome).toMatchObject({ kind: 'answered', head: sha('e') })
    expect(published).toEqual([`feat/card-${CARD_ID}`])
    expect(eventsOf(made.db, SCOPE_WIDENED)).toEqual([{ paths: Q211_SHAPE, admission: expect.any(Number) as unknown, detail: CONCEPT_WIDENING_REASON }])
  })

  it('without a window shard a .claude file, an owner path or an R1 path still stops the answer', async () => {
    for (const refused of [CLAUDE_FILE, OWNER_IMPORTER, R1_IMPORTER]) {
      const { outcome, published } = await answerLeaving([IMPORTER, refused], false)

      expect(outcome).toMatchObject({ kind: 'stopped', reason: 'question.owner' })
      expect((outcome as { detail: string }).detail).toContain(`left changes to ${refused}, outside`)
      expect(published).toEqual([])
    }
  })
})

const MISSING_IMPORT = { [TOUCHED]: 'import { gone } from \'./gone.js\'\n\nexport const answer = gone\n' }

describe('an answer head whose changed file imports a module the tree does not hold is not pushed (#2728)', () => {
  it('the answer stops on a question naming the missing path and publishes nothing', async () => {
    const { outcome, published } = await answerLeaving([IMPORTER], true, undefined, () => MISSING_IMPORT)

    expect(published).toEqual([])
    expect(outcome).not.toMatchObject({ kind: 'answered' })
    expect(JSON.stringify(outcome)).toContain('scripts/nodes/answer/gone.js')
  })

  it('a merge session after a fresh-base conflict is checked again before its push', async () => {
    let pushes = 0
    const conflictOnce = (): void => {
      pushes += 1
      if (pushes === 1)
        FRESH_BASE_CONFLICT()
    }
    const { outcome, published } = await answerLeaving([IMPORTER], true, conflictOnce, spawned => spawned >= 2 ? MISSING_IMPORT : {})

    expect(published).toEqual([])
    expect(JSON.stringify(outcome)).toContain('scripts/nodes/answer/gone.js')
  })
})
