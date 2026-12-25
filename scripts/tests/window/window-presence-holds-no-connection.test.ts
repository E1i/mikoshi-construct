import type { BusEventDraft } from '../../core/bus-contract.js'
import type { WindowPresenceRepository } from '../../core/repositories/window-presence-repository.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { PROCESS_ENDED, PROCESS_HEARTBEAT, PROCESS_REFUSED, WINDOW_HEARTBEAT, WINDOW_SUBAGENT_EVENT } from '../../core/events.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { claimLoop, loopInstance, loopProcess, recordLoopEnded } from '../../window/loop.js'
import { operatorWork, roleStopObserver } from '../../window/role-bus.js'
import { windowEndObserver } from '../../window/role-end.js'
import { windowBeat } from '../../window/window-heartbeat.js'
import { runWindowSubagent } from '../../window/window-subagents.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const GIVEN_A_REPOSITORY = ['loop', 'role-bus', 'role-end', 'window-heartbeat', 'window-agents', 'window-subagents'].map(name => `scripts/window/${name}.ts`)
const SQLITE_MODULE = 'node:sqlite'
const NOW = new Date('2026-12-25T10:00:00.000Z')
const BUS = '/construct/bus.db'
const ROOT = '/repo'

interface InMemory {
  presence: WindowPresenceRepository & { close: () => void }
  events: BusEventDraft[]
  beats: { process: string, ts: string, type: string }[]
  closed: () => number
}

function inMemory(windows: { session: string, ts: string }[] = []): InMemory {
  const events: BusEventDraft[] = []
  const beats: InMemory['beats'] = []
  let closed = 0
  const ended = (name: string): boolean => events.some(event => event.type === PROCESS_ENDED && (event.payload as { process: string }).process === name)
  const presence = {
    windowActor: 'worker:window:',
    append: (event: BusEventDraft) => events.push(event) > 0,
    recordBeat: ({ process, ts, type }: InMemory['beats'][number]) => beats.push({ process, ts, type }) > 0,
    inTransaction: <T>(work: () => T): T => work(),
    loopBeats: () => beats.filter(beat => !ended(beat.process)).map(beat => ({ name: beat.process, ts: beat.ts })),
    windowBeats: () => windows,
    openCardsOf: () => [],
    activitySince: () => ({ events: 0, cards: 0 }),
    close: () => {
      closed += 1
    },
  }
  return { presence, events, beats, closed: () => closed }
}

function unreadable(): never {
  throw new Error('the bus cannot be read')
}

