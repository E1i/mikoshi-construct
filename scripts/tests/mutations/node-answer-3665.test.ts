/* eslint-disable test/prefer-lowercase-title -- card #3665 asks each title to be the id of its mutation */
import type { AnswerSource, CardSession, Lease } from '../../nodes/answer/answer-source.js'
import type { Answered, AnswererTools, AnswerRequest } from '../../nodes/answer/answerer-contract.js'
import type { AnswerRun } from '../../nodes/answer/duties/client.js'
import type { UnselectedWitness } from '../../ports/witnesses.js'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { ownerQuestionPath } from '../../nodes/answer/answer-prompts.js'
import { FreshBaseConflict } from '../../nodes/answer/answer-publication.js'
import { KNOWN_VIOLATIONS } from '../../nodes/answer/answer-tree-scope.js'
import { ANSWER_BEAT_MS, AnswerWithdrawn, claudeAnswerer, MERGE_STEP, missedAnswerBeatLine } from '../../nodes/answer/answerer.js'
import { git, WitnessUnselected } from '../../nodes/answer/duties/tree.js'
import { answerFollowed } from '../../nodes/launch/tree-pr-widening.js'
import { sha } from '../bus/github-fake.js'
import { claudeClient } from '../client/claude-client.js'
import { writtenQuestion } from '../nodes/question-report.js'

vi.mock('../../nodes/launch/tree-pr-widening.js', { spy: true })
vi.mock('../../nodes/answer/duties/tree.js', { spy: true })

const CARD = 41
const LEASE: Lease = { taskKey: `answer:${CARD}:7`, queue: 'answer', cardId: CARD, pr: 7, head: sha('a'), leaseGen: 1, actor: 'worker:answer:w' }
const NEW_SESSION = 'new-session'
const QUESTION = 'May the round go on?'
const FINDING = 'the name is wrong'
const FIRST_STEP = ''
const VIOLATION_STEP = '.violation'
const WITNESS_STEP = '.witness'
const CONFLICT = new FreshBaseConflict({ files: ['scripts/a.ts'], failure: null })
const UNSELECTED: UnselectedWitness = { id: 'W1', test: 'a title', file: 'scripts/tests/a.test.ts', declared: null }
const ASKED: AnswerSource = { kind: 'question', detail: 'which name to keep', widen: null, events: [], decisions: [] }
const RED_CI: AnswerSource = { kind: 'ci', failedChecks: ['quality'], events: [], decisions: [] }

interface Step {
  code?: number
  question?: string
}

interface Round {
  tools?: Partial<AnswererTools>
  request?: Partial<AnswerRequest>
  steps?: Record<string, Step>
}

interface Ran {
  answered: Promise<Answered>
  runs: AnswerRun[]
}

function temporaryDir(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'node-answer-3665-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  return root
}

function cardIn(worktree: string): CardSession {
  return { session: 'card-session', worktree, branch: 'feat/a' }
}

function stdoutNameOf(step: string): string {
  return `${NEW_SESSION}.${LEASE.leaseGen}${step}.out.jsonl`
}

function round({ tools = {}, request = {}, steps = {} }: Round = {}): Ran {
  const dir = temporaryDir()
  const runs: AnswerRun[] = []
  const answered = claudeAnswerer(dir, {
    client: claudeClient,
    cardText: () => null,
    available: () => false,
    remoteHead: () => null,
    newSession: () => NEW_SESSION,
    now: () => 0,
    publish: () => {},
    pending: () => [],
    coverage: () => ({} as ReturnType<NonNullable<AnswererTools['coverage']>>),
    spawn: async (run) => {
      runs.push(run)
      const { code = 0, question } = Object.entries(steps).find(([step]) => path.basename(run.stdoutPath) === stdoutNameOf(step))?.[1] ?? {}
      if (question !== undefined)
        writeFileSync(ownerQuestionPath(dir, NEW_SESSION, LEASE.leaseGen), writtenQuestion(question))
      writeFileSync(run.stdoutPath, `${JSON.stringify({ type: 'result', subtype: 'success', result: 'answered' })}\n`)
      return code
    },
    ...tools,
  })({ lease: LEASE, source: ASKED, widened: null, card: cardIn(temporaryDir()), ...request })
  return { answered, runs }
}

function roundThatGrewTheBaseline(step: Step): Promise<Answered> {
  let pending = [KNOWN_VIOLATIONS]
  vi.mocked(git).mockImplementation(() => {
    pending = []
    return ''
  })
  return round({ tools: { pending: () => pending }, request: { concept: null, outsideTouches: paths => [...paths] }, steps: { [VIOLATION_STEP]: step } }).answered
}

function roundWithAnUnselectedWitness(step: Step, left: UnselectedWitness[]): Promise<Answered> {
  const unselected = vi.fn<() => UnselectedWitness[]>().mockReturnValueOnce([UNSELECTED]).mockReturnValue(left)
  return round({ tools: { unselected }, steps: { [WITNESS_STEP]: step } }).answered
}

function roundWithAMergeConflict(step: Step, conflicts: number): Promise<Answered> {
  let left = conflicts
  const publish = (): void => {
    if (left-- > 0)
      throw CONFLICT
  }
  return round({ tools: { publish }, steps: { [MERGE_STEP]: step } }).answered
}

async function expectEveryStepToHandOverItsQuestion(): Promise<void> {
  const asks: Step = { question: QUESTION }
  const handedOver = { owner: { record: { text: QUESTION } } }
  expect(await roundThatGrewTheBaseline(asks)).toMatchObject(handedOver)
  expect(await roundWithAnUnselectedWitness(asks, [])).toMatchObject(handedOver)
  expect(await roundWithAMergeConflict(asks, 1)).toMatchObject(handedOver)
}

