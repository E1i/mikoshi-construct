import type { OwnerDecision } from '../../core/repositories/decision-repository.js'
import type { RequestTools } from '../../window/window-requests.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { blocksJsonOfLine } from '../../../src/card/grammar.js'
import { textSha } from '../../../src/card/text-sha.js'
import { registerCardFunctions } from '../../core/card/card-functions.js'
import { CARD_BLOCKS, ownerQuestionAnsweredOn } from '../../core/decisions/inbox.js'
import { CARD_ADMITTED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { ofCard as pullsOfCard } from '../../core/pr/pr-readings.js'
import * as intake from '../../intake/bus-intake.js'
import { sayToOwnerChannel } from '../../owner/channel.js'
import { roundLimitHeadRefusal, runDecisionsAdd } from '../../policy/decisions/add.js'
import { runDecisionsRead } from '../../policy/decisions/read.js'
import * as writer from '../../policy/decisions/writer.js'
import { busOnFakeStore, composeBusOnFakeStore, decisionDoorOnFakeStore, intakeOnFakeStore, windowRequestBusOnFakeStore } from '../bus/bus-fake.js'
import { BUS_CONTRACT, projectionsOnTheFake as busProjections, cardBusOnTheFake, LAUNCH_BUS } from '../bus/merge-bench.js'
import { observedHeadsOnTheBus } from '../bus/rules-on.js'
import { pendingRequests, runRequest, WindowRequests } from '../bus/window-requests-on.js'

const { openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const composeBus = composeBusOnFakeStore({
  cardFunctions: db => registerCardFunctions(db, CARD_BLOCKS, blocksJsonOfLine),
  questionAnswered: (db, stop) => ownerQuestionAnsweredOn(cardBusOnTheFake(db), stop, cardId => pullsOfCard(db, cardId).filter(row => row.state === 'merged').map(row => row.event_id)),
})
const WINDOW_REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const { requestDecision } = decisionDoorOnFakeStore(Rejection, { writer, headRefusal: roundLimitHeadRefusal, headsOf: observedHeadsOnTheBus, say: sayToOwnerChannel })
const { busCardAdmissions, busCardEvents } = intakeOnFakeStore(Rejection, { intake, contract: BUS_CONTRACT, cardsOf: cardBusOnTheFake })

const FILE = '/d/owner-decisions.md'
const NOW = new Date('2026-10-09T09:12:40Z')
const HEADER = '# Owner decisions\n\nAppend-only.\n\n'

function decisionsFile(...lines: string[]): string {
  return `${HEADER}${lines.join('\n')}\n`
}

function add(files: Record<string, string>, args: string[], failingWrite = 0): { code: number, out: string[], err: string[], files: Record<string, string>, writes: number, recorded: OwnerDecision[] } {
  const state = { ...files }
  const out: string[] = []
  const err: string[] = []
  const recorded: OwnerDecision[] = []
  let writes = 0
  const code = runDecisionsAdd(['--file', FILE, ...args], {
    decisions: '/home/x/.construct/owner-decisions.md',
    now: () => NOW,
    exists: file => file in state,
    read: file => state[file]!,
    write: (file, text) => {
      writes += 1
      if (writes === failingWrite)
        throw new Error(`EACCES: ${file}`)
      state[file] = text
    },
    record: decision => recorded.push(decision),
    lock: () => () => {},
    out: line => out.push(line),
    err: line => err.push(line),
  })
  return { code, out, err, files: state, writes, recorded }
}

function decisionsRead(files: Record<string, string>): { code: number, out: string[], err: string[] } {
  const out: string[] = []
  const err: string[] = []
  const code = runDecisionsRead([FILE], {
    decisions: '/home/x/.construct/owner-decisions.md',
    exists: file => file in files,
    read: file => files[file]!,
    out: line => out.push(line),
    err: line => err.push(line),
  })
  return { code, out, err }
}

const long = (number: number, tail = ''): string => `- D-${number} · 2026-10-08 — ${`decision ${number} `.repeat(240)}${tail}`

describe('pnpm decisions:add appends one owner decision', () => {
  it('appends the next D-N and the file still passes pnpm decisions', () => {
    const before = decisionsFile('- D-1 · 2026-10-08 — one.', '- D-2 · 2026-10-08 ~17:40Z — two.')
    const result = add({ [FILE]: before }, ['--standing', '[owner] #753 stays owner-merged.'])
    const line = '- D-3 · 2026-10-09 ~09:12Z — [owner] #753 stays owner-merged. · standing · decisions:add'
    expect(result).toMatchObject({ code: 0, out: [line], err: [] })
    expect(result.files).toEqual({ [FILE]: `${before}${line}\n` })
    expect(result.recorded).toEqual([{ ts: NOW.toISOString(), decisionId: 3, text: '#753 stays owner-merged.', cards: [], standing: true }])
    expect(decisionsRead(result.files)).toEqual({ code: 0, out: ['- D-1 · 2026-10-08 — one.', '- D-2 · 2026-10-08 ~17:40Z — two.', line], err: [] })
  })

  it('names the cards of --card in the card tail and in the recorded scope', () => {
    const before = decisionsFile('- D-1 · 2026-10-08 — one.')
    const result = add({ [FILE]: before }, ['--card', '#807', '--card', '808', '[owner] both stay owner-merged.'])
    expect(result.out).toEqual(['- D-2 · 2026-10-09 ~09:12Z — [owner] both stay owner-merged. · card #807 #808 · decisions:add'])
    expect(result.recorded.map(decision => decision.cards)).toEqual([[807, 808]])
    expect(decisionsRead(result.files).code).toBe(0)
    expect(add({ [FILE]: before }, ['--card', 'x', '[owner] y.']).code).toBe(2)
  })

  it('writes --until as the until tail of the line and of the recorded text, and refuses a term that is not a calendar instant', () => {
    const before = decisionsFile('- D-1 · 2026-10-08 — one.')
    const result = add({ [FILE]: before }, ['--card', '#837', '--until', '2026-10-12T04:30Z', '[owner] delegated.'])
    expect(result.out).toEqual(['- D-2 · 2026-10-09 ~09:12Z — [owner] delegated. · card #837 · until 2026-10-12T04:30Z · decisions:add'])
    expect(result.recorded.map(decision => decision.text)).toEqual(['delegated. · until 2026-10-12T04:30Z'])
    expect(decisionsRead(result.files)).toMatchObject({ code: 0, err: [] })
    for (const until of ['2026-10-12', '2026-02-30T00:00Z', '2026-10-12T04:30Z.'])
      expect(add({ [FILE]: before }, ['--until', until, '[owner] y.']).code).toBe(2)
  })

  it('a line the check refuses leaves the file unchanged', () => {
    const before = decisionsFile('- D-1 · 2026-10-08 — one. · superseded-by D-2', '- D-2 · 2026-10-08 — two.')
    const result = add({ [FILE]: before }, ['--standing', '[owner] three, superseded-by D-1 later.'])
    expect(result.code).toBe(1)
    expect(result.err.at(-1)).toBe(`[decisions] D-3 refused: 1 refusals, ${FILE} restored as it was`)
    expect(result.files).toEqual({ [FILE]: before })
    expect(result.recorded).toEqual([])
  })

  it('a record whose source is not owner is refused', () => {
    const before = decisionsFile('- D-1 · 2026-10-08 — one.')
    for (const record of ['[operator] the owner wants #753 merged.', 'the owner wants #753 merged.', '[owner]', '[mikoshi] [owner] paraphrase.']) {
      const result = add({ [FILE]: before }, [record])
      expect(result.code, record).toBe(1)
      expect(result.writes, record).toBe(0)
      expect(result.recorded, record).toEqual([])
      expect(result.err[0], record).toMatch(/^\[decisions\] (?:the source \[\w*\]|no source|an empty record): decisions:add writes only the owner's own words/)
    }
  })

  it('a decision named by --supersedes leaves the file, and the numbers go on from the highest', () => {
    const before = decisionsFile('- D-1 · 2026-10-08 — one.', '- D-2 · 2026-10-08 — two.', '- D-3 · 2026-10-08 — three. · card #753')
    const result = add({ [FILE]: before }, ['--supersedes', 'D-1', '--supersedes', 'D-3', '--card', '#753', '[owner] three, as the owner says.'])
    expect(result.code).toBe(0)
    expect(result.files).toEqual({ [FILE]: decisionsFile('- D-2 · 2026-10-08 — two.', '- D-4 · 2026-10-09 ~09:12Z — [owner] three, as the owner says. · card #753 · decisions:add') })
    expect(result.recorded.map(decision => decision.supersedes)).toEqual([[1, 3]])
    expect(decisionsRead(result.files).code).toBe(0)
    const next = add(result.files, ['--standing', '[owner] five.'])
    expect(next.out).toEqual(['- D-5 · 2026-10-09 ~09:12Z — [owner] five. · standing · decisions:add'])
    expect(decisionsRead(next.files).code).toBe(0)
  })

  it('a decisions file write that throws restores the file and records nothing', () => {
    const before = decisionsFile('- D-1 · 2026-10-08 — one. · superseded-by D-2', '- D-2 · 2026-10-08 — two.')
    const result = add({ [FILE]: before }, ['--standing', '[owner] three.'], 1)
    expect(result.code).toBe(1)
    expect(result.err).toEqual([`[decisions] D-3 not written: EACCES: ${FILE}; ${FILE} restored as it was`])
    expect(result.files).toEqual({ [FILE]: before })
    expect(result.recorded).toEqual([])
    expect(decisionsRead(result.files).code).toBe(0)
  })

  it('drops the line of a decision --supersedes names that is already superseded, and refuses one not in the file', () => {
    const before = decisionsFile('- D-1 · 2026-10-08 — one. · card #753 · superseded-by D-2', '- D-2 · 2026-10-08 — spent.')
    expect(add({ [FILE]: before }, ['--supersedes', 'D-1', '--card', '#753', '[owner] one again.']).files[FILE]).toBe(decisionsFile('- D-2 · 2026-10-08 — spent.', '- D-3 · 2026-10-09 ~09:12Z — [owner] one again. · card #753 · decisions:add'))
    const missing = add({ [FILE]: before }, ['--supersedes', 'D-9', '--standing', '[owner] nine.'])
    expect(missing).toMatchObject({ code: 1, writes: 0, err: ['[decisions] --supersedes D-9: not a decision in the file; nothing written'] })
  })

  it('decisions in force of any size are written', () => {
    const before = decisionsFile(long(1), long(2, ' · superseded-by D-3'), long(3))
    const result = add({ [FILE]: before }, ['--standing', `[owner] ${'four '.repeat(1000).trim()}`])
    expect(result).toMatchObject({ code: 0, err: [] })
    expect(result.recorded.map(decision => decision.decisionId)).toEqual([4])
    expect(decisionsRead(result.files).code).toBe(0)
  })

  it('decisions:add ends no decision of its own: a lapsed line and a line of a card stay for the settler', () => {
    const before = decisionsFile('- D-1 · 2026-10-08 — one. · until 2026-10-09T08:00Z', '- D-2 · 2026-10-08 — two. · card #753')
    const result = add({ [FILE]: before }, ['--standing', '[owner] three.'])
    const line = '- D-3 · 2026-10-09 ~09:12Z — [owner] three. · standing · decisions:add'
    expect(result).toMatchObject({ code: 0, out: [line], files: { [FILE]: `${before}${line}\n` } })
    expect(decisionsRead(result.files)).toEqual({ code: 0, out: ['- D-2 · 2026-10-08 — two. · card #753', line], err: [] })
  })

  it('a decision whose until does not read keeps the file as it was: the add is refused', () => {
    const before = decisionsFile('- D-1 · 2026-10-08 — one. · until 2026-10-09T08:00')
    const result = add({ [FILE]: before }, ['--standing', '[owner] two.'])
    expect(result.code).toBe(1)
    expect(result.files).toEqual({ [FILE]: before })
    expect(result.err.join('\n')).toContain('D-1 on line')
  })

  it('an end written in the words themselves needs no mark, and an endless decision writes nothing', () => {
    const before = decisionsFile('- D-1 · 2026-10-08 — one.')
    for (const words of ['[owner] two. · card #753', '[owner] two. · until 2026-10-10T08:00Z', '[owner] two. · standing'])
      expect(add({ [FILE]: before }, [words]), words).toMatchObject({ code: 0, out: [`- D-2 · 2026-10-09 ~09:12Z — ${words} · decisions:add`] })
    expect(add({ [FILE]: before }, ['[owner] two.'])).toMatchObject({ code: 1, writes: 0, recorded: [], err: ['[decisions] the decision names no card, no release and no term, so nothing would end it; when it is a standing rule, mark it: pnpm decisions:add --standing --file /d/owner-decisions.md "[owner] two."; nothing written'] })
  })

  it('refuses a flag it does not know, no record, two records and a missing file', () => {
    expect(add({}, ['--all', '[owner] x.']).code).toBe(2)
    expect(add({}, []).code).toBe(2)
    expect(add({}, ['[owner] x.', '[owner] y.']).code).toBe(2)
    expect(add({}, ['--supersedes', 'D-01', '[owner] x.']).code).toBe(2)
    expect(add({}, ['--settled', '#753', '[owner] x.']).code).toBe(2)
    expect(add({}, ['--release', 'no plan id', '[owner] x.']).code).toBe(2)
    expect(add({}, ['--standing', '[owner] x.']).err).toEqual([`[decisions] no decisions at ${FILE}`])
  })
})

describe('pnpm decisions:add in a window session asks the bus', () => {
  it('queues a window.request, says the decision is not written yet, and refuses --file', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'decisions-request-'))
    const db = composeBus(openBus(path.join(root, 'bus.db')))
    try {
      const out: string[] = []
      expect(requestDecision(['--from', 'answer', '--file', FILE, '[owner] x.'], db, NOW, 'window-1', line => out.push(line), runRequest.bind(null, WINDOW_REQUEST_BUS))).toBe(2)
      expect(pendingRequests(WINDOW_REQUEST_BUS, db)).toEqual([])
      expect(out.some(line => line.includes('not written yet'))).toBe(false)

      const asked: string[] = []
      expect(requestDecision(['--from', 'answer', '--card', '#5', '[owner] x.'], db, NOW, 'window-1', line => asked.push(line), runRequest.bind(null, WINDOW_REQUEST_BUS))).toBe(0)
      const [request] = pendingRequests(WINDOW_REQUEST_BUS, db)
      expect(JSON.parse(request!.payload)).toEqual({ kind: 'decisions:add', text: '[owner] x.', from: 'answer', cards: ['#5'], supersedes: [] })
      expect(asked.at(-1)).toBe(`[decisions] not written yet: window.request ${request!.id} waits for bus:run, which records it in the bus, rebuilds owner-decisions.md from the bus and answers window.request.done or window.request.refused; while bus:run is down nothing is written`)
    }
    finally {
      db.close()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('a card decision that requires a new file adds it to the touches of the card', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'decisions-creates-'))
    const repo = path.join(root, 'repo')
    mkdirSync(path.join(repo, 'src'), { recursive: true })
    writeFileSync(path.join(repo, 'src/a.ts'), '')
    const db = composeBus(openBus(path.join(root, 'bus.db')))
    try {
      const text = 'card: #5 card-5 [implement/netwatch/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-5\ntouches: src/a.ts\ncontinue: stop\nwho: shift\n\nDo the thing.\n'
      busCardEvents(db, 's1')({ type: CARD_ADMITTED, cardId: 5, ts: NOW.toISOString(), dedupeKey: 'admit-5', payload: { card: text.split('\n')[0]!.slice('card: '.length), depends: [], decision: 'auto', contour: 'cheap', bodySha: textSha(text), text, textSha: textSha(text) } })
      reduce(db, 'pending', busProjections())
      const out: string[] = []
      expect(requestDecision(['--from', 'answer', '--card', '#5', '--creates', 'src/new.ts', '[owner] the card writes src/new.ts.'], db, NOW, 'window-1', line => out.push(line), runRequest.bind(null, WINDOW_REQUEST_BUS)), out.join('\n')).toBe(0)
      expect(pendingRequests(WINDOW_REQUEST_BUS, db).map(request => (JSON.parse(request.payload) as { kind: string }).kind)).toEqual(['amend', 'decisions:add'])
      expect(JSON.parse(pendingRequests(WINDOW_REQUEST_BUS, db)[1]!.payload)).toMatchObject({ kind: 'decisions:add', text: '[owner] the card writes src/new.ts.', cards: ['#5'] })
      new WindowRequests(db, () => NOW, { closeDropped: () => [] } as unknown as RequestTools, WINDOW_REQUEST_BUS, path.join(root, 'channel'), () => null, repo, {} as never).run()
      reduce(db, 'pending', busProjections())
      const body = busCardAdmissions(db)(5)!.text!
      expect(body).toMatch(/^touches: src\/a\.ts, src\/new\.ts$/m)
      expect(requestDecision(['--from', 'answer', '--creates', 'src/other.ts', '[owner] no card.'], db, NOW, 'window-1', () => {}, runRequest.bind(null, WINDOW_REQUEST_BUS))).toBe(2)
      expect(pendingRequests(WINDOW_REQUEST_BUS, db)).toHaveLength(0)
    }
    finally {
      db.close()
      rmSync(root, { recursive: true, force: true })
    }
  })
})