describe('the presence of a window is given a repository', () => {
  it('no file of the presence of a window imports node:sqlite', () => {
    const namesSqlite = (file: string): boolean => readFileSync(path.join(REPO_ROOT, file), 'utf8').includes(SQLITE_MODULE)
    expect(namesSqlite('scripts/core/repositories/window-presence-repository.ts')).toBe(true)
    expect(GIVEN_A_REPOSITORY.filter(namesSqlite)).toEqual([])
  })

  it('a loop is claimed through a repository that has no database behind it', () => {
    const { presence, events, beats } = inMemory()
    expect(claimLoop(presence, 7, NOW)).toBeNull()
    expect(beats).toEqual([{ process: loopProcess(7), ts: NOW.toISOString(), type: PROCESS_HEARTBEAT }])
    expect(claimLoop(presence, 8, NOW)).toContain(`${loopProcess(7)} (last heartbeat ${NOW.toISOString()}`)
    expect(events.map(event => [event.type, event.dedupeKey, event.payload])).toEqual([[PROCESS_REFUSED, `${PROCESS_REFUSED}:${loopProcess(8)}:${NOW.toISOString()}`, { process: loopProcess(8), live: loopProcess(7), last_beat: NOW.toISOString() }]])

    recordLoopEnded(presence, 7, NOW)
    expect(claimLoop(presence, 8, NOW)).toBeNull()
    expect(claimLoop(presence, 9, new Date(NOW.getTime() + SILENT_MS + 1))).toBeNull()
  })

  it('a loop claims, beats and ends each through a repository it closes, and works on when the bus cannot be read', () => {
    const { presence, events, beats, closed } = inMemory()
    const lines: string[] = []
    const loop = loopInstance(() => presence, BUS, 7, () => NOW, line => lines.push(line))
    expect(loop.claim()).toBeNull()
    loop.beat()
    loop.end()
    expect([beats.length, events.map(event => event.type), closed(), lines]).toEqual([2, [PROCESS_ENDED], 3, []])

    const blind = loopInstance(unreadable, BUS, 7, () => NOW, line => lines.push(line))
    expect(blind.claim()).toBeNull()
    blind.beat()
    blind.end()
    expect(lines).toHaveLength(3)
    expect(lines.every(line => line.endsWith(`not written to ${BUS}: the bus cannot be read`))).toBe(true)
  })

  it('a window names the other live windows once, never itself or a silent one, and closes the repository of each beat', () => {
    const { presence, events, closed } = inMemory([
      { session: 'own', ts: NOW.toISOString() },
      { session: 'other', ts: NOW.toISOString() },
      { session: 'silent', ts: new Date(NOW.getTime() - SILENT_MS - 1).toISOString() },
    ])
    const said: string[] = []
    let now = NOW.getTime()
    const beat = windowBeat(() => presence, BUS, { session: 'own', mode: 'loop', root: ROOT }, {}, () => now, () => ({}), line => said.push(line), () => ({ crawlers: [], skills: [] }), () => null)
    beat()
    now += SILENT_MS / 2
    beat()

    expect(said).toEqual([`another window lives in ${ROOT}: session other beat at ${NOW.toISOString()}; name it to the owner before writing here`])
    expect(events.map(event => [event.type, event.actor])).toEqual([[WINDOW_HEARTBEAT, 'worker:window:own'], [WINDOW_HEARTBEAT, 'worker:window:own']])
    expect(closed()).toBe(2)
  })

  it('a subagent is recorded through the repository and a refused call opens none', () => {
    const { presence, events, closed } = inMemory()
    expect(runWindowSubagent(() => presence, ['--session', 's1', '--role', 'brief', '--task', '#9', '--phase', 'ended'], BUS, () => NOW, REPO_ROOT)).toBe(0)
    expect(events.map(event => [event.type, event.ts])).toEqual([[WINDOW_SUBAGENT_EVENT, NOW.toISOString()]])
    expect(closed()).toBe(1)
    expect(runWindowSubagent(unreadable, [], BUS, () => NOW)).toBe(1)
  })

  it('the end of a role is said, not thrown, when the bus cannot be read', () => {
    const lines: string[] = []
    const bus = { open: unreadable, busPath: BUS, pid: 7, now: () => NOW, err: (line: string) => lines.push(line) }
    windowEndObserver(bus)('close')
    roleStopObserver(bus)({ role: 'miko', handoff: '/handoff/miko.md', status: 'CONTINUE', reason: 'context', raised: false })
    expect(lines).toEqual(['role.returned', 'role.stopped'].map(type => `${type} not written to ${BUS}: the bus cannot be read`))
  })

  it('the work of an operator is waited for until the reads answer an event after the cursor', async () => {
    const answers = [null, null, 12]
    const asked: number[] = []
    let [opened, closed, pauses] = [0, 0, 0]
    const work = operatorWork(BUS, () => {
      opened += 1
      return {
        lastEventId: () => 11,
        firstOfTypesOrNewHeadSince: (since) => {
          asked.push(since)
          return answers.shift() ?? null
        },
        close: () => {
          closed += 1
        },
      }
    }, async () => {
      pauses += 1
    })
    await work.wait(work.cursor())
    expect({ asked, pauses, opened, closed }).toEqual({ asked: [11, 11, 11], pauses: 2, opened: 4, closed: 4 })
  })
})
