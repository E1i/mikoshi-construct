import type { Lease, WitnessTasks } from '../../nodes/witness/witness-executor.js'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { WitnessExecutor } from '../../nodes/witness/witness-executor.js'

const NODES_DIR = path.join(import.meta.dirname, '../../nodes')
const NOW = new Date('2026-12-24T10:00:00.000Z')
const TS = NOW.toISOString()
const ACTOR = 'worker:witness:w'
const CARD = 7
const MAIN = 'a'.repeat(40)
const TREE = '/no/such/tree'
const PID = 4242
const IDENTITY = { pid: PID, pgid: PID, lstart: 'Thu Dec 24 10:00:00 2026' }
const LEASE: Lease = { taskKey: `witness:${CARD}:-:${MAIN}`, queue: 'witness', cardId: CARD, pr: null, head: MAIN, leaseGen: 1, actor: ACTOR }
const INSTANCE_NAME = 'INSTANCE_OF_THE_TEST'
const GENERATION_NAME = 'GENERATION_OF_THE_TEST'

function filesReadingTheEnvironment(node: string): string[] {
  const folder = path.join(NODES_DIR, node)
  return readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.ts') && /\bprocess\.env\b/.test(readFileSync(path.join(folder, file), 'utf8')))
}

describe('the environment of a node enters through its root', () => {
  it('in the merge node and the witness node only the root reads the environment', () => {
    expect(filesReadingTheEnvironment('merge')).toEqual(['merge-root.ts'])
    expect(filesReadingTheEnvironment('witness')).toEqual(['witness-root.ts'])
  })

  it('the witness executor records a child under the instance named by the environment it was given', async () => {
    const recordChildStarted = vi.fn<WitnessTasks['recordChildStarted']>(() => true)
    const recordChildEnded = vi.fn<WitnessTasks['recordChildEnded']>(() => true)
    const executor = new WitnessExecutor({
      env: { [INSTANCE_NAME]: 'given-instance', [GENERATION_NAME]: 'given-generation' },
      cards: {
        subjectOf: cardId => ({ cardId, cardBody: 'd'.repeat(12), creates: [], acceptance: [{ criterion: 'W1: it holds', command: 'true' }], invariants: [] }),
        eventsOf: () => [],
        latestEvent: () => null,
        pullRequestsOf: () => [],
        closedWaitIds: () => [],
      },
      tasks: {
        assertHeld: () => {},
        complete: () => {},
        fail: () => 'queued',
        appendEvent: () => true,
        openOwnerWait: () => 'Q1',
        recordChildStarted,
        recordChildEnded,
        isStaleLease: () => false,
        baseOfKey: () => undefined,
        instanceOf: env => ({ instance: env[INSTANCE_NAME] ?? 'none', generation: env[GENERATION_NAME] ?? 'none' }),
        budgetMs: 60_000,
      },
      clock: () => NOW,
      trees: { baseOf: async () => MAIN, withTree: async (_base, run) => run(TREE) },
      shell: async (_command, _cwd, _timeoutMs, started) => {
        started?.(PID)
        return { status: 0, output: '', signal: null, timedOut: false }
      },
      log: () => {},
      identity: () => IDENTITY,
    })

    await executor.run(LEASE)

    expect(recordChildStarted).toHaveBeenCalledExactlyOnceWith(TS, ACTOR, { mode: 'child', instance: 'given-instance', generation: 'given-generation', ...IDENTITY, kind: 'witness', taskKey: LEASE.taskKey, tree: TREE })
    expect(recordChildEnded).toHaveBeenCalledExactlyOnceWith(TS, ACTOR, { instance: 'given-instance', pid: PID, taskKey: LEASE.taskKey, exit: 0, signal: null })
  })
})
