import type { BusEventDraft, BusEventRow } from '../../core/ports/bus-contract.js'
import type { CardChainReads, PullRequestWatch } from '../../core/repositories/pull-request-observation-repository.js'
import type { RecordedBeat } from '../../core/repositories/session-beat-repository.js'
import type { OpenTaskStarts, TaskStartRepository } from '../../core/repositories/task-start-repository.js'
import type { TaskStartDeps } from '../../ladder/brief-finish.js'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cardChain } from '../../cli/card-chain.js'
import { runSlot } from '../../cli/slot.js'
import { BUS_PULSE, CARD_ADMITTED, CARD_STARTED, MAIN_ADVANCED, NETWATCH_SKIPPED, PR_CLOSED, PR_OBSERVED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { TICK_MS } from '../../core/session/cadence.js'
import { runTaskStart } from '../../ladder/task-start.js'
import { NetWatch, NETWATCH_SCRIPT } from '../../ports/netwatch.js'
import { recordProcessHeartbeatOn } from '../../supervisor/heartbeat.js'
import { netWatchBusOnFakeStore } from '../bus/bus-fake.js'
import { Clock, FakeGitHub, MAIN_1 } from '../bus/github-fake.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const FILES_WITH_A_REPOSITORY = ['scripts/ports/netwatch.ts', 'scripts/ladder/task-start.ts', 'scripts/cli/card-chain.ts', 'scripts/cli/slot.ts']
const OPEN_PR = 900
const GONE_PR = 899
const CARD = '#41 task-41 [implement/ghosts/S/cheap/auto] · depends — · blocks —'
const OTHER_CARD = '#41 renamed [implement/ghosts/S/cheap/auto] · depends — · blocks —'
const NOW = new Date('2026-12-25T10:00:00.000Z')
const FLAGS = { card: '--card', adopt: '--adopt', withoutIntake: '--without-intake' }

afterEach(() => {
  vi.restoreAllMocks()
})

interface MemoryWatch extends PullRequestWatch {
  events: BusEventDraft[]
}

function watchInMemory(): MemoryWatch {
  const events: BusEventDraft[] = []
  const append = (event: BusEventDraft): boolean => {
    if (events.some(each => each.dedupeKey === event.dedupeKey))
      return false
    events.push(event)
    return true
  }
  return {
    events,
    append,
    appendSnapshot: (observed, pulseOf) => {
      const written = observed().filter(append).length
      append(pulseOf(written))
      return written
    },
    knownOpenPrs: () => [...new Set(events.flatMap(event => event.type === PR_OBSERVED ? [event.pr!] : []))],
    lastMainSha: () => events.some(event => event.type === MAIN_ADVANCED) ? MAIN_1 : null,
    lastObservation: (pr) => {
      const at = events.map(event => event.type === PR_OBSERVED && event.pr === pr).lastIndexOf(true)
      return at === -1 ? null : { id: at + 1, dedupeKey: events[at]!.dedupeKey, payload: JSON.stringify(events[at]!.payload) }
    },
    reopeningOf: () => null,
    unreleasedMainShas: () => [],
  }
}

function admission(cardLine: string | null, data: Record<string, unknown> = {}): BusEventRow {
  const payload = { ...data, ...(cardLine === null ? {} : { card: cardLine }) }
  return { id: 1, ts: NOW.toISOString(), type: CARD_ADMITTED, actor: 'reducer', card_id: 41, pr: null, head: null, dedupe_key: 'admitted:41', payload: JSON.stringify(payload), legacy: false, data: payload }
}

function startsInMemory(parts: Partial<TaskStartRepository> = {}): { open: OpenTaskStarts, written: BusEventDraft[], held: () => number } {
  const written: BusEventDraft[] = []
  let held = 0
  const open: OpenTaskStarts = () => {
    held += 1
    return {
      admissionsNewestFirst: () => [admission(CARD)],
      admissionSources: () => [],
      launchLeased: () => false,
      unsatisfied: () => [],
      bodyAdmissionOf: () => null,
      openPullRequests: () => [],
      appendUnless: (holds, event) => !holds() && written.push(event) > 0,
      ...parts,
      close: () => void (held -= 1),
    }
  }
  return { open, written, held: () => held }
}

function depsOf(starts: OpenTaskStarts): TaskStartDeps {
  return {
    starts,
    flags: FLAGS,
    cwd: '/repo',
    git: (_cwd, args) => {
      if (args[0] === 'show-ref')
        throw new Error('no such branch')
      return args[0] === 'rev-parse' ? '/work/repo\n' : ''
    },
    install: () => {},
    exists: () => false,
    bus: import.meta.filename,
    now: () => NOW,
    session: 's1',
  }
}

describe('the watch of GitHub and the start of a task are given a repository', () => {
  it('not the watch of GitHub, the start of a task, the chain of a card or the slot imports node:sqlite', () => {
    expect(FILES_WITH_A_REPOSITORY.filter(file => !existsSync(path.join(REPO_ROOT, file)))).toEqual([])
    expect(FILES_WITH_A_REPOSITORY.filter(file => /['"](?:node:)?sqlite['"]/.test(readFileSync(path.join(REPO_ROOT, file), 'utf8')))).toEqual([])
  })

  it('a snapshot of GitHub is recorded through a repository that has no database behind it', () => {
    const watch = watchInMemory()
    const beats: string[] = []
    const gitHub = new FakeGitHub()
    const clock = new Clock()
    gitHub.open({ number: OPEN_PR })
    const prClosed = (): never => {
      throw new Error('no pull request closed')
    }
    const bus = { pathsOfTheLastObservation: () => null, prClosed, recordProcessBeat: recordProcessHeartbeatOn }
    const netWatch = new NetWatch(bus, watch, { append: () => true, recordBeat: beat => beats.push(beat.process) > 0 }, gitHub.client, clock.now, NETWATCH_SCRIPT, () => 'required')

    expect(netWatch.poll()).toMatchObject({ kind: 'ticked', reason: 'start', written: 2 })
    expect(watch.events.map(event => event.type)).toEqual([PR_OBSERVED, MAIN_ADVANCED, BUS_PULSE])
    expect(watch.events.at(-1)!.payload).toMatchObject({ reason: 'start', written: 2 })
    clock.advance(TICK_MS)
    expect(netWatch.poll()).toMatchObject({ kind: 'ticked', reason: 'interval', written: 0 })
    expect(watch.events.map(event => event.type)).toEqual([PR_OBSERVED, MAIN_ADVANCED, BUS_PULSE, BUS_PULSE])
    expect(beats).toEqual([NETWATCH_SCRIPT, NETWATCH_SCRIPT])
  })

  it('the bus fake, which may import no product code, records in a poll the beat the real bus records', () => {
    const recordedBy = (recordProcessBeat: ReturnType<typeof netWatchBusOnFakeStore>['recordProcessBeat'], name: string): { beats: RecordedBeat[], appended: BusEventDraft[] } => {
      const beats: RecordedBeat[] = []
      const appended: BusEventDraft[] = []
      const bus = { ...netWatchBusOnFakeStore(DatabaseSync, Rejection), recordProcessBeat }
      new NetWatch(bus, watchInMemory(), { append: event => appended.push(event) > 0, recordBeat: beat => beats.push(beat) > 0 }, new FakeGitHub().client, () => NOW, name, () => 'required').poll()
      return { beats, appended }
    }
    for (const name of [NETWATCH_SCRIPT, 'bus:run']) {
      const real = recordedBy(recordProcessHeartbeatOn, name)
      expect(real.beats, name).toHaveLength(1)
      expect(recordedBy(netWatchBusOnFakeStore(DatabaseSync, Rejection).recordProcessBeat, name), name).toEqual(real)
    }
  })

  it('a poll GitHub fails is recorded as skipped and appends no snapshot', () => {
    const watch = watchInMemory()
    const failing = (): never => {
      throw new Error('GitHub is away')
    }
    const bus = { pathsOfTheLastObservation: () => null, prClosed: failing, recordProcessBeat: recordProcessHeartbeatOn }
    const netWatch = new NetWatch(bus, watch, { append: () => true, recordBeat: () => true }, failing, new Clock().now, NETWATCH_SCRIPT, () => 'required')

    expect(netWatch.poll()).toMatchObject({ kind: 'skipped', cause: 'failed', detail: 'GitHub is away' })
    expect(watch.events.map(event => event.type)).toEqual([NETWATCH_SKIPPED])
  })

  it('a task starts through a repository that has no database behind it and closes every one it opened', () => {
    const starts = startsInMemory()
    expect(runTaskStart(['feat/a', '--card', CARD], depsOf(starts.open))).toMatchObject({ exitCode: 0, stderr: [] })
    expect(starts.written.map(event => [event.type, event.cardId])).toEqual([[CARD_STARTED, 41]])
    expect(starts.held()).toBe(0)
  })

  it('a start whose launch is leased writes nothing', () => {
    const starts = startsInMemory({ launchLeased: card => card === 41 })
    const result = runTaskStart(['feat/a', '--card', CARD], depsOf(starts.open))
    expect(result.exitCode).toBe(0)
    expect(result.stdout.join('\n')).toContain(`${CARD_STARTED} is the launch worker's`)
    expect(starts.written).toEqual([])
  })

  it('an admission with no card line is judged by the intake its key names', () => {
    const asked: (readonly string[])[] = []
    const starts = startsInMemory({
      admissionsNewestFirst: () => [admission(null, { admission: 'intake:41' }), admission(null)],
      admissionSources: (keys) => {
        asked.push(keys)
        return [admission(OTHER_CARD)]
      },
    })
    const result = runTaskStart(['feat/a', '--card', CARD], depsOf(starts.open))
    expect(asked).toEqual([['intake:41']])
    expect(result.stderr[0]).toContain(`was admitted in the bus ${import.meta.filename} as a different card (${OTHER_CARD})`)
    expect(starts.held()).toBe(0)
  })

  it('the chain of a card is read through a repository: a merge is its proof, and its verification where nothing merged', () => {
    const reads: CardChainReads = {
      admittedText: card => card === 41 ? { admission: 7, text: 'follows D-12 and D-9, then D-12' } : null,
      versionsFrom: latest => [latest, 3],
      mergesOf: (_card, prs) => prs.includes(GONE_PR) ? [20, 31, 25] : [],
      lastVerdict: () => ({ event: 11, verdict: 'pass' }),
      lastVerification: () => 40,
    }
    expect(cardChain(reads, 41, [GONE_PR])).toEqual({ card: 41, versions: [7, 3], decisions: ['D-12', 'D-9'], verdict: { event: 11, verdict: 'pass' }, proof: 31 })
    expect(cardChain(reads, 41, [])?.proof).toBe(40)
    expect(cardChain(reads, 42, [])).toBeNull()
  })

  it('a slot is opened for the run it was asked and closed when the command throws', async () => {
    const calls: string[] = []
    const run = {
      form: { heavyRuns: ['quality'] as const, usage: 'pnpm bus:slot' },
      openSlots: (busPath: string) => {
        calls.push(`open ${busPath}`)
        return {
          records: {
            renewMs: TICK_MS,
            takeSlot: (_ts: string, { queue, cardId, generation }: { queue: 'quality' | 'vitest', cardId: number, generation: string }, actor: string) => {
              calls.push(`take ${queue}`)
              return { taskKey: `${queue}:${cardId}:${generation}`, queue, cardId, pr: null, head: null, leaseGen: 1, actor }
            },
            renewSlot: () => {},
            giveSlotBack: () => void calls.push('give back'),
            isStaleLease: () => false,
          },
          close: () => void calls.push('close'),
        }
      },
      busPath: 'bus.db',
      session: 's1',
      env: {},
      clock: () => NOW,
      pause: async () => {},
      spawn: async () => { throw new Error('the command did not start') },
    }
    await expect(runSlot(['quality', '--card', '41', '--', 'true'], run)).rejects.toThrow('the command did not start')
    expect(calls).toEqual(['open bus.db', 'take quality', 'give back', 'close'])
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await runSlot(['quality'], run)).toBe(1)
    expect(calls).toHaveLength(4)
  })

  it('a closed pull request is observed with the reopening the repository answers', () => {
    const watch = { ...watchInMemory(), knownOpenPrs: () => [GONE_PR], reopeningOf: (pr: number) => pr === GONE_PR ? 5 : null }
    const gitHub = new FakeGitHub()
    gitHub.open({ number: GONE_PR })
    gitHub.close(GONE_PR, true)
    const seen: (number | null)[] = []
    const prClosed = (ts: string, closed: { pr: number }, reopening: number | null): BusEventDraft => {
      seen.push(reopening)
      return { ts, type: PR_CLOSED, actor: 'netwatch', cardId: null, pr: closed.pr, head: null, dedupeKey: 'closed', payload: {}, legacy: false }
    }
    new NetWatch({ pathsOfTheLastObservation: () => null, prClosed, recordProcessBeat: recordProcessHeartbeatOn } as unknown as ConstructorParameters<typeof NetWatch>[0], watch, { append: () => true, recordBeat: () => true }, gitHub.client, new Clock().now, NETWATCH_SCRIPT, () => 'required').poll()
    expect(seen).toEqual([5])
  })
})
