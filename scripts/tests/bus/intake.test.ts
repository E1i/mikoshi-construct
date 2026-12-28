import type { SpawnSyncReturns } from 'node:child_process'
import type { CardEvent } from '../../../src/card/grammar.js'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { runMain } from 'citty'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMain } from '../../../src/command-tree.js'
import { runAdmit } from '../../../src/commands/intake/admit.js'
import { bodySha } from '../../../src/commands/intake/confirm.js'
import { runMove } from '../../../src/commands/intake/move.js'
import { appendCardEvent, laid } from '../../core/card/card-bodies.js'
import { OWNER_ANSWER_START } from '../../core/command-registry/consumer-commands.js'
import { CARD_ADMITTED, CARD_DROPPED, CARD_MOVED, CARD_WAITING, FACTORY_MODE, LANE_ASSIGNED, OWNER_WAIT_OPENED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { BUS_DB_VARIABLE, busPathOf, ForeignBusRefused, machineBusPath, OWNER_AGENT_FILE, repoHome, repoIdOf } from '../../core/layout/bus-path.js'
import * as intake from '../../intake/bus-intake.js'
import { importJournalFile } from '../../intake/import.js'
import { intakeWritesOf } from '../../intake/intake-repository.js'
import { launchWaitsOf } from '../../nodes/launch/lane-assign.js'
import { BOARD_BUS } from './board-on-fake.js'
import { busOnFakeStore, intakeOnFakeStore, intakePortsOnFakeStore, netWatchBusOnFakeStore, windowRequestBusOnFakeStore } from './bus-fake.js'
import { BusDecisions } from './decisions-on.js'
import { BUS_CONTRACT, cardBusOnTheFake, LAUNCH_BUS } from './merge-bench.js'
import { requestFromWindow, WindowRequests } from './window-requests-on.js'

const { appendEvent, openBus } = busOnFakeStore(DatabaseSync, Rejection)
const INTAKE_BUS = intakeOnFakeStore(Rejection, { intake, contract: BUS_CONTRACT, cardsOf: cardBusOnTheFake })
const { busCardEvents } = INTAKE_BUS
const busIntakePorts = intakePortsOnFakeStore(INTAKE_BUS, { decisionsOf: db => new BusDecisions(db), waitsOf: db => launchWaitsOf(LAUNCH_BUS.launches(db), Date.now) })
const IMPORT_BUS = netWatchBusOnFakeStore(DatabaseSync, Rejection)
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })

