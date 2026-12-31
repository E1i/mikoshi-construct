/* eslint-disable test/prefer-lowercase-title -- card #3664 asks each title to be the id of its mutation */
import type { DatabaseSync } from 'node:sqlite'
import type { BusCatalog } from '../../ci/card-runs.js'
import type { SessionBeatBus } from '../../core/repositories/session-beat-repository.js'
import type { AnswererBus } from '../../nodes/answer/answer-bus.js'
import type { CardSession, Lease } from '../../nodes/answer/answer-source.js'
import type { AnswererTools, AnswerRequest } from '../../nodes/answer/answerer-contract.js'
import type { UnselectedWitness } from '../../ports/witnesses.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { GENERATED_FILES } from '../../core/layout/generated-files.js'
import { ownerQuestionPath } from '../../nodes/answer/answer-prompts.js'
import { AnswerTreeScope, followedEvent } from '../../nodes/answer/answer-tree-scope.js'
import { PREFIX } from '../../nodes/answer/answerer-contract.js'
import { realAnswererTools } from '../../nodes/answer/answerer-tools.js'
import { claudeAnswerer } from '../../nodes/answer/answerer.js'
import { unselectedInTree } from '../../nodes/answer/duties/tree.js'
import { probeRemovedLine } from '../../nodes/answer/stream-edits.js'
import { answerFollowed } from '../../nodes/launch/tree-pr-widening.js'
import { PROJECT_VARIABLE } from '../../ports/client/claude/adapter.js'
import { EDDIES_CONFIG_FILE } from '../../ports/eddies-config.js'
import { InMemoryProcessTable } from '../../ports/process-table.js'
import { sha } from '../bus/github-fake.js'
import { claudeClient } from '../client/claude-client.js'
import { writtenQuestion } from '../nodes/question-report.js'

vi.mock('../../nodes/launch/tree-pr-widening.js', { spy: true })
vi.mock('../../nodes/answer/duties/tree.js', { spy: true })

const NOW = new Date('2026-12-31T00:00:00.000Z')
const CARD = 41
const LEASE: Lease = { taskKey: `answer:${CARD}:7`, queue: 'answer', cardId: CARD, pr: 7, head: sha('a'), leaseGen: 1, actor: 'worker:answer:w' }
const STALE = new Error('the lease is stale')
const OUTSIDE = 'scripts/outside.ts'
const PROBE = 'scripts/zz-probe.ts'
const TWIN = GENERATED_FILES.surface.path
const SOURCE_OF_THE_TWIN = GENERATED_FILES.surface.followSources[0]!
const NEW_SESSION = 'new-session'
const QUESTION = 'May the round go on?'
const SIZE = 'M'
const CONTEXT_WARN = 123_000
const SESSION_SPEND = 400_000
const WARN_RATIO = 0.5
const LIMITS = { contextLimit: 250_000, cardContextLine: 100_000, cardContextLineBySize: { [SIZE]: CONTEXT_WARN }, sessionSpend: SESSION_SPEND, agentSpend: 1_000_000, runSpend: 1_000_000, warnRatio: WARN_RATIO }

type ToolsBus = AnswererBus & { heartbeats: SessionBeatBus }

function temporaryDir(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'node-answer-3664-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  return root
}

function cardIn(worktree: string): CardSession {
  return { session: 'card-session', worktree, branch: 'feat/a' }
}

function scopeOver(pending: readonly string[], touches: readonly string[] = [], over: Partial<AnswererTools> = {}): AnswerTreeScope {
  const tools = { pending: () => [...pending], coverage: () => ({}), ...over } as unknown as AnswererTools
  const request = { lease: LEASE, card: cardIn(temporaryDir()), concept: { touches, creates: [], ownerPath: () => false }, outsideTouches: paths => [...paths] } as Partial<AnswerRequest> as AnswerRequest
  return new AnswerTreeScope(tools, request, null, () => {})
}

