import type { Answered, Answerer } from '../../../nodes/answer/answerer-contract.js'
import type { CardTreeTools } from '../../../nodes/answer/card-tree.js'
import type { AnswerOutcome } from '../../../nodes/answer/duties/index.js'
import type { Lease } from '../../bus/bus-fake.js'
import type { MergeBench } from '../../bus/merge-bench.js'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { textSha } from '../../../../src/card/text-sha.js'
import { PREPUSH_COMMAND } from '../../../ci/prepush.js'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_STARTED, CARD_STOPPED, GATE_RUN, OWNER_WAIT_OPENED, SCOPE_WIDENED } from '../../../core/events/events.js'
import { Rejection } from '../../../core/events/stored-event.js'
import { all as pullRequests } from '../../../core/pr/pr-readings.js'
import { GATE_SKIPPED, gateDecisionOfRound, ROUND_GATE_DECISION } from '../../../nodes/answer/answer-executor.js'
import { KNOWN_VIOLATIONS } from '../../../nodes/answer/answer-tree-scope.js'
import { realAnswererTools } from '../../../nodes/answer/answerer-tools.js'
import { claudeAnswerer } from '../../../nodes/answer/answerer.js'
import { EditWatch } from '../../../nodes/answer/stream-edits.js'
import { processGit } from '../../../ports/git.js'
import { InMemoryProcessTable } from '../../../ports/process-table.js'
import { SILENT_MS } from '../../../supervisor/liveness-sites.js'
import { AnswerExecutorOnTheFake as AnswerExecutor } from '../../bus/answer-detection.js'
import { answererBusOnFakeStore, busOnFakeStore } from '../../bus/bus-fake.js'
import { sha } from '../../bus/github-fake.js'
import { cardTransitionsOnTheFake, eventsOf, mergeBench } from '../../bus/merge-bench.js'
import { claudeClient } from '../../client/claude-client.js'
import { asking } from '../question-report.js'

const ANSWER_BUS = answererBusOnFakeStore(DatabaseSync, Rejection, cardTransitionsOnTheFake().bus)
const { appendEvent, leaseNext, queueTask } = busOnFakeStore(DatabaseSync, Rejection)

const TYPECHECK = 'pnpm typecheck'
const ROUND = sha('b')
const GATE = [TYPECHECK, `${PREPUSH_COMMAND} --round ${ROUND}`]
const TOUCHED = 'scripts/nodes/answer/answerer.ts'
const OUTSIDE = 'scripts/nodes/close/close-executor.ts'

const OUTSIDE_TOO = 'scripts/release/version-pr-guard.ts'

const BASH_WRITE = 24700
const STALE_OUTSIDE = 24701
const GROWN_BASELINE = 24702
const DRAINS_AFTER_STOP = 24703
const INSIDE_THE_CLOSURE = 24704
const PASSING_GATE = GATE.map(command => ({ command, isError: false }))

interface Write { tool: 'Edit' | 'MultiEdit' | 'NotebookEdit' | 'Write' | 'Bash', file: string }

interface Fixture { closure?: readonly string[], stale?: readonly string[], edits: readonly Write[], gate: readonly { command: string, isError: boolean }[], mode: string, drainsAfterStop?: boolean }

const FIXTURES: Record<number, Fixture> = {
  2452: { edits: [{ tool: 'Edit', file: TOUCHED }], gate: PASSING_GATE, mode: 'green' },
  2459: { edits: [{ tool: 'Edit', file: TOUCHED }], gate: PASSING_GATE.slice(0, 1), mode: GATE_SKIPPED },
  2470: { edits: [{ tool: 'Edit', file: TOUCHED }, { tool: 'Edit', file: OUTSIDE }], gate: PASSING_GATE, mode: GATE_SKIPPED },
  [BASH_WRITE]: { edits: [{ tool: 'Edit', file: TOUCHED }, { tool: 'Bash', file: OUTSIDE }], gate: PASSING_GATE, mode: GATE_SKIPPED },
  [STALE_OUTSIDE]: { stale: [OUTSIDE], edits: [{ tool: 'Edit', file: TOUCHED }, { tool: 'Bash', file: TOUCHED }], gate: PASSING_GATE, mode: 'green' },
  [GROWN_BASELINE]: { edits: [{ tool: 'Edit', file: TOUCHED }, { tool: 'Edit', file: KNOWN_VIOLATIONS }], gate: PASSING_GATE, mode: 'green' },
  [INSIDE_THE_CLOSURE]: { closure: [OUTSIDE_TOO], edits: [{ tool: 'Edit', file: TOUCHED }, { tool: 'Edit', file: OUTSIDE_TOO }], gate: PASSING_GATE, mode: 'green' },
  [DRAINS_AFTER_STOP]: { edits: [{ tool: 'Edit', file: TOUCHED }, { tool: 'Edit', file: OUTSIDE }, { tool: 'Edit', file: OUTSIDE_TOO }, { tool: 'Edit', file: OUTSIDE }], gate: PASSING_GATE, mode: GATE_SKIPPED, drainsAfterStop: true },
}

