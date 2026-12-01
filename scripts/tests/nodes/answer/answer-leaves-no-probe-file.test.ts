import type { Lease } from '../../../core/lease.js'
import type { AnswerOutcome } from '../../../nodes/answer/duties/index.js'
import type { CardTreeTools } from '../../../ports/card-tree.js'
import type { MergeBench } from '../../bus/merge-bench.js'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { textSha } from '../../../../src/card/text-sha.js'
import { PREPUSH_COMMAND } from '../../../ci/prepush.js'
import { appendEvent } from '../../../core/db.js'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_STARTED, CARD_STOPPED, OWNER_WAIT_OPENED } from '../../../core/events.js'
import { leaseNext } from '../../../core/lease.js'
import { all as pullRequests } from '../../../core/pr-readings.js'
import { queueTask } from '../../../core/queue.js'
import { AnswerExecutor } from '../../../nodes/answer/answer-executor.js'
import { claudeAnswerer } from '../../../nodes/answer/answerer.js'
import { gitProbeTree, ProbeWatch } from '../../../nodes/answer/stream-edits.js'
import { processGit } from '../../../ports/git.js'
import { cardTransitions } from '../../../supervisor/composition.js'
import { SILENT_MS } from '../../../supervisor/liveness-sites.js'
import { sha } from '../../bus/github-fake.js'
import { eventsOf, mergeBench } from '../../bus/merge-bench.js'
import { claudeClient } from '../../client/claude-client.js'

const TYPECHECK = 'pnpm typecheck'
const ROUND = sha('b')
const GATE = [TYPECHECK, `${PREPUSH_COMMAND} --round ${ROUND}`]
const TOUCHED = 'scripts/nodes/answer/answerer.ts'
const TRACKED_OUTSIDE = 'board-page/ui-version.json'
const PROBE = 'scripts/zz-gate-probe.ts'
const NAMED_PROBE = 'scripts/contract/zz-probe.ts'

interface Fixture { edits: readonly string[], names?: string }

const FIXTURES: Record<number, Fixture> = {
  2539: { edits: [TOUCHED, PROBE] },
  2537: { edits: [TOUCHED, NAMED_PROBE], names: 'scripts/contract/**' },
  2470: { edits: [TOUCHED, TRACKED_OUTSIDE] },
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

function toolUse(id: string, input: Record<string, unknown>): string {
  return JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Write', input }] } })
}

function bashUse(id: string, command: string): string {
  return JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } })
}

function toolResult(id: string): string {
  return JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: false, content: 'ok' }] } })
}

function gitTree(worktree: string): void {
  mkdirSync(worktree, { recursive: true })
  writeFileSync(path.join(worktree, 'construct.json'), `${JSON.stringify({ harness: { command: 'pnpm run quality' }, shift: { prepush: [TYPECHECK, PREPUSH_COMMAND] } })}\n`)
  for (const file of [TOUCHED, TRACKED_OUTSIDE]) {
    mkdirSync(path.dirname(path.join(worktree, file)), { recursive: true })
    writeFileSync(path.join(worktree, file), 'base\n')
  }
  const git = (args: string[]): string => processGit.read(worktree, ['-c', 'user.name=bus', '-c', 'user.email=bus@example.invalid', '-c', 'commit.gpgsign=false', ...args])
  git(['init', '-q'])
  git(['add', '-A'])
  git(['commit', '-q', '-m', 'base'])
  git(['update-ref', `refs/remotes/origin/main`, 'HEAD'])
}

interface Round {
  outcome: AnswerOutcome
  messages: string[]
  aborted: boolean
  worktree: string
  made: MergeBench
}

