import type { StartedCard } from '../../../nodes/launch/launch-executor.js'
import type { ProcessControl } from '../../../nodes/restart/chain-process.js'
import type { ThermalLevel } from '../../../ports/host-thermal.js'
import type { MergeBench } from '../../bus/merge-bench.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../../src/card/text-sha.js'
import { ownerMoveCommand } from '../../../core/command-registry/owner-commands.js'
import { BOARD_ALARM, CARD_ADMITTED, CARD_CONTINUED, CARD_HELD, CARD_PULSE, CARD_SESSION_ENDED, CARD_STARTED, CARD_STOPPED, CARD_WAITING, COMMAND_EXECUTED, LADDER_APPROVAL, OPEN_QUESTION, OWNER_WAIT_OPENED, QUESTION_OWNER } from '../../../core/events/events.js'
import { Rejection } from '../../../core/events/stored-event.js'
import { MachineSessions } from '../../../core/quality/machine-sessions.js'
import { MAX_RESTARTS } from '../../../nodes/launch/continuation.js'
import { GIT_DENIED } from '../../../nodes/launch/ended-session.js'
import { HOST_OVERLOADED } from '../../../nodes/launch/host-gate.js'
import { HELD_AT_THE_EXIT } from '../../../nodes/launch/launch-holds.js'
import { LaunchDuty } from '../../../nodes/launch/launch-worker.js'
import { REPORT_MISSING, USAGE_LIMIT, usageLimitDetail } from '../../../nodes/launch/report-collect.js'
import { PULSE_MINUTES } from '../../../nodes/launch/running-sessions.js'
import { OUTLIVED_STOP_CAUSE, STOP_GRACE_MS } from '../../../nodes/launch/session-stops.js'
import { DISK_FLOOR_BYTES } from '../../../ports/disk.js'
import { HOST_HOT } from '../../../ports/host-thermal.js'
import { SILENT_MS } from '../../../supervisor/liveness-sites.js'
import { busOnFakeStore, LaunchNodeOnFakeStore } from '../../bus/bus-fake.js'
import { eventsOf, LAUNCH_BUS, mergeBench, projectionsOnTheFake } from '../../bus/merge-bench.js'
import { questionBlock } from '../question-report.js'

const LAUNCH_ON_THE_FAKE = { rejection: Rejection, bus: LAUNCH_BUS, duty: LaunchDuty }
const { appendEvent, reduce } = busOnFakeStore(DatabaseSync, Rejection)

const CARD = 248
const SESSION = 's-248'
const PID = 24039
const CORES = 4
const OVERLOAD = 100
const MINUTE = 60_000
const DECISION_TEXT = 'May the card go on?'
const OUTSIDE_RED = 'outside the change: scripts/tests/ci/select.test.ts > holds — Test timed out in 5000ms.; CI judges'
const GIT_REFUSAL = 'fatal: Unable to create index.lock: Operation not permitted'
const HOLDS: HostState[] = [{ busy: OVERLOAD }, { thermal: 'heavy' }]

interface HostState { busy?: number, thermal?: ThermalLevel, survivesTheSignal?: boolean, process?: 'live' | 'gone', contour?: 'cheap' | 'ladder', handedOff?: boolean, resulted?: boolean, missing?: string | null, committed?: boolean, warned?: boolean, asks?: string, green?: boolean }

class Host {
  readonly bench: MergeBench = mergeBench()
  readonly killed: number[] = []
  readonly root = mkdtempSync(path.join(tmpdir(), 'held-host-'))
  live: boolean
  survives: boolean
  busy: number
  thermal: ThermalLevel
  readonly continued: number[] = []
  readonly published: number[] = []
  private late = 0
  private readonly node: LaunchNodeOnFakeStore

