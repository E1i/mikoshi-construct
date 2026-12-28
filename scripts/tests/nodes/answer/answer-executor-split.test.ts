import type { BusCarriedTree, BusEventRow } from '../../../core/ports/bus-contract.js'
import type { AnswerRounds } from '../../../core/repositories/answer-repository.js'
import type { Lease } from '../../../nodes/answer/answer-source.js'
import type { AnswerTwins, CarriedTreeParts } from '../../../nodes/answer/carried-tree.js'
import type { AnswerDenial, CardPaths } from '../../../nodes/answer/duties/index.js'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { CARD_ANSWERED, CARD_STARTED, CARD_STOPPED, POLICY_DENIED, QUESTION_AGENT, QUESTION_OWNER, TASK_FAILED, TOUCHES_FOLLOWED, WINDOW_REQUEST } from '../../../core/events/events.js'
import { QUEUED } from '../../../core/events/stored-event.js'
import { answerToResumeAfterAmend, closeWaitOfAWidenStopTheAmendLifted } from '../../../nodes/answer/amended-stop.js'
import * as executor from '../../../nodes/answer/answer-executor.js'
import { CardTreeCarrier, CARRIED_TREE, REGENERATED_TWIN } from '../../../nodes/answer/carried-tree.js'
import { AnswerOutcomes } from '../../../nodes/answer/duties/index.js'

const NODE_DIR = path.resolve(import.meta.dirname, '../../../nodes/answer')
const PARTS = ['answer-executor.ts', 'carried-tree.ts', 'amended-stop.ts']
const MOVED = ['CARRIED_TREE', 'REGENERATED_TWIN', 'gitTwins', 'derivedAtTheBranchBase', 'closeWaitOfAWidenStopTheAmendLifted', 'answerToResumeAfterAmend']
const LINE_LIMIT = 700
const NOW = new Date('2026-12-25T10:00:00.000Z')
const TS = NOW.toISOString()
const CARD = 7
const HEAD = 'a'.repeat(40)
const NEXT_HEAD = 'b'.repeat(40)
const WORKTREE = '/trees/7'
const TWIN = 'contract/factory.json'
const TOUCHED = 'scripts/nodes/answer/answerer.ts'
const FOREIGN = 'scripts/core/card/card-bodies.ts'
const SILENT_MS = 1000
const RESTART_CUT = 'restart_cut'
const LEASE: Lease = { taskKey: `answer:${CARD}:5`, queue: 'answer', cardId: CARD, pr: null, head: HEAD, leaseGen: 1, actor: 'worker:answer:w' }
const SESSION = { session: 's1', worktree: WORKTREE, branch: 'feat/seven' }
const LEFT: BusCarriedTree = { path: WORKTREE, head: NEXT_HEAD, localCommits: [NEXT_HEAD], dirty: true }
const FAILED: AnswerDenial = { kind: 'technical', reason: 'answer_failed', detail: 'the client fell' }

function sourceOf(part: string): string {
  return readFileSync(path.join(NODE_DIR, part), 'utf8')
}

function outside(...paths: string[]): AnswerDenial {
  return { kind: 'technical', reason: 'outside_touches', detail: `outside the touches: ${paths.join(', ')}` }
}

function roundsInMemory(touches: readonly string[]) {
  const started = { id: 1, data: SESSION } as unknown as BusEventRow
  const returned = { id: 4, type: TASK_FAILED, data: { queue: LEASE.queue, tree: LEFT } } as unknown as BusEventRow
  const cards = { admittedBodyOf: () => ({ admission_event_id: 9, touches, creates: [] }) } as unknown as ReturnType<AnswerRounds['cards']>
  return {
    treeCarrierQueue: LEASE.queue,
    restartCut: RESTART_CUT,
    cards: () => cards,
    events: ({ types }) => types?.includes(TASK_FAILED) === true ? [returned] : [],
    latest: ({ types }) => types?.includes(CARD_STARTED) === true ? started : null,
    sessionsOf: () => [],
    pullRequestsOf: () => [],
    bodyOf: vi.fn<AnswerRounds['bodyOf']>(() => null),
    cutByRestart: vi.fn<AnswerRounds['cutByRestart']>(() => false),
    completeTask: vi.fn<AnswerRounds['completeTask']>((_ts, _lease, _outcome, duty) => duty?.()),
    failTask: vi.fn<AnswerRounds['failTask']>(() => QUEUED),
    releaseTask: vi.fn<AnswerRounds['releaseTask']>(),
    openOwnerWait: vi.fn<AnswerRounds['openOwnerWait']>(() => 'Q1'),
  } satisfies Partial<AnswerRounds>
}