async function expectTheChildLogToHearTheStart(): Promise<void> {
  const started = (): (() => void) => () => {}
  const { answered, runs } = round({ tools: { children: { started: () => true, around: async (_run, spawn) => spawn(started) } } })
  await answered
  expect(runs.map(run => run.started)).toEqual([started])
}

beforeEach(() => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.mocked(answerFollowed).mockReset().mockImplementation((_git, _worktree, outside) => ({ followed: [], outside: [...outside] }))
  vi.mocked(git).mockReset().mockReturnValue('')
  return () => log.mockRestore()
})

it('M390e3896fcbc50ed7af9afab34bbfc3115b2db5e651925cc3e81c57b25f90076', async () => {
  const ciLog = vi.fn<NonNullable<AnswererTools['ciLog']>>(() => null)
  await round({ tools: { ciLog }, request: { source: RED_CI, lease: { ...LEASE, head: null } } }).answered
  expect(ciLog).not.toHaveBeenCalled()
})

it('M4de9cfd63bb34290635dac3bbfdae7e3de3dd9e60da02d1ea54320f432e6f997', async () => {
  const ciLog = vi.fn<NonNullable<AnswererTools['ciLog']>>(() => null)
  await round({ tools: { ciLog } }).answered
  expect(ciLog).not.toHaveBeenCalled()
})

it('M346ac318a939d8351f53881a3823b1dd42d2818b256a1f6591db940fa3fb7319', async () => {
  const greenGate = vi.fn<NonNullable<AnswererTools['greenGate']>>(() => null)
  expect(await round({ tools: { greenGate } }).answered).toMatchObject({ atContextWarn: false })
  expect(greenGate).not.toHaveBeenCalled()
})

it('M055c99db8eca07ed5f3297e0196ee5fea65a98c9d2dbf537cda1259a6d394795', async () => {
  const { answered, runs } = round({ request: { findingsToProve: [FINDING] }, steps: { [FIRST_STEP]: { question: QUESTION } } })
  expect(await answered).toMatchObject({ owner: { record: { text: QUESTION } } })
  expect(runs.map(run => path.basename(run.stdoutPath))).toEqual([stdoutNameOf(FIRST_STEP)])
})

it('M032143177380784817b4fa51471a166c907c1faf6e84d8916c4c9e69a27f33db', async () => {
  expect(await round().answered).not.toHaveProperty('offFormGateCommands')
})

it('M41c7228e8b301fc39a90c5c4545778653ae49c6f5717fd73f93a72eef38cf752', async () => {
  expect(await round().answered).not.toHaveProperty('proofs')
})

it('M3c3e7e902889baee51dfdd47096e5333f1f985b9c878bae3b82e1f604c28c729', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  onTestFinished(() => error.mockRestore())
  const broken = new Error('the bus is busy')
  await round({ tools: { pulse: () => {
    throw broken
  } } }).answered
  expect(error.mock.calls).toEqual([[missedAnswerBeatLine(NEW_SESSION, broken)]])
})

it('M1bd05b015c4671107e55a7b665598bdacd7f8281608840f5e8a38e2bc867c262', async () => {
  const { answered, runs } = round()
  await answered
  expect(runs.map(run => 'started' in run)).toEqual([false])
})

it('M21f916e970fddfc4ce29b774c13481ab72d1fe6bb799e1f8b5a082c73334ce0e', async () => {
  await expectTheChildLogToHearTheStart()
})

it('M4e7e6d875d8ee2a308a5ec6fe0186a2b8141b9e77c9fc12d63b5bbd4233aab40', async () => {
  await expectTheChildLogToHearTheStart()
})

it('M3521726c95c2d4c89cc660355e6a3fdeac6ebab6d7ce4aff1b7c361342f4673d', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const held = vi.fn<() => boolean>().mockReturnValueOnce(true).mockReturnValue(false)
  const spawn = async ({ signal }: AnswerRun): Promise<number> => {
    vi.advanceTimersByTime(ANSWER_BEAT_MS)
    expect(signal?.aborted).toBe(true)
    throw new Error('the child was killed')
  }
  await expect(round({ tools: { held, spawn } }).answered).rejects.toThrow(AnswerWithdrawn)
})

it('M359e3625f9ee1cb23308ae105ed705d0bb39598c0b928ea148b92ab790c60505', async () => {
  const broken = new Error('the client did not start')
  const spawn = async (): Promise<number> => {
    throw broken
  }
  await expect(round({ tools: { spawn } }).answered).rejects.toBe(broken)
})

it('M194587f269838f99e07fe0095e132626dd99f122a19a6ec0920361e57a2f46b7', async () => {
  await expect(roundThatGrewTheBaseline({ code: 1 })).rejects.toThrow('exited 1 looking for a path')
  await expect(roundWithAnUnselectedWitness({}, [UNSELECTED])).rejects.toThrow(WitnessUnselected)
  expect(await roundWithAMergeConflict({}, 2)).toMatchObject({ owner: { record: { paths: CONFLICT.gap.files } } })
})

it('M996ded2b291bff6774c4d5585bd4de402de25e4347952fe26f9b4d55060760d2', async () => {
  await expectEveryStepToHandOverItsQuestion()
})

it('Md561d8ac700704a3a437f26ac9e4c06e62d44703c21a36bb672333a44bfe0928', async () => {
  await expectEveryStepToHandOverItsQuestion()
})
