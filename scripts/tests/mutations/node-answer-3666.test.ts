/* eslint-disable test/prefer-lowercase-title -- card #3666 asks each title to be the id of its mutation */
import type { AnswerSource, CardSession, Lease } from '../../nodes/answer/answer-source.js'
import type { Answered, AnswererTools, AnswerRequest } from '../../nodes/answer/answerer-contract.js'
import type { CardTreeTools, RecordedCardTree } from '../../nodes/answer/card-tree.js'
import type { AnswerRun } from '../../nodes/answer/duties/client.js'
import type { GitHub } from '../../ports/github.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { GENERATED_FILES } from '../../core/layout/generated-files.js'
import { FreshBaseConflict } from '../../nodes/answer/answer-publication.js'
import { KNOWN_VIOLATIONS } from '../../nodes/answer/answer-tree-scope.js'
import { claudeAnswerer, MERGE_STEP } from '../../nodes/answer/answerer.js'
import { cardTreeOf, cardTreeReading, gitCardTrees } from '../../nodes/answer/card-tree.js'
import { derivedAtTheBranchBase } from '../../nodes/answer/carried-tree.js'
import { git as treeGit } from '../../nodes/answer/duties/tree.js'
import { answerFollowed } from '../../nodes/launch/tree-pr-widening.js'
import { retriedGit } from '../../ports/git.js'
import { sha } from '../bus/github-fake.js'
import { claudeClient } from '../client/claude-client.js'

vi.mock('../../nodes/launch/tree-pr-widening.js', { spy: true })
vi.mock('../../nodes/answer/duties/tree.js', { spy: true })
vi.mock('../../ports/git.js', { spy: true })

const CARD = 41
const PR = 7
const HEAD = sha('a')
const BEHIND = sha('b')
const BRANCH = 'feat/a'
const LEASE: Lease = { taskKey: `answer:${CARD}:${PR}`, queue: 'answer', cardId: CARD, pr: PR, head: HEAD, leaseGen: 1, actor: 'worker:answer:w' }
const NEW_SESSION = 'new-session'
const VIOLATION_STEP = '.violation'
const OUTSIDE = 'scripts/outside.ts'
const CONFLICT = new FreshBaseConflict({ files: ['scripts/a.ts'], failure: null })
const ASKED: AnswerSource = { kind: 'question', detail: 'which name to keep', widen: null, events: [], decisions: [] }
const UNMERGED = { owner: { record: { paths: CONFLICT.gap.files } } }

interface Round {
  tools?: Partial<AnswererTools>
  request?: Partial<AnswerRequest>
  exits?: Record<string, number>
  duringTheMerge?: (worktree: string) => void
}

interface Ran {
  answered: Promise<Answered>
  runs: AnswerRun[]
}

function temporaryDir(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'node-answer-3666-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  return root
}

function cardIn(worktree: string): CardSession {
  return { session: 'card-session', worktree, branch: BRANCH }
}

function stdoutNameOf(step: string): string {
  return `${NEW_SESSION}.${LEASE.leaseGen}${step}.out.jsonl`
}

function round({ tools = {}, request = {}, exits = {}, duringTheMerge }: Round = {}): Ran {
  const runs: AnswerRun[] = []
  const answered = claudeAnswerer(temporaryDir(), {
    client: claudeClient,
    cardText: () => null,
    available: () => false,
    remoteHead: () => null,
    newSession: () => NEW_SESSION,
    now: () => 0,
    publish: () => {},
    pending: () => [],
    coverage: () => ({} as ReturnType<NonNullable<AnswererTools['coverage']>>),
    importers: () => new Map(),
    spawn: async (run) => {
      runs.push(run)
      const ran = path.basename(run.stdoutPath)
      if (ran === stdoutNameOf(MERGE_STEP))
        duringTheMerge?.(run.cwd)
      writeFileSync(run.stdoutPath, `${JSON.stringify({ type: 'result', subtype: 'success', result: 'answered' })}\n`)
      return Object.entries(exits).find(([step]) => ran === stdoutNameOf(step))?.[1] ?? 0
    },
    ...tools,
  })({ lease: LEASE, source: ASKED, widened: null, card: cardIn(temporaryDir()), ...request })
  return { answered, runs }
}

