import type { OwnerAnswerBus } from '../../../owner/answer-process.js'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { repositoryReport } from '../../../contract/module-graph/report.js'
import { ANSWER_SOURCE } from '../../../core/decisions/inbox.js'
import { Rejection } from '../../../core/events/stored-event.js'
import { ANSWER_SESSION, runOwnerAnswer } from '../../../owner/answer-process.js'
import { sayToOwnerChannel } from '../../../owner/channel.js'
import { roundLimitHeadRefusal } from '../../../policy/decisions/add.js'
import * as writer from '../../../policy/decisions/writer.js'
import { busOnFakeStore, decisionDoorOnFakeStore } from '../../bus/bus-fake.js'
import { observedHeadsOnTheBus } from '../../bus/rules-on.js'

const { openBus } = busOnFakeStore(DatabaseSync, Rejection)
const { requestDecision, requestFromOwnerShell } = decisionDoorOnFakeStore(Rejection, { writer, headRefusal: roundLimitHeadRefusal, headsOf: observedHeadsOnTheBus, say: sayToOwnerChannel })

const ADD = 'scripts/cli/decisions-add-root.ts'
const DROP = 'scripts/cli/decisions-drop-root.ts'
const ANSWER = 'scripts/owner/answer.ts'
const BOARD_SERVER = 'scripts/cli/board-server-root.ts'
const WINDOW_REQUESTS = 'scripts/window/window-requests.ts'
const DOOR = 'scripts/window/window-door.ts'
const INBOX = 'scripts/core/decisions/inbox.ts'
const REPO = path.resolve(import.meta.dirname, '../../../..')
const MAIN_GUARD = /^if \(process\.argv\[1\] !== undefined/
const DOOR_IMPORT = /from '[^']*window-door\.js'/
const RUNNERS_OF: Record<string, readonly string[]> = { [ADD]: ['runRequest', 'sessionOfAnyClient'], [DROP]: ['runRequest', 'sessionOfAnyClient'], [ANSWER]: ['requestFromWindow', 'sessionOfAnyClient'] }
const NOW = new Date('2026-11-21T10:00:00.000Z')
const GIVEN_REQUEST = 41

let report: ReturnType<typeof repositoryReport> | undefined

function reportOnce(): ReturnType<typeof repositoryReport> {
  report ??= repositoryReport()
  return report
}

const opened: DatabaseSync[] = []
const dirs: string[] = []

function scratch(): { db: DatabaseSync, channel: string } {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'decisions-window-runner-'))
  dirs.push(dir)
  const db = openBus(path.join(dir, 'bus.db'))
  opened.push(db)
  return { db, channel: path.join(dir, 'channel') }
}

function sourceLines(file: string): string[] {
  return readFileSync(path.join(REPO, file), 'utf8').split('\n')
}

function linesNaming(lines: readonly string[], name: string): number[] {
  const word = new RegExp(`\\b${name}\\b`)
  return lines.flatMap((line, at) => word.test(line) && !DOOR_IMPORT.test(line) ? [at] : [])
}

function decisionsViolationsInto(holder: string): string[] {
  return reportOnce().violations.filter(v => v.fromModule === 'decisions' && v.toHolder === holder).map(({ from, to }) => `${from} -> ${to}`)
}

function eventCount(db: DatabaseSync): number {
  return (db.prepare('SELECT COUNT(*) AS count FROM events').get() as { count: number }).count
}

afterEach(() => {
  for (const db of opened.splice(0))
    db.close()
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true })
})