function projectWithLimits(): NodeJS.ProcessEnv {
  const root = temporaryDir()
  const config = path.join(root, EDDIES_CONFIG_FILE)
  mkdirSync(path.dirname(config), { recursive: true })
  writeFileSync(config, JSON.stringify(LIMITS))
  return { [PROJECT_VARIABLE]: root }
}

function busWhoseLeaseCheckThrows(thrown: Error | null) {
  const close = vi.fn<() => void>()
  const db = { close } as unknown as DatabaseSync
  const appendEvent = vi.fn<(...appended: unknown[]) => void>()
  const childLog = vi.fn<AnswererBus['childLog']>()
  const bus = {
    open: () => db,
    assertHeld: () => {
      if (thrown !== null)
        throw thrown
    },
    isStaleLease: (error: unknown) => error === STALE,
    appendEvent,
    childLog,
  } as unknown as ToolsBus
  return { bus, db, close, appendEvent, childLog }
}

function toolsOver(bus: ToolsBus, env: NodeJS.ProcessEnv = {}): AnswererTools {
  return realAnswererTools(bus, claudeClient, path.join(temporaryDir(), 'bus.db'), () => null, env, new InMemoryProcessTable({}), () => NOW)
}

function toolsIn(env: NodeJS.ProcessEnv): AnswererTools {
  return toolsOver(busWhoseLeaseCheckThrows(null).bus, env)
}

beforeEach(() => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.mocked(answerFollowed).mockReset().mockImplementation((_git, _worktree, outside) => ({ followed: [], outside: [...outside] }))
  vi.mocked(unselectedInTree).mockReset().mockReturnValue([])
  return () => log.mockRestore()
})

it('M0ce2f8f959b5d863e779c65b433399f2eab7ac897dcb75afcaccc11b7a5b6208', () => {
  const untracked = vi.fn<() => string[]>().mockReturnValueOnce([]).mockReturnValue([PROBE])
  scopeOver([PROBE], [], { probeTree: () => ({ untracked, onBase: () => false }) }).followedOrRefused()
  expect(console.log).toHaveBeenCalledWith(`${PREFIX}${probeRemovedLine(CARD, [PROBE])}`)
})

it('M6a50313688ad53caf6cd00dc6ce1e6a142e044bfeadc9a93543d34fe77c5e1a9', () => {
  scopeOver([]).followedOrRefused()
  expect(answerFollowed).not.toHaveBeenCalled()
})

it('M59dc54ec6e3f2d4e5542fec65e60dc70d72fba361a2325d2bd21af574217c43a', () => {
  expect(scopeOver([TWIN], [SOURCE_OF_THE_TWIN]).followedOrRefused()).toEqual({ followed: [TWIN], widened: [] })
})

it('Ma5d761e4c546ed4636f7eef523cb819d4086a6be73a6330128f841cdd84f4b6a', () => {
  const catalog = {} as BusCatalog
  vi.mocked(answerFollowed).mockReturnValue({ followed: [OUTSIDE], outside: [] })
  scopeOver([OUTSIDE], [], { catalog: () => catalog }).followedOrRefused()
  expect(vi.mocked(answerFollowed).mock.calls.map(call => call[6] === catalog)).toEqual([true])
})

it('Mfe4d2d16e35474aaf8af0417cd4c46655ad385a87d9745de496cfe49159ff389', () => {
  const { bus, appendEvent } = busWhoseLeaseCheckThrows(STALE)
  const tools = toolsOver(bus)
  expect(() => tools.followed!(LEASE, [OUTSIDE])).toThrow(STALE)
  expect(appendEvent).not.toHaveBeenCalled()
  expect(tools.held!(LEASE)).toBe(false)
})

it('Mb278d3c7cbf0825fb65d7d4f49135b1481e5c795b10c2c12e86ed370141cc009', () => {
  const { bus, db, appendEvent } = busWhoseLeaseCheckThrows(null)
  toolsOver(bus).followed!(LEASE, [OUTSIDE])
  expect(appendEvent.mock.calls).toEqual([[db, followedEvent(LEASE, [OUTSIDE], NOW.toISOString())]])
})