function publishThatConflicts(times: number) {
  let left = times
  return vi.fn<() => void>(() => {
    if (left-- > 0)
      throw CONFLICT
  })
}

function roundThatWidens(conflicts: number): Promise<Answered> {
  const concept: AnswerRequest['concept'] = { touches: [], creates: [], ownerPath: () => false }
  return round({ tools: { pending: () => [OUTSIDE], publish: publishThatConflicts(conflicts) }, request: { concept, outsideTouches: paths => [...paths] } }).answered
}

function thrownBy(run: () => unknown): unknown {
  try {
    run()
  }
  catch (error) {
    return error
  }
  return null
}

function bringToTheHead(): void {
  gitCardTrees('/repo', '/home', () => {}, () => 0, {} as GitHub).bringTo('/trees/a', BRANCH, HEAD)
}

function failedMergeInATreeWhoseStatusSays(status: string): { broken: Error, thrown: unknown } {
  const broken = new Error('the merge broke')
  const said: Record<string, string> = { 'rev-parse': `${BEHIND}\n`, 'branch': `${BRANCH}\n`, status }
  vi.mocked(retriedGit).mockImplementation((_cwd, args) => {
    if (args[0] === 'merge')
      throw broken
    if (args[0] === 'merge-base' && args[2] === HEAD)
      throw new Error('the head is ahead of the tree')
    return said[args[0]!] ?? ''
  })
  return { broken, thrown: thrownBy(bringToTheHead) }
}

function treesWith(over: Partial<CardTreeTools> = {}): CardTreeTools {
  return { home: '/home', treeOf: id => `/trees/${id}`, exists: () => true, branchOf: () => 'feat/of-the-pr', recreate: () => {}, bringTo: () => {}, ...over }
}

function recorded(over: Partial<RecordedCardTree> = {}): () => RecordedCardTree {
  return () => ({ session: null, pr: null, head: null, ...over })
}

beforeEach(() => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.mocked(answerFollowed).mockReset().mockImplementation((_git, _worktree, outside) => ({ followed: [], outside: [...outside] }))
  vi.mocked(treeGit).mockReset().mockReturnValue('')
  vi.mocked(retriedGit).mockReset().mockReturnValue('')
  return () => log.mockRestore()
})

it('M9eb2d6cb957501761dee1ac261f04719abb6fc9cb8bab2befe123b4b151286dd', async () => {
  let pending = [KNOWN_VIOLATIONS]
  vi.mocked(treeGit).mockImplementation(() => {
    pending = []
    return ''
  })
  const { answered } = round({ tools: { pending: () => pending }, request: { concept: null, outsideTouches: paths => [...paths] }, exits: { [VIOLATION_STEP]: 1 } })
  await expect(answered).rejects.toThrow('exited 1 looking for a path without the new dependency violation')
})

it('Mbd8b58800065def0df4b0877f7b204b94d9794306232e762c31822615da4adfc', async () => {
  expect(await roundThatWidens(0)).toMatchObject({ owner: null, widenedInConcept: [OUTSIDE] })
  const unmerged = await roundThatWidens(2)
  expect(unmerged).toMatchObject(UNMERGED)
  expect(unmerged).not.toHaveProperty('widenedInConcept')
})

it('M8cb2f3e9023b24879cf10d0d0045c5025f9393569f2ead85ea7b8eca7ea0e875', async () => {
  let pending: string[] = []
  const duringTheMerge = (worktree: string): void => {
    mkdirSync(path.join(worktree, path.dirname(OUTSIDE)), { recursive: true })
    writeFileSync(path.join(worktree, OUTSIDE), `import './missing.js'\n`)
    pending = [OUTSIDE]
  }
  const { answered } = round({ tools: { pending: () => pending, publish: publishThatConflicts(1) }, exits: { [MERGE_STEP]: 1 }, duringTheMerge })
  expect(await answered).toMatchObject(UNMERGED)
})