function twinsInMemory(generated: () => string, pushed: string | null) {
  const files = new Map<string, string | null>([[TWIN, 'by hand']])
  const twins: AnswerTwins = {
    tree: () => ({
      drop: dropped => dropped.forEach(file => files.set(file, 'base')),
      reading: () => ({
        current: file => files.get(file) ?? null,
        base: () => 'base',
        rerun: (_command, outputs) => ({ kind: 'ran', outputs: new Map(outputs.map(file => [file, generated()])) }),
      }),
      write: (file, text) => files.set(file, text),
    }),
    commit: vi.fn<AnswerTwins['commit']>(() => pushed),
  }
  return { files, twins }
}

function carrierOver(parts: Partial<CarriedTreeParts> = {}) {
  const rounds = roundsInMemory([TOUCHED])
  const answers = rounds as Partial<AnswerRounds> as AnswerRounds
  const paths: CardPaths = { ownerBoundary: () => undefined, reserved: () => [] }
  const outcomes = new AnswerOutcomes({ answers, clock: () => NOW, ownerMerges: () => '', silentMs: SILENT_MS }, paths)
  const carrier = new CardTreeCarrier({
    answers,
    silentMs: SILENT_MS,
    trees: { home: '/trees', exists: () => true, branchOf: () => SESSION.branch, recreate: () => {}, bringTo: () => {} },
    liveSession: () => null,
    changedInTheTree: () => [TOUCHED, TWIN],
    treeState: () => null,
    ...parts,
  }, outcomes)
  return { rounds, carrier }
}

