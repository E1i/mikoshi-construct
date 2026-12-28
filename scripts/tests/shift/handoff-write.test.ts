import type { ObstacleKind } from '../../core/events/events.js'
import type { WindowShard } from '../../policy/shards.js'
import type { CardObstacle, QueueCard } from '../../window/board.js'
import type { ExitReadings } from '../../window/eddies-measure.js'
import type { HandoffState, MergedReading, PrState, QuestionReading, StateReading } from '../../window/handoff-write.js'
import { Buffer } from 'node:buffer'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CARD_OBSTACLES, MERGE_DONE, NODE_DETECTED, OWNER_WAIT_OPENED, WINDOW_REQUEST } from '../../core/events/events.js'
import { OPEN_WAIT, Rejection } from '../../core/events/stored-event.js'
import { windowCountsOf } from '../../core/repositories/window-board-repository.js'
import { HANDOFF_FIELDS } from '../../core/session/handoff-fields.js'
import { statusOf } from '../../core/session/handoff-status.js'
import { OWNERS_OF_A_STOP } from '../../policy/shards.js'
import { waitText } from '../../window/board.js'
import { archiveOfDay, DAY_FILE_LIMIT, QUESTIONS_HEADING } from '../../window/day-archive.js'
import { UNREAD } from '../../window/eddies-measure.js'
import { stopReasonOf } from '../../window/exit.js'
import { HANDOFF_LIMIT, runHandoffCheck } from '../../window/handoff-check.js'
import { errorLine, nextArchive, OWNER_BOUNDARIES, ROUND_LIMIT_BOUNDARY, runHandoffWrite, sessionHandoffOf, withPrev } from '../../window/handoff-write.js'
import { COMPLETION_OF, windowOf } from '../../window/window.js'
import { busOnFakeStore, handoffReadingsOnFakeStore, keyOf, OWNER_WAITS_TABLE as OWNER_WAITS, windowRequestBusOnFakeStore, windowSessionBusOnFakeStore } from '../bus/bus-fake.js'
import { BUS_CONTRACT, projectionsOnTheFake as busProjections, cardBusOnTheFake, LAUNCH_BUS } from '../bus/merge-bench.js'
import { openWindowQuestion, pendingRequests } from '../bus/window-requests-on.js'

const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const { closeOwnerWait } = WINDOW_REQUEST_BUS.ownerWaits
const bus = windowSessionBusOnFakeStore(DatabaseSync, Rejection)
const { busMerged, busOpenQuestion } = handoffReadingsOnFakeStore({ exists: existsSync, bus, requests: WINDOW_REQUEST_BUS, countsOf: db => windowCountsOf(db, bus), countOf: windowOf, ask: openWindowQuestion, errorLine })
const { appendEvent, openBus, queueTask, reduce } = busOnFakeStore(DatabaseSync, Rejection)

const roots: string[] = []
const BOUNDARIES_THE_BUS_DOES_NOT_KEEP = ['owner-merged-kind', 'missing-right', 'owner-question']
const UNBOUNDED_OWNER_STATUSES = [
  'STATUS: OWNER',
  'STATUS: OWNER — review changes',
  'STATUS: OWNER — boundary: red-ci',
  `STATUS: OWNER — boundary: ${OWNER_BOUNDARIES[0]}\n\nSTATUS: OWNER`,
  'STATUS: OWNER.',
  'STATUS: OWNER—boundary: x',
  'STATUS: OWNER\nSTATUS: n/a',
]
const DECISIONS = fileURLToPath(import.meta.url)
const PARKED = new Map<number, number[]>([[650, []], [652, [650]]])
const NO_BUS: StateReading = { kind: 'unread', why: 'no bus at /nowhere/bus.db' }
const STATE_FIELDS = ['current card', 'queue', 'in-flight', 'blocked']
const WAITS_AT = 7
const STOP_DEADLINE = '2026-10-17T11:00:00.000Z'
function queued(card: number, lane: string, kind: ObstacleKind, detail: string): QueueCard {
  const wait: CardObstacle = { card, lane, kind, lifter: CARD_OBSTACLES[kind].lifter, detail, since: '2026-10-17T10:00:00.000Z', deadline: STOP_DEADLINE, event: card }
  return { card: String(card), lane, reason: waitText(wait), wait }
}
const HELD_ON_A_QUESTION = queued(653, 'lane-2', 'stopped', 'question')
const BLOCKED_LINE = `blocked: #653 stopped question, the window lifts it by ${STOP_DEADLINE} (read at event ${WAITS_AT})\n`
const BUS_STATE: HandoffState = {
  ready: [queued(650, 'lane-1', 'launch', 'startable'), queued(652, 'lane-1', 'launch', 'startable')],
  blocked: [HELD_ON_A_QUESTION],
  waitsAt: WAITS_AT,
  execution: [{ card: 648, pr: null, stage: 'writing', since: null, review: null, markers: [] }, { card: 640, pr: 701, stage: 'awaiting merge', since: null, review: null, markers: [] }],
}
const HANDOFF_WRITE = fileURLToPath(new URL('../../window/handoff-write-root.ts', import.meta.url))
const NOW = new Date('2026-10-17T10:00:00.000Z')
const NO_MERGES: MergedReading = { kind: 'read', cards: [], merges: 0, updates: 0 }
const BELOW_WARN: ExitReadings = { ...UNREAD, context: 10, contextWarn: 100, spent: 1, spendWarn: 100 }
const AT_CONTEXT_WARN: ExitReadings = { ...BELOW_WARN, context: 100 }
let busState: StateReading = NO_BUS
let mergedToday: MergedReading = NO_MERGES
let prStates: Record<number, PrState> = {}
let exitReadings: ExitReadings = BELOW_WARN
let decisionsShard: WindowShard | null = null
const NO_BUS_TO_ASK: QuestionReading = { kind: 'unread', why: 'no bus at /nowhere/bus.db' }
let openQuestion: (question: string) => QuestionReading = () => NO_BUS_TO_ASK