function inputOf(write: Write, worktree: string): Record<string, unknown> {
  if (write.tool === 'Bash')
    return { command: `pnpm exec tsx scripts/render.ts --out ${write.file}` }
  return write.tool === 'NotebookEdit' ? { notebook_path: path.join(worktree, write.file) } : { file_path: path.join(worktree, write.file) }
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

function toolUse(id: string, name: string, input: Record<string, unknown>): string {
  return JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input }] } })
}

function toolResult(id: string, isError: boolean): string {
  return JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content: 'ok' }] } })
}

interface Round {
  outcome: AnswerOutcome
  published: number
  gateLinesSent: number
  aborted: boolean
  made: MergeBench
}

async function roundOf(card: number): Promise<Round> {
  const fixture = FIXTURES[card]!
  const made = mergeBench()
  benches.push(made)
  const trees = mkdtempSync(path.join(tmpdir(), 'answer-edit-'))
  roots.push(trees)
  const worktree = path.join(trees, `mc-${card}`)
  mkdirSync(worktree)
  writeFileSync(path.join(worktree, 'construct.json'), `${JSON.stringify({ harness: { command: 'pnpm run quality' }, shift: { prepush: [TYPECHECK, PREPUSH_COMMAND] } })}\n`)
  const ts = made.clock.now().toISOString()
  const text = `card: #${card} card-${card} [implement/construct/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${card}\ntouches: ${TOUCHED}\ncontinue: stop\nwho: shift\n\nAnswer it.\n`
  appendEvent(made.db, { ts, type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: card, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:body:${card}`, payload: { card: `#${card}`, lane: 'lane-1', text, textSha: textSha(text), ...(fixture.closure === undefined ? {} : { closure: [...fixture.closure], ownerPlan: [] }) }, legacy: false })
  appendEvent(made.db, { ts, type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: card, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${card}`, payload: { session: 'card-session-1', worktree, branch: `feat/card-${card}`, base: sha('1') }, legacy: false })
  appendEvent(made.db, { ts, type: CARD_STOPPED, actor: 'worker:launch:launch-1', cardId: card, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${card}`, payload: { reason: 'question.agent', detail: 'a question' }, legacy: false })
  const stop = Number((made.db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(CARD_STOPPED) as { id: number }).id)
  made.tick()
  queueTask(made.db, ts, { queue: 'answer', cardId: card, stop })
  const lease = (): Lease => leaseNext(made.db, pullRequests(made.db), ts, 'answer', 'worker:answer:worker-1')!
  const written: string[] = [...(fixture.stale ?? [])]
  let published = 0
  let gateLinesSent = 0
  let aborted = false
  const answerer = claudeAnswerer(path.join(trees, 'answers'), {
    client: claudeClient,
    cardText: () => null,
    available: () => true,
    remoteHead: () => sha('a'),
    localHead: () => ROUND,
    pending: () => [...written],
    spawn: async (run) => {
      const lines: string[] = []
      const send = (line: string): void => {
        lines.push(line)
        run.onLine?.(line)
      }
      for (const [at, write] of fixture.edits.entries()) {
        send(toolUse(`e${at}`, write.tool, inputOf(write, worktree)))
        if (!written.includes(write.file))
          written.push(write.file)
        send(toolResult(`e${at}`, false))
        if (run.signal?.aborted === true && fixture.drainsAfterStop !== true) {
          aborted = true
          writeFileSync(run.stdoutPath, `${lines.join('\n')}\n`)
          return 1
        }
      }
      if (run.signal?.aborted === true) {
        aborted = true
        writeFileSync(run.stdoutPath, `${lines.join('\n')}\n`)
        return 1
      }
      for (const [at, result] of fixture.gate.entries()) {
        gateLinesSent += 1
        send(toolUse(`g${at}`, 'Bash', { command: result.command }))
        send(toolResult(`g${at}`, result.isError))
      }
      writeFileSync(run.stdoutPath, `${lines.join('\n')}\n`)
      return 0
    },
    newSession: () => 'new-session-1',
    now: Date.now,
    publish: () => {
      published += 1
    },
  })
  const cardTrees: CardTreeTools = { home: trees, exists: existsSync, branchOf: pr => `feat/card-${pr}`, recreate: () => {}, bringTo: () => {} }
  const executor = new AnswerExecutor({ cards: cardTransitionsOnTheFake(), silentMs: SILENT_MS, db: made.db, answerer, ownerMerges: () => '', clock: made.clock.now, trees: cardTrees, liveSession: () => null, prepare: () => null, dirty: () => true, localHead: () => sha('a'), changedInTheTree: () => [...written] })
  return { outcome: await executor.answer(lease()), published, gateLinesSent, aborted, made }
}

function gateDecisions(made: MergeBench): Record<string, unknown>[] {
  return eventsOf(made.db, GATE_RUN).filter(payload => payload.source === ROUND_GATE_DECISION)
}

describe('an answer round checks its touches at the edit', () => {
  it('an edit outside the touches is caught at the edit and no gate runs on it', async () => {
    const { outcome, published, gateLinesSent, aborted, made } = await roundOf(2470)
    expect(aborted).toBe(true)
    expect(gateLinesSent).toBe(0)
    expect(published).toBe(0)
    expect(eventsOf(made.db, CARD_ANSWERED)).toEqual([])
    expect(outcome).not.toMatchObject({ kind: 'answered' })
    expect(JSON.stringify(outcome)).toContain(OUTSIDE)
    const inside = await roundOf(2452)
    expect(inside.aborted).toBe(false)
    expect(inside.gateLinesSent).toBe(GATE.length)
    expect(inside.published).toBe(1)
  })

  it('an edit outside the touches but inside the closure recorded at admission is not caught, and the round publishes', async () => {
    const { outcome, aborted, gateLinesSent, published } = await roundOf(INSIDE_THE_CLOSURE)
    expect(aborted).toBe(false)
    expect(gateLinesSent).toBe(GATE.length)
    expect(published).toBe(1)
    expect(JSON.stringify(outcome)).not.toContain(OUTSIDE_TOO)
  })

  it('a write outside the touches made through a Bash command is caught when that command ends, before the gate', async () => {
    const { outcome, published, gateLinesSent, aborted } = await roundOf(BASH_WRITE)
    expect(aborted).toBe(true)
    expect(gateLinesSent).toBe(0)
    expect(published).toBe(0)
    expect(JSON.stringify(outcome)).toContain(OUTSIDE)
  })

  it('an outside path already pending before the session does not stop it on an edit inside the touches', async () => {
    const { aborted, gateLinesSent } = await roundOf(STALE_OUTSIDE)
    expect(aborted).toBe(false)
    expect(gateLinesSent).toBe(GATE.length)
  })

  it('a grown violation baseline written at the edit is left to the after-session violation path, not stopped as an outside touch', async () => {
    const { outcome, aborted, gateLinesSent } = await roundOf(GROWN_BASELINE)
    expect(aborted).toBe(false)
    expect(gateLinesSent).toBe(GATE.length)
    expect(outcome).not.toMatchObject({ kind: 'technical', reason: 'outside_touches' })
  })

  it('a session already stopped at an outside edit is judged once, and its stop names each outside path once', async () => {
    const { outcome, aborted, gateLinesSent, published } = await roundOf(DRAINS_AFTER_STOP)
    expect(aborted).toBe(true)
    expect(gateLinesSent).toBe(0)
    expect(published).toBe(0)
    const told = JSON.stringify(outcome)
    expect(told.split(OUTSIDE)).toHaveLength(2)
    expect(told).not.toContain(OUTSIDE_TOO)
  })

  it('an edit reported under the resolved real path of a symlinked tree is still caught at the edit', () => {
    const trees = mkdtempSync(path.join(tmpdir(), 'answer-link-'))
    roots.push(trees)
    const real = path.join(trees, 'real')
    mkdirSync(real)
    const linked = path.join(trees, 'linked')
    symlinkSync(real, linked)
    const watch = new EditWatch(linked, () => [])
    watch.written(toolUse('r', 'Write', { file_path: path.join(realpathSync(real), 'src/r.ts') }))
    expect(watch.written(toolResult('r', false))).toEqual(['src/r.ts'])
    watch.written(toolUse('l', 'Edit', { file_path: path.join(linked, 'src/l.ts') }))
    expect(watch.written(toolResult('l', false))).toEqual(['src/l.ts'])
  })

  it('reads a written path from the stream only once the edit lands inside the tree', () => {
    const watch = new EditWatch('/trees/mc-1', () => [])
    expect(watch.written(toolUse('a', 'Write', { file_path: '/trees/mc-1/src/x.ts' }))).toEqual([])
    expect(watch.written(toolResult('a', false))).toEqual(['src/x.ts'])
    watch.written(toolUse('b', 'Edit', { file_path: '/trees/mc-1/src/y.ts' }))
    expect(watch.written(toolResult('b', true))).toEqual([])
    watch.written(toolUse('c', 'Write', { file_path: '/elsewhere/owner.txt' }))
    expect(watch.written(toolResult('c', false))).toEqual([])
    watch.written(toolUse('d', 'Bash', { command: 'pnpm lint' }))
    expect(watch.written(toolResult('d', false))).toEqual([])
    watch.written(toolUse('m', 'MultiEdit', { file_path: '/trees/mc-1/src/m.ts' }))
    expect(watch.written(toolResult('m', false))).toEqual(['src/m.ts'])
    watch.written(toolUse('n', 'NotebookEdit', { notebook_path: '/trees/mc-1/docs/n.ipynb' }))
    expect(watch.written(toolResult('n', false))).toEqual(['docs/n.ipynb'])
  })

  it('a Bash command ending reads the paths that appeared in the tree since the last check, and only those', () => {
    const pending = ['old/stale.json']
    const watch = new EditWatch('/trees/mc-1', () => [...pending])
    watch.written(toolUse('s', 'Bash', { command: 'pnpm lint:fix' }))
    pending.push('src/fixed.ts')
    expect(watch.written(toolResult('s', true))).toEqual(['src/fixed.ts'])
    watch.written(toolUse('t', 'Bash', { command: 'pnpm lint' }))
    expect(watch.written(toolResult('t', false))).toEqual([])
  })
})

describe('every answer round records its gate decision', () => {
  it('every answer round records its gate decision', async () => {
    for (const card of [2452, 2459, 2470] as const) {
      const { made } = await roundOf(card)
      const decisions = gateDecisions(made)
      expect(decisions, `card #${card}`).toHaveLength(1)
      expect(decisions[0], `card #${card}`).toMatchObject({ source: ROUND_GATE_DECISION, mode: FIXTURES[card].mode, reason: expect.any(String), round: expect.any(String) })
      expect(String(decisions[0]!.reason).length).toBeGreaterThan(0)
    }
    const green = gateDecisions((await roundOf(2452)).made)[0]!
    for (const command of GATE)
      expect(String(green.reason)).toContain(command)
    expect(gateDecisionOfRound({ session: 's', resumed: false, before: null, after: null, owner: null, gateDecision: 'green', gate: GATE }).reason).toContain(TYPECHECK)
    expect(gateDecisionOfRound({ session: 's', resumed: false, before: null, after: null, owner: asking('why'), gateDecision: null })).toMatchObject({ mode: GATE_SKIPPED, reason: expect.stringContaining('asked the owner') })
    expect(gateDecisionOfRound({ session: 's', resumed: false, before: null, after: null, owner: null, gateDecision: 'undeclared' })).toEqual({ mode: 'undeclared', reason: 'the tree declares no gate command, so none ran' })
    expect(gateDecisionOfRound({ session: 's', resumed: false, before: null, after: null, owner: null, atContextWarn: true, gateDecision: null, gate: GATE })).toMatchObject({ mode: GATE_SKIPPED, reason: expect.stringContaining('ended at the context warn') })
    expect(gateDecisionOfRound({ kind: 'technical', reason: 'outside_touches', detail: OUTSIDE })).toMatchObject({ mode: GATE_SKIPPED, reason: expect.stringContaining(OUTSIDE) })
  })
})

const PROBE = 'scripts/zz-gate-probe.ts'
const NAMED_PROBE = 'scripts/contract/zz-probe.ts'

const HELPER = 'scripts/zz-gate-helper.ts'
const IMPORTS_HELPER = 'import \'./zz-gate-helper.js\'\n'
const IMPORTS_PROBE = 'import \'./zz-gate-probe.js\'\n'

interface ProbeFixture { edits: readonly string[], names?: string, texts?: Record<string, string> }

const PROBE_FIXTURES: Record<number, ProbeFixture> = {
  2539: { edits: [TOUCHED, PROBE] },
  2537: { edits: [TOUCHED, NAMED_PROBE], names: 'scripts/contract/**' },
  2540: { edits: [TOUCHED, HELPER, PROBE], texts: { [PROBE]: IMPORTS_HELPER } },
  2541: { edits: [TOUCHED, HELPER, PROBE], texts: { [PROBE]: IMPORTS_HELPER, [HELPER]: IMPORTS_PROBE } },
  2542: { edits: [TOUCHED, HELPER, PROBE], texts: { [PROBE]: IMPORTS_HELPER, [TOUCHED]: 'import \'../../zz-gate-helper.js\'\n' } },
}

interface ProbeRound {
  outcome: AnswerOutcome
  answered: Answered | null
  messages: string[]
  aborted: boolean
  worktree: string
  made: MergeBench
}

function committedTree(worktree: string): void {
  mkdirSync(worktree, { recursive: true })
  writeFileSync(path.join(worktree, 'construct.json'), `${JSON.stringify({ harness: { command: 'pnpm run quality' }, shift: { prepush: [TYPECHECK, PREPUSH_COMMAND] } })}\n`)
  for (const file of [TOUCHED, OUTSIDE]) {
    mkdirSync(path.dirname(path.join(worktree, file)), { recursive: true })
    writeFileSync(path.join(worktree, file), 'base\n')
  }
  const git = (args: string[]): string => processGit.read(worktree, ['-c', 'user.name=bus', '-c', 'user.email=bus@example.invalid', '-c', 'commit.gpgsign=false', ...args])
  git(['init', '-q'])
  git(['add', '-A'])
  git(['commit', '-q', '-m', 'base'])
  git(['update-ref', 'refs/remotes/origin/main', 'HEAD'])
}

async function probeRoundOf(card: number): Promise<ProbeRound> {
  const fixture = PROBE_FIXTURES[card]!
  const made = mergeBench()
  benches.push(made)
  const trees = mkdtempSync(path.join(tmpdir(), 'answer-probe-'))
  roots.push(trees)
  const worktree = path.join(trees, `mc-${card}`)
  committedTree(worktree)
  const ts = made.clock.now().toISOString()
  const text = `card: #${card} card-${card} [implement/construct/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${card}\ntouches: ${TOUCHED}\ncontinue: stop\nwho: shift\n\nAnswer it.${fixture.names === undefined ? '' : ` Keep ${fixture.names} as it is.`}\n`
  appendEvent(made.db, { ts, type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: card, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:body:${card}`, payload: { card: `#${card}`, lane: 'lane-1', text, textSha: textSha(text) }, legacy: false })
  appendEvent(made.db, { ts, type: CARD_STARTED, actor: 'worker:launch:launch-1', cardId: card, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${card}`, payload: { session: 'card-session-1', worktree, branch: `feat/card-${card}`, base: sha('1') }, legacy: false })
  appendEvent(made.db, { ts, type: CARD_STOPPED, actor: 'worker:launch:launch-1', cardId: card, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${card}`, payload: { reason: 'question.agent', detail: 'a question' }, legacy: false })
  const stop = Number((made.db.prepare('SELECT max(id) AS id FROM events WHERE type = ?').get(CARD_STOPPED) as { id: number }).id)
  made.tick()
  queueTask(made.db, ts, { queue: 'answer', cardId: card, stop })
  const lease = (): Lease => leaseNext(made.db, pullRequests(made.db), ts, 'answer', 'worker:answer:worker-1')!
  const written: string[] = []
  const pending = (): string[] => written.filter(file => existsSync(path.join(worktree, file)))
  const messages: string[] = []
  let aborted = false
  let answered: Answered | null = null
  const session = claudeAnswerer(path.join(trees, 'answers'), {
    client: claudeClient,
    cardText: () => text,
    available: () => true,
    remoteHead: () => messages.length === 0 ? sha('a') : sha('c'),
    localHead: () => ROUND,
    pending,
    probeTree: realAnswererTools(ANSWER_BUS, claudeClient, path.join(trees, 'bus.db'), () => null, {}, new InMemoryProcessTable({}), () => new Date()).probeTree,
    spawn: async (run) => {
      const lines: string[] = []
      const send = (line: string): void => {
        lines.push(line)
        run.onLine?.(line)
      }
      for (const [at, file] of fixture.edits.entries()) {
        send(toolUse(`e${at}`, 'Write', { file_path: path.join(worktree, file) }))
        mkdirSync(path.dirname(path.join(worktree, file)), { recursive: true })
        writeFileSync(path.join(worktree, file), fixture.texts?.[file] ?? 'written\n')
        written.push(file)
        send(toolResult(`e${at}`, false))
        if (run.signal?.aborted === true) {
          aborted = true
          writeFileSync(run.stdoutPath, `${lines.join('\n')}\n`)
          return 1
        }
      }
      for (const [at, result] of PASSING_GATE.entries()) {
        send(toolUse(`g${at}`, 'Bash', { command: result.command }))
        send(toolResult(`g${at}`, result.isError))
      }
      writeFileSync(run.stdoutPath, `${lines.join('\n')}\n`)
      return 0
    },
    newSession: () => 'new-session-1',
    now: Date.now,
    publish: (_card, message) => {
      messages.push(message)
    },
  })
  const answerer: Answerer = async (request) => {
    answered = await session(request)
    return answered
  }
  const cardTrees: CardTreeTools = { home: trees, exists: existsSync, branchOf: pr => `feat/card-${pr}`, recreate: () => {}, bringTo: () => {} }
  const executor = new AnswerExecutor({ cards: cardTransitionsOnTheFake(), silentMs: SILENT_MS, db: made.db, answerer, ownerMerges: () => '', clock: made.clock.now, trees: cardTrees, liveSession: () => null, prepare: () => null, dirty: () => false, localHead: () => sha('a'), changedInTheTree: pending })
  return { outcome: await executor.answer(lease()), answered, messages, aborted, worktree, made }
}

describe('an answer round leaves no probe file', () => {
  it('a round whose session created the untracked scripts/zz-gate-probe.ts outside the touches removes it, commits the rest naming it, records it in Answered.removedProbes and opens no owner question', async () => {
    const probed = await probeRoundOf(2539)
    expect(probed.aborted).toBe(false)
    expect(existsSync(path.join(probed.worktree, PROBE))).toBe(false)
    expect(existsSync(path.join(probed.worktree, TOUCHED))).toBe(true)
    expect(probed.messages).toHaveLength(1)
    expect(probed.messages[0]).toContain(PROBE)
    expect(probed.answered?.removedProbes).toEqual([PROBE])
    expect(probed.outcome).toMatchObject({ kind: 'answered' })
    expect(eventsOf(probed.made.db, CARD_ANSWERED)).toHaveLength(1)
    expect(eventsOf(probed.made.db, OWNER_WAIT_OPENED)).toEqual([])
  })

  it('a scratch file only another scratch file imports is removed with it, and one a touched file imports stays', async () => {
    for (const card of [2540, 2541]) {
      const both = await probeRoundOf(card)
      expect([...both.answered?.removedProbes ?? []].sort(), `card #${card}`).toEqual([HELPER, PROBE])
      expect([HELPER, PROBE].filter(file => existsSync(path.join(both.worktree, file)))).toEqual([])
      expect(both.outcome).toMatchObject({ kind: 'answered' })
      expect(eventsOf(both.made.db, SCOPE_WIDENED)).toEqual([])
    }
    const used = await probeRoundOf(2542)
    expect(used.answered?.removedProbes).toEqual([PROBE])
    expect(existsSync(path.join(used.worktree, HELPER))).toBe(true)
    expect(eventsOf(used.made.db, SCOPE_WIDENED)).toMatchObject([{ paths: [HELPER] }])
  })

  it('a file the session created inside a path the card names is no probe: it stays in the tree and the round widens it by name', async () => {
    const named = await probeRoundOf(2537)
    expect(named.aborted).toBe(false)
    expect(named.messages).toHaveLength(1)
    expect(existsSync(path.join(named.worktree, NAMED_PROBE))).toBe(true)
    expect(named.answered?.removedProbes).toBeUndefined()
    expect(named.outcome).toMatchObject({ kind: 'answered' })
    expect(eventsOf(named.made.db, SCOPE_WIDENED)).toMatchObject([{ paths: [NAMED_PROBE] }])
  })
})
