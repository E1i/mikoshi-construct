import type { TreePullRequests } from '../../core/repositories/tree-pull-request-repository.js'
import type { AnswerRun } from '../../nodes/answer/duties/index.js'
import type { StarterPorts } from '../../nodes/launch/launch-starter.js'
import type { SessionPolicy } from '../../ports/client/contract.js'
import type { FenceSpec } from '../../ports/fence/fence-run.js'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parkingFileText } from '../../../src/card/parking.js'
import { claudeAnswerer } from '../../nodes/answer/answerer.js'
import { ShiftCardStarter } from '../../nodes/launch/launch-starter.js'
import { launchLogPath } from '../../nodes/launch/report-collect.js'
import { claudeResume } from '../../nodes/launch/tree-pr-process.js'
import { policyOf } from '../../policy/role-contract.js'
import { InMemoryPrograms } from '../../ports/child-process.js'
import { codexAdapter } from '../../ports/client/codex/adapter.js'
import { isVariableOfAnyClient } from '../../ports/client/index.js'
import { MACHINE_DIR_NAME_VARIABLE } from '../../ports/machine-limit-file.js'
import { sessionFence } from '../../ports/shift-settings.js'
import { launchDirOf } from '../../ports/tree-publish.js'
import { sha } from '../bus/github-fake.js'

const CARD = 3547
const PROMPT = 'go on'
const WRITTEN_THREAD = '01a2c5d5-5f39-7ce3-b64a-3f0055c9a7d0'
const KILLED_THREAD = '01a2c5d5-aa13-77d2-ba0f-eb9d36dbc2d7'
const WRITING = ['exec', '--json', '--skip-git-repo-check', '--dangerously-bypass-approvals-and-sandbox', '-C']

let root = ''
let tree = ''
let busPath = ''
let launchDir = ''

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  root = realpathSync(mkdtempSync(path.join(tmpdir(), 'codex-resume-')))
  tree = path.join(root, `mc-${CARD}`)
  execFileSync('git', ['init', '-q', tree])
  execFileSync('git', ['-C', tree, 'config', 'user.name', 'Codex'])
  execFileSync('git', ['-C', tree, 'config', 'user.email', 'codex@example.invalid'])
  const bin = path.join(root, 'bin')
  mkdirSync(bin)
  writeFileSync(path.join(bin, codexAdapter.id), '#!/bin/sh\n')
  chmodSync(path.join(bin, codexAdapter.id), 0o755)
  for (const variable of Object.keys(process.env).filter(isVariableOfAnyClient))
    vi.stubEnv(variable, undefined)
  vi.stubEnv(MACHINE_DIR_NAME_VARIABLE, path.join(root, 'machine'))
  vi.stubEnv('HOME', path.join(root, 'home'))
  vi.stubEnv('PATH', `${bin}${path.delimiter}${process.env.PATH}`)
  busPath = path.join(root, 'bus', 'bus.db')
  launchDir = launchDirOf(homedir(), busPath)
  mkdirSync(launchDir, { recursive: true })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true })
})

function recorded(name: string): string {
  return readFileSync(path.join(import.meta.dirname, 'fixtures', `${name}.jsonl`), 'utf8')
}

function launchLog(...streams: string[]): void {
  writeFileSync(launchLogPath(launchDir, CARD), streams.join(''))
}

function resumed(clientSession: string | null, policy: Partial<SessionPolicy> = {}): ReturnType<typeof codexAdapter.invocation> {
  return codexAdapter.invocation({ kind: 'resume', role: 'launch', session: 'core-session', clientSession, cwd: tree, prompt: PROMPT, addDirs: [], pick: { model: 'some-model' }, policy: { ...policyOf('launch'), ...policy } })
}