afterEach(() => {
  busState = NO_BUS
  decisionsShard = null
  openQuestion = () => NO_BUS_TO_ASK
  mergedToday = NO_MERGES
  prStates = {}
  exitReadings = BELOW_WARN
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function draft(extra: Record<string, string> = {}): string {
  const values: Record<string, string> = { ...Object.fromEntries(HANDOFF_FIELDS.filter(field => field.id !== 'stop-reason').map(field => [field.label, field.id === 'decisions' ? DECISIONS : `${field.id} value`])), 'queue': '#650 → #652', 'in-flight': '#650 brief', 'owner waits': 'none', 'next task': '#650 brief', ...extra }
  return `# Handoff\n\nrole: window\nsession: 2\n${Object.entries(values).map(([label, value]) => `${label}: ${value}`).join('\n')}\n\nSTATUS: CONTINUE\n`
}

function withoutStateFields(text: string): string {
  return text.split('\n').filter(line => !STATE_FIELDS.some(label => line.startsWith(`${label}:`))).join('\n')
}

function world(): { dir: string, handoff: string, draft: string } {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'handoff-write-')))
  roots.push(dir)
  return { dir, handoff: path.join(dir, 'handoff.md'), draft: path.join(dir, 'draft.md') }
}

function write(args: string[], handoffDir?: string, sessionHandoff: string | null = path.resolve(handoffDir ?? '/nowhere', args[0] ?? '')): { code: number, out: string[], err: string[] } {
  const out: string[] = []
  const err: string[] = []
  const code = runHandoffWrite(args, {
    cwd: '/nowhere',
    handoffDir,
    sessionHandoff,
    exists: existsSync,
    read: file => readFileSync(file, 'utf8'),
    listDir: readdirSync,
    makeDir: dir => mkdirSync(dir, { recursive: true }),
    write: (file, text) => writeFileSync(file, text),
    writeNew: (file, text) => writeFileSync(file, text, { flag: 'wx' }),
    rename: renameSync,
    parked: () => PARKED,
    state: () => busState,
    merged: () => mergedToday,
    prState: pr => prStates[pr] ?? 'OPEN',
    decisionsShard: () => decisionsShard,
    openQuestion,
    readings: () => exitReadings,
    stopReason: stopReasonOf,
    now: () => NOW,
    home: '/home/x',
    out: line => out.push(line),
    err: line => err.push(line),
  })
  return { code, out, err }
}