  constructor({ busy = 0, thermal = 'nominal', survivesTheSignal = false, process = 'live', contour = 'cheap', handedOff = true, resulted = true, missing = null, committed = true, warned = false, asks, green = false }: HostState) {
    this.busy = busy
    this.thermal = thermal
    this.live = process === 'live'
    this.survives = survivesTheSignal
    const text = `card: #${CARD} card-${CARD} [implement/construct/S/${contour}/auto] · depends — · blocks —\nbranch: feat/card-${CARD}\ntouches: src/shared.ts\ncontinue: auto\nwho: shift\n\nDo the thing.\n`
    this.record(CARD_ADMITTED, { card: `#${CARD}`, lane: 'lane-1', decision: 'auto', contour, depends: [], admission: `admission-${CARD}`, text, textSha: textSha(text) })
    this.record(CARD_STARTED, { session: SESSION, worktree: `/trees/mc-${CARD}`, branch: `feat/card-${CARD}`, base: 'f'.repeat(40), pid: PID, pgid: PID, contour })
    const refuse = (): never => {
      throw new Error('a held host starts no session')
    }
    const processes: ProcessControl = { commandLine: () => this.live ? `session ${SESSION}` : null, signalGroup: () => {} }
    const stop = (card: StartedCard): void => {
      this.killed.push(card.pid)
      this.live = this.survives
    }
    this.node = new LaunchNodeOnFakeStore(LAUNCH_ON_THE_FAKE, {
      silentMs: SILENT_MS,
      db: this.bench.db,
      starter: { start: refuse, stop },
      continuer: {
        continueFrom: (card, from) => {
          this.continued.push(card.cardId)
          return { kind: 'started', card: { ...from, session: `${SESSION}-next` } }
        },
      },
      clock: () => this.now(),
      session: 'node-1',
      mode: 'live',
      env: {},
      processes,
      pidAlive: () => this.live,
      collected: () => missing,
      handedOff: () => handedOff,
      resulted: () => resulted,
      reportOf: () => asks ?? null,
      greenGate: () => green ? 'a-green-tree' : null,
      committed: () => committed,
      warned: () => warned,
      publish: () => {
        this.published.push(CARD)
      },
      machine: new MachineSessions(path.join(this.root, 'machine'), () => false, CORES, () => this.now(), { read: () => ({ busy: this.busy, cores: CORES }) }),
      thermal: { level: () => this.thermal },
      disk: () => ({ bavail: 1, bsize: DISK_FLOOR_BYTES }),
      isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }),
    })
  }

  private now(): Date {
    return new Date(this.bench.clock.now().getTime() + this.late)
  }

  private record(type: string, payload: Record<string, unknown>, key = `${CARD}:held-host`): void {
    appendEvent(this.bench.db, { ts: this.now().toISOString(), type, actor: 'worker:launch:node-1', cardId: CARD, pr: null, head: null, dedupeKey: `${type}:${key}`, payload, legacy: false })
    reduce(this.bench.db, 'pending', projectionsOnTheFake())
  }

  ownerStops(): this {
    this.record(COMMAND_EXECUTED, { command: ownerMoveCommand('stop', CARD) })
    return this
  }

  ownerHoldsTheCard(): this {
    this.record(CARD_HELD, { request: 1, reason: 'the owner reads it first' })
    return this
  }

  hitTheUsageLimitAfter(continuations: number): this {
    let start = `${CARD_STARTED}:${CARD}:held-host`
    for (let used = 1; used <= continuations; used++) {
      this.record(CARD_CONTINUED, { session: SESSION, worktree: `/trees/mc-${CARD}`, branch: `feat/card-${CARD}`, base: 'f'.repeat(40), pid: PID, pgid: PID, contour: 'cheap', continuation: used, from: SESSION }, start)
      start = `${CARD_CONTINUED}:${start}`
    }
    this.record(CARD_WAITING, { reason: USAGE_LIMIT, code: USAGE_LIMIT, session: SESSION, detail: usageLimitDetail(CARD, SESSION, this.now().toISOString(), this.now()) }, `${USAGE_LIMIT}:${start}`)
    return this.later(MINUTE)
  }

  holdEnds(): this {
    this.busy = 0
    this.thermal = 'nominal'
    return this
  }

  later(ms: number): this {
    this.late += ms
    return this
  }

  pass(): number[] {
    const stopped = this.node.stopOverdue()
    reduce(this.bench.db, 'pending', projectionsOnTheFake())
    return stopped
  }

  events(type: string): unknown[] {
    return eventsOf(this.bench.db, type)
  }

  alarmsOf(reason: string): unknown[] {
    return eventsOf(this.bench.db, BOARD_ALARM).filter(alarm => alarm.reason === reason)
  }

  close(): void {
    this.bench.close()
    rmSync(this.root, { recursive: true, force: true })
  }
}