describe('the answer executor is split by duty', () => {
  it('the answer executor and the parts split from it have at most 700 lines each', () => {
    for (const part of PARTS)
      expect(sourceOf(part).trimEnd().split('\n').length, part).toBeLessThanOrEqual(LINE_LIMIT)
  })

  it('the executor re-exports no moved name and no part loads the executor', () => {
    expect(MOVED.filter(name => name in executor)).toEqual([])
    expect(sourceOf(PARTS[0]!)).not.toMatch(/^export (?:type )?(?:\{|\*)/m)
    for (const part of PARTS.slice(1))
      expect(sourceOf(part), part).not.toContain('answer-executor.js')
  })
})

describe('the carrier of the tree of a card', () => {
  it('the tree of a card is carried without a round of the answer session', () => {
    const ownTree = vi.fn<NonNullable<CarriedTreeParts['ownTree']>>(() => ({ kind: 'pushed', head: NEXT_HEAD, commits: [NEXT_HEAD] }))
    const { rounds, carrier } = carrierOver({ ownTree, pushPolicy: () => 'bus' })

    expect(carrier.owned(LEASE)).toEqual({ kind: 'answered', taskKey: LEASE.taskKey, session: 's1', resumed: false, head: NEXT_HEAD })
    expect(ownTree).toHaveBeenCalledExactlyOnceWith(SESSION, HEAD, 'bus', null)
    expect(rounds.completeTask).toHaveBeenCalledExactlyOnceWith(TS, LEASE, [expect.objectContaining({ type: CARD_ANSWERED, payload: { session: 's1', worktree: WORKTREE, source: CARRIED_TREE, from: HEAD, to: NEXT_HEAD } })])
  })

  it('a returned tree stays with the round when its push policy is unknown, a session lives in it or it cannot be read', () => {
    const ownTree = vi.fn<NonNullable<CarriedTreeParts['ownTree']>>(() => ({ kind: 'kept', head: NEXT_HEAD }))
    const kept = carrierOver({ ownTree })
    expect(kept.carrier.owned(LEASE)).toBeNull()
    expect(ownTree).toHaveBeenCalledExactlyOnceWith(SESSION, HEAD, 'none', null)

    ownTree.mockClear()
    expect(carrierOver({ ownTree, liveSession: () => 'a session lives' }).carrier.owned(LEASE)).toBeNull()
    expect(kept.carrier.owned({ ...LEASE, head: null })).toBeNull()
    expect(ownTree).not.toHaveBeenCalled()

    const unread = carrierOver({ ownTree: () => {
      throw new Error('no such tree')
    } })
    expect(unread.carrier.owned(LEASE)).toBeNull()
    expect(unread.rounds.completeTask).not.toHaveBeenCalled()
  })

  it('a failed round returns the tree with its work, and a restart releases the task with it', () => {
    const detail = `the client fell; the tree ${WORKTREE} is returned at ${NEXT_HEAD} with 1 unpushed commit and uncommitted changes, and the next answer on the card owns it`
    const failed = carrierOver({ treeState: () => LEFT })
    expect(failed.carrier.refusedOrDenied(LEASE, FAILED, null, SESSION)).toEqual({ kind: 'denied', taskKey: LEASE.taskKey, denial: { ...FAILED, detail }, next: QUEUED })
    expect(failed.rounds.failTask).toHaveBeenCalledExactlyOnceWith(TS, LEASE, { reason: 'answer_failed', withdraw: false, tree: LEFT }, SILENT_MS, [expect.objectContaining({ type: POLICY_DENIED, actor: 'policy' })])

    const cut = carrierOver({ treeState: () => LEFT })
    cut.rounds.cutByRestart.mockReturnValue(true)
    expect(cut.carrier.refusedOrDenied(LEASE, FAILED, null, SESSION)).toMatchObject({ kind: 'denied', denial: { detail }, next: QUEUED })
    expect(cut.rounds.releaseTask).toHaveBeenCalledExactlyOnceWith(TS, LEASE, RESTART_CUT, [], LEFT)
    expect(cut.rounds.failTask).not.toHaveBeenCalled()
  })

  it('a refused twin is regenerated, pushed and followed', () => {
    const { files, twins } = twinsInMemory(() => 'generated', NEXT_HEAD)
    const { rounds, carrier } = carrierOver({ twins })

    expect(carrier.refusedOrDenied(LEASE, outside(TWIN), null, SESSION)).toMatchObject({ kind: 'answered', head: NEXT_HEAD })
    expect(files.get(TWIN)).toBe('generated')
    expect(rounds.completeTask).toHaveBeenCalledExactlyOnceWith(TS, LEASE, [
      expect.objectContaining({ type: TOUCHES_FOLLOWED }),
      expect.objectContaining({ type: CARD_ANSWERED, payload: expect.objectContaining({ source: REGENERATED_TWIN, from: HEAD, to: NEXT_HEAD, regenerated: [TWIN] }) }),
    ])
  })

  it('a round that regenerates a twin and moves a witness asks for the new command with its answer', () => {
    const [old, next, title] = ['tests/old.test.ts', 'tests/new.test.ts', 'the card proves its law']
    const worktree = mkdtempSync(path.join(tmpdir(), 'twin-moves-a-witness-'))
    const git = (...args: string[]): string => execFileSync('git', ['-C', worktree, '-c', 'user.name=bus', '-c', 'user.email=bus@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
    const committed = (file: string): string => {
      mkdirSync(path.join(worktree, 'tests'), { recursive: true })
      writeFileSync(path.join(worktree, file), `it('${title}', () => {})\n`)
      git('add', '-A')
      git('commit', '-q', '-m', file)
      return git('rev-parse', 'HEAD')
    }
    try {
      git('init', '-q', '-b', 'main')
      const [before, after] = [committed(old), committed(next)]
      const field = { id: 'W1', run: `pnpm exec vitest run ${old}`, test: title, head: 'pass', base: 'fail', proves: 'the law' }
      const { twins } = twinsInMemory(() => 'generated', after)
      const { rounds, carrier } = carrierOver({ twins })
      rounds.bodyOf.mockReturnValue(`witnesses: ${JSON.stringify([field])}\n`)

      expect(carrier.refusedOrDenied({ ...LEASE, head: before }, outside(TWIN), null, { ...SESSION, worktree })).toMatchObject({ kind: 'answered', head: after })

      const witness = [`W1=${JSON.stringify({ ...field, run: `pnpm exec vitest run ${next}` })}`]
      expect(rounds.completeTask.mock.calls[0]![2]).toContainEqual(expect.objectContaining({ type: WINDOW_REQUEST, head: after, payload: { kind: 'amend', card: CARD, witness, auto_confirm: true } }))
    }
    finally {
      rmSync(worktree, { recursive: true, force: true })
    }
  })

  it('a regenerated twin that was not pushed is a failed round', () => {
    const { twins } = twinsInMemory(() => 'generated', null)
    const { rounds, carrier } = carrierOver({ twins })

    expect(carrier.twinOnlyStop(LEASE, [TWIN], 'refused', null, SESSION)).toMatchObject({ kind: 'denied', denial: { reason: 'answer_failed', detail: expect.stringContaining('could not commit and push it') } })
    expect(rounds.completeTask).not.toHaveBeenCalled()
  })

  it('a twin its generator does not reproduce stops for the window', () => {
    let runs = 0
    const { twins } = twinsInMemory(() => `run ${runs += 1}`, NEXT_HEAD)
    const { rounds, carrier } = carrierOver({ twins, changedInTheTree: () => [FOREIGN, TWIN] })

    expect(carrier.refusedOrDenied(LEASE, outside(TWIN), null, SESSION)).toMatchObject({ kind: 'stopped', reason: QUESTION_AGENT })
    expect(twins.commit).not.toHaveBeenCalled()
    expect(rounds.openOwnerWait).not.toHaveBeenCalled()
  })

  it('a refused source beside a twin, or alone, stops for the owner with the path to widen', () => {
    for (const refused of [[TWIN, FOREIGN], [FOREIGN]]) {
      const { twins } = twinsInMemory(() => 'generated', NEXT_HEAD)
      const { rounds, carrier } = carrierOver({ twins })

      expect(carrier.refusedOrDenied(LEASE, outside(...refused), null, SESSION)).toMatchObject({ kind: 'stopped', reason: QUESTION_OWNER })
      expect(rounds.completeTask.mock.calls[0]![2]).toEqual([expect.objectContaining({ type: CARD_STOPPED, payload: expect.objectContaining({ widen: [FOREIGN] }) })])
      expect(rounds.openOwnerWait).toHaveBeenCalledOnce()
      expect(twins.commit).not.toHaveBeenCalled()
    }
  })

  it('a tree whose changes cannot be read has no changed path', () => {
    expect([...carrierOver().carrier.changedIn(SESSION)]).toEqual([TOUCHED, TWIN])
    expect([...carrierOver({ changedInTheTree: () => {
      throw new Error('not a tree')
    } }).carrier.changedIn(SESSION)]).toEqual([])
  })
})

describe('the amended stop', () => {
  function scopeOf(touches: readonly string[], stopId: number) {
    const closeLiftedWaits = vi.fn<AnswerRounds['closeLiftedWaits']>(() => ['Q1'])
    return { ...roundsInMemory(touches), latestWidenStopOf: () => ({ id: stopId, detail: 'may it?', widen: [FOREIGN] }), closeLiftedWaits } as Partial<AnswerRounds> as AnswerRounds
  }

  it('the wait of a widen stop closes only once a later amend covers its paths', () => {
    const covered = scopeOf([FOREIGN], 5)
    expect(closeWaitOfAWidenStopTheAmendLifted(covered, () => TS, LEASE.actor, CARD)).toEqual(['Q1'])
    expect(covered.closeLiftedWaits).toHaveBeenCalledExactlyOnceWith(expect.any(Function), LEASE.actor, CARD, expect.objectContaining({ stop: 5, text: `card #${CARD} asks: may it?` }))

    expect(closeWaitOfAWidenStopTheAmendLifted(scopeOf([TOUCHED], 5), () => TS, LEASE.actor, CARD)).toEqual([])
    expect(closeWaitOfAWidenStopTheAmendLifted(scopeOf([FOREIGN], 9), () => TS, LEASE.actor, CARD)).toEqual([])
  })

  it('an amend resumes the answer only when its delta covers the paths of the stop', () => {
    const task = { task_key: LEASE.taskKey, state: 'done' } as NonNullable<ReturnType<AnswerRounds['latestAnswerOf']>>
    const answers = (latest: typeof task | null): AnswerRounds => ({ ...scopeOf([TOUCHED], 5), latestAnswerOf: () => latest })
    const stop = { id: 5, payload: JSON.stringify({ widen: [FOREIGN] }) }

    expect(answerToResumeAfterAmend(answers(task), CARD, stop, `+${FOREIGN}`)).toBe(task)
    expect(answerToResumeAfterAmend(answers(task), CARD, stop, null)).toContain(`touches that cover ${FOREIGN}`)
    expect(answerToResumeAfterAmend(answers(task), CARD, stop, `${FOREIGN},-${FOREIGN}`)).toContain(`touches that cover ${FOREIGN}`)
    expect(answerToResumeAfterAmend(answers(task), CARD, { id: 5, payload: '{}' }, FOREIGN)).toContain('the owner\'s answer to its question')
    expect(answerToResumeAfterAmend(answers(null), CARD, stop, FOREIGN)).toContain('has no answer task to resume')
    expect(answerToResumeAfterAmend(answers({ ...task, state: QUEUED }), CARD, stop, FOREIGN)).toBe(`the answer ${LEASE.taskKey} is ${QUEUED} already`)
  })
})