it('Mb5ed774c5e739c80552c687f3d82ed0ac932dc6a0fc51c6ee678403ac0e47141', () => {
  const { bus, close } = busWhoseLeaseCheckThrows(null)
  const tools = toolsOver(bus)
  tools.followed!(LEASE, [OUTSIDE])
  expect(close).toHaveBeenCalledTimes(1)
  tools.held!(LEASE)
  expect(close).toHaveBeenCalledTimes(2)
})

it('Mc46207ec71ef290a3bd74b2635ed7cd171e6491a1df6b9ef57fe74c1c1d75f3b', () => {
  expect(toolsOver(busWhoseLeaseCheckThrows(STALE).bus).held!(LEASE)).toBe(false)
})

it('Mfb08a27bd70e845e9d88e82eba4756128b2d7b351e0bc9310ea167fbd3357703', () => {
  const broken = new Error('the bus is broken')
  expect(() => toolsOver(busWhoseLeaseCheckThrows(broken).bus).held!(LEASE)).toThrow(broken)
})

it('M288881c03cfbc56bce9b521e7e3867bbffc95775cbf50797d2ec4203e25909c5', () => {
  const env = projectWithLimits()
  expect(toolsIn(env).env).toBe(env)
})

it('Mefb0a581d77e480e28d3077d8c1be1725f80bd73b4d5d81140301fcdcd190172', () => {
  const unselected = [{}] as UnselectedWitness[]
  vi.mocked(unselectedInTree).mockReturnValue(unselected)
  expect(toolsIn({}).unselected!(cardIn('/trees/a'), 'the body')).toBe(unselected)
  expect(unselectedInTree).toHaveBeenCalledWith('/trees/a', 'the body')
})

it('M9a353801142ca7eb01b91a4e86319a6a2f44bfa648184501f835ab2c06a5c40a', () => {
  expect(toolsIn(projectWithLimits()).contextWarn!(SIZE)).toBe(CONTEXT_WARN)
})

it('M7abf01835f9dab0f12dad37f359334c427c7512ce796dbf98a902eb937919aaa', () => {
  expect(toolsIn(projectWithLimits()).spendWarn!()).toBe(SESSION_SPEND * WARN_RATIO)
})

it('M5be653e6cf886f67f00e7723d2212e8ae165a7a5192ce0418dc8e8cd3c66a147', () => {
  const { bus, childLog } = busWhoseLeaseCheckThrows(null)
  const env = projectWithLimits()
  toolsOver(bus, env)
  expect(childLog.mock.calls.map(call => call[2])).toEqual([env])
})

it('Mc0bbadb3269fa1cbec690a2bb1d8fefe585893e81b1f8f7e077123b2cd908913', async () => {
  const dir = temporaryDir()
  const answerer = claudeAnswerer(dir, {
    client: claudeClient,
    cardText: () => null,
    available: () => false,
    remoteHead: () => null,
    newSession: () => NEW_SESSION,
    now: () => NOW.getTime(),
    publish: () => {},
    underLoad: { timeoutUnderLoadOutside: () => true, machineOverloadedLine: () => 'overloaded' },
    spawn: async (run) => {
      writeFileSync(ownerQuestionPath(dir, NEW_SESSION, LEASE.leaseGen), writtenQuestion(QUESTION))
      writeFileSync(run.stdoutPath, `${JSON.stringify({ type: 'result', subtype: 'success', result: 'answered' })}\n`)
      return 0
    },
  })
  const { owner } = await answerer({ lease: LEASE, source: { kind: 'question', detail: 'which name to keep', widen: null, events: [], decisions: [] }, widened: null, card: cardIn(temporaryDir()) })
  expect(owner).toMatchObject({ record: { text: QUESTION } })
})