async function roundOf(card: number): Promise<Round> {
  const fixture = FIXTURES[card]!
  const made = mergeBench()
  benches.push(made)
  const trees = mkdtempSync(path.join(tmpdir(), 'answer-probe-'))
  roots.push(trees)
  const worktree = path.join(trees, `mc-${card}`)
  gitTree(worktree)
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
  const answerer = claudeAnswerer(path.join(trees, 'answers'), {
    client: claudeClient,
    cardText: () => text,
    available: () => true,
    remoteHead: () => messages.length === 0 ? sha('a') : sha('c'),
    localHead: () => ROUND,
    pending,
    probeTree: tree => gitProbeTree(tree.worktree),
    spawn: async (run) => {
      const lines: string[] = []
      const send = (line: string): void => {
        lines.push(line)
        run.onLine?.(line)
      }
      for (const [at, file] of fixture.edits.entries()) {
        send(toolUse(`e${at}`, { file_path: path.join(worktree, file) }))
        mkdirSync(path.dirname(path.join(worktree, file)), { recursive: true })
        writeFileSync(path.join(worktree, file), 'written\n')
        written.push(file)
        send(toolResult(`e${at}`))
        if (run.signal?.aborted === true) {
          aborted = true
          writeFileSync(run.stdoutPath, `${lines.join('\n')}\n`)
          return 1
        }
      }
      for (const [at, command] of GATE.entries()) {
        send(bashUse(`g${at}`, command))
        send(toolResult(`g${at}`))
      }
      writeFileSync(run.stdoutPath, `${lines.join('\n')}\n`)
      return 0
    },
    newSession: () => 'new-session-1',
    publish: (_card, message) => {
      messages.push(message)
    },
  })
  const cardTrees: CardTreeTools = { home: trees, exists: existsSync, branchOf: pr => `feat/card-${pr}`, recreate: () => {}, bringTo: () => {} }
  const executor = new AnswerExecutor({ cards: cardTransitions(), silentMs: SILENT_MS, db: made.db, answerer, ownerMerges: () => '', clock: made.clock.now, trees: cardTrees, liveSession: () => null, prepare: () => null, dirty: () => false, localHead: () => sha('a'), changedInTheTree: pending })
  return { outcome: await executor.answer(lease()), messages, aborted, worktree, made }
}

describe('an answer round leaves no probe file', () => {
  it('an answer round whose session created the untracked file scripts/zz-gate-probe.ts outside the touches commits only the card\'s paths, removes the probe file, names it in the answer record and opens no owner question; an answer round that edits a tracked file outside the touches still stops the card', async () => {
    const probed = await roundOf(2539)
    expect(probed.aborted).toBe(false)
    expect(existsSync(path.join(probed.worktree, PROBE))).toBe(false)
    expect(existsSync(path.join(probed.worktree, TOUCHED))).toBe(true)
    expect(probed.messages).toHaveLength(1)
    expect(probed.messages[0]).toContain(PROBE)
    expect(probed.outcome).toMatchObject({ kind: 'answered' })
    expect(eventsOf(probed.made.db, CARD_ANSWERED)).toHaveLength(1)
    expect(eventsOf(probed.made.db, OWNER_WAIT_OPENED)).toEqual([])

    const tracked = await roundOf(2470)
    expect(tracked.aborted).toBe(true)
    expect(tracked.messages).toEqual([])
    expect(existsSync(path.join(tracked.worktree, TRACKED_OUTSIDE))).toBe(true)
    expect(eventsOf(tracked.made.db, CARD_ANSWERED)).toEqual([])
    expect(tracked.outcome).toMatchObject({ kind: 'stopped' })
    expect(JSON.stringify(tracked.outcome)).toContain(TRACKED_OUTSIDE)
  })

  it('a file the session created inside a path the card names still stops the card and stays in the tree', async () => {
    const named = await roundOf(2537)
    expect(named.aborted).toBe(true)
    expect(named.messages).toEqual([])
    expect(existsSync(path.join(named.worktree, NAMED_PROBE))).toBe(true)
    expect(named.outcome).toMatchObject({ kind: 'stopped' })
    expect(JSON.stringify(named.outcome)).toContain(NAMED_PROBE)
    expect(eventsOf(named.made.db, CARD_ANSWERED)).toEqual([])
  })

  it('a file untracked before the round, or present on the base, is no probe of this round', () => {
    const untracked = ['old.ts']
    const tree = { untracked: () => [...untracked], onBase: (file: string) => file === 'on-base.ts' }
    const watch = new ProbeWatch(tree, 'touches: scripts/nodes/answer/answerer.ts')
    untracked.push('new.ts', 'on-base.ts', 'scripts/nodes/answer/beside.ts')
    expect(watch.probes(['old.ts', 'new.ts', 'on-base.ts', 'tracked.ts', 'scripts/nodes/answer/beside.ts'])).toEqual(['new.ts', 'scripts/nodes/answer/beside.ts'])
    expect(new ProbeWatch(undefined, null).probes(['new.ts'])).toEqual([])
  })
})
