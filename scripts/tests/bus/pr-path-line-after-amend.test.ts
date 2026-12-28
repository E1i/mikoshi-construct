import type { BusEventRow } from '../../core/ports/bus-contract.js'
import type { AnswerRounds } from '../../core/repositories/answer-repository.js'
import type { Lease } from '../../nodes/answer/answer-source.js'
import type { AnswerOutcome } from '../../nodes/answer/duties/index.js'
import type { TreePr } from '../../nodes/launch/tree-pr.js'
import type { GhCaller, GhRunner } from '../../ports/gh.js'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseParkingFile } from '../../../src/card/parking.js'
import { EMPTY_CATALOG } from '../../ci/card-runs.js'
import { CARD_STARTED, TASK_FAILED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { realAnswererTools } from '../../nodes/answer/answerer-tools.js'
import { CardTreeCarrier, gitTwins } from '../../nodes/answer/carried-tree.js'
import { AnswerOutcomes } from '../../nodes/answer/duties/index.js'
import { shiftTreeCard, treePr } from '../../nodes/launch/tree-pr.js'
import { InMemoryProcessTable } from '../../ports/process-table.js'
import { claudeClient } from '../client/claude-client.js'
import { answererBusOnFakeStore } from './bus-fake.js'
import { cardTransitionsOnTheFake } from './merge-bench.js'

const execGh = vi.hoisted(() => vi.fn<GhCaller>())

vi.mock('../../ports/gh.js', async importOriginal => ({ ...await importOriginal<typeof import('../../ports/gh.js')>(), execGh }))

const CARD = 2284
const PR = 936
const BRANCH = 'feat/x'
const KEPT = 'scripts/tools/kept.ts'
const KEPT_TEST = 'scripts/tests/kept.test.ts'
const DROPPED = 'scripts/tests/dropped.test.ts'
const AGREED = `the card's contour and MORSE agree`
const REPORTED = 'the shrunk test moved to $& another file'
const HAND_WRITTEN = '\n\nA note of the owner names scripts/tests/dropped.test.ts and $&.\n\nPath: cheap · a second line like it'

const roots: string[] = []

afterEach(() => {
  vi.restoreAllMocks()
  execGh.mockReset()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

function cardText(touches: readonly string[], contour = 'cheap'): string {
  return `card: #${CARD} x [implement/construct/S/${contour}/auto] · depends — · blocks —\nbranch: ${BRANCH}\ntouches: ${touches.join(', ')}\ncontinue: stop\nwho: shift\n\nDo x.\n`
}

function pathLine(files: readonly string[]): string {
  return `Path: cheap · MORSE predicts cheap by rule no-ground (${[...files].sort().join(', ')}) · ${AGREED}`
}

class World {
  readonly worktree: string
  text = cardText([KEPT, KEPT_TEST, DROPPED])
  body: string | null = null
  edits = 0
  editFails = false

  constructor() {
    const root = mkdtempSync(path.join(tmpdir(), 'pr-path-line-'))
    roots.push(root)
    const origin = path.join(root, 'origin.git')
    this.worktree = path.join(root, 'tree')
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
    execFileSync('git', ['init', '-q', '-b', 'main', this.worktree])
    git(this.worktree, ['config', 'user.email', 'shift@example.com'])
    git(this.worktree, ['config', 'user.name', 'shift'])
    git(this.worktree, ['config', 'commit.gpgsign', 'false'])
    this.write('construct.json', `${JSON.stringify({ harness: { command: 'pnpm run quality' }, shift: { prepush: [] } })}\n`)
    this.write('scripts/tests/old.test.ts', 'one\ntwo\n')
    git(this.worktree, ['add', '-A'])
    git(this.worktree, ['commit', '-q', '-m', 'base'])
    git(this.worktree, ['remote', 'add', 'origin', origin])
    git(this.worktree, ['push', '-q', 'origin', 'main'])
    git(this.worktree, ['checkout', '-q', '-b', BRANCH])
    execGh.mockImplementation(args => ({ kind: 'ran', stdout: this.gh(args), attempts: 1 }))
  }

  readonly gh: GhRunner = (args) => {
    if (args[1] === 'list')
      return JSON.stringify(this.body === null ? [] : [{ number: PR }])
    if (args[1] === 'view')
      return `${this.body}\n`
    if (args[1] === 'edit') {
      if (this.editFails)
        throw new Error('gh is down')
      this.edits += 1
    }
    this.body = args[args.indexOf('--body') + 1]!
    return `https://github.com/owner/repo/pull/${PR}\n`
  }

  write(file: string, text: string): void {
    mkdirSync(path.dirname(path.join(this.worktree, file)), { recursive: true })
    writeFileSync(path.join(this.worktree, file), text)
  }

  drop(file: string): void {
    rmSync(path.join(this.worktree, file))
  }

  launch(report: string | null = null): TreePr {
    const parsed = parseParkingFile(`${CARD}.md`, this.text)
    if (parsed.kind === 'refused')
      throw new Error(parsed.reason)
    return treePr({ git, gh: this.gh }, shiftTreeCard(parsed.parked.task, EMPTY_CATALOG), this.worktree, report)
  }

  answer(): void {
    const bus = answererBusOnFakeStore(DatabaseSync, Rejection, cardTransitionsOnTheFake().bus)
    const tools = realAnswererTools(bus, claudeClient, path.join(tmpdir(), 'no-bus.db'), () => this.text, {}, new InMemoryProcessTable({}), () => new Date())
    tools.publish(this.session(), `answer for #${CARD}`, this.lease())
  }

  regenerateTheTwin(): void {
    gitTwins(this.rounds(), this.trees()).commit(this.session(), this.lease(), [KEPT, KEPT_TEST])
  }

  ownTheReturnedTree(): AnswerOutcome | null {
    const answers = this.rounds()
    const outcomes = new AnswerOutcomes({ answers, clock: () => new Date(), ownerMerges: () => '', silentMs: 1000 }, { ownerBoundary: () => undefined, reserved: () => [] })
    return new CardTreeCarrier({ answers, silentMs: 1000, trees: this.trees(), liveSession: () => null, pushPolicy: () => 'bus' }, outcomes).owned(this.lease())
  }

  mergeAMovedMain(): void {
    const moved = git(this.worktree, ['commit-tree', 'origin/main^{tree}', '-p', 'origin/main', '-m', 'main moved']).trim()
    git(this.worktree, ['push', '-q', 'origin', `${moved}:refs/heads/main`])
    git(this.worktree, ['fetch', '-q', 'origin', 'main'])
    git(this.worktree, ['merge', '-q', '--no-edit', 'origin/main'])
  }

  private session(): { session: string, worktree: string, branch: string } {
    return { session: 's', worktree: this.worktree, branch: BRANCH }
  }

  private lease(): Lease {
    return { taskKey: `answer:${CARD}`, queue: 'answer', cardId: CARD, pr: PR, head: git(this.worktree, ['rev-parse', `origin/${BRANCH}`]).trim(), leaseGen: 1, actor: 'worker:answer:1' }
  }

  private trees(): ConstructorParameters<typeof CardTreeCarrier>[0]['trees'] {
    return { home: path.dirname(this.worktree), exists: () => true, branchOf: () => BRANCH, recreate: () => {}, bringTo: () => {} }
  }

  private rounds(): AnswerRounds {
    const started = { id: 1, data: this.session() } as unknown as BusEventRow
    const returned = { id: 2, type: TASK_FAILED, data: { queue: 'answer', tree: { path: this.worktree, head: '', localCommits: [], dirty: false } } } as unknown as BusEventRow
    return {
      treeCarrierQueue: 'answer',
      events: ({ types }) => types?.includes(TASK_FAILED) === true ? [returned] : [],
      latest: ({ types }) => types?.includes(CARD_STARTED) === true ? started : null,
      sessionsOf: () => [],
      pullRequestsOf: () => [],
      bodyOf: () => this.text,
      completeTask: () => {},
    } satisfies Partial<AnswerRounds> as Partial<AnswerRounds> as AnswerRounds
  }

  pushedFiles(): string[] {
    return git(this.worktree, ['diff', '--name-only', `origin/main...origin/${BRANCH}`]).trim().split('\n')
  }
}

const ROUTES: Record<string, (world: World) => void> = {
  'the launch node': world => void world.launch(),
  'the answer node': world => world.answer(),
  'the answer node over a regenerated twin': world => world.regenerateTheTwin(),
}

function opened(): World {
  const world = new World()
  for (const file of [KEPT, KEPT_TEST, DROPPED])
    world.write(file, 'export const value = 1\n')
  expect(world.launch()).toMatchObject({ kind: 'pr', number: String(PR) })
  expect(world.body).toContain(pathLine([KEPT, KEPT_TEST, DROPPED]))
  world.body += HAND_WRITTEN
  return world
}

function overEveryRoute<T>(observe: (push: (world: World) => void) => T): Record<string, T> {
  return Object.fromEntries(Object.entries(ROUTES).map(([name, push]) => [name, observe(push)]))
}

function onEveryRoute<T>(expected: T): Record<string, T> {
  return Object.fromEntries(Object.keys(ROUTES).map(name => [name, expected]))
}

describe('the Path line of an open pull request', () => {
  it('the Path line of a PR follows the card amended after the PR opened', () => {
    const observed = overEveryRoute((push) => {
      const world = opened()
      const before = world.body!
      world.text = cardText([KEPT, KEPT_TEST])
      world.drop(DROPPED)
      push(world)
      return { pushed: world.pushedFiles(), edits: world.edits, onlyTheLine: world.body === before.replace(pathLine([KEPT, KEPT_TEST, DROPPED]), pathLine([KEPT, KEPT_TEST])) }
    })

    expect(observed).toEqual(onEveryRoute({ pushed: [KEPT_TEST, KEPT], edits: 1, onlyTheLine: true }))
  })

  it('a card never amended keeps the Path line it opened with', () => {
    const observed = overEveryRoute((push) => {
      const world = opened()
      const before = world.body
      world.write(KEPT, 'export const value = 2\n')
      push(world)
      return { edits: world.edits, same: world.body === before }
    })

    expect(observed).toEqual(onEveryRoute({ edits: 0, same: true }))
  })

  it('the contour of the line comes from the latest admission of the card', () => {
    const observed = overEveryRoute((push) => {
      const world = opened()
      world.text = cardText([KEPT, KEPT_TEST, DROPPED], 'ladder')
      world.write(KEPT, 'export const value = 2\n')
      push(world)
      return { edits: world.edits, ladder: world.body!.includes('\nPath: ladder · MORSE predicts cheap by rule no-ground') }
    })

    expect(observed).toEqual(onEveryRoute({ edits: 1, ladder: true }))
  })

  it('a returned tree the answer node pushes takes the line of the latest admission with it', () => {
    const world = opened()
    world.mergeAMovedMain()
    world.text = cardText([KEPT, KEPT_TEST, DROPPED], 'ladder')

    expect(world.ownTheReturnedTree()).toMatchObject({ kind: 'answered', head: git(world.worktree, ['rev-parse', `origin/${BRANCH}`]).trim() })
    expect({ edits: world.edits, ladder: world.body!.includes('\nPath: ladder · MORSE predicts cheap by rule no-ground') }).toEqual({ edits: 1, ladder: true })
  })

  it('an amend with no new head to push writes no body', () => {
    const observed = overEveryRoute((push) => {
      const world = opened()
      world.text = cardText([KEPT, KEPT_TEST], 'ladder')
      push(world)
      return world.edits
    })

    expect(observed).toEqual(onEveryRoute(0))
  })

  it('a reason the first session report named stays on the line when a later push has no report', () => {
    const observed = overEveryRoute((push) => {
      const world = new World()
      world.text = cardText([KEPT, 'scripts/tests/old.test.ts'])
      world.write(KEPT, 'export const value = 1\n')
      world.write('scripts/tests/old.test.ts', 'one\n')
      world.launch(`Path (D-76): ${REPORTED}\n`)
      const before = world.body
      world.write(KEPT, 'export const value = 2\n')
      push(world)
      return { named: before!.includes(`D-76 reason: ${REPORTED}\n`), edits: world.edits, same: world.body === before }
    })

    expect(observed).toEqual(onEveryRoute({ named: true, edits: 0, same: true }))
  })

  it('a body with no Path line gets none', () => {
    const observed = overEveryRoute((push) => {
      const world = opened()
      world.body = 'a body written by hand'
      world.drop(DROPPED)
      push(world)
      return { edits: world.edits, body: world.body }
    })

    expect(observed).toEqual(onEveryRoute({ edits: 0, body: 'a body written by hand' }))
  })

  it('a refused body write leaves the push standing and says so', () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    const observed = overEveryRoute((push) => {
      const world = opened()
      world.editFails = true
      world.drop(DROPPED)
      push(world)
      return world.pushedFiles()
    })

    expect(observed).toEqual(onEveryRoute([KEPT_TEST, KEPT]))
    expect(said.mock.calls.map(([line]) => line)).toEqual(Object.keys(ROUTES).map(() => `the Path line of PR #${PR} was not refreshed after the push, and the push stands: gh is down`))
  })
})