describe('handoff:write', () => {
  it('measures the limit as handoff:check does', () => {
    const { handoff, draft: file } = world()
    const bloated = draft({ 'not done': 'é'.repeat(HANDOFF_LIMIT / 2 - 100) })
    expect(bloated.length).toBeLessThan(HANDOFF_LIMIT)
    expect(Buffer.byteLength(bloated)).toBeGreaterThan(HANDOFF_LIMIT)
    writeFileSync(file, bloated)
    const refused = write([handoff, file])
    expect(refused.code).toBe(1)
    expect(refused.err.join('\n')).toContain('bytes over the limit of 6000')
    const checked: string[] = []
    const code = runHandoffCheck([file], { exists: existsSync, read: f => readFileSync(f, 'utf8'), parked: () => PARKED, home: '/home/x', out: () => {}, err: line => checked.push(line) })
    expect(code).toBe(1)
    expect(checked.join('\n')).toContain('bytes over the limit of 6000')
    writeFileSync(file, draft())
    const ok = write([handoff, file])
    expect(ok.code).toBe(0)
    expect(ok.out[0]).toContain(`${Buffer.byteLength(readFileSync(handoff, 'utf8'))} bytes`)
  })

  it('archives the old handoff and writes prev', () => {
    const { dir, handoff, draft: file } = world()
    const old = '# Handoff\n\n## STOP — window 1\nold\n\n## STOP — window 0\nolder\n'
    writeFileSync(handoff, old)
    writeFileSync(file, draft())
    expect(write([handoff, file]).code).toBe(0)
    expect(readFileSync(path.join(dir, 'archive', '0001.md'), 'utf8')).toBe(old)
    const written = readFileSync(handoff, 'utf8')
    expect(written.split('\n').slice(2, 4)).toEqual(['## STOP — window, 2026-10-17, session 2, boundary: none', 'prev: archive/0001.md'])
    writeFileSync(file, draft({ prev: 'archive/0009.md' }))
    expect(write([handoff, file]).code).toBe(0)
    expect(readFileSync(path.join(dir, 'archive', '0002.md'), 'utf8')).toBe(written)
    expect(readFileSync(handoff, 'utf8')).toContain('prev: archive/0002.md\n')
    expect(readFileSync(handoff, 'utf8')).not.toContain('0009')
  })

  it('writes prev: none for the first handoff and archives nothing', () => {
    const { dir, handoff, draft: file } = world()
    writeFileSync(file, draft())
    expect(write([handoff, file]).code).toBe(0)
    expect(readFileSync(handoff, 'utf8')).toContain('prev: none\n')
    expect(existsSync(path.join(dir, 'archive'))).toBe(false)
  })

  it('refuses a draft that fails the check, archiving nothing and leaving the handoff unchanged', () => {
    const { dir, handoff, draft: file } = world()
    writeFileSync(handoff, 'old\n')
    for (const bad of [draft({ queue: '#650 then the rest' }), draft({ 'not done': 'x'.repeat(HANDOFF_LIMIT) }), `${draft()}\n## STOP — again\n`]) {
      writeFileSync(file, bad)
      const result = write([handoff, file])
      expect(result.code).toBe(1)
      expect(result.err.at(-1)).toContain('nothing archived')
    }
    expect(readFileSync(handoff, 'utf8')).toBe('old\n')
    expect(existsSync(path.join(dir, 'archive'))).toBe(false)
  })

  it('writes into the directory CONSTRUCT_HANDOFF_DIR names, with the archive and prev: there', () => {
    const { dir, draft: file } = world()
    const ghostDir = path.join(dir, 'ghost-handoff')
    mkdirSync(ghostDir)
    writeFileSync(path.join(ghostDir, 'handoff.md'), 'old\n')
    writeFileSync(file, draft())
    expect(write(['handoff.md', file], ghostDir).code).toBe(0)
    expect(readFileSync(path.join(ghostDir, 'archive', '0001.md'), 'utf8')).toBe('old\n')
    expect(readFileSync(path.join(ghostDir, 'handoff.md'), 'utf8')).toContain('prev: archive/0001.md\n')
    expect(existsSync(path.join(dir, 'archive'))).toBe(false)
  })

  it('refuses a new handoff file that is not the session handoff, writes the session handoff and an existing file', () => {
    const { dir, handoff, draft: file } = world()
    const session = path.join(dir, 'mikoshi.md')
    writeFileSync(file, draft())
    const refused = write([handoff, file], undefined, session)
    expect(refused.code).toBe(1)
    expect(refused.err.join('\n')).toContain(session)
    expect(existsSync(handoff)).toBe(false)
    expect(write([session, file], undefined, session).code).toBe(0)
    expect(existsSync(session)).toBe(true)
    writeFileSync(handoff, 'old\n')
    expect(write([handoff, file], undefined, session).code).toBe(0)
  })

  it('lets a card session with no CONSTRUCT_HANDOFF create its task handoff', () => {
    const { dir, draft: file } = world()
    const task = path.join(dir, '866-handoff.md')
    writeFileSync(file, draft())
    const session = sessionHandoffOf({ CONSTRUCT_CARD: '866', CONSTRUCT_HANDOFF_DIR: dir }, '/home')
    expect(session).toBeNull()
    expect(write([task, file], undefined, session).code).toBe(0)
    expect(existsSync(task)).toBe(true)
  })

  it('a draft whose role is operator is refused as an unknown role', () => {
    const { dir, handoff, draft: file } = world()
    const written = '# Handoff\n\n## STOP — operator, 2026-10-16, session 1, boundary: none\nprev: none\n'
    writeFileSync(handoff, written)
    const refusalOf = (role: string): string[] => {
      writeFileSync(file, draft().replace('role: window', `role: ${role}`))
      const refused = write([handoff, file])
      expect(refused.code).toBe(1)
      return refused.err
    }
    const refused = refusalOf('operator')
    expect(refused.join('\n')).toContain('role: "operator" is not one of window, card')
    expect(refused).toEqual(refusalOf('stranger').map(line => line.replace('stranger', 'operator')))
    expect(readFileSync(handoff, 'utf8')).toBe(written)
    writeFileSync(file, draft())
    expect(write([handoff, file]).code).toBe(0)
    expect(readFileSync(path.join(dir, 'archive', '0001.md'), 'utf8')).toBe(written)
  })

  it('lets a card session that inherited another CONSTRUCT_HANDOFF create its task handoff', () => {
    const { dir, draft: file } = world()
    const inherited = path.join(dir, 'inherited.md')
    const task = path.join(dir, '866-handoff.md')
    writeFileSync(file, draft())
    const session = sessionHandoffOf({ CONSTRUCT_CARD: '866', CONSTRUCT_HANDOFF: inherited, CONSTRUCT_HANDOFF_DIR: dir }, '/home')
    expect(session).toBeNull()
    expect(write([task, file], undefined, session).code).toBe(0)
    expect(existsSync(task)).toBe(true)
    expect(existsSync(inherited)).toBe(false)
  })

  it.each([
    ['unset variables', {}, '/home/.construct/handoff/miko.md'],
    ['empty variables', { CONSTRUCT_HANDOFF: '', CONSTRUCT_HANDOFF_DIR: '', CONSTRUCT_CARD: '' }, '/home/.construct/handoff/miko.md'],
    ['a handoff dir', { CONSTRUCT_HANDOFF_DIR: '/d' }, '/d/miko.md'],
    ['CONSTRUCT_HANDOFF over the dir', { CONSTRUCT_HANDOFF: '/r/h.md', CONSTRUCT_HANDOFF_DIR: '/d' }, '/r/h.md'],
    ['a card session with an inherited CONSTRUCT_HANDOFF', { CONSTRUCT_HANDOFF: '/r/operator.md', CONSTRUCT_HANDOFF_DIR: '/d', CONSTRUCT_CARD: '1' }, null],
    ['a card session with no CONSTRUCT_HANDOFF', { CONSTRUCT_CARD: '866', CONSTRUCT_HANDOFF: '' }, null],
  ] as const)('reads the session handoff from %s', (_, env, expected) => {
    expect(sessionHandoffOf(env, '/home')).toBe(expected)
  })

  it('numbers the archive after the highest archive already there', () => {
    expect(nextArchive([])).toBe('0001.md')
    expect(nextArchive(['0001.md', '0007.md', 'notes.md'])).toBe('0008.md')
  })

  it('puts prev right under the STOP heading and drops any prev the draft carried', () => {
    expect(withPrev('# H\n## STOP\nprev: x\nqueue: #1', 'archive/0003.md')).toBe('# H\n## STOP\nprev: archive/0003.md\nqueue: #1')
  })

  it.each(UNBOUNDED_OWNER_STATUSES)('reads the refused draft %j as OWNER, as relaunch does', (status) => {
    expect(statusOf(draft().replace('STATUS: CONTINUE', status))).toBe('OWNER')
  })

  it.each(UNBOUNDED_OWNER_STATUSES)('refuses STATUS: OWNER with no boundary from the list, archiving nothing and naming the list: %j', (status) => {
    const { dir, handoff, draft: file } = world()
    writeFileSync(handoff, 'old\n')
    writeFileSync(file, draft().replace('STATUS: CONTINUE', status))
    const result = write([handoff, file])
    expect(result.code).toBe(1)
    expect(result.err.join('\n')).toContain(OWNER_BOUNDARIES.join(', '))
    expect(result.err.at(-1)).toContain('nothing archived')
    expect(readFileSync(handoff, 'utf8')).toBe('old\n')
    expect(existsSync(path.join(dir, 'archive'))).toBe(false)
  })

  it('writes STATUS: OWNER that names a boundary from the list, and leaves CONTINUE and DONE as they were', () => {
    for (const status of [...OWNER_BOUNDARIES.map(name => `STATUS: OWNER — boundary: ${name}`), 'STATUS: CONTINUE', 'STATUS: DONE']) {
      const { handoff, draft: file } = world()
      writeFileSync(file, draft().replace('STATUS: CONTINUE', status))
      expect(write([handoff, file]).code).toBe(0)
      expect(readFileSync(handoff, 'utf8')).toContain(`${status}\n`)
    }
  })

  it('refuses STATUS: OWNER while the bus holds a card the window can take', () => {
    const { handoff, draft: file } = world()
    writeFileSync(file, withoutStateFields(draft()).replace('STATUS: CONTINUE', 'STATUS: OWNER — boundary: owner-question'))
    busState = { kind: 'read', state: BUS_STATE }
    const result = write([handoff, file])
    expect(result.code).toBe(1)
    expect(result.err.join('\n')).toContain('owner questions go into the day file and the next card is taken')
    expect(existsSync(handoff)).toBe(false)
  })

  it('handoff:write refuses STATUS: OWNER under an active decisions shard', () => {
    decisionsShard = { id: 'ws-1', by: 'Eli', scope: 'merge+decisions', until: '2026-10-17T16:00:00.000Z' }
    for (const boundary of BOUNDARIES_THE_BUS_DOES_NOT_KEEP) {
      const { handoff, draft: file } = world()
      writeFileSync(file, draft().replace('STATUS: CONTINUE', `STATUS: OWNER — boundary: ${boundary}`))
      const result = write([handoff, file])
      expect(result.code).toBe(1)
      expect(result.err.join('\n')).toContain('under the active merge+decisions shard ws-1')
      expect(existsSync(handoff)).toBe(false)
    }
    for (const status of [`STATUS: OWNER — boundary: ${OWNER_BOUNDARIES[0]}`, 'STATUS: CONTINUE']) {
      const { handoff, draft: file } = world()
      writeFileSync(file, draft().replace('STATUS: CONTINUE', status))
      expect(write([handoff, file]).code).toBe(0)
    }
  })

  it('writes STATUS: OWNER under a decisions shard at every boundary the bus keeps', () => {
    decisionsShard = { id: 'ws-1', by: 'Eli', scope: 'merge+decisions', until: '2026-10-17T16:00:00.000Z' }
    const kept = Object.keys(OWNERS_OF_A_STOP)
    expect(kept.length).toBeGreaterThan(0)
    for (const boundary of kept) {
      const { handoff, draft: file } = world()
      writeFileSync(file, draft().replace('STATUS: CONTINUE', `STATUS: OWNER — boundary: ${boundary}`))
      const result = write([handoff, file])
      expect(result.err).toEqual([])
      expect(result.code).toBe(0)
      expect(statusOf(readFileSync(handoff, 'utf8'))).toBe('OWNER')
    }
  })

  // eslint-disable-next-line test/prefer-lowercase-title
  it('STATUS OWNER naming a round-limit decision is accepted under a decisions shard', () => {
    decisionsShard = { id: 'ws-1', by: 'Eli', scope: 'merge+decisions', until: '2026-10-17T16:00:00.000Z' }
    const { handoff, draft: file } = world()
    writeFileSync(file, draft().replace('STATUS: CONTINUE', `STATUS: OWNER — boundary: ${ROUND_LIMIT_BOUNDARY}`))
    const result = write([handoff, file])
    expect(result.err).toEqual([])
    expect(result.code).toBe(0)
    const written = readFileSync(handoff, 'utf8')
    expect(statusOf(written)).toBe('OWNER')
    expect(written).toContain(`boundary: ${ROUND_LIMIT_BOUNDARY}`)
    expect(OWNER_BOUNDARIES).toContain(ROUND_LIMIT_BOUNDARY)
  })

  it.each(BOUNDARIES_THE_BUS_DOES_NOT_KEEP)('under a decisions shard still refuses STATUS: OWNER at %s, naming what the bus keeps and writing nothing', (boundary) => {
    decisionsShard = { id: 'ws-1', by: 'Eli', scope: 'merge+decisions', until: '2026-10-17T16:00:00.000Z' }
    const { dir, handoff, draft: file } = world()
    writeFileSync(handoff, 'old\n')
    writeFileSync(file, draft().replace('STATUS: CONTINUE', `STATUS: OWNER — boundary: ${boundary}`))
    const result = write([handoff, file])
    expect(result.code).toBe(1)
    expect(result.err.join('\n')).toContain(Object.keys(OWNERS_OF_A_STOP).join(', '))
    expect(readFileSync(handoff, 'utf8')).toBe('old\n')
    expect(existsSync(path.join(dir, 'archive'))).toBe(false)
  })

  it('writes STATUS: OWNER when no card can be taken without the owner', () => {
    const nothingQueued: HandoffState = { ...BUS_STATE, ready: [] }
    const heldForOwner: HandoffState = { ...nothingQueued, blocked: [HELD_ON_A_QUESTION] }
    for (const state of [nothingQueued, heldForOwner]) {
      const { handoff, draft: file } = world()
      writeFileSync(file, withoutStateFields(draft()).replace('STATUS: CONTINUE', 'STATUS: OWNER — boundary: owner-question'))
      busState = { kind: 'read', state }
      const result = write([handoff, file])
      expect(result.err).toEqual([])
      expect(result.code).toBe(0)
    }
  })

  describe('the question of a STATUS: OWNER handoff', () => {
    const OWNER_QUESTION = 'STATUS: OWNER — boundary: owner-question'

    function ownerDraft(extra: Record<string, string> = {}, questions: readonly string[] = ['which path?']): string {
      return draft(extra).replace('STATUS: CONTINUE', `${questions.map(question => `question: ${question}`).join('\n')}\n\n${OWNER_QUESTION}`)
    }

    function realBus(dir: string): { path: string, opened: () => Record<string, unknown>[], open: () => Record<string, unknown>[], close: () => void } {
      const bus = path.join(dir, 'bus.db')
      const db = openBus(bus)
      openQuestion = question => busOpenQuestion(bus, 'session-1', NOW, question)
      return {
        path: bus,
        opened: () => db.prepare(`SELECT payload FROM events WHERE type = ?`).all(OWNER_WAIT_OPENED).map(row => JSON.parse(String(row.payload)) as Record<string, unknown>),
        open: () => {
          reduce(db, 'pending', busProjections())
          return db.prepare(`SELECT id, need, text FROM ${OWNER_WAITS} WHERE state = ?`).all(OPEN_WAIT).map(row => ({ ...row }))
        },
        close: () => db.close(),
      }
    }

    it('handoff write with STATUS: OWNER opens the owner wait in the bus with no bus request', () => {
      const { dir, handoff, draft: file } = world()
      const bus = realBus(dir)
      writeFileSync(file, ownerDraft())
      const result = write([handoff, file])
      expect(result.err).toEqual([])
      expect(result.code).toBe(0)
      expect(bus.open()).toEqual([{ id: 'Q1', need: 'decision', text: 'which path?' }])
      expect(readFileSync(handoff, 'utf8')).toContain('owner waits: Q1 open\n')
      expect(result.out.at(-1)).toContain('owner wait Q1 is open')
      const db = openBus(bus.path)
      expect(pendingRequests(WINDOW_REQUEST_BUS, db)).toEqual([])
      expect(db.prepare('SELECT count(*) AS n FROM events WHERE type = ?').get(WINDOW_REQUEST)).toEqual({ n: 1 })
      db.close()
      bus.close()
    })

    it('a second write of the same question opens no second wait, and one closed opens anew', () => {
      const { dir, handoff, draft: file } = world()
      const bus = realBus(dir)
      writeFileSync(file, ownerDraft())
      expect(write([handoff, file]).code).toBe(0)
      expect(write([handoff, file]).code).toBe(0)
      expect(bus.opened()).toHaveLength(1)
      expect(readFileSync(handoff, 'utf8')).toContain('owner waits: Q1 open\n')
      const db = openBus(bus.path)
      closeOwnerWait(db, NOW.toISOString(), 'policy', 'Q1', 'the first', 1)
      db.close()
      expect(write([handoff, file]).code).toBe(0)
      expect(bus.opened().map(wait => wait.id)).toEqual(['Q1', 'Q2'])
      bus.close()
    })

    it('every question line opens its own wait, and the field keeps what the draft named', () => {
      const { dir, handoff, draft: file } = world()
      const bus = realBus(dir)
      writeFileSync(file, ownerDraft({ 'owner waits': 'Q7 answered' }, ['which path?', 'which name?', 'which path?']))
      expect(write([handoff, file]).code).toBe(0)
      expect(bus.opened().map(wait => wait.text)).toEqual(['which path?', 'which name?'])
      expect(readFileSync(handoff, 'utf8')).toContain('owner waits: Q7 answered; Q1 open; Q2 open\n')
      bus.close()
    })

    it('a draft with no question line opens a wait naming the handoff, unless its owner waits name an open one', () => {
      const { dir, handoff, draft: file } = world()
      const bus = realBus(dir)
      writeFileSync(file, draft({ 'owner waits': 'Q5 open' }).replace('STATUS: CONTINUE', OWNER_QUESTION))
      expect(write([handoff, file]).code).toBe(0)
      expect(bus.opened()).toEqual([])
      writeFileSync(file, draft().replace('STATUS: CONTINUE', OWNER_QUESTION))
      expect(write([handoff, file]).code).toBe(0)
      expect(bus.open()).toEqual([{ id: 'Q1', need: 'decision', text: `${handoff} ends ${OWNER_QUESTION} and names no question: line` }])
      bus.close()
    })

    it.each([
      ['STATUS: CONTINUE', 'STATUS: CONTINUE'],
      ['a refused OWNER under a decisions shard', OWNER_QUESTION],
    ])('%s opens no wait', (_, status) => {
      const { dir, handoff, draft: file } = world()
      const bus = realBus(dir)
      decisionsShard = status === OWNER_QUESTION ? { id: 'ws-1', by: 'Eli', scope: 'merge+decisions', until: '2026-10-17T16:00:00.000Z' } : null
      writeFileSync(file, draft().replace('STATUS: CONTINUE', `question: which path?\n\n${status}`))
      write([handoff, file])
      expect(bus.opened()).toEqual([])
      bus.close()
    })

    it('a bus that cannot be asked leaves the handoff written, saying the question stands only there', () => {
      const { dir, handoff, draft: file } = world()
      openQuestion = question => busOpenQuestion(path.join(dir, 'no-bus.db'), 'session-1', NOW, question)
      writeFileSync(file, ownerDraft())
      const result = write([handoff, file])
      expect(result.code).toBe(0)
      expect(result.out.at(-1)).toContain('the question stands only in the handoff')
      expect(existsSync(path.join(dir, 'no-bus.db'))).toBe(false)
      expect(readFileSync(handoff, 'utf8')).toContain('owner waits: none\n')
    })

    it('holds room for the wait id, so a written handoff never grows past the limit', () => {
      const attempt = (filler: number): { written: number | null, opened: number, err: string } => {
        const { dir, handoff, draft: file } = world()
        const bus = realBus(dir)
        writeFileSync(file, ownerDraft({ 'not done': `value${'x'.repeat(filler)}` }))
        const result = write([handoff, file])
        const reading = { written: existsSync(handoff) ? Buffer.byteLength(readFileSync(handoff, 'utf8')) : null, opened: bus.opened().length, err: result.err.join('\n') }
        bus.close()
        return reading
      }
      const unfilled = attempt(0).written!
      const roomOfQ99999OverQ1 = 'Q99999'.length - 'Q1'.length
      const lastThatFits = HANDOFF_LIMIT - unfilled - roomOfQ99999OverQ1
      expect(attempt(lastThatFits)).toMatchObject({ written: HANDOFF_LIMIT - roomOfQ99999OverQ1, opened: 1 })
      expect(attempt(lastThatFits + 1)).toMatchObject({ written: null, opened: 0, err: expect.stringContaining('bytes over the limit') as unknown })
    })
  })

  it('the in-flight and queue fields are generated from the bus state, not from the draft', () => {
    const { handoff, draft: file } = world()
    writeFileSync(file, withoutStateFields(draft()))
    busState = { kind: 'read', state: BUS_STATE }
    const result = write([handoff, file])
    expect(result.err).toEqual([])
    expect(result.code).toBe(0)
    const written = readFileSync(handoff, 'utf8')
    expect(written).toContain(`## STOP — window, 2026-10-17, session 2, boundary: none\nprev: none\ncurrent card: #648 writing\nqueue: #650 → #652\nin-flight:\n- #648 writing\n- #640 awaiting-merge PR #701\n${BLOCKED_LINE}`)
    expect(written).toContain('stop reason: none\n')
    expect(written).toContain('continue when: continue-when value\n')
    expect(result.out[0]).toContain(`${STATE_FIELDS.join(', ')} from the bus state`)
  })

  it('writes none for every state field the bus holds nothing for', () => {
    const { handoff, draft: file } = world()
    writeFileSync(file, withoutStateFields(draft()))
    expect(write([handoff, file]).code).toBe(1)
    busState = { kind: 'read', state: { ready: [], blocked: [], waitsAt: WAITS_AT, execution: [] } }
    expect(write([handoff, file]).code).toBe(0)
    expect(readFileSync(handoff, 'utf8')).toContain(`current card: none\nqueue: none\nin-flight: none\nblocked: none (read at event ${WAITS_AT})\n`)
  })

  it.each([
    ['a state field in the STOP section', (text: string) => text, 'queue'],
    ['a state field as a heading with prose under it', (text: string) => `${withoutStateFields(text)}\n## blocked\n\nWhy I stopped, in prose.\n`, 'blocked'],
    ['a state field above the STOP section', (text: string) => `in-flight: #999 brief\n${withoutStateFields(text)}`, 'in-flight'],
  ])('refuses a draft that carries %s when the bus state is read, so no word of the draft is dropped', (_, shape, label) => {
    const { dir, handoff, draft: file } = world()
    writeFileSync(handoff, 'old\n')
    writeFileSync(file, shape(draft()))
    busState = { kind: 'read', state: BUS_STATE }
    const result = write([handoff, file])
    expect(result.code).toBe(1)
    expect(result.err.join('\n')).toContain(`${label}: generated from the bus state`)
    expect(result.err.at(-1)).toContain('nothing archived')
    expect(readFileSync(handoff, 'utf8')).toBe('old\n')
    expect(existsSync(path.join(dir, 'archive'))).toBe(false)
  })

  it('writes the owner waits the draft names, the version PR among them, beside the blocked cards the bus state holds', () => {
    const { handoff, draft: file } = world()
    writeFileSync(file, withoutStateFields(draft({ 'owner waits': 'Q3 open PR #900' })))
    busState = { kind: 'read', state: BUS_STATE }
    const result = write([handoff, file])
    expect(result.err).toEqual([])
    expect(result.code).toBe(0)
    const written = readFileSync(handoff, 'utf8')
    expect(written).toContain('owner waits: Q3 open PR #900\n')
    expect(written).toContain(BLOCKED_LINE)
  })

  it('keeps the draft fields and names why when no bus state is read', () => {
    const { handoff, draft: file } = world()
    writeFileSync(file, draft())
    const result = write([handoff, file])
    expect(result.code).toBe(0)
    expect(readFileSync(handoff, 'utf8')).toContain('queue: #650 → #652\n')
    expect(result.out[0]).toContain(`no bus at /nowhere/bus.db: ${STATE_FIELDS.join(', ')} as the draft wrote them`)
  })

  it.each([
    ['an empty bus', (bus: string) => openBus(bus).close(), 'from the bus state'],
    ['no bus', () => {}, 'no bus at'],
    ['a bus path that is a directory', (bus: string) => mkdirSync(bus), 'unreadable'],
  ])('the command reads the bus it is given, and writes the handoff from %s', (_, make, source) => {
    const { dir, handoff, draft: file } = world()
    const bus = path.join(dir, 'bus.db')
    make(bus)
    writeFileSync(file, source === 'from the bus state' ? withoutStateFields(draft()) : draft().replace(/queue: .*/, 'queue: none'))
    const run = spawnSync(process.execPath, ['--import', 'tsx', HANDOFF_WRITE, handoff, file], { encoding: 'utf8', env: { ...process.env, HOME: dir, CONSTRUCT_BUS_DB: bus, CONSTRUCT_CARD: '843', CONSTRUCT_HANDOFF_DIR: dir, NODE_NO_WARNINGS: '1' } })
    expect(run.stderr).toBe('')
    expect(run.status).toBe(0)
    expect(run.stdout).toContain(source)
    expect(readFileSync(handoff, 'utf8')).toContain('queue: none\n')
  })

  it('the windows line is the bus:window count of merge and update', () => {
    const { dir } = world()
    const bus = path.join(dir, 'bus.db')
    const db = openBus(bus)
    const ts = NOW.toISOString()
    for (const [queue, card, detected] of [['merge', 990, true], ['merge', 991, false], ['update', 992, true]] as const) {
      const task = { queue, cardId: card, pr: card, head: card.toString(16).padStart(40, 'b') }
      queueTask(db, ts, task)
      const key = keyOf(task)
      if (detected)
        appendEvent(db, { ts, type: NODE_DETECTED, actor: `worker:${queue}:s1`, cardId: card, pr: card, head: task.head, dedupeKey: `${NODE_DETECTED}:${queue}:${key}`, payload: { key, via: 'event', event_id: 1, outcome: 'queued' }, legacy: false })
      appendEvent(db, { ts, type: COMPLETION_OF[queue], actor: `worker:${queue}:s1`, cardId: card, pr: card, head: task.head, dedupeKey: `${COMPLETION_OF[queue]}:${key}`, payload: {}, legacy: false })
    }
    db.close()
    expect(busMerged(bus, '2026-10-17T00:00:00.000Z')).toEqual({ kind: 'read', cards: [990, 991], merges: 0, updates: 1 })
  })

  it('the merged cards are those merged since the start only', () => {
    const { dir } = world()
    const bus = path.join(dir, 'bus.db')
    const db = openBus(bus)
    for (const [card, ts] of [[993, '2026-10-16T00:00:00.000Z'], [994, '2026-10-18T00:00:00.000Z']] as const)
      appendEvent(db, { ts, type: MERGE_DONE, actor: 'worker:merge:s1', cardId: card, pr: card, head: null, dedupeKey: `${MERGE_DONE}:${card}`, payload: {}, legacy: false })
    db.close()
    expect(busMerged(bus, '2026-10-17T00:00:00.000Z')).toMatchObject({ kind: 'read', cards: [994] })
  })

  it('handoff:write with STATUS: CONTINUE does not kill the session', () => {
    const { dir, draft: file } = world()
    const handoff = path.join(dir, 'miko.md')
    const stub = path.join(dir, 'claude')
    writeFileSync(file, draft().replace(/queue: .*/, 'queue: none'))
    writeFileSync(stub, '#!/bin/sh\n"$NODE" --import tsx "$HANDOFF_WRITE" "$HANDOFF" "$DRAFT" >"$STUB_DIR/write.log" 2>&1\nsleep 2\necho survived > "$STUB_DIR/survived"\n', { mode: 0o755 })
    const { CLAUDE_CODE_SESSION_ID: _session, CONSTRUCT_HANDOFF: _handoff, CONSTRUCT_CARD: _card, ...env } = process.env
    const run = spawnSync(stub, [], { encoding: 'utf8', env: { ...env, HOME: dir, STUB_DIR: dir, NODE: process.execPath, HANDOFF_WRITE, HANDOFF: handoff, DRAFT: file, CONSTRUCT_HANDOFF_DIR: dir, CONSTRUCT_BUS_DB: path.join(dir, 'bus.db'), CLAUDE_PROJECT_DIR: dir, NODE_NO_WARNINGS: '1' } })
    expect({ status: run.status, signal: run.signal }).toEqual({ status: 0, signal: null })
    expect(readFileSync(path.join(dir, 'write.log'), 'utf8')).toContain(`${handoff}: `)
    expect(statusOf(readFileSync(handoff, 'utf8'))).toBe('CONTINUE')
    expect(readFileSync(path.join(dir, 'survived'), 'utf8')).toBe('survived\n')
  }, 20_000)

  it('handoff:write does not import miko:exit', () => {
    const source = readFileSync(HANDOFF_WRITE, 'utf8')
    expect(source).not.toMatch(/\b(?:runMikoExit|realMikoExitDeps|exitDecision)\b/)
    expect(source.match(/from ['"]\.\/exit(?:\.js)?['"]/g)).toEqual(['from \'./exit.js\''])
    expect(source).toMatch(/import \{ stopReasonOf \} from '\.\/exit\.js'/)
  })

  it('generates the STOP heading, merged today and the stop reason, and refuses them in the draft', () => {
    const { handoff, draft: file } = world()
    mergedToday = { kind: 'read', cards: [992, 1013], merges: 2, updates: 3 }
    exitReadings = AT_CONTEXT_WARN
    writeFileSync(file, draft({ 'next task': 'item 2 of the queue' }).replace('session: 2', 'session: 13'))
    const written = write([handoff, file])
    expect(written.err).toEqual([])
    expect(written.code).toBe(0)
    const text = readFileSync(handoff, 'utf8')
    expect(text).toContain('## STOP — window, 2026-10-17, session 13, boundary: context\n')
    expect(text).toContain('merged today: #992, #1013\nwindows: merge 2, update 3\nstop reason: context (100/100 tokens, 1/100 spend)\n')
    expect(text).not.toContain('role:')
    expect(text).not.toContain('session:')
    mergedToday = { kind: 'unread', why: 'no bus' }
    writeFileSync(file, draft())
    expect(write([handoff, file]).code).toBe(0)
    expect(readFileSync(handoff, 'utf8')).toContain('merged today: unread (no bus)\nwindows: unread\n')
    const before = readFileSync(handoff, 'utf8')
    const bad = draft({ 'merged today': '#1', 'windows': 'merge 1', 'stop reason': 'context', 'next task': 'whatever' }).replace('role: window\nsession: 2', '## STOP — x\nrole: owner\nsession: x')
    writeFileSync(file, bad)
    const refused = write([handoff, file])
    expect(refused.code).toBe(1)
    const lines = refused.err.join('\n')
    for (const part of ['STOP heading: generated', 'merged today: generated', 'windows: generated', 'stop reason: generated', 'role: "owner"', 'session: "x"', 'next task: "whatever"'])
      expect(lines).toContain(part)
    expect(refused.err.at(-1)).toContain('nothing archived')
    expect(readFileSync(handoff, 'utf8')).toBe(before)
    writeFileSync(file, draft().replace('STATUS: CONTINUE', 'STATUS: DONE'))
    expect(write([handoff, file]).code).toBe(0)
    expect(readFileSync(handoff, 'utf8')).toContain('boundary: done\n')
    expect(readFileSync(handoff, 'utf8')).toContain('stop reason: done (100/100 tokens, 1/100 spend)\n')
  })

  it('refuses an owner wait naming a merged or closed pull request', () => {
    const { handoff, draft: file } = world()
    writeFileSync(handoff, 'old\n')
    writeFileSync(file, draft({ 'owner waits': 'Q3 open PR #669; Q4 answered PR #824; Q5 open' }))
    prStates = { 669: 'OPEN', 824: 'MERGED' }
    const merged = write([handoff, file])
    expect(merged.code).toBe(1)
    expect(merged.err.filter(line => line.includes('owner waits'))).toEqual(['[handoff:write] owner waits: PR #824 is merged; drop it'])
    expect(readFileSync(handoff, 'utf8')).toBe('old\n')
    prStates = { 669: 'CLOSED', 824: 'OPEN' }
    expect(write([handoff, file]).err.filter(line => line.includes('owner waits'))).toEqual(['[handoff:write] owner waits: PR #669 is closed; drop it'])
    prStates = { 669: 'unread', 824: 'OPEN' }
    expect(write([handoff, file]).code).toBe(0)
    expect(readFileSync(handoff, 'utf8')).toContain('owner waits: Q3 open PR #669 (PR #669 unread); Q4 answered PR #824; Q5 open\n')
    writeFileSync(file, draft({ 'owner waits': 'waiting for the owner' }))
    const prose = write([handoff, file])
    expect(prose.code).toBe(1)
    expect(prose.err.join('\n')).toContain('owner waits: "waiting for the owner" is not Q<N>')
  })

  it('runHandoffWrite with STATUS: CONTINUE kills nothing', () => {
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => true)
    try {
      const { handoff, draft: file } = world()
      writeFileSync(file, draft())
      expect(write([handoff, file]).code).toBe(0)
      expect(statusOf(readFileSync(handoff, 'utf8'))).toBe('CONTINUE')
      expect(kill).not.toHaveBeenCalled()
    }
    finally {
      kill.mockRestore()
    }
  })

  it('after handoff:write the day file is at most the limit and the handoff has no whole reading', () => {
    const { dir, handoff, draft: file } = world()
    const dayFile = path.join(dir, 'day-2026-10-17.md')
    const progress = `## Progress (window-maintained)\n\n${'- session 1, a step.\n'.repeat(600)}`
    writeFileSync(dayFile, `# Day\n\n## Owner order, session 1\n\nold order\n\n## Owner order, session 2\n\nthis order\n\n${QUESTIONS_HEADING}\n\n- Q1 answered — one\n- Q2 open — two\n\n${progress}`)
    expect(Buffer.byteLength(readFileSync(dayFile, 'utf8'))).toBeGreaterThan(DAY_FILE_LIMIT)
    writeFileSync(file, draft({ 'not done': `owner answers in ${dayFile}, read them whole` }))
    const refused = write([handoff, file])
    expect(refused.code).toBe(1)
    expect(refused.err.join('\n')).toContain('orders a whole reading')
    expect(existsSync(handoff)).toBe(false)
    expect(existsSync(archiveOfDay(dayFile))).toBe(false)

    writeFileSync(file, draft({ 'not done': `owner order in ${dayFile}; the earlier one in ${archiveOfDay(dayFile)} § Owner order, session 1` }))
    const ok = write([handoff, file])
    expect(ok.code).toBe(0)
    const kept = readFileSync(dayFile, 'utf8')
    expect(Buffer.byteLength(kept)).toBeLessThanOrEqual(DAY_FILE_LIMIT)
    expect(kept).toBe(`# Day\n\n## Owner order, session 2\n\nthis order\n\n${QUESTIONS_HEADING}\n\n- Q2 open — two\n`)
    const archive = readFileSync(archiveOfDay(dayFile), 'utf8')
    expect(archive).toContain('## Owner order, session 1\n\nold order')
    expect(archive).toContain('- Q1 answered — one')
    expect(archive).toContain(progress.trimEnd())
    expect(readFileSync(handoff, 'utf8')).not.toMatch(/read them whole/)
  })

  it('a day file over the limit after the archive refuses as a question for the owner and writes nothing', () => {
    const { dir, handoff, draft: file } = world()
    const dayFile = path.join(dir, 'day-2026-10-17.md')
    const text = `# Day\n\n${QUESTIONS_HEADING}\n\n${'- Q1 open — a long question\n'.repeat(400)}`
    writeFileSync(dayFile, text)
    writeFileSync(file, draft({ 'not done': `questions in ${dayFile}` }))
    const refused = write([handoff, file])
    expect(refused.code).toBe(1)
    expect(refused.err.join('\n')).toMatch(new RegExp(`over the limit of ${DAY_FILE_LIMIT}; a question for the owner`))
    expect(readFileSync(dayFile, 'utf8')).toBe(text)
    expect(existsSync(archiveOfDay(dayFile))).toBe(false)
    expect(existsSync(handoff)).toBe(false)
  })

  it('refuses a draft that names the day archive without a heading', () => {
    const { handoff, draft: file } = world()
    writeFileSync(file, draft({ 'not done': 'see day-2026-10-17.archive.md' }))
    const refused = write([handoff, file])
    expect(refused.code).toBe(1)
    expect(refused.err.join('\n')).toContain('names the day archive without a heading')
  })

  it('refuses a bad argv', () => {
    expect(write([]).code).toBe(2)
    expect(write(['a.md']).code).toBe(2)
    expect(write(['a.md', 'b.md', '--parking']).code).toBe(2)
    expect(write(['a.md', 'b.md', '--parking', '/p']).code).toBe(2)
  })
})