const hosts: Host[] = []

function hostWith(state: HostState): Host {
  const host = new Host(state)
  hosts.push(host)
  return host
}

afterEach(() => {
  for (const host of hosts.splice(0))
    host.close()
})

describe('a held host holds new starts only', () => {
  it('an owner stop on a live session is executed while the host is overloaded', () => {
    const host = hostWith({ busy: OVERLOAD }).ownerStops()

    expect(host.pass()).toEqual([CARD])

    expect(host.killed).toEqual([PID])
    expect(host.events(CARD_STOPPED)).toEqual([expect.objectContaining({ detail: expect.stringContaining(`the owner stopped card #${CARD}`) })])
  })

  it('an owner stop on a live session is executed while the host is hot', () => {
    const host = hostWith({ thermal: 'heavy' }).ownerStops()

    expect(host.pass()).toEqual([CARD])

    expect(host.killed).toEqual([PID])
    expect(host.alarmsOf(HOST_HOT)).toHaveLength(1)
  })

  it('an owner stop ends a gone session while the host is overloaded', () => {
    const host = hostWith({ busy: OVERLOAD, process: 'gone' }).ownerStops()

    expect(host.pass()).toEqual([CARD])

    expect(host.killed).toEqual([])
    expect(host.events(CARD_SESSION_ENDED)).toEqual([expect.objectContaining({ session: SESSION, stopped: false })])
  })

  it('a live session keeps its pulse while the host is overloaded', () => {
    const host = hostWith({ busy: OVERLOAD }).later(PULSE_MINUTES * MINUTE)

    expect(host.pass()).toEqual([])

    expect(host.events(CARD_PULSE)).toEqual([expect.objectContaining({ session: SESSION })])
    expect(host.killed).toEqual([])
  })

  it('a session that ended with a handoff is not continued until the hold ends', () => {
    for (const held of HOLDS) {
      const host = hostWith({ ...held, process: 'gone' })

      expect(host.pass()).toEqual([])

      expect(host.events(CARD_CONTINUED)).toEqual([])
      expect(host.events(CARD_STOPPED)).toEqual([])

      host.holdEnds().pass()

      expect(host.continued).toEqual([CARD])
      expect(host.events(CARD_CONTINUED)).toHaveLength(1)
    }
  })

  it('a dead session with no handoff is recorded once and queued again while the host is held', () => {
    for (const held of HOLDS) {
      const host = hostWith({ ...held, process: 'gone', handedOff: false, resulted: false })

      expect(host.pass()).toEqual([CARD])
      expect(host.pass()).toEqual([])

      expect(host.events(CARD_STOPPED)).toEqual([expect.objectContaining({ reason: 'fault', detail: expect.stringContaining(`session-end: card #${CARD} session ${SESSION}`) })])
      expect(host.events(CARD_ADMITTED)).toHaveLength(2)
      expect(host.continued).toEqual([])
    }
  })

  it('a session that left no report is stopped while the host is held', () => {
    for (const held of HOLDS) {
      const host = hostWith({ ...held, process: 'gone', handedOff: false, missing: 'the shift report is absent' })

      expect(host.pass()).toEqual([CARD])

      expect(host.events(CARD_STOPPED)).toEqual([expect.objectContaining({ code: REPORT_MISSING, detail: 'the shift report is absent' })])
    }
  })

  it('a ladder step that ended with a result waits for its approval while the host is held', () => {
    for (const held of HOLDS) {
      const host = hostWith({ ...held, process: 'gone', contour: 'ladder', handedOff: false })

      expect(host.pass()).toEqual([])

      expect(host.events(CARD_WAITING)).toEqual([expect.objectContaining({ reason: LADDER_APPROVAL, session: SESSION })])
    }
  })

  it('a session that ended on a question for a decision is stopped on it while the host is held', () => {
    for (const held of HOLDS) {
      const host = hostWith({ ...held, process: 'gone', asks: questionBlock(DECISION_TEXT, { kind: 'owner-command' }) })

      expect(host.pass()).toEqual([CARD])

      expect(host.events(CARD_STOPPED)).toEqual([expect.objectContaining({ code: OPEN_QUESTION, reason: QUESTION_OWNER, blocker: DECISION_TEXT })])
      expect(host.continued).toEqual([])
    }
  })

  it('a session that ended with a result, no commit and no handoff is stopped once while the host is held', () => {
    for (const held of HOLDS) {
      const host = hostWith({ ...held, process: 'gone', handedOff: false, committed: false })

      expect(host.pass()).toEqual([CARD])
      expect(host.pass()).toEqual([])

      const detail = expect.stringContaining(`session-end: card #${CARD} session ${SESSION} ended with no pull request`)
      expect(host.events(CARD_STOPPED)).toEqual([expect.objectContaining({ reason: 'fault', detail })])
      expect([host.published, host.continued]).toEqual([[], []])
    }
  })

  it('an owner question with no commit and no handoff opens its wait while the host is held', () => {
    for (const held of HOLDS) {
      const host = hostWith({ ...held, process: 'gone', handedOff: false, committed: false, asks: questionBlock(DECISION_TEXT, { kind: 'owner-command' }) })

      expect(host.pass()).toEqual([CARD])

      expect(host.events(CARD_STOPPED)).toEqual([expect.objectContaining({ code: OPEN_QUESTION, reason: QUESTION_OWNER, blocker: DECISION_TEXT })])
      expect(host.events(OWNER_WAIT_OPENED)).toHaveLength(1)
      expect([host.published, host.continued]).toEqual([[], []])
    }
  })

  it('a question that goes back to its session is kept until the hold ends', () => {
    for (const held of HOLDS) {
      const host = hostWith({ ...held, process: 'gone', asks: questionBlock(DECISION_TEXT, { kind: 'outside-touches', paths: ['src/other.ts'], options: [{ label: 'yes', effect: 'goes on' }, { label: 'no', effect: 'is cut' }] }) })

      expect(host.pass()).toEqual([])
      expect(host.continued).toEqual([])
      expect(host.events(CARD_STOPPED)).toEqual([])

      host.holdEnds().pass()

      expect(host.continued).toEqual([CARD])
    }
  })

  it('a session whose work is not published yet is published only after the hold ends', () => {
    for (const held of HOLDS) {
      for (const unpublished of [{ committed: true }, { committed: false, warned: true }]) {
        const host = hostWith({ ...held, ...unpublished, process: 'gone', handedOff: false })

        expect(host.pass()).toEqual([])
        expect(host.published).toEqual([])
        expect(host.events(CARD_STOPPED)).toEqual([])

        host.holdEnds().pass()

        expect(host.published).toEqual([CARD])
      }
    }
  })

  it('a session whose reds are all outside the change is stopped while the host is held when no green gate is recorded', () => {
    const asksAboutTheRed = questionBlock(OUTSIDE_RED, { kind: 'agent-question' })
    const cases = [
      { asks: OUTSIDE_RED, stop: { reason: 'fault' } },
      { asks: `${OUTSIDE_RED}\n${asksAboutTheRed}`, stop: { code: OPEN_QUESTION } },
      { asks: `${OUTSIDE_RED}\n${GIT_REFUSAL}\n${asksAboutTheRed}`, stop: { code: GIT_DENIED } },
    ]
    for (const { asks, stop } of cases) {
      for (const host of [{}, ...HOLDS].map(state => hostWith({ ...state, process: 'gone', handedOff: false, committed: false, asks }))) {
        expect(host.pass()).toEqual([CARD])
        expect(host.pass()).toEqual([])

        expect(host.events(CARD_STOPPED)).toEqual([expect.objectContaining(stop)])
        expect([host.published, host.continued]).toEqual([[], []])
      }
    }
  })

  it('a session whose reds are all outside the change and whose gate is green is retried only after the hold ends', () => {
    for (const held of HOLDS) {
      const host = hostWith({ ...held, process: 'gone', handedOff: false, committed: false, asks: OUTSIDE_RED, green: true })

      expect(host.pass()).toEqual([])
      expect([host.published, host.continued, host.events(CARD_STOPPED)]).toEqual([[], [], []])

      host.holdEnds().pass()

      expect([host.published, host.continued]).toEqual([[CARD], [CARD]])
    }
  })

  it('a usage-limit wait past its reset stops at the continuation limit while the host is held', () => {
    for (const held of HOLDS) {
      const host = hostWith({ ...held, process: 'gone' }).hitTheUsageLimitAfter(MAX_RESTARTS)

      expect(host.pass()).toEqual([CARD])
      expect(host.pass()).toEqual([])

      expect(host.events(CARD_STOPPED)).toEqual([expect.objectContaining({ detail: expect.stringContaining(`${MAX_RESTARTS} of ${MAX_RESTARTS} continuations used`) })])
      expect(host.continued).toEqual([])
    }
  })

  it('a usage-limit wait past its reset with a continuation left goes on only after the hold ends', () => {
    for (const held of HOLDS) {
      const host = hostWith({ ...held, process: 'gone' }).hitTheUsageLimitAfter(MAX_RESTARTS - 1)

      expect(host.pass()).toEqual([])
      expect([host.continued, host.events(CARD_STOPPED)]).toEqual([[], []])

      host.holdEnds().pass()

      expect(host.continued).toEqual([CARD])
    }
  })

  it('a session that ended on a card the owner holds records its wait while the host is held', () => {
    for (const held of HOLDS) {
      const host = hostWith({ ...held, process: 'gone' }).ownerHoldsTheCard()

      expect(host.pass()).toEqual([])

      expect(host.events(CARD_WAITING)).toEqual([expect.objectContaining({ reason: HELD_AT_THE_EXIT, session: SESSION })])
      expect(host.continued).toEqual([])
    }
  })

  it('an overload hold raises one alarm that names the load', () => {
    const host = hostWith({ busy: OVERLOAD })

    host.pass()
    host.pass()

    expect(host.events(BOARD_ALARM)).toEqual([{ reason: HOST_OVERLOADED, cause: 'load', detail: expect.stringContaining(`load ${OVERLOAD.toFixed(1)} on ${CORES} cores`) }])
  })

  it('a host under no load raises no overload alarm', () => {
    const host = hostWith({})

    host.pass()

    expect(host.events(BOARD_ALARM)).toEqual([])
  })
})