it('Mbbe75f9fdd39c7ade9d38838de422e2c4b8a5593d7c814388d3fdbd83ad4a475', async () => {
  const publish = publishThatConflicts(1)
  expect(await round({ tools: { publish }, exits: { [MERGE_STEP]: 1 } }).answered).toMatchObject(UNMERGED)
  expect(publish).toHaveBeenCalledTimes(1)
})

it('M1781c2de3558ff1d6ef952f5316f4e2f036a4bd65964ed515c7010fd33e9e7cc', async () => {
  const env = { PATH: '/bin/of/the/tools' }
  const { answered, runs } = round({ tools: { env } })
  await answered
  expect(runs.map(run => run.env?.PATH)).toEqual([env.PATH])
})

it('M5447d40debb7a820dcbfbe4234bcba4964312e30f3cf49857e5c9279923fa1ed', () => {
  vi.mocked(retriedGit).mockImplementation((_cwd, args) => args[0] === 'rev-parse' ? `${HEAD}\n` : '')
  expect(thrownBy(bringToTheHead)).toBeNull()
  expect(vi.mocked(retriedGit).mock.calls.map(([, args]) => args[0])).toEqual(['fetch', 'rev-parse'])
})

it('M0ed8e30d2f7259fe2f2a7c2057e142dd84aaaaf038be047138252ad056e29471', () => {
  const { broken, thrown } = failedMergeInATreeWhoseStatusSays('\n')
  expect(thrown).toBe(broken)
})

it('M740611fa3ec9e83a36789628103e5d548941440c5bf81942f37fb81eef5453e4', () => {
  const { broken, thrown } = failedMergeInATreeWhoseStatusSays('')
  expect(thrown).toBe(broken)
})

it('M7d5e7d7f01dd6fdab88eb26c7d22ee92b75fce40ddc3125c391c86e5d2d78c34', () => {
  const worktree = temporaryDir()
  writeFileSync(path.join(worktree, 'a.txt'), 'text of the tree')
  expect(cardTreeReading(recorded({ session: cardIn(worktree) }), CARD, treesWith())?.current('a.txt')).toBe('text of the tree')
})

it('Mc70fc52966dd259043b655832ad162d84fcca80bf2b1948d0c39409052b70bf6', () => {
  expect(cardTreeReading(recorded(), CARD, treesWith())).toBeNull()
})

it('M68c5d4591e678dfccaa9f6ac7e7ca6992530c8577fe3da95d2204e9a3c8632dd', () => {
  const broken = new Error('the disk is full')
  const whole = (): boolean => {
    throw broken
  }
  const tools = treesWith({ packages: { whole, restore: () => null, discard: () => {} } })
  expect(thrownBy(() => cardTreeOf(recorded({ session: cardIn('/trees/a') }), CARD, tools))).toBe(broken)
})

it('M69dbe30f395a4834eebbb56cc1c391e1c702d68aa0515081127d4e0f8902de61', () => {
  const session = cardIn('/trees/a')
  expect(cardTreeOf(recorded({ session, pr: PR, head: HEAD }), CARD, treesWith())).toBe(session)
})

it('M7ed8aa55d0ea3ffbe5c6114b19d942a8e3927660f29f019a401c5c8509d847b9', () => {
  const bringTo = vi.fn<CardTreeTools['bringTo']>()
  expect(cardTreeOf(recorded({ pr: PR }), CARD, treesWith({ bringTo }))).toMatchObject({ worktree: `/trees/${CARD}`, branch: 'feat/of-the-pr' })
  cardTreeOf(recorded({ session: cardIn('/trees/a') }), CARD, treesWith({ bringTo }))
  expect(bringTo).not.toHaveBeenCalled()
})

it('M1a90533fbc2d5266e03fbd4c6443e328e9235d92438209873bb2b76331d5cbc0', () => {
  expect(derivedAtTheBranchBase('/trees/a', OUTSIDE)).toBe(false)
})

it('M91af4f89a612d08548c1b49e4afeda0f7bd3bf4e0ceb87006156b2fdffff0835', () => {
  expect(derivedAtTheBranchBase('/trees/a', GENERATED_FILES.surface.path)).toBe(true)
})
