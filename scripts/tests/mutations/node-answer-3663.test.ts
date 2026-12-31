/* eslint-disable test/prefer-lowercase-title -- card #3663 asks each title to be the id of its mutation */
import type { Lease } from '../../nodes/answer/answer-source.js'
import type { AnswererTools, AnswerRequest } from '../../nodes/answer/answerer-contract.js'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { BUS_DB_VARIABLE } from '../../core/layout/bus-path.js'
import { contextWarnOfEddies, spendWarnOfEddies } from '../../nodes/answer/answer-thresholds.js'
import { AnswerTreeScope, followedEvent, KNOWN_VIOLATIONS } from '../../nodes/answer/answer-tree-scope.js'
import { AMEND_NOT_FOLDED } from '../../nodes/answer/answer-worker.js'
import { PREFIX } from '../../nodes/answer/answerer-contract.js'
import { git } from '../../nodes/answer/duties/tree.js'
import { outsideAtTheEditLine, probeRemovedLine, streamLineOf } from '../../nodes/answer/stream-edits.js'
import { answerFollowed } from '../../nodes/launch/tree-pr-widening.js'
import { PROJECT_VARIABLE } from '../../ports/client/claude/adapter.js'
import { EDDIES_CONFIG_FILE } from '../../ports/eddies-config.js'
import { STAMP_ENV } from '../../supervisor/stamp.js'
import { sha } from '../bus/github-fake.js'

vi.mock('../../nodes/launch/tree-pr-widening.js', { spy: true })
vi.mock('../../nodes/answer/duties/tree.js', { spy: true })

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const ANSWER_ROOT = 'scripts/nodes/answer/answer-root.ts'
const urlOf = (file: string): string => JSON.stringify(pathToFileURL(path.join(REPO_ROOT, file)).href)
const PROGRAM_LIMIT_MS = 60_000
const TEST_LIMIT_MS = 90_000
const CARD = 41
const LEASE: Lease = { taskKey: `answer:${CARD}:7`, queue: 'answer', cardId: CARD, pr: 7, head: sha('a'), leaseGen: 1, actor: 'worker:answer:w' }
const OUTSIDE = 'scripts/outside.ts'
const PROBE = 'scripts/zz-probe.ts'
const NODE_ARGUMENTS = ['--first', '--second']
const STAMPED_LINE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z \[/
const SIZE = 'M'
const LIMITS = {
  contextLimit: 250_000,
  cardContextLine: 100_000,
  cardContextLineBySize: { [SIZE]: 200_000, null: 50_000 },
  sessionSpend: 1_000_000,
  agentSpend: 1_000_000,
  runSpend: 1_000_000,
  warnRatio: 0.8,
}

function temporaryDir(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'node-answer-3663-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  return root
}

function saidByAProgram(argv: readonly string[], env: NodeJS.ProcessEnv = {}): string {
  const { stdout, stderr } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', ...argv], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: PROGRAM_LIMIT_MS,
    env: { ...process.env, [BUS_DB_VARIABLE]: path.join(temporaryDir(), 'bus.db'), [STAMP_ENV]: '', ...env },
  })
  expect(stdout, stderr).not.toBe('')
  return stdout
}

function saidByTheStartedNode(env?: NodeJS.ProcessEnv): string {
  const preload = path.join(temporaryDir(), 'node-that-says-its-arguments.mjs')
  writeFileSync(preload, `
    const { ANSWER_BUS } = await import(${urlOf('scripts/supervisor/composition.ts')})
    ANSWER_BUS.runNode = async (argv) => {
      console.log(JSON.stringify(argv))
      return 0
    }
  `)
  return saidByAProgram(['--import', pathToFileURL(preload).href, path.join(REPO_ROOT, ANSWER_ROOT), ...NODE_ARGUMENTS], env)
}

function projectWith(limits: object | null): NodeJS.ProcessEnv {
  const root = temporaryDir()
  if (limits !== null) {
    const config = path.join(root, EDDIES_CONFIG_FILE)
    mkdirSync(path.dirname(config), { recursive: true })
    writeFileSync(config, JSON.stringify(limits))
  }
  return { [PROJECT_VARIABLE]: root }
}

function warnsIn(env: NodeJS.ProcessEnv): { context: number | null, spend: number | null } {
  return { context: contextWarnOfEddies(env), spend: spendWarnOfEddies(env) }
}

interface Tree {
  scope: AnswerTreeScope
  write: (file: string) => void
  logged: () => unknown[]
  stop: () => void
}

function answeredTree(): Tree {
  const written: string[] = []
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  onTestFinished(() => log.mockRestore())
  const stop = vi.fn<() => void>()
  const tools = { pending: () => [...written], coverage: () => ({}), probeTree: () => ({ untracked: () => written.filter(file => file === PROBE), onBase: () => false }) } as unknown as AnswererTools
  const request = { lease: LEASE, card: { session: 's', worktree: temporaryDir(), branch: 'feat/a' }, concept: null, outsideTouches: paths => [...paths] } as Partial<AnswerRequest> as AnswerRequest
  return { scope: new AnswerTreeScope(tools, request, null, stop), write: file => written.push(file), logged: () => log.mock.calls.map(([line]) => line), stop }
}

function loggedAfterTheAnswerLeft(files: readonly string[]): unknown[] {
  const { scope, write, logged } = answeredTree()
  files.forEach(write)
  expect(scope.followedOrRefused()).toEqual({ followed: [], widened: [] })
  return logged()
}