describe('a stop signal the process outlives', () => {
  it('a session that outlives its stop signal raises one alarm', () => {
    const host = hostWith({ survivesTheSignal: true }).ownerStops()

    expect(host.pass()).toEqual([])
    expect(host.later(STOP_GRACE_MS - 1).pass()).toEqual([])
    expect(host.alarmsOf(OUTLIVED_STOP_CAUSE)).toEqual([])

    expect(host.later(1).pass()).toEqual([])
    expect(host.later(STOP_GRACE_MS).pass()).toEqual([])

    expect(host.alarmsOf(OUTLIVED_STOP_CAUSE)).toEqual([expect.objectContaining({ detail: expect.stringContaining(`card #${CARD} session ${SESSION} still runs (pid ${PID}`) })])
    expect(host.events(CARD_STOPPED)).toEqual([])
    expect(host.killed).toHaveLength(4)
  })

  it('a session that ends after its signal is stopped on the next pass with no alarm of an outlived stop', () => {
    const host = hostWith({ survivesTheSignal: true }).ownerStops()
    host.pass()
    host.live = false

    expect(host.later(STOP_GRACE_MS).pass()).toEqual([CARD])

    expect(host.alarmsOf(OUTLIVED_STOP_CAUSE)).toEqual([])
    expect(host.events(CARD_STOPPED)).toHaveLength(1)
  })
})
