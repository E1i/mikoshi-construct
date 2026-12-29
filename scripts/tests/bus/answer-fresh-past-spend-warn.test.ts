import type { AnswerRequest } from '../../nodes/answer/answerer-contract.js'
import type { AnswerRun } from '../../nodes/answer/duties/index.js'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Rejection } from '../../core/events/stored-event.js'
import { realAnswererTools } from '../../nodes/answer/answerer-tools.js'
import { claudeAnswerer } from '../../nodes/answer/answerer.js'
import { InMemoryProcessTable } from '../../ports/process-table.js'
import { claudeClient } from '../client/claude-client.js'
import { answererBusOnFakeStore } from './bus-fake.js'
import { ranTheGreenGate } from './gate-stream.js'
import { cardTransitionsOnTheFake } from './merge-bench.js'

const ANSWER_BUS = answererBusOnFakeStore(DatabaseSync, Rejection, cardTransitionsOnTheFake().bus)

const CARD_SESSION = 'card-session-2395'
const NEW_SESSION = 'new-session-2415'
const LIMITS = { contextLimit: 250_000, sessionSpend: 3_000_000, warnRatio: 0.8 }
const SPEND_PAST_THE_WARN = 2_610_000
const SPEND_BELOW_THE_WARN = 1_000_000
const SMALL_CONTEXT = 40_000

const roots: string[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function usageLine(requestId: string, input: number): string {
  return JSON.stringify({ type: 'assistant', timestamp: '2026-11-28T00:00:00.000Z', requestId, message: { role: 'assistant', usage: { input_tokens: input, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } })
}

function transcriptHolding(claudeHome: string, worktree: string, lines: string[]): void {
  const file = path.join(claudeHome, 'projects', worktree.replace(/[^a-z0-9]/gi, '-'), `${CARD_SESSION}.jsonl`)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, `${lines.join('\n')}\n`)
}

function transcriptIn(claudeHome: string, worktree: string, spent: number): void {
  transcriptHolding(claudeHome, worktree, [usageLine('r1', spent - SMALL_CONTEXT), usageLine('r2', SMALL_CONTEXT)])
}

function transcriptWithNoReply(claudeHome: string, worktree: string): void {
  transcriptHolding(claudeHome, worktree, [JSON.stringify({ type: 'user', message: { role: 'user', content: 'go' } })])
}

type Home = 'the-home-of-the-user' | 'the-directory-the-variable-names'

function cardWithLastSession(spent: number, home: Home): AnswerRequest {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'answer-fresh-')))
  roots.push(root)
  mkdirSync(path.join(root, '.claude'), { recursive: true })
  writeFileSync(path.join(root, '.claude', 'eddies.json'), JSON.stringify(LIMITS))
  const worktree = path.join(root, 'mc-2395')
  mkdirSync(worktree)
  writeFileSync(path.join(worktree, 'construct.json'), `${JSON.stringify({ harness: { command: 'pnpm run quality' }, shift: { prepush: ['pnpm run gate-of-the-tree'] } })}\n`)
  const clientHome = home === 'the-home-of-the-user' ? path.join(root, '.claude') : path.join(root, 'client-config')
  transcriptIn(clientHome, worktree, spent)
  vi.stubEnv('HOME', root)
  vi.stubEnv('CLAUDE_CONFIG_DIR', clientHome)
  vi.stubEnv('CLAUDE_PROJECT_DIR', root)
  return {
    lease: { taskKey: 'answer:2395:2000', queue: 'answer', cardId: 2395, pr: 2000, head: 'a'.repeat(40), leaseGen: 1, actor: 'worker:answer:worker-1' },
    source: { kind: 'changes', findings: ['the retry is missing'], events: [], decisions: [] },
    widened: null,
    card: { session: CARD_SESSION, worktree, branch: 'feat/card-2395' },
  }
}

async function nextAnswerRound(request: AnswerRequest) {
  const real = realAnswererTools(ANSWER_BUS, claudeClient, path.join(path.dirname(request.card.worktree), 'bus.db'), () => null, process.env, new InMemoryProcessTable({}), () => new Date())
  const runs: AnswerRun[] = []
  const heads = ['a'.repeat(40), 'e'.repeat(40)]
  const answered = await claudeAnswerer(path.join(path.dirname(request.card.worktree), 'answers'), {
    client: claudeClient,
    cardText: () => '#2395 a-card [implement/construct/S/cheap/auto]\n\nthe card body',
    available: real.available,
    context: real.context!,
    contextWarn: real.contextWarn!,
    spent: real.spent!,
    spendWarn: real.spendWarn!,
    overspent: real.overspent!,
    remoteHead: () => heads.shift() ?? null,
    spawn: async (run) => {
      runs.push(run)
      ranTheGreenGate(run)
      writeFileSync(run.stdoutPath, `${JSON.stringify({ type: 'result', subtype: 'success', result: 'answered' })}\n`)
      return 0
    },
    newSession: () => NEW_SESSION,
    now: Date.now,
    publish: () => undefined,
    diff: () => null,
  })(request)
  return { answered, argv: runs[0]!.argv }
}

describe('an answer round never resumes a session past its spend warn', () => {
  it('a card whose last session is past the spend warn, read through the real session gauge, gets a fresh session', async () => {
    const { answered, argv } = await nextAnswerRound(cardWithLastSession(SPEND_PAST_THE_WARN, 'the-home-of-the-user'))

    expect(answered).toMatchObject({ session: NEW_SESSION, resumed: false })
    expect(argv).not.toContain('--resume')
    expect(argv).toContain(NEW_SESSION)
  })

  it('a card whose spend the gauge cannot measure gets a fresh session', async () => {
    const request = cardWithLastSession(SPEND_PAST_THE_WARN, 'the-home-of-the-user')
    transcriptWithNoReply(path.join(path.dirname(request.card.worktree), '.claude'), request.card.worktree)
    const { answered, argv } = await nextAnswerRound(request)

    expect(answered).toMatchObject({ session: NEW_SESSION, resumed: false })
    expect(argv).not.toContain('--resume')
    expect(argv).toContain(NEW_SESSION)
  })

  it.each(['the-home-of-the-user', 'the-directory-the-variable-names'] as const)('a card whose last session reads below both lines resumes it: the gauge and the resume look the transcript up in one place, %s', async (home) => {
    const { answered, argv } = await nextAnswerRound(cardWithLastSession(SPEND_BELOW_THE_WARN, home))

    expect(answered).toMatchObject({ session: CARD_SESSION, resumed: true })
    expect(argv).toEqual(expect.arrayContaining(['--resume', CARD_SESSION]))
  })
})