beforeEach(() => {
  vi.mocked(answerFollowed).mockReset().mockImplementation((_git, _worktree, outside) => ({ followed: [], outside: [...outside] }))
  vi.mocked(git).mockReset().mockReturnValue('')
})

it('M8ce0afcb759663d2858a4bf48b3fb48696b2017af44071190fd352d45bd6f55a', () => {
  expect(JSON.parse(saidByAProgram(['--input-type=module', '--eval', `
    const { AnswerNode } = await import(${urlOf(ANSWER_ROOT)})
    const db = { prepare: () => { throw new Error('the bus was asked') } }
    const node = new AnswerNode({ db, clock: () => new Date(0), session: 'mutations', mode: 'live', env: {}, silentMs: 1, trees: {} }, {})
    node.bindings.bodyNotFoldedYet = () => true
    node.delayOn = (_lease, reason) => ({ reason })
    process.stdout.write(JSON.stringify(node.waitingForTheAmend(${JSON.stringify(LEASE)})))
  `]))).toEqual({ reason: AMEND_NOT_FOLDED })
}, TEST_LIMIT_MS)

it('M64602a0783a7012f0ea116c19f85fa8744704dc8f0ed9e3c248cc1535cf40e1d', () => {
  expect(saidByTheStartedNode({ [STAMP_ENV]: '1' })).toMatch(STAMPED_LINE)
}, TEST_LIMIT_MS)

it('M1f7efd36874c3eb99ba0222645c9bfecbc8cacb70e3219f818e765ae0b9c4662', () => {
  expect(JSON.parse(saidByTheStartedNode())).toEqual(NODE_ARGUMENTS)
}, TEST_LIMIT_MS)

it('M1983d456a4287d4e08f595c3becc7e9a178384c4be9caaa938fc662a0942538f', () => {
  expect(contextWarnOfEddies(projectWith(LIMITS), null)).toBe(LIMITS.cardContextLine)
})

it('M6206e7ec34e1ed82af6257cbe80fff72d4e9f0ee11f861dcca378b814b0e710a', () => {
  expect(contextWarnOfEddies(projectWith(LIMITS), SIZE)).toBe(LIMITS.cardContextLineBySize[SIZE])
})

it('Mffbf021b2c724a6bad274af33ec2dd595a9c5676611a7dab36bfe739d7c79d6c', () => {
  expect(contextWarnOfEddies(projectWith(LIMITS), SIZE)).toBe(LIMITS.cardContextLineBySize[SIZE])
})

it('M84f9bbd614a37c8258a8110c0b65fb5f95b0c9caba3526e3b3f23c2cb20f9f22', () => {
  expect(warnsIn(projectWith(null))).toEqual({ context: null, spend: null })
})

it('M2b78ede95b2d4f1dc4a125c7ff053dc8f879bc0b6c19ac72967f02036c0afbbf', () => {
  expect(warnsIn(projectWith(LIMITS))).toEqual({ context: expect.any(Number), spend: expect.any(Number) })
})

it('M8b2bac7e369b6e039f3706a5d903110565179227eb1a42fff3588583af970260', () => {
  expect(warnsIn(projectWith(LIMITS))).toEqual({ context: expect.any(Number), spend: expect.any(Number) })
})

it('Mbc8fee71d205b8c29f1251546588bed94988205a179ea451e35ac43b1166b584', () => {
  const keyOf = (paths: readonly string[]): unknown => followedEvent(LEASE, paths, '2026-12-31T00:00:00.000Z').dedupeKey
  expect(keyOf(['b.ts', 'a.ts'])).toBe(keyOf(['a.ts', 'b.ts']))
})

it('M2adc01491cbde9c7f1c03112576034e25609e277795f6233227de2883c78ee59', () => {
  const { scope, write, logged, stop } = answeredTree()
  const command = { id: 'c1', command: 'pnpm render' }
  scope.atTheEdit(streamLineOf({ ...command, ended: null }))
  write(OUTSIDE)
  scope.atTheEdit(streamLineOf({ ...command, ended: { failed: false, output: '' } }))
  expect(stop).toHaveBeenCalledOnce()
  expect(logged()).toEqual([`${PREFIX}${outsideAtTheEditLine(CARD, [OUTSIDE])}`])
})

it('Md4ed4e5e747c4ccd4f37084d0ecbb6045b7f2b8ad8421c539b58a089537c09d4', () => {
  const { scope, write, logged } = answeredTree()
  write(KNOWN_VIOLATIONS)
  expect(scope.droppedAGrownBaseline()).toBe(true)
  expect(logged()).toEqual([expect.stringContaining(`${PREFIX}card #${CARD}: the answer grew ${KNOWN_VIOLATIONS}`)])
})

it('M1727823326c5f537fbab42bc011f3338e5b8f33c29510f4a575992ec6d9af8fe', () => {
  expect(loggedAfterTheAnswerLeft([PROBE])).toEqual([`${PREFIX}${probeRemovedLine(CARD, [PROBE])}`])
})

it('M5bb7921232d1c1f9cf3fc424da1f0202014595421950bd272b67e7c61d35e8c9', () => {
  expect(loggedAfterTheAnswerLeft([])).toEqual([])
})

it('Mcc08b65c6a1ac3a9265cc91246ef9e6431b82c9a095214cdf165a067da9f9be4', () => {
  expect(loggedAfterTheAnswerLeft([])).toEqual([])
})