describe('the words of a resume', () => {
  it('every flag, the tree among them, stands before the word resume, then the thread and the prompt', () => {
    expect(resumed(WRITTEN_THREAD)).toMatchObject({ args: [...WRITING, tree, '-m', 'some-model', 'resume', WRITTEN_THREAD, PROMPT] })
  })

  it('with no thread id, with a policy that allows none and on a read-only session it is refused and never a fresh start', () => {
    for (const none of [null, ''])
      expect(resumed(none)).toEqual({ kind: 'refused', reason: expect.stringContaining('no thread id') as string })
    expect(resumed(WRITTEN_THREAD, { resumable: false })).toEqual({ kind: 'refused', reason: expect.stringContaining('allows no resume') as string })
    expect(resumed(WRITTEN_THREAD, { writesTree: false })).toEqual({ kind: 'refused', reason: expect.stringContaining('read-only') as string })
  })
})

describe('the return of a card to its session', () => {
  function returned(): { ran: boolean, args: readonly string[] } {
    const programs = new InMemoryPrograms(() => ({ exitCode: 0 }))
    const bus = { read: () => ({ session: 'core-session', cardText: null }) } as unknown as TreePullRequests
    const ran = claudeResume(bus, codexAdapter, busPath, {}, undefined, 60_000, programs)(CARD, tree, PROMPT)
    return { ran, args: (JSON.parse(programs.calls[0]!.args.at(-1)!) as FenceSpec).args }
  }

  it('takes the last thread of the launch log, which holds several', () => {
    launchLog(recorded('codex-killed'), '[fence] a line of ours\n', recorded('codex-write'))
    expect(returned()).toEqual({ ran: true, args: [...WRITING, tree, 'resume', WRITTEN_THREAD, PROMPT] })
  })

  it('takes the thread of a session killed in the middle of a turn, and the resumed session keeps it', () => {
    launchLog(recorded('codex-write'), recorded('codex-killed'))
    expect(returned().args).toContain(KILLED_THREAD)
    launchLog(recorded('codex-write'), recorded('codex-killed'), recorded('codex-resume-after-kill'))
    expect(returned().args).toContain(KILLED_THREAD)
  })

  it('refuses with a launch log that names no thread, and with none', () => {
    expect(returned).toThrow('no thread id')
    launchLog('the client did not start\n')
    expect(returned).toThrow('no thread id')
  })
})

describe('the reading of a log that holds several sessions', () => {
  function read(...streams: string[]): ReturnType<typeof codexAdapter.reading> {
    launchLog(...streams)
    return codexAdapter.reading({ session: '', cwd: tree, stdoutPath: launchLogPath(launchDir, CARD), stderrPath: null, exitCode: null })
  }

  it('is the reading of the last one: a killed session after a completed one has no end', () => {
    expect(read(recorded('codex-write'), recorded('codex-killed'))).toMatchObject({ end: 'missing', usage: null, toolUses: [], resultText: null, clientSession: KILLED_THREAD })
    expect(read(recorded('codex-usage-limit'), recorded('codex-resume'))).toMatchObject({ end: 'completed', usageLimit: { kind: 'not-reached' }, clientSession: WRITTEN_THREAD })
  })
})

