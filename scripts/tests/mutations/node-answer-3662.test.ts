/* eslint-disable test/prefer-lowercase-title -- card #3662 asks each title to be the id of its mutation */
import type { AnswerSource, CardSession, Lease } from '../../nodes/answer/answer-source.js'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { beforeEach, expect, it, vi } from 'vitest'
import { parkingFileText } from '../../../src/card/parking.js'
import { NOT_MINE } from '../../core/card/card-automaton.js'
import { freshBaseGapOf, pushedWithThePathLine } from '../../nodes/answer/answer-publication.js'
import { sourceOfARefusedQuestion } from '../../nodes/answer/answer-questions.js'
import { VERDICT_NOT_RECORDED } from '../../nodes/answer/answer-worker.js'
import { pushedHead, refreshPathLine } from '../../nodes/launch/tree-pr.js'
import { sha } from '../bus/github-fake.js'

vi.mock('../../nodes/launch/tree-pr.js', { spy: true })

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const urlOf = (file: string): string => JSON.stringify(pathToFileURL(path.join(REPO_ROOT, file)).href)
const PROGRAM_LIMIT_MS = 60_000
const TEST_LIMIT_MS = 90_000
const CARD = 41
const PR = 7
const OTHER_PR = 8
const HEAD = sha('a')
const PUSHED = sha('b')
const RESULT_OF_THE_PUSH = 'the result of the push'
const SESSION: CardSession = { session: 'card-session', worktree: '/trees/no-such-tree', branch: 'feat/a' }
const LEASE: Lease = { taskKey: `answer:${CARD}:${PR}`, queue: 'answer', cardId: CARD, pr: PR, head: HEAD, leaseGen: 1, actor: 'worker:answer:w' }
const PARKED_CARD = parkingFileText({ card: `#${CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —`, branch: SESSION.branch, touches: ['scripts/a.ts'], continue: 'stop', who: 'shift', body: 'The body of the card.' })
const UNREADABLE_CARD = 'no header of a card'
const REFRESHED = [{ worktree: SESSION.worktree, contour: 'cheap', pr: String(PR) }]

interface Push {
  headAfter?: string
  cardText?: string
}

function pathLinesRefreshedBy({ headAfter = PUSHED, cardText = PARKED_CARD }: Push = {}): unknown[] {
  vi.mocked(pushedHead).mockReturnValueOnce(HEAD).mockReturnValueOnce(headAfter)
  expect(pushedWithThePathLine(SESSION, LEASE, () => cardText, () => RESULT_OF_THE_PUSH)).toBe(RESULT_OF_THE_PUSH)
  return vi.mocked(refreshPathLine).mock.calls.map(([, worktree, { contour }, pr]) => ({ worktree, contour, pr }))
}

const NODE_WITHOUT_A_BUS = `
  const { AnswerNode } = await import(${urlOf('scripts/nodes/answer/answer-root.ts')})
  const { ANSWER_BUS } = await import(${urlOf('scripts/supervisor/composition.ts')})
  const db = { prepare: () => { throw new Error('the bus was asked') } }
  const node = new AnswerNode({ db, clock: () => new Date(0), session: 'mutations', mode: 'live', env: {}, silentMs: 1, trees: {} }, {})
  const lease = ${JSON.stringify(LEASE)}
  const say = value => process.stdout.write(JSON.stringify(value))
`

function saidByANodeWithoutABus(script: string): unknown {
  const { stdout, stderr } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--input-type=module', '--eval', `${NODE_WITHOUT_A_BUS}${script}`], { cwd: REPO_ROOT, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS })
  expect(stdout, stderr).not.toBe('')
  return JSON.parse(stdout)
}

beforeEach(() => {
  vi.mocked(pushedHead).mockReset()
  vi.mocked(refreshPathLine).mockReset().mockReturnValue(undefined)
})

it('M541b1faee2a4fa3fc882f1e7d8da92a00f9420c3d6a28da821ead5caf2a8c46d', () => {
  expect(pathLinesRefreshedBy()).toEqual(REFRESHED)
})

it('M5effd68ba1773a73950f09c4f413ff7d90818dbf655fa7229d908bdc7e2b9f23', () => {
  expect(pathLinesRefreshedBy({ headAfter: HEAD })).toEqual([])
})