describe('decisions-add-root.ts and answer.ts take the window runner from their entry block', () => {
  it('the door is imported only by the two entry files and the board server root, and is their only way into the window', () => {
    const { graph } = reportOnce()
    const sourceImporters = graph.imports.filter(({ from, to }) => to === DOOR && !from.startsWith('scripts/tests/')).map(({ from }) => from).sort()
    expect(sourceImporters).toEqual([BOARD_SERVER, ADD, DROP, ANSWER])
    expect(graph.imports.filter(({ from, to }) => sourceImporters.includes(from) && to.startsWith('scripts/window/') && to !== DOOR)).toEqual([])
  })

  it('the door carries only the window runners, the session of any client, the option an answer names and the ports of the owner shell, and answer.ts reaches the door and not the inbox', () => {
    const exported = /export \{([^}]*)\}/.exec(readFileSync(path.join(REPO, DOOR), 'utf8'))![1]!.split(',').map(name => name.trim()).sort()
    expect(exported).toEqual(['OWNER_SHELL_PORTS', 'optionSaid', 'requestFromWindow', 'runRequest', 'sessionOfAnyClient'])
    const answerImports = reportOnce().graph.imports.filter(({ from }) => from === ANSWER).map(({ to }) => to)
    expect(answerImports).toContain(DOOR)
    expect(answerImports).not.toContain(INBOX)
  })

  it.each(Object.entries(RUNNERS_OF))('%s names what it takes from the door only in its entry block', (file, names) => {
    const lines = sourceLines(file)
    const guard = lines.findIndex(line => MAIN_GUARD.test(line))
    expect(guard).toBeGreaterThan(0)
    for (const name of names) {
      const named = linesNaming(lines, name)
      expect(named.length, name).toBeGreaterThan(0)
      expect(named.filter(at => at < guard), name).toEqual([])
    }
  })

  it('the door belongs to window, decisions reaches neither window nor ports, and the two entry files are composition roots', () => {
    expect(decisionsViolationsInto('window')).toEqual([])
    expect(decisionsViolationsInto('ports')).toEqual([])
    expect(decisionsViolationsInto('composition root')).toEqual([])
    expect(reportOnce().graph.imports.some(({ from, to }) => from === DOOR && to === WINDOW_REQUESTS)).toBe(true)
    const ratchet = JSON.parse(readFileSync(path.join(REPO, 'contract/ratchet.json'), 'utf8')) as Record<string, number>
    expect([ratchet['boundary:decisions->window'], ratchet['boundary:decisions->ports'], ratchet['boundary:decisions->composition-root']]).toEqual([undefined, undefined, undefined])
  })

  it('requestDecision carries the decision through the runner it is given, and the bus sees nothing else', () => {
    const { db } = scratch()
    const before = eventCount(db)
    const asked: { argv: readonly string[], session: string }[] = []
    const out: string[] = []
    const code = requestDecision(['--from', 'answer', '--card', '#5', '--creates', 'src/new.ts', '[owner] x.'], db, NOW, 'window-1', line => out.push(line), (argv, _db, _now, session, said) => {
      asked.push({ argv, session })
      said(`window.request ${GIVEN_REQUEST} (${argv[0]})`)
      return 0
    })
    expect(code).toBe(0)
    expect(asked).toEqual([
      { argv: ['amend', '--card', '5', '--touches', '+src/new.ts', '--auto-confirm'], session: 'window-1' },
      { argv: ['decisions:add', '--from', 'answer', '--card', '#5', '[owner] x.'], session: 'window-1' },
    ])
    expect(out.join('\n')).toContain(`window.request ${GIVEN_REQUEST}`)
    expect(eventCount(db)).toBe(before)
  })

  it('the owner shell passes its runner down to the decision request', () => {
    const { db, channel } = scratch()
    const asked: (readonly string[])[] = []
    expect(requestFromOwnerShell(['--card', '#5', '[owner] y.'], channel, db, NOW, () => {}, () => {}, (argv) => {
      asked.push(argv)
      return 0
    })).toBe(0)
    expect(asked).toEqual([['decisions:add', '--from', 'answer', '--card', '#5', '[owner] y.']])
  })

  it('runOwnerAnswer hands an answer and a stop to the window through the request it is given', () => {
    const { channel } = scratch()
    const handed: { session: string, request: Record<string, unknown> }[] = []
    const bus: OwnerAnswerBus = {
      answers: { openWaitOf: id => ({ id, state: 'open', need: 'decision', card_id: null, pr: null }), openWaitsOfCard: () => [] },
      toWindow: (_ts, session, request) => {
        handed.push({ session, request })
        return GIVEN_REQUEST
      },
      optionSaid: (id, option, comment) => ({ line: `answer ${id}: ${option}`, record: { option: Number(option), comment } }),
    }
    const out: string[] = []
    expect(runOwnerAnswer(['Q7', '1', 'go'], bus, channel, NOW, line => out.push(line))).toBe(0)
    expect(runOwnerAnswer(['#9', 'stop', 'wrong path'], bus, channel, NOW, line => out.push(line))).toBe(0)
    expect(handed).toEqual([
      { session: ANSWER_SESSION, request: { kind: 'owner.answer', id: 'Q7', answer: { option: 1, comment: 'go' }, from: ANSWER_SOURCE } },
      { session: ANSWER_SESSION, request: { kind: 'owner.stop', card: 9, reason: 'wrong path', from: ANSWER_SOURCE } },
    ])
    expect(out.every(line => line.includes(`window.request ${GIVEN_REQUEST}`))).toBe(true)
  })
})
