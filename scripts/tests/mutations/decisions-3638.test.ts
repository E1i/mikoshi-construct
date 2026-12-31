/* eslint-disable test/prefer-lowercase-title -- card #3638 asks each title to be the id of its mutation */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { downgradeWaitId } from '../../core/card/downgrade-wait.js'
import { ANSWER_SOURCE } from '../../core/decisions/inbox.js'
import { BUS_DB_VARIABLE } from '../../core/layout/bus-path.js'
import { CARD_VARIABLE, EXIT_REQUEST_VARIABLE, LOOP_PID_VARIABLE, WINDOW_VARIABLE } from '../../core/layout/session-marks.js'
import { runOwnerAnswer } from '../../owner/answer-process.js'
import { ownerChannelOf, sayToOwnerChannel, unreadWordsOf } from '../../owner/channel.js'
import { decisionsRefusals, hasNoEnd, NEW_FILE_HEADER, projectDecisions } from '../../policy/decisions/decisions.js'
import { SESSION_VARIABLE } from '../../ports/client/claude/adapter.js'

const REPO_ROOT = path.join(import.meta.dirname, '..', '..', '..')
const OWNER_SAY = path.join(REPO_ROOT, 'scripts', 'owner', 'say.ts')
const PROGRAM_LIMIT_MS = 60_000
const SESSION_MARKS = [SESSION_VARIABLE, CARD_VARIABLE, WINDOW_VARIABLE, LOOP_PID_VARIABLE, EXIT_REQUEST_VARIABLE]
const CARD_ID = 3638
const CARD = `#${CARD_ID}`
const ORDINARY_WAIT = 'Q7'
const DOWNGRADE_WAIT = downgradeWaitId(41)
const OPTION_RECORD = { option: 1 }
const OWNER_WORDS = 'takeover #3638'
const SAID_AT = new Date('2026-12-31T00:00:00.000Z')
const TEN_MINUTES_LATER = new Date('2026-12-31T00:10:00.000Z')

let home: string

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'decisions-3638-'))
})

afterEach(() => {
  rmSync(home, { recursive: true, force: true })
})

function answeredWith(waitsOfCard: readonly string[], word: string): { code: number, requests: Record<string, unknown>[] } {
  const requests: Record<string, unknown>[] = []
  const code = runOwnerAnswer([CARD, word], {
    answers: {
      openWaitOf: () => null,
      openWaitsOfCard: () => waitsOfCard.map(id => ({ id, state: 'open', need: 'a word', card_id: CARD_ID, pr: null })),
    },
    toWindow: (_ts, _session, request) => requests.push(request),
    optionSaid: id => ({ line: `${id} 1`, record: OPTION_RECORD }),
  }, ownerChannelOf(home), SAID_AT, () => {})
  return { code, requests }
}

function expectWordsOnAnOrdinaryWaitMoveNothing(): void {
  expect(answeredWith([ORDINARY_WAIT], 'hello')).toEqual({ code: 2, requests: [] })
}

function expectAWordIsUnreadTenMinutesAfterItWasSaid(): void {
  const channel = ownerChannelOf(home)
  sayToOwnerChannel(channel, OWNER_WORDS, SAID_AT)
  expect(unreadWordsOf(channel, TEN_MINUTES_LATER).map(word => word.text)).toEqual([OWNER_WORDS])
}

function wordsSaidUnder(directory: string): string[] {
  return existsSync(directory)
    ? readdirSync(directory, { recursive: true }).map(String).filter(name => name.endsWith('.md')).map(name => readFileSync(path.join(directory, name), 'utf8').split('\n').slice(1).join('\n').trim())
    : []
}

function expectTheProgramWritesTheOwnersWords(): void {
  const ownerShell = Object.fromEntries(Object.entries(process.env).filter(([name]) => !SESSION_MARKS.includes(name)))
  const { status, stderr } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', OWNER_SAY, OWNER_WORDS], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: PROGRAM_LIMIT_MS,
    env: { ...ownerShell, HOME: home, [BUS_DB_VARIABLE]: path.join(home, 'bus.db') },
  })
  expect({ status, words: wordsSaidUnder(ownerChannelOf(home)) }, stderr).toEqual({ status: 0, words: [OWNER_WORDS] })
}

it('M73af9f0d4af01e80ed0834851d24e51163806285ab95ab4a050f5eb3439aa86a', () => {
  expect(answeredWith([ORDINARY_WAIT], '1')).toEqual({ code: 2, requests: [] })
})

it('Mbe4ecf6896954d7dca6466ef3420e558375af0c1e71664d6aa83532dbb41c902', () => {
  expect(answeredWith([DOWNGRADE_WAIT], '1')).toEqual({
    code: 0,
    requests: [{ kind: 'owner.answer', id: DOWNGRADE_WAIT, answer: OPTION_RECORD, from: ANSWER_SOURCE }],
  })
})

it('Md343dea1308f10f4d0f57459a9ec2319a618cde713731e71f382eaa2955146a7', expectWordsOnAnOrdinaryWaitMoveNothing)

it('Med3e13d4021d588ed71144c6d1ff56d7ff9d595809a520af57ef27995a536528', expectWordsOnAnOrdinaryWaitMoveNothing)

it('M8f67af6ecd96ce75bc69f0538a3773666faf806d2186828e80c8237b43565617', expectAWordIsUnreadTenMinutesAfterItWasSaid)

it('Mb2d3eb26d1897a5060c21999e0cdad042411fef99d0203edea2e81d8f76b2d36', expectAWordIsUnreadTenMinutesAfterItWasSaid)

it('Me84834e17fa3db9fade1b1780aa3f9c736e93084e3892743194b1c19cdf75ede', expectAWordIsUnreadTenMinutesAfterItWasSaid)

it('M5c1366879f3fae1609afb512af2deaa3f8d3f86fa6732151207cbe0f4a05ab7c', expectTheProgramWritesTheOwnersWords, PROGRAM_LIMIT_MS)

it('M8c9b8b6c65b98b7019b54156a1935b1fa47e52a3e7e021f0c3d3e3ba2de5bb12', expectTheProgramWritesTheOwnersWords, PROGRAM_LIMIT_MS)

it('Me9cd13011d38c6c20d39b993a9874ed3e5bb0d97ded095b636bcbe56d94142b4', expectTheProgramWritesTheOwnersWords, PROGRAM_LIMIT_MS)

it('Md6c5dd526a5119b396d1e4a851a4cd68ff75540feb45a9dc15cd85f7bc1c8a6d', () => {
  const refusals = decisionsRefusals([
    '- D-1 · 2026-12-31 — the first rule',
    '- D-2 · 2026-12-31 — the second rule',
    '- D-1 · 2026-12-31 — the first number again',
  ].join('\n'))
  expect(refusals).toEqual([expect.stringContaining('D-1: on line 1 and line 3; a number names one decision')])
})

it('M041cf9d3408c72f6ac4b6c6098b10cbaea7ae1cc982bb6224d30e2c11b27f555', () => {
  expect(hasNoEnd(`[owner] the rule holds · card ${CARD}`, { cards: [], release: null, standing: false, until: null })).toBe(false)
})

it('Mc1a76e173d92d49778052258093b068f93801414179cfcc6ed4ab6c18cdde750', () => {
  expect(projectDecisions([], '')).toEqual({ file: NEW_FILE_HEADER, refusals: [] })
})