it('M6821f0713d1928c3ee96ee90d3b101334930300f58b4a85c5e0f4a0559eecf78', () => {
  expect(pathLinesRefreshedBy({ headAfter: HEAD })).toEqual([])
})

it('Md15d2e7cc413a0c584dab3fd4c323b1370964f897c1d60e203a9fc25524652e0', () => {
  expect(pathLinesRefreshedBy()).toEqual(REFRESHED)
})

it('Mb990986d9016a936ae060868ef7a100f590da053c27c05c95e98a5bd525eb856', () => {
  expect(pathLinesRefreshedBy({ cardText: PARKED_CARD })).toEqual(REFRESHED)
})

it('M2d8ef0deef7a8d1ed41bf53a4198f77448237b1b51fab8787ece218c7366434c', () => {
  expect(pathLinesRefreshedBy({ cardText: PARKED_CARD })).toEqual(REFRESHED)
})

it('Ma80e185933b6f8a49c6c8010c82de728351267126e3a1dae15a3a054e97fd9cd', () => {
  expect(pathLinesRefreshedBy({ cardText: UNREADABLE_CARD })).toEqual([])
})

it('Me37a07aff09c9a653a72f224bc5434889d02b4b9f1f62bf22cb1e6d56ca45cf9', () => {
  const refusedPush = new Error('the remote refused the push')
  expect(() => freshBaseGapOf(() => {
    throw refusedPush
  })).toThrow(refusedPush)
})

it('Mfca5c583f9d7dd891511b912cd3a8c516faab8a5fa2436a344fa9c40d27d5d63', () => {
  expect(pathLinesRefreshedBy({ cardText: UNREADABLE_CARD })).toEqual([])
})

it('Md95865701a83707062be517cb31eb034bfa76a3feb3c2f7bfe4aa7692957ab46', () => {
  expect(pathLinesRefreshedBy()).toEqual(REFRESHED)
})

it('Mcd109465441f49f661d10b10f6eda96329d7be88bc62e586e4681f7c9bd57a8a', () => {
  const review: AnswerSource = { kind: 'changes', findings: ['the fix is missing'], failedChecks: ['lint'], events: [], decisions: [] }
  const source = sourceOfARefusedQuestion(review, { refused: { raw: '{}', reasons: ['no option widens'], owners: false, lacksWiden: true } })
  expect(source).toMatchObject({ detail: expect.stringContaining('the review asked for changes; the fix is missing; CI is red: lint') })
})

it('Mb768f5f9f822eed4ccce9e169a060bb28578379ba72bfd03fcd8fd207c7952d6', () => {
  expect(saidByANodeWithoutABus(`
    ANSWER_BUS.failTask = (_db, _cards, _ts, _lease, failure) => failure
    say(node.bindings.withdraw('', lease, ${JSON.stringify(NOT_MINE)}, []))
  `)).toEqual({ reason: NOT_MINE, withdraw: true })
}, TEST_LIMIT_MS)

it('Madc6c1e6f867fe515a2860d61354851c20b12069326bf33d970cb584980153e8', () => {
  const tasks = JSON.stringify([PR, OTHER_PR].map(pr => ({ queue: 'answer', cardId: CARD, pr })))
  expect(saidByANodeWithoutABus(`
    node.bindings.tasksAt = () => ${tasks}
    say(node.candidates({ pr: ${PR} }).map(task => task.pr))
  `)).toEqual([PR])
}, TEST_LIMIT_MS)

it('M3c9ed05d7632d5f8a4b0f698b5951d7676c11b6fe7837eca601853be55a0d082', () => {
  expect(saidByANodeWithoutABus(`
    const stale = new Error('the lease is stale')
    ANSWER_BUS.isStaleLease = error => error === stale
    Object.assign(node.bindings, { assertHeld: () => { throw stale }, notMine: () => null })
    say(node.withdrawnIfNotMine(lease))
  `)).toEqual({ kind: 'fenced', taskKey: LEASE.taskKey })
}, TEST_LIMIT_MS)

it('M198e807cb1b873dae29af6d1698e52802afabe79479ae7dabdb5368697a989b5', () => {
  expect(saidByANodeWithoutABus(`
    Object.assign(node, { verdictNotRecordedYet: () => true, delayOn: (_lease, reason) => ({ reason }) })
    say(node.waitingForTheVerdict(lease))
  `)).toEqual({ reason: VERDICT_NOT_RECORDED })
}, TEST_LIMIT_MS)