describe('the next step of an answer round', () => {
  const lease = { taskKey: `answer:${CARD}:1`, queue: 'answer' as const, cardId: CARD, pr: 1, head: sha('a'), leaseGen: 1, actor: 'worker:answer:1' }

  function answering(...streams: string[]): { runs: AnswerRun[], round: () => Promise<{ tokens?: number | null }> } {
    const runs: AnswerRun[] = []
    const answerer = claudeAnswerer(path.join(root, 'answers'), { client: codexAdapter, cardText: () => null, available: () => false, remoteHead: () => null, newSession: () => 'core-session', now: Date.now, publish: () => {}, spawn: async (run) => {
      runs.push(run)
      writeFileSync(run.stdoutPath, streams[runs.length - 1] ?? streams.at(-1)!)
      return 0
    } })
    const round = async (): Promise<{ tokens?: number | null }> => answerer({ lease, source: { kind: 'changes', findings: ['a.ts:1 x'], events: [], decisions: [] }, widened: null, card: { session: 'an-earlier-session', worktree: tree, branch: 'feat/a-card' }, findingsToProve: ['a.ts:1 x'] })
    return { runs, round }
  }

  it('resumes the thread the first step reported', async () => {
    const { runs, round } = answering(recorded('codex-write'))
    await round()
    const steps = runs.map(run => (JSON.parse(run.argv.at(-1)!) as FenceSpec).args)
    expect(steps).toHaveLength(2)
    expect(steps[0]).not.toContain('resume')
    expect(steps[1]!.slice(WRITING.length + 1, -1)).toEqual(['resume', WRITTEN_THREAD])
  })

  it('counts the tokens of a resumed thread once, because its usage is the total of the thread', async () => {
    const { runs, round } = answering(recorded('codex-write'), recorded('codex-resume'))
    expect((await round()).tokens).toBe(63413 + 164)
    expect(runs).toHaveLength(2)
  })

  it('keeps the total of the first step when the resumed one ended with no usage', async () => {
    const failed = `{"type":"thread.started","thread_id":"${WRITTEN_THREAD}"}\n{"type":"turn.failed","error":{"message":"it broke"}}\n`
    expect((await answering(recorded('codex-write'), failed).round()).tokens).toBe(37861 + 110)
  })

  it('the recorded totals grow by one turn: a turn of the same shape costs the same in a thread of its own', () => {
    const inputOf = (name: string): number => {
      const { usage } = codexAdapter.reading({ session: '', cwd: tree, stdoutPath: path.join(import.meta.dirname, 'fixtures', `${name}.jsonl`), stderrPath: null, exitCode: 0 })
      return usage!.input + usage!.cached
    }
    const ofTheResumedTurn = inputOf('codex-resume') - inputOf('codex-write')
    expect(Math.abs(ofTheResumedTurn - inputOf('codex-resume-after-kill'))).toBeLessThan(500)
  })

  it('refuses when the first step reported none, and starts no second session', async () => {
    const { runs, round } = answering('{"type":"turn.completed"}\n')
    await expect(round()).rejects.toThrow('no thread id')
    expect(runs).toHaveLength(1)
  })
})

describe('who owns the changes of a held tree', () => {
  function continued(): ReturnType<ShiftCardStarter['continueFrom']> {
    const text = parkingFileText({ card: `#${CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —`, branch: 'feat/a-card', touches: ['scripts/x.ts'], continue: 'auto', who: 'shift', body: 'unused' })
    const ports: Partial<StarterPorts> = { client: codexAdapter, fence: sessionFence(), read: () => text, base: () => sha('b'), spawnDetached: () => 4242, pgidOf: pid => pid, kill: () => {}, uuid: () => 'sess-next', envOf: () => ({}), prompt: () => PROMPT, cardSessions: () => ['core-session'], changedPaths: () => ['scripts/x.ts'], readReport: () => null, readTranscript: () => null, treeFile: () => null, unfinishedMerge: () => null }
    return new ShiftCardStarter({ launchDir, treePr: 'true' }, ports as StarterPorts, {}).continueFrom({ cardId: CARD, lane: null }, { session: 'core-session', worktree: tree, branch: 'feat/a-card', base: sha('b'), pid: 1, pgid: 1, contour: 'cheap' })
  }

  it('the recorded thread proves them for a client with no journal, and the next session starts from the handoff', () => {
    launchLog(recorded('codex-killed'))
    expect(continued()).toMatchObject({ kind: 'started', card: { session: 'sess-next' } })
  })

  it('without a thread the tree is refused', () => {
    expect(continued()).toMatchObject({ kind: 'refused', denial: { reason: 'held_tree_changed', paths: ['scripts/x.ts'], detail: expect.stringContaining('names no thread') as string } })
  })
})