const NOW = new Date('2026-10-12T16:00:00.000Z')
const AFTER_THE_CUTOFF = new Date('2026-10-13T09:00:00.000Z')
const CARD = '#90 port-card [implement/netwatch/S/cheap/auto] · depends — · blocks —'
const roots: string[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

interface World { root: string, parking: string, journal: string, repo: string, bus: string }

function world(): World {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-intake-'))
  roots.push(root)
  const repo = path.join(root, 'repo')
  mkdirSync(path.join(repo, 'src'), { recursive: true })
  writeFileSync(path.join(repo, 'src', 'a.ts'), '')
  return { root, parking: path.join(root, 'parking'), journal: path.join(root, 'handoff', 'ghosts.jsonl'), repo, bus: path.join(root, 'bus.db') }
}

function park(w: World, dir: string): string {
  const lane = path.join(w.parking, dir)
  mkdirSync(lane, { recursive: true })
  const file = path.join(lane, '90.md')
  writeFileSync(file, `card: ${CARD}\nbranch: feat/port-card\ntouches: src/a.ts\ncontinue: stop\nwho: shift\n\nDo the thing.\n`)
  return file
}

function cardEvents(w: World): Record<string, unknown>[] {
  const db = openBus(w.bus)
  try {
    return (db.prepare(`SELECT type, actor, card_id, payload FROM events WHERE legacy = 0 AND type != '${LANE_ASSIGNED}' ORDER BY id`).all() as { type: string, actor: string, card_id: number, payload: string }[])
      .map(row => ({ type: row.type, actor: row.actor, cardId: row.card_id, payload: JSON.parse(row.payload) as unknown }))
  }
  finally {
    db.close()
  }
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

function admissions(w: World): { id: number, payload: Record<string, unknown> }[] {
  const db = openBus(w.bus)
  try {
    return (db.prepare(`SELECT id, payload FROM events WHERE type = '${CARD_ADMITTED}' ORDER BY id`).all() as { id: number, payload: string }[])
      .map(row => ({ id: row.id, payload: JSON.parse(row.payload) as Record<string, unknown> }))
  }
  finally {
    db.close()
  }
}

function appendEventRow(db: ReturnType<typeof openBus>): void {
  db.prepare('INSERT INTO events (ts, type, actor, card_id, dedupe_key, payload, legacy) VALUES (\'2026-10-12T12:00:00.000Z\', \'card.state\', \'test\', 80, \'seed\', \'{}\', 1)').run()
}

function withPort<T>(w: World, act: (events: ReturnType<typeof busCardEvents>) => T): T {
  const db = openBus(w.bus)
  try {
    return act(busCardEvents(db, 's1'))
  }
  finally {
    db.close()
  }
}

function admitThroughThePorts(w: World, file: string): string {
  const db = openBus(w.bus)
  try {
    const ports = busIntakePorts(db, 's1')
    return runAdmit({ file, dir: w.repo, dryRun: false, autoConfirm: false, parkingRoot: w.parking, events: ports.cardEvents, cardStates: ports.cardStates, admissions: ports.cardAdmissions }, () => AFTER_THE_CUTOFF).status
  }
  finally {
    db.close()
  }
}

function setMode(w: World, mode: string): void {
  const db = openBus(w.bus)
  const refuse = (): never => {
    throw new Error('a mode request uses no tool')
  }
  try {
    requestFromWindow(WINDOW_REQUEST_BUS, db, NOW.toISOString(), 's1', { kind: 'mode', mode })
    new WindowRequests(db, () => NOW, { treeOf: refuse, exists: refuse, cutTree: refuse, dryRunOf: refuse, addDecision: refuse, causeHolds: refuse, closePr: refuse, closeDropped: () => [] }, WINDOW_REQUEST_BUS).run()
  }
  finally {
    db.close()
  }
}

function parkCard(w: World, id: number): string {
  mkdirSync(w.parking, { recursive: true })
  const file = path.join(w.parking, `${id}.md`)
  writeFileSync(file, `card: #${id} card-${id} [implement/netwatch/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${id}\ntouches: src/a.ts\ncontinue: stop\nwho: shift\n\nDo the thing.\n`)
  return file
}

function admittedLanes(w: World): boolean[] {
  return admissions(w).map(admission => 'lane' in admission.payload)
}

function admitSlice(w: World, id: number, depends: number[]): void {
  withPort(w, events => events({ type: CARD_ADMITTED, cardId: id, ts: NOW.toISOString(), dedupeKey: `slice-${id}`, payload: { card: `#${id} slice-${id} [implement/netwatch/S/cheap/auto] · depends ${depends.map(at => `#${at}`).join(', ') || '—'} · blocks —`, depends } }))
}

describe('intake lays no lane, whatever the factory mode', () => {
  it('in window mode an admitted card carries no lane', () => {
    const w = world()
    for (const id of [91, 92, 93])
      expect(withPort(w, events => runAdmit({ file: parkCard(w, id), dir: w.repo, dryRun: false, autoConfirm: false, parkingRoot: w.parking, events }, () => NOW)).status).toBe('admitted')
    expect(admittedLanes(w)).toEqual([false, false, false])
  })

  it('in parallel independent cards, slices of one card and an amendment carry no lane', () => {
    const w = world()
    setMode(w, 'parallel')
    admitSlice(w, 90, [])
    admitSlice(w, 91, [90])
    admitSlice(w, 92, [])
    withPort(w, events => events({ type: CARD_ADMITTED, cardId: 90, ts: NOW.toISOString(), dedupeKey: 'amend-90', payload: { card: '#90 slice-90', lane: 'lane-01', depends: [], source: 'amend' } }))
    expect(admittedLanes(w)).toEqual([false, false, false, false])
  })
})

describe('pnpm intake writes card events to bus.db', () => {
  it('an --admit through the port writes card.admitted to the bus as the intake worker', () => {
    const w = world()
    const file = park(w, 'lane-7')
    expect(withPort(w, events => runAdmit({ file, dir: w.repo, dryRun: false, autoConfirm: false, parkingRoot: w.parking, events }, () => NOW)).status).toBe('admitted')
    expect(cardEvents(w)).toMatchObject([{ type: CARD_ADMITTED, actor: 'worker:intake:s1', cardId: 90, payload: { card: CARD, depends: [], decision: 'auto', contour: 'cheap' } }])
    expect(cardEvents(w)[0]!.payload).not.toHaveProperty('lane')
  })

  it('an --admit through the port writes no lane.assigned', () => {
    const w = world()
    expect(withPort(w, events => runAdmit({ file: park(w, 'lane-7'), dir: w.repo, dryRun: false, autoConfirm: false, parkingRoot: w.parking, events }, () => NOW)).status).toBe('admitted')
    const db = openBus(w.bus)
    try {
      expect(db.prepare(`SELECT card_id FROM events WHERE type = '${LANE_ASSIGNED}'`).all()).toEqual([])
    }
    finally {
      db.close()
    }
  })

  it('an --admit with the bus writes text, textSha, prevTextSha and prevAdmissionId', () => {
    const w = world()
    vi.stubEnv(BUS_DB_VARIABLE, w.bus)
    const file = park(w, 'lane-7')
    const text = readFileSync(file, 'utf8')
    expect(admitThroughThePorts(w, file)).toBe('admitted')
    expect(admissions(w).map(admission => admission.payload)).toMatchObject([{ card: CARD, text, textSha: sha256(text), prevTextSha: null, prevAdmissionId: null }])
  })

  it('a second admission names the first as prevAdmissionId and its textSha as prevTextSha', () => {
    const w = world()
    vi.stubEnv(BUS_DB_VARIABLE, w.bus)
    const file = park(w, 'lane-7')
    const first = readFileSync(file, 'utf8')
    expect(admitThroughThePorts(w, file)).toBe('admitted')
    const second = first.replace('Do the thing.', 'Do the other thing.')
    writeFileSync(file, second)
    expect(admitThroughThePorts(w, file)).toBe('admitted')
    const [earlier, later] = admissions(w)
    expect(later!.payload).toMatchObject({ text: second, textSha: sha256(second), prevAdmissionId: earlier!.id, prevTextSha: sha256(first) })
  })

  it('a move into a lane admits no new version of the card', () => {
    const w = world()
    vi.stubEnv(BUS_DB_VARIABLE, w.bus)
    expect(admitThroughThePorts(w, park(w, ''))).toBe('admitted')
    expect(withPort(w, events => runMove({ move: '#90', to: 'lane-8', draft: undefined, taken: undefined, admit: undefined, parking: w.parking, events }, () => AFTER_THE_CUTOFF)).status).toBe('moved')
    expect(admissions(w)).toHaveLength(1)
  })

  it('a move into a lane leaves the parked file where it is and makes no lane folder', () => {
    const w = world()
    vi.stubEnv(BUS_DB_VARIABLE, w.bus)
    const file = park(w, '')
    expect(admitThroughThePorts(w, file)).toBe('admitted')
    expect(withPort(w, events => runMove({ move: '#90', to: 'lane-8', draft: undefined, taken: undefined, admit: undefined, parking: w.parking, events }, () => AFTER_THE_CUTOFF)).status).toBe('moved')
    expect([existsSync(file), existsSync(path.join(w.parking, 'lane-8'))]).toEqual([true, false])
  })

  it('an admission after one that carries no textSha names it as prevAdmissionId with prevTextSha null', () => {
    const w = world()
    vi.stubEnv(BUS_DB_VARIABLE, w.bus)
    const file = park(w, 'lane-7')
    const db = openBus(w.bus)
    try {
      db.prepare(`INSERT INTO events (ts, type, actor, card_id, dedupe_key, payload, legacy) VALUES ('2026-10-12T12:00:00.000Z', '${CARD_ADMITTED}', 'test', 90, 'before-text', ?, 0)`).run(JSON.stringify({ card: CARD, bodySha: 'old' }))
    }
    finally {
      db.close()
    }
    expect(admitThroughThePorts(w, file)).toBe('admitted')
    const [earlier, later] = admissions(w)
    expect(later!.payload).toMatchObject({ prevAdmissionId: earlier!.id, prevTextSha: null })
  })

  it('a move into a lane writes card.moved naming the lane id alone', () => {
    const w = world()
    vi.stubEnv(BUS_DB_VARIABLE, w.bus)
    expect(admitThroughThePorts(w, park(w, ''))).toBe('admitted')
    expect(withPort(w, events => runMove({ move: '#90', to: 'lane-8', draft: undefined, taken: undefined, admit: undefined, parking: w.parking, events }, () => NOW)).status).toBe('moved')
    const [, moved, after] = cardEvents(w)
    expect(moved).toMatchObject({ type: CARD_MOVED, cardId: 90 })
    expect(moved!.payload).toEqual({ lane: 'lane-8' })
    expect(after).toBeUndefined()
  })

  it('a move into a directory that is no lane takes the card off the queue with card.dropped alone', () => {
    const w = world()
    vi.stubEnv(BUS_DB_VARIABLE, w.bus)
    expect(admitThroughThePorts(w, park(w, ''))).toBe('admitted')
    expect(withPort(w, events => runMove({ move: '#90', to: 'notes', draft: undefined, taken: undefined, admit: undefined, parking: w.parking, events }, () => NOW)).status).toBe('moved')
    expect(cardEvents(w).map(event => event.type)).toEqual([CARD_ADMITTED, CARD_DROPPED])
  })

  it('a move of a card with no card.admitted in the bus is refused, and the file stays where it was', () => {
    const w = world()
    const file = park(w, '')
    expect(() => withPort(w, events => runMove({ move: '#90', to: 'lane-8', draft: undefined, taken: undefined, admit: undefined, parking: w.parking, events }, () => AFTER_THE_CUTOFF))).toThrow('#90 has no card.admitted in the bus')
    expect(existsSync(file)).toBe(true)
    expect(cardEvents(w)).toEqual([])
  })

  it.each(['dropped', 'archive', 'superseded'])('a parked card the bus never admitted is dropped with card.dropped when it moves into %s', (target) => {
    const w = world()
    park(w, '')
    expect(withPort(w, events => runMove({ move: '#90', to: target, draft: undefined, taken: undefined, admit: undefined, parking: w.parking, events }, () => AFTER_THE_CUTOFF)).status).toBe('moved')
    expect(existsSync(path.join(w.parking, target, '90.md'))).toBe(true)
    expect(cardEvents(w)).toMatchObject([{ type: CARD_DROPPED, actor: 'worker:intake:s1', cardId: 90, payload: { to: path.join(w.parking, target) } }])
  })

  it('a backfilled card counts as admitted: its move into dropped is held by the bus', () => {
    const w = world()
    park(w, '')
    const db = openBus(w.bus)
    try {
      db.prepare(`INSERT INTO events (ts, type, actor, card_id, dedupe_key, payload, legacy) VALUES ('2026-10-12T12:00:00.000Z', '${CARD_ADMITTED}', 'worker:backfill:window', 90, 'backfilled', ?, 0)`).run(JSON.stringify({ card: CARD, source: 'backfill' }))
    }
    finally {
      db.close()
    }
    expect(withPort(w, events => runMove({ move: '#90', to: 'dropped', draft: undefined, taken: undefined, admit: undefined, parking: w.parking, events }, () => AFTER_THE_CUTOFF)).status).toBe('moved')
    expect(cardEvents(w).map(event => event.type)).toEqual([CARD_ADMITTED, CARD_DROPPED])
  })

  it('with the bus a second --admit of an unchanged card is alreadyAdmitted, the bus holds one card.admitted and the journal no intake line', () => {
    const w = world()
    vi.stubEnv(BUS_DB_VARIABLE, w.bus)
    const file = park(w, 'lane-7')
    const admitWithTheBus = (): string => {
      const db = openBus(w.bus)
      try {
        const ports = busIntakePorts(db, 's1')
        return runAdmit({ file, dir: w.repo, dryRun: false, autoConfirm: false, parkingRoot: w.parking, events: ports.cardEvents, cardStates: ports.cardStates, admissions: ports.cardAdmissions }, () => AFTER_THE_CUTOFF).status
      }
      finally {
        db.close()
      }
    }
    expect(admitWithTheBus()).toBe('admitted')
    expect(admitWithTheBus()).toBe('alreadyAdmitted')
    expect(cardEvents(w).filter(event => event.type === CARD_ADMITTED)).toHaveLength(1)
    expect(existsSync(w.journal)).toBe(false)
  })

  it('with the bus an unchanged card admitted again after an amend is alreadyAdmitted against the latest admission', () => {
    const w = world()
    vi.stubEnv(BUS_DB_VARIABLE, w.bus)
    const file = park(w, 'lane-7')
    expect(admitThroughThePorts(w, file)).toBe('admitted')
    writeFileSync(file, readFileSync(file, 'utf8').replace('Do the thing.', 'Do the other thing.'))
    expect(admitThroughThePorts(w, file)).toBe('admitted')
    expect(admitThroughThePorts(w, file)).toBe('alreadyAdmitted')
    expect(cardEvents(w).filter(event => event.type === CARD_ADMITTED)).toHaveLength(2)
  })

  it('with the bus a card admitted, then moved into a lane, is alreadyAdmitted, not amended', () => {
    const w = world()
    vi.stubEnv(BUS_DB_VARIABLE, w.bus)
    expect(admitThroughThePorts(w, park(w, ''))).toBe('admitted')
    expect(withPort(w, events => runMove({ move: '#90', to: 'lane-8', draft: undefined, taken: undefined, admit: undefined, parking: w.parking, events }, () => AFTER_THE_CUTOFF)).status).toBe('moved')
    expect(admitThroughThePorts(w, path.join(w.parking, '90.md'))).toBe('alreadyAdmitted')
  })

  it('the one-time import does not admit a second time a card the port admitted', () => {
    const w = world()
    const file = park(w, 'lane-7')
    withPort(w, events => runAdmit({ file, dir: w.repo, dryRun: false, autoConfirm: false, parkingRoot: w.parking, events }, () => NOW))
    mkdirSync(path.dirname(w.journal), { recursive: true })
    writeFileSync(w.journal, `${JSON.stringify({ event: 'intake', task: '90', card: CARD, confirmation: 'none', corrections: [], bodySha: bodySha(readFileSync(file, 'utf8')), source: 'admit', ts: NOW.toISOString() })}\n`)
    const db = openBus(w.bus)
    expect(importJournalFile(intakeWritesOf(db, IMPORT_BUS), w.journal)).toEqual({ imported: 1, present: 0, unreadable: [] })
    db.close()
    expect(cardEvents(w).filter(event => event.type === CARD_ADMITTED)).toHaveLength(1)
  })

  it('the CLI createMain builds reaches the port with the intake command\'s --admit', async () => {
    const w = world()
    vi.stubEnv(BUS_DB_VARIABLE, w.bus)
    const file = park(w, '')
    const db = openBus(w.bus)
    try {
      await runMain(createMain(() => BOARD_BUS, busIntakePorts(db)), { rawArgs: ['intake', '--admit', file, '--dir', w.repo, '--plain'] })
    }
    finally {
      db.close()
    }
    expect(cardEvents(w)).toMatchObject([{ type: CARD_ADMITTED, cardId: 90, payload: { card: CARD } }])
    expect(cardEvents(w)[0]!.payload).not.toHaveProperty('lane')
    expect(existsSync(w.journal)).toBe(false)
  })

  it('through createMain an unchanged card admitted twice leaves one card.admitted in the bus', async () => {
    const w = world()
    vi.stubEnv(BUS_DB_VARIABLE, w.bus)
    const file = park(w, '')
    const db = openBus(w.bus)
    try {
      for (let run = 0; run < 2; run++)
        await runMain(createMain(() => BOARD_BUS, busIntakePorts(db)), { rawArgs: ['intake', '--admit', file, '--dir', w.repo, '--plain'] })
    }
    finally {
      db.close()
    }
    expect(cardEvents(w).filter(event => event.type === CARD_ADMITTED)).toHaveLength(1)
  })

  it('the ports pnpm intake builds read the bus\'s card states, so --admit drops a depends the bus ended and admits a card carrying one the bus runs with a card.waiting naming it, though a journal names it merged', async () => {
    const w = world()
    vi.stubEnv(BUS_DB_VARIABLE, w.bus)
    const lane = path.join(w.parking, '')
    mkdirSync(lane, { recursive: true })
    const card = (id: number, depends: string): string => `#${id} dep-card-${id} [implement/netwatch/S/cheap/auto] · depends ${depends} · blocks —`
    const parkAs = (id: number, depends: string): string => {
      const file = path.join(lane, `${id}.md`)
      writeFileSync(file, `card: ${card(id, depends)}\nbranch: feat/dep-card-${id}\ntouches: src/a.ts\ncontinue: stop\nwho: shift\n\nDo the thing.\n`)
      return file
    }
    const db = openBus(w.bus)
    try {
      appendEventRow(db)
      db.prepare('INSERT INTO cards (card_id, state, pr, event_id) VALUES (80, \'closed\', NULL, 1), (81, \'running\', NULL, 1)').run()
      mkdirSync(path.dirname(w.journal), { recursive: true })
      writeFileSync(w.journal, `${JSON.stringify({ event: 'merge', task: '81', pr: 181, by: 'E1i', commit: 'c0ffee', ts: '2026-10-12T18:00:00.000Z' })}\n`)
      const ended = parkAs(91, '#80')
      const late = parkAs(92, '#81')
      const main = createMain(() => BOARD_BUS, busIntakePorts(db))
      await runMain(main, { rawArgs: ['intake', '--admit', ended, '--dir', w.repo, '--plain', '--auto-confirm'] })
      await runMain(main, { rawArgs: ['intake', '--admit', late, '--dir', w.repo, '--plain'] })
    }
    finally {
      db.close()
    }
    expect(cardEvents(w).filter(event => event.type === CARD_ADMITTED).map(event => (event.payload as { card: string }).card)).toEqual([card(91, '—'), card(92, '#81')])
    expect(cardEvents(w).filter(event => event.type === CARD_WAITING).map(event => [event.cardId, event.payload])).toEqual([[92, { depends: [81], code: 'depends', detail: expect.stringContaining('the bus lifts it by') }]])
  })
})

describe('the owner wait of a draft with open choices', () => {
  const asked = (db: DatabaseSync): Record<string, unknown>[] => (db.prepare(`SELECT actor, card_id, payload FROM events WHERE type = '${OWNER_WAIT_OPENED}' ORDER BY id`).all() as { actor: string, card_id: number | null, payload: string }[])
    .map(({ actor, card_id, payload }) => ({ actor, card: card_id, ...JSON.parse(payload) as Record<string, unknown> }))

  it('is one wait for a decision, lifted by the owner\'s answer, and the same draft run again opens no second', () => {
    const db = openBus(world().bus)
    try {
      const first = intake.openChoicesWait(INTAKE_BUS.repositoryOf(db), 'the draft of a, b', NOW, 's1')
      expect(intake.openChoicesWait(INTAKE_BUS.repositoryOf(db), 'the draft of a, b', AFTER_THE_CUTOFF, 's2')).toBe(first)
      expect(asked(db)).toEqual([{ actor: 'worker:intake:s1', card: null, id: first, need: 'decision', text: 'the draft of a, b', question: expect.objectContaining({ kind: 'intake-choice', text: 'the draft of a, b' }) as unknown, command: OWNER_ANSWER_START, lift: { on: ['owner-answer'] } }])
      expect(intake.openChoicesWait(INTAKE_BUS.repositoryOf(db), 'the draft of c', NOW)).not.toBe(first)
      expect(asked(db)).toHaveLength(2)
    }
    finally {
      db.close()
    }
  })
})

describe('a card event written to the bus', () => {
  function admission(cardId: number, text: string | undefined, depends: number[] = []): CardEvent {
    return { type: CARD_ADMITTED, cardId, ts: NOW.toISOString(), dedupeKey: `${CARD_ADMITTED}:${cardId}:${text ?? 'none'}`, payload: { card: `#${cardId}`, depends, ...(text === undefined ? {} : { text, textSha: `sha-${text}` }) } }
  }

  function payloadsOf(bus: string, cardId: number): Record<string, unknown>[] {
    const db = openBus(bus)
    try {
      return (db.prepare(`SELECT payload FROM events WHERE type = '${CARD_ADMITTED}' AND card_id = ? ORDER BY id`).all(cardId) as { payload: string }[]).map(row => JSON.parse(row.payload) as Record<string, unknown>)
    }
    finally {
      db.close()
    }
  }

  it('versions an admission with a body against the admission before it, and reports a duplicate as not appended', () => {
    const w = world()
    const db = openBus(w.bus)
    try {
      expect(appendCardEvent(BUS_CONTRACT, db, 'worker:intake:test', admission(95, 'first'))).toBe(true)
      expect(appendCardEvent(BUS_CONTRACT, db, 'worker:intake:test', admission(95, 'second'))).toBe(true)
      expect(appendCardEvent(BUS_CONTRACT, db, 'worker:intake:test', admission(95, 'second'))).toBe(false)
      expect(appendCardEvent(BUS_CONTRACT, db, 'worker:intake:test', admission(95, undefined))).toBe(true)
    }
    finally {
      db.close()
    }
    const [first, second, bodiless] = payloadsOf(w.bus, 95)
    expect(first).toMatchObject({ prevAdmissionId: null, prevTextSha: null })
    expect(second).toMatchObject({ prevTextSha: 'sha-first' })
    expect(second!.prevAdmissionId).toEqual(expect.any(Number))
    expect(bodiless).not.toHaveProperty('prevAdmissionId')
  })

  it('lays an admission with no lane in either mode, dropping one it was handed, and leaves other events as they are', () => {
    const w = world()
    const db = openBus(w.bus)
    try {
      const dropped: CardEvent = { type: CARD_DROPPED, cardId: 96, ts: NOW.toISOString(), dedupeKey: `${CARD_DROPPED}:96`, payload: { to: 'dropped', lane: 'lane-2' } }
      expect(laid(db, dropped)).toBe(dropped)
      expect(laid(db, admission(96, 'body')).payload.lane).toBeUndefined()
      appendEvent(db, { ts: NOW.toISOString(), type: FACTORY_MODE, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: `${FACTORY_MODE}:parallel`, payload: { mode: 'parallel' }, legacy: false })
      appendCardEvent(BUS_CONTRACT, db, 'worker:intake:test', { ...admission(97, 'parent'), payload: { ...admission(97, 'parent').payload, lane: 'lane-4' } })
      const child = admission(98, 'child', [97])
      expect(laid(db, { ...child, payload: { ...child.payload, lane: 'lane-4' } }).payload).toEqual(child.payload)
      appendCardEvent(BUS_CONTRACT, db, 'worker:intake:test', laid(db, { ...child, payload: { ...child.payload, lane: 'lane-4' } }))
      expect(Object.keys(JSON.parse((db.prepare(`SELECT payload FROM events WHERE type = '${CARD_ADMITTED}' AND card_id = 98`).get() as { payload: string }).payload) as object)).not.toContain('lane')
    }
    finally {
      db.close()
    }
  })
})

describe('the bus the built intake opens', () => {
  const INTAKE = fileURLToPath(new URL('../../cli/intake-root.ts', import.meta.url))

  function repositoryWorld(): World {
    const w = world()
    mkdirSync(path.join(w.repo, '.git'))
    return w
  }

  it('intake refuses a bus path of another repository with a reason, and opens no bus there', () => {
    const w = repositoryWorld()
    const home = path.join(w.root, 'home')
    const foreign = path.join(home, '.construct', 'other--repository', 'bus.db')
    const run = spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), INTAKE, '--admit', park(w, 'lane-1')], { cwd: w.repo, encoding: 'utf8', env: { ...process.env, HOME: home, [BUS_DB_VARIABLE]: foreign } })
    expect(run.status).toBe(1)
    expect(run.stderr).toContain(`Refused: ${BUS_DB_VARIABLE} names ${foreign}, the bus of another repository`)
    expect(existsSync(foreign)).toBe(false)
  })

  function worktreeWorld(): World & { worktree: string, home: string, draft: string } {
    const w = world()
    const git = (...args: string[]): string => execFileSync('git', ['-C', w.repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { encoding: 'utf8' })
    git('init', '-q', '-b', 'main')
    git('add', '-A')
    git('commit', '-qm', 'first')
    const worktree = path.join(w.root, 'worktree')
    git('worktree', 'add', '-q', '-b', 'feat/tree', worktree)
    const draft = path.join(w.root, 'draft.json')
    writeFileSync(draft, JSON.stringify({ choices: [], choicesChecked: 'the drafted paths were read', cards: [{ name: 'a-card', kind: 'implement', milestone: 'netwatch', size: 'S', contour: 'cheap', decision: 'auto', who: 'shift', touches: ['src/a.ts'], task: 'Do the thing.', witnesses: ['`test -f src/a.ts` exits 0'] }] }))
    writeFileSync(path.join(w.root, 'taken.txt'), '')
    return { ...w, worktree: realpathSync(worktree), home: path.join(w.root, 'home'), draft }
  }

  function intakeFrom(w: ReturnType<typeof worktreeWorld>, named = ''): SpawnSyncReturns<string> {
    return spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), INTAKE, '--draft', w.draft, '--taken', path.join(w.root, 'taken.txt'), '--auto-confirm', '--plain'], { cwd: w.worktree, encoding: 'utf8', env: { ...process.env, HOME: w.home, [BUS_DB_VARIABLE]: named } })
  }

  function admittedIn(bus: string): number {
    const db = openBus(bus)
    try {
      return (db.prepare(`SELECT count(*) AS n FROM events WHERE type = '${CARD_ADMITTED}'`).get() as { n: number }).n
    }
    finally {
      db.close()
    }
  }

  it('a dev intake from a worktree with no bus of its own is refused and assigns no number', () => {
    const w = worktreeWorld()
    const run = intakeFrom(w)
    expect(run.status).toBe(1)
    expect(run.stderr).toContain(`Refused: no bus at ${path.join(repoHome(w.home, repoIdOf(w.worktree)), 'bus.db')}`)
    expect(run.stdout).toBe('')
    expect(existsSync(w.home)).toBe(false)
  })

  it('a worktree whose repository has its own bus takes the number from it', () => {
    const w = worktreeWorld()
    const own = path.join(repoHome(w.home, repoIdOf(w.worktree)), 'bus.db')
    mkdirSync(path.dirname(own), { recursive: true })
    openBus(own).close()
    const run = intakeFrom(w)
    expect(run.status, run.stderr).toBe(0)
    expect(admittedIn(own)).toBe(1)
  })

  it('a worktree of the owner checkout with no bus of its own resolves the machine bus', () => {
    const w = worktreeWorld()
    mkdirSync(path.dirname(path.join(w.worktree, OWNER_AGENT_FILE)), { recursive: true })
    writeFileSync(path.join(w.worktree, OWNER_AGENT_FILE), '')
    const machine = machineBusPath(w.home)
    mkdirSync(path.dirname(machine), { recursive: true })
    openBus(machine).close()
    const run = intakeFrom(w)
    expect(run.status, run.stderr).toBe(0)
    expect(admittedIn(machine)).toBe(1)
  })

  it('a bus named in the variable is still created, as the published factory path does', () => {
    const w = worktreeWorld()
    const run = intakeFrom(w, w.bus)
    expect(run.status, run.stderr).toBe(0)
    expect(admittedIn(w.bus)).toBe(1)
  })

  it('a draft with an open choice opens its owner wait on the bus the command opened, once for two runs', () => {
    const w = worktreeWorld()
    const { cards } = JSON.parse(readFileSync(w.draft, 'utf8')) as { cards: unknown[] }
    writeFileSync(w.draft, JSON.stringify({ choices: [{ question: 'which port', options: ['the bus', 'the window'] }], cards }))
    for (const run of [intakeFrom(w, w.bus), intakeFrom(w, w.bus)])
      expect(run.status, run.stderr).toBe(3)
    const db = openBus(w.bus)
    try {
      const waits = db.prepare(`SELECT payload FROM events WHERE type = '${OWNER_WAIT_OPENED}'`).all() as { payload: string }[]
      expect(waits.map(wait => (JSON.parse(wait.payload) as { text: string }).text)).toEqual([expect.stringContaining('which port — options: the bus | the window')])
    }
    finally {
      db.close()
    }
    expect(admittedIn(w.bus)).toBe(0)
  })

  it('takes a named bus outside the construct home, the machine bus and the repository\'s own bus', () => {
    const w = repositoryWorld()
    const home = path.join(w.root, 'home')
    const own = path.join(repoHome(home, repoIdOf(w.repo)), 'bus.db')
    for (const named of [w.bus, machineBusPath(home), own])
      expect(busPathOf({ [BUS_DB_VARIABLE]: named }, home, w.repo)).toBe(named)
    expect(() => busPathOf({ [BUS_DB_VARIABLE]: path.join(home, '.construct', 'other--repository', 'bus.db') }, home, w.repo)).toThrow(ForeignBusRefused)
  })
})
