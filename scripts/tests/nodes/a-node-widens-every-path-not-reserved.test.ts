import type { AnswerRounds } from '../../core/repositories/answer-repository.js'
import type { AnswerRequest } from '../../nodes/answer/answerer-contract.js'
import type { AnswerTwins } from '../../nodes/answer/carried-tree.js'
import type { AnswerOutcome } from '../../nodes/answer/duties/index.js'
import type { WidenedPath } from '../../nodes/launch/tree-pr-widening.js'
import type { TreeCard, TreePr } from '../../nodes/launch/tree-pr.js'
import type { GhCaller, GhRunner } from '../../ports/gh.js'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TestCoverage } from '../../../src/card/covering-tests.js'
import { WEIGHTS_PATH } from '../../ci/weights-law.js'
import { Rejection } from '../../core/events/stored-event.js'
import { AnswerOutsideTouches } from '../../nodes/answer/answer-tree-scope.js'
import { realAnswererTools } from '../../nodes/answer/answerer-tools.js'
import { claudeAnswerer } from '../../nodes/answer/answerer.js'
import { CardTreeCarrier, gitTwins } from '../../nodes/answer/carried-tree.js'
import { AnswerOutcomes } from '../../nodes/answer/duties/index.js'
import { bodyListing, CONCEPT_RULES, conceptWidening, listWidenedOnPr, NO_IMPORT_LINK, touchesFollowed, unlistedWidened, weightsTableAsOnMain, widenedPaths } from '../../nodes/launch/tree-pr-widening.js'
import { commitAndPush, createPr, treePr } from '../../nodes/launch/tree-pr.js'
import { fullReview } from '../../nodes/review/review-depth.js'
import { reviewPrompt, WIDENED_CHECK_LINE } from '../../nodes/review/review-prompt.js'
import { pathsOutside } from '../../policy/touch-scope.js'
import { InMemoryProcessTable } from '../../ports/process-table.js'
import { answererBusOnFakeStore } from '../bus/bus-fake.js'
import { ranTheGreenGate } from '../bus/gate-stream.js'
import { cardTransitionsOnTheFake } from '../bus/merge-bench.js'
import { claudeClient } from '../client/claude-client.js'

const execGh = vi.hoisted(() => vi.fn<GhCaller>())

vi.mock('../../ports/gh.js', async importOriginal => ({ ...await importOriginal<typeof import('../../ports/gh.js')>(), execGh }))

const CARD_ID = 3060
const PR = 954
const BRANCH = 'feat/widens'
const TOUCH = 'scripts/core/touched.ts'
const BETWEEN = 'scripts/window/between.ts'
const OWNER_MERGES_FILE = 'architecture/owner-merges.md'
const OWNER_PATH = 'scripts/core/owned.ts'
const DERIVED = 'contract/surface.json'
const TWIN = 'contract/factory.json'
const TABLE_AT_THE_BASE = '{ "a.test.ts": 1 }\n'
const TABLE_OF_MAIN = '{ "a.test.ts": 2 }\n'
const TABLE_OF_THE_CARD = '{ "a.test.ts": 3 }\n'

const REASONS: Record<string, string> = {
  'scripts/core/events/stored-event.ts': `imported by the touched ${TOUCH}`,
  'scripts/core/bus-version.ts': `imported by the touched ${TOUCH}`,
  'scripts/core/card/card-reads.ts': `imported by the touched ${TOUCH}`,
  'scripts/window/requests/amend.ts': `imported by the untouched ${BETWEEN}`,
  'scripts/core/ports/gh-callers.ts': NO_IMPORT_LINK,
  'scripts/harness-command/render.ts': NO_IMPORT_LINK,
  'scripts/core/zz-reader.ts': `imports the touched ${TOUCH}`,
  'scripts/tests/ghosts/world.sh': 'a file under a test root',
  'scripts/ci/sandbox-failing.jsonl': 'a record keyed by test',
  'scripts/contract/factory/modules.ts': 'the module registry',
  'declarations/modules/core.json': 'the module registry',
  'declarations/modules/core.md': NO_IMPORT_LINK,
  'declarations/other/core.json': NO_IMPORT_LINK,
}
const WIDENED = Object.keys(REASONS)
const LISTED: WidenedPath[] = WIDENED.map(file => ({ path: file, reason: REASONS[file]! }))
const RESERVED = ['scripts/release/version-pr-guard.ts', 'scripts/nodes/close/close-executor.ts', OWNER_PATH]

const BASE: Record<string, string> = {
  ...Object.fromEntries([...WIDENED, ...RESERVED, DERIVED].map(file => [file, 'export const value = 1\n'])),
  'construct.json': `${JSON.stringify({ harness: { command: 'pnpm run quality' }, shift: { prepush: [] } })}\n`,
  [TOUCH]: 'import \'./events/stored-event.js\'\nimport \'./bus-version.js\'\nimport \'./card/card-reads.js\'\n',
  [BETWEEN]: `import '../core/card/card-reads.js'\nimport './requests/amend.js'\n`,
  'scripts/core/zz-reader.ts': 'import \'./touched.js\'\n',
  [OWNER_MERGES_FILE]: `# Owner-merged kinds (data)\n\n| kind | paths (globs) | what it covers |\n|---|---|---|\n| core | \`${OWNER_PATH}\` | an owner path |\n`,
}

const roots: string[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

function write(root: string, files: Record<string, string>): void {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
}

function edited(files: readonly string[]): Record<string, string> {
  return Object.fromEntries(files.map(file => [file, `${BASE[file]!}\n`]))
}

function cardTree(changed: readonly string[]): string {
  const root = mkdtempSync(path.join(tmpdir(), 'widens-every-path-'))
  roots.push(root)
  const origin = path.join(root, 'origin.git')
  const worktree = path.join(root, 'tree')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
  execFileSync('git', ['init', '-q', '-b', 'main', worktree])
  git(worktree, ['config', 'user.email', 'shift@example.com'])
  git(worktree, ['config', 'user.name', 'shift'])
  git(worktree, ['config', 'commit.gpgsign', 'false'])
  write(worktree, BASE)
  git(worktree, ['add', '-A'])
  git(worktree, ['commit', '-q', '-m', 'base'])
  git(worktree, ['remote', 'add', 'origin', origin])
  git(worktree, ['push', '-q', 'origin', 'main'])
  git(worktree, ['fetch', '-q', 'origin'])
  git(worktree, ['checkout', '-q', '-b', BRANCH])
  write(worktree, edited(changed))
  return worktree
}

const CARD: TreeCard = {
  branch: BRANCH,
  title: `widens (#${CARD_ID})`,
  commitMessage: `widens (#${CARD_ID})`,
  cardLine: `#${CARD_ID} widens [implement/construct/S/cheap/auto] · depends — · blocks —`,
  contour: 'cheap',
  touches: [TOUCH],
  runs: [],
  namedPathReason: null,
}

interface GitHub {
  gh: GhRunner
  calls: string[]
  body: () => string
}

function gitHub(open: string | null, keepsEdits = true): GitHub {
  const calls: string[] = []
  let body = open ?? ''
  const gh: GhRunner = (args) => {
    calls.push(args[1]!)
    if (args[1] === 'list')
      return open === null ? '[]' : JSON.stringify([{ number: PR }])
    if (args[1] === 'view')
      return `${body}\n`
    if (args[1] === 'create' || keepsEdits)
      body = args[args.indexOf('--body') + 1]!
    return `https://github.com/owner/repo/pull/${PR}\n`
  }
  return { gh, calls, body: () => body }
}

interface Launched extends GitHub {
  result: TreePr
  pushed: boolean
}

function launchChanging(changed: readonly string[], open: string | null = null, keepsEdits = true): Launched {
  const worktree = cardTree([TOUCH, ...changed])
  const github = gitHub(open, keepsEdits)
  const result = treePr({ git, gh: github.gh, rebuild: () => ({ status: 1, stderr: 'the generator writes something else' }) }, CARD, worktree, null)
  return { ...github, result, pushed: git(worktree, ['ls-remote', 'origin', `refs/heads/${BRANCH}`]) !== '' }
}

interface Answering {
  steps: string[]
  listed: WidenedPath[]
  aborted: () => boolean
  answer: () => Promise<{ widenedInConcept?: string[] }>
}

function toolLines(file: string): string[] {
  return [
    JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: file, name: 'Write', input: { file_path: file } }] } }),
    JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: file, is_error: false, content: 'ok' }] } }),
  ]
}

function treeWithItsOwnTable(committed: boolean, onMain = TABLE_OF_MAIN): string {
  const worktree = cardTree([])
  git(worktree, ['checkout', '-q', 'main'])
  write(worktree, { [WEIGHTS_PATH]: TABLE_AT_THE_BASE })
  git(worktree, ['add', '-A'])
  git(worktree, ['commit', '-q', '-m', 'the table of the base'])
  git(worktree, ['checkout', '-q', '-B', BRANCH])
  git(worktree, ['checkout', '-q', 'main'])
  write(worktree, { [WEIGHTS_PATH]: onMain })
  git(worktree, ['commit', '-q', '-a', '--allow-empty', '-m', 'main moves on'])
  git(worktree, ['push', '-q', 'origin', 'main'])
  git(worktree, ['checkout', '-q', BRANCH])
  write(worktree, { ...edited([TOUCH]), [WEIGHTS_PATH]: TABLE_OF_THE_CARD })
  if (committed)
    git(worktree, ['commit', '-q', '-a', '-m', 'the card carries its own table'])
  return worktree
}

function publishedTable(worktree: string): string {
  return git(worktree, ['show', `origin/${BRANCH}:${WEIGHTS_PATH}`])
}

function answerChanging(changed: readonly string[], pr: number | null = PR, atTheEdit = true, refusesListing = false): Answering {
  return answering(cardTree([TOUCH, ...changed]), changed, { pr, atTheEdit, refusesListing })
}

interface AnswerSetting {
  pr?: number | null
  atTheEdit?: boolean
  refusesListing?: boolean
  touches?: string[]
  publishes?: boolean
}

function answering(worktree: string, changed: readonly string[], { pr = PR, atTheEdit = true, refusesListing = false, touches = [TOUCH], publishes = false }: AnswerSetting): Answering {
  const steps: string[] = []
  const listed: WidenedPath[] = []
  let aborted = false
  const request: AnswerRequest = {
    lease: { taskKey: `answer:${CARD_ID}`, queue: 'answer', cardId: CARD_ID, pr, head: 'a'.repeat(40), leaseGen: 1, actor: 'worker:answer:worker-1' },
    source: { kind: 'changes', findings: ['a finding'], events: [], decisions: [] },
    widened: null,
    card: { session: 'card-session', worktree, branch: BRANCH },
    outsideTouches: paths => pathsOutside(touches, [], paths),
    concept: { touches, creates: [], ownerPath: file => file === OWNER_PATH },
  }
  const answerer = claudeAnswerer(path.join(path.dirname(worktree), 'answers'), {
    client: claudeClient,
    cardText: () => null,
    available: () => true,
    remoteHead: () => 'a'.repeat(40),
    spawn: async (run) => {
      if (atTheEdit)
        changed.flatMap(file => toolLines(path.join(worktree, file))).forEach(line => run.onLine?.(line))
      aborted = run.signal?.aborted ?? false
      ranTheGreenGate(run)
      writeFileSync(run.stdoutPath, `${JSON.stringify({ type: 'result', subtype: 'success', result: 'answered' })}\n`)
      return 0
    },
    newSession: () => 'new-session',
    now: Date.now,
    listWidened: (onPr, widened) => {
      steps.push(`list ${onPr}`)
      if (refusesListing)
        throw new Error('the body lists nothing')
      listed.push(...widened)
    },
    publish: (_card, message) => {
      steps.push('publish')
      if (publishes)
        expect(commitAndPush(git, worktree, BRANCH, message)).toEqual({ kind: 'pushed' })
    },
    pending: () => [TOUCH, ...changed],
  })
  return { steps, listed, aborted: () => aborted, answer: async () => answerer(request) }
}

function twinRegeneratedOn(worktree: string, touches: readonly string[], route: 'refusedOrDenied' | 'twinOnlyStop'): AnswerOutcome {
  const answers = {
    cards: () => ({ admittedBodyOf: () => ({ admission_event_id: 9, touches, creates: [] }) }),
    events: () => [],
    bodyOf: () => null,
    completeTask: () => {},
  } as unknown as AnswerRounds
  const trees = { home: path.dirname(worktree), exists: () => true, branchOf: () => BRANCH, recreate: () => {}, bringTo: () => {} }
  const twin = new Map<string, string | null>([[TWIN, 'by hand']])
  const twins: AnswerTwins = {
    tree: () => ({
      drop: files => files.forEach(file => twin.set(file, 'base')),
      reading: () => ({ current: file => twin.get(file) ?? null, base: () => 'base', rerun: (_command, outputs) => ({ kind: 'ran', outputs: new Map(outputs.map(file => [file, 'generated'])) }) }),
      write: (file, text) => twin.set(file, text),
    }),
    commit: gitTwins(answers, trees).commit,
  }
  const outcomes = new AnswerOutcomes({ answers, clock: () => new Date(), ownerMerges: () => '', silentMs: 1000 }, { ownerBoundary: () => undefined, reserved: () => [] })
  const carrier = new CardTreeCarrier({ answers, silentMs: 1000, trees, liveSession: () => null, twins }, outcomes)
  const lease: AnswerRequest['lease'] = { taskKey: `answer:${CARD_ID}`, queue: 'answer', cardId: CARD_ID, pr: PR, head: git(worktree, ['rev-parse', 'HEAD']).trim(), leaseGen: 1, actor: 'worker:answer:worker-1' }
  const card = { session: 'card-session', worktree, branch: BRANCH }
  const refusal = `outside the touches: ${TWIN}`
  return route === 'twinOnlyStop'
    ? carrier.twinOnlyStop(lease, [TWIN], refusal, null, card)
    : carrier.refusedOrDenied(lease, { kind: 'technical', reason: 'outside_touches', detail: refusal }, null, card)
}

describe('a node widens every path that is not reserved (law 1 of 0.52)', () => {
  it('a path outside the touches that is not reserved is widened with no question, whatever its import link', async () => {
    const launched = launchChanging(WIDENED)
    expect(launched.result).toMatchObject({ kind: 'pr', number: String(PR) })
    const named = launched.result.kind === 'pr' ? [...launched.result.followed, ...launched.result.widened ?? []] : []
    expect(named.sort()).toEqual([...WIDENED].sort())

    const run = answerChanging(WIDENED)
    const answered = await run.answer()
    expect(run.aborted()).toBe(false)
    expect(answered.widenedInConcept).toEqual(WIDENED)
    expect(run.steps).toEqual([`list ${PR}`, 'publish'])
    expect(run.listed).toEqual(LISTED)
  })

  it('an R1 path, an owner path and a registered derived file still stop the card', async () => {
    const launched = launchChanging([...RESERVED, DERIVED, 'scripts/core/ports/gh-callers.ts'])
    expect(launched.result).toMatchObject({ kind: 'problem', gaps: [{ reason: 'outside-touches', paths: [...RESERVED].sort() }, { reason: 'derived-unreproduced', paths: [DERIVED] }] })
    expect(launched.calls).not.toContain('create')

    for (const reserved of RESERVED) {
      const atTheEdit = answerChanging([reserved])
      await expect(atTheEdit.answer()).rejects.toThrow(AnswerOutsideTouches)
      expect(atTheEdit.aborted()).toBe(true)
      expect(atTheEdit.steps).toEqual([])
    }

    const beforeThePush = answerChanging([...RESERVED, 'scripts/core/ports/gh-callers.ts'], PR, false)
    await expect(beforeThePush.answer()).rejects.toThrow(`left changes to ${RESERVED.join(', ')}, outside`)
    expect(beforeThePush.aborted()).toBe(false)
    expect(beforeThePush.steps).toEqual([])

    const concept = { touches: [TOUCH], creates: [], ownerPath: (file: string) => file === OWNER_PATH }
    expect(conceptWidening([...RESERVED, DERIVED, ...WIDENED], concept, CONCEPT_RULES)).toEqual({ widened: WIDENED, outside: [...RESERVED, DERIVED] })
  })

  it('the pull request body lists every widened path with its reason, and a body that misses one is not published', async () => {
    const created = launchChanging(['scripts/core/card/card-reads.ts', 'scripts/core/ports/gh-callers.ts'])
    expect(created.body()).toContain(`\n- widened \`scripts/core/card/card-reads.ts\` — imported by the touched ${TOUCH}\n- widened \`scripts/core/ports/gh-callers.ts\` — ${NO_IMPORT_LINK}`)
    expect(launchChanging([]).body()).not.toContain('widened')

    const [first, second] = LISTED as [WidenedPath, WidenedPath]
    const partial = bodyListing('a body', [first])
    expect(unlistedWidened(partial, [first, second])).toEqual([second])
    const refused = gitHub(null)
    expect(() => createPr(refused.gh, CARD, partial, [first, second])).toThrow(second.path)
    expect(refused.calls).toEqual([])

    const open = gitHub(partial)
    listWidenedOnPr(open.gh, String(PR), [first, second])
    expect(open.calls).toEqual(['view', 'edit', 'view'])
    expect(unlistedWidened(open.body(), [first, second])).toEqual([])
    expect(open.body().split(first.path)).toHaveLength(2)
    listWidenedOnPr(open.gh, String(PR), [first, second])
    expect(open.calls).toEqual(['view', 'edit', 'view', 'view'])
    expect(() => listWidenedOnPr(gitHub('a body', false).gh, String(PR), [first])).toThrow(first.path)

    const onTheOpenPr = launchChanging(['scripts/core/ports/gh-callers.ts'], 'a body')
    expect(onTheOpenPr.result).toEqual({ kind: 'pr', number: String(PR), followed: [], widened: ['scripts/core/ports/gh-callers.ts'] })
    expect(onTheOpenPr.body()).toContain('- widened `scripts/core/ports/gh-callers.ts` — ')
    expect(onTheOpenPr.pushed).toBe(true)
    const lost = launchChanging(['scripts/core/ports/gh-callers.ts'], 'a body', false)
    expect(lost.result).toMatchObject({ kind: 'problem' })
    expect(lost.pushed).toBe(false)

    const unlisted = answerChanging(['scripts/core/ports/gh-callers.ts'], PR, true, true)
    await expect(unlisted.answer()).rejects.toThrow('the body lists nothing')
    expect(unlisted.steps).toEqual([`list ${PR}`])
    const withoutPr = answerChanging(['scripts/core/ports/gh-callers.ts'], null)
    await withoutPr.answer()
    expect(withoutPr.steps).toEqual(['publish'])
    const nothingWidened = answerChanging([])
    await nothingWidened.answer()
    expect(nothingWidened.steps).toEqual(['publish'])
  })

  it('a card that does not name the weights table publishes it as main has it, at the launch and at the answer', async () => {
    const log = vi.mocked(console.log)
    const tableLines = (): string[] => log.mock.calls.map(([line]) => String(line)).filter(line => line.includes(`do not name ${WEIGHTS_PATH}`))
    for (const committed of [false, true]) {
      const worktree = treeWithItsOwnTable(committed)
      log.mockClear()
      const launched = treePr({ git, gh: gitHub(null).gh }, CARD, worktree, null)
      expect(launched).toEqual({ kind: 'pr', number: String(PR), followed: [] })
      expect(publishedTable(worktree)).toBe(TABLE_OF_MAIN)
      expect(git(worktree, ['diff', '--name-only', 'origin/main', `origin/${BRANCH}`])).toBe(`${TOUCH}\n`)
      expect(tableLines()).toHaveLength(1)

      const answeredTree = treeWithItsOwnTable(committed)
      log.mockClear()
      const run = answering(answeredTree, [WEIGHTS_PATH], { touches: [TOUCH], publishes: true })
      const answered = await run.answer()
      expect(run.aborted()).toBe(false)
      expect(answered.widenedInConcept).toBeUndefined()
      expect(run.steps).toEqual(['publish'])
      expect(publishedTable(answeredTree)).toBe(TABLE_OF_MAIN)
      expect(tableLines()).toHaveLength(1)
    }
  })

  it('a card that names the weights table publishes its own, at the launch and at the answer', async () => {
    const touches = [TOUCH, WEIGHTS_PATH]
    const worktree = treeWithItsOwnTable(false, TABLE_AT_THE_BASE)
    expect(treePr({ git, gh: gitHub(null).gh }, { ...CARD, touches }, worktree, null)).toMatchObject({ kind: 'pr' })
    expect(publishedTable(worktree)).toBe(TABLE_OF_THE_CARD)

    const answeredTree = treeWithItsOwnTable(false, TABLE_AT_THE_BASE)
    await answering(answeredTree, [WEIGHTS_PATH], { touches, publishes: true }).answer()
    expect(publishedTable(answeredTree)).toBe(TABLE_OF_THE_CARD)
  })

  it('a merge of main in progress takes the table of main, and a main without the table leaves the file alone', () => {
    const worktree = treeWithItsOwnTable(true)
    expect(() => git(worktree, ['merge', '-q', '--no-edit', 'origin/main'])).toThrow()
    expect(weightsTableAsOnMain(git, worktree, [TOUCH])).toBe(true)
    expect(git(worktree, ['diff', '--name-only', '--diff-filter=U'])).toBe('')
    expect(readFileSync(path.join(worktree, WEIGHTS_PATH), 'utf8')).toBe(TABLE_OF_MAIN)
    expect(weightsTableAsOnMain(git, worktree, [TOUCH])).toBe(false)

    const without = cardTree([TOUCH])
    write(without, { [WEIGHTS_PATH]: TABLE_OF_THE_CARD })
    git(without, ['add', '-A'])
    expect(weightsTableAsOnMain(git, without, [TOUCH])).toBe(false)
    expect(readFileSync(path.join(without, WEIGHTS_PATH), 'utf8')).toBe(TABLE_OF_THE_CARD)
  })

  it.each(['refusedOrDenied', 'twinOnlyStop'] as const)('the commit of a regenerated twin through %s publishes the weights table as main has it, and only a card that names it keeps its own', (route) => {
    const log = vi.mocked(console.log)
    const publishedBy = (touches: readonly string[], onMain?: string): { worktree: string, lines: string[] } => {
      const worktree = treeWithItsOwnTable(false, onMain)
      log.mockClear()
      expect(twinRegeneratedOn(worktree, touches, route)).toMatchObject({ kind: 'answered', head: git(worktree, ['rev-parse', `origin/${BRANCH}`]).trim() })
      return { worktree, lines: log.mock.calls.map(([line]) => String(line)).filter(line => line.includes(`do not name ${WEIGHTS_PATH}`)) }
    }

    const ordinary = publishedBy([TOUCH])
    expect(git(ordinary.worktree, ['diff', '--name-only', `origin/main...origin/${BRANCH}`])).toBe(`${TOUCH}\n`)
    expect(ordinary.lines).toEqual([expect.stringContaining(`card #${CARD_ID}: `)])

    const recompute = publishedBy([TOUCH, WEIGHTS_PATH], TABLE_AT_THE_BASE)
    expect(publishedTable(recompute.worktree)).toBe(TABLE_OF_THE_CARD)
    expect(recompute.lines).toEqual([])
  })

  it('the weights table is never widened and never followed', () => {
    const concept = { touches: [TOUCH], creates: [], ownerPath: () => false }
    expect(conceptWidening([WEIGHTS_PATH], concept, CONCEPT_RULES)).toEqual({ widened: [], outside: [WEIGHTS_PATH] })
    const covering = new TestCoverage(() => [], () => null)
    vi.spyOn(covering, 'of').mockReturnValue([WEIGHTS_PATH])
    expect(touchesFollowed([WEIGHTS_PATH], { touches: [TOUCH], added: new Set(), compositionRecords: [] }, covering)).toEqual({ followed: [], outside: [WEIGHTS_PATH] })
  })

  it('the answer node of the factory lists the widened paths in the pull request body through gh', () => {
    const github = gitHub('a body')
    execGh.mockImplementation(args => ({ kind: 'ran', stdout: github.gh(args), attempts: 1 }))
    const bus = answererBusOnFakeStore(DatabaseSync, Rejection, cardTransitionsOnTheFake().bus)

    realAnswererTools(bus, claudeClient, path.join(tmpdir(), 'no-bus.db'), () => null, {}, new InMemoryProcessTable({}), () => new Date()).listWidened?.(PR, LISTED)

    expect(github.calls).toEqual(['view', 'edit', 'view'])
    expect(execGh.mock.calls.map(([args]) => args[2])).toEqual([String(PR), String(PR), String(PR)])
    expect(unlistedWidened(github.body(), LISTED)).toEqual([])
  })

  it('the reason of a path a touch imports names the touch, whatever importer is listed before it', () => {
    const concept = { touches: [TOUCH], creates: [], ownerPath: () => false }
    const file = 'scripts/core/card/card-reads.ts'
    expect(widenedPaths([file], concept, CONCEPT_RULES, () => new Map([[file, [BETWEEN, TOUCH]]]))).toEqual([{ path: file, reason: `imported by the touched ${TOUCH}` }])
  })

  it('the review prompt asks for a verdict on each widened path of its own', () => {
    const lease = { taskKey: `review:${PR}`, queue: 'review' as const, cardId: CARD_ID, pr: PR, head: 'a'.repeat(40), leaseGen: 1, actor: 'worker:review:worker-1' }
    const promptOn = (body: string | null): string => reviewPrompt(claudeClient, lease, fullReview('a fixed plan'), '/tmp/t', '/tmp/v.json', null, body)
    const block = LISTED.map(each => `${each.path}: ${each.reason}`).join('\n')

    expect(promptOn(bodyListing('a body', LISTED))).toContain(`${WIDENED_CHECK_LINE}\n<widened>\n${block}\n</widened>`)
    expect(WIDENED_CHECK_LINE).toMatch(/whether the card's task needs it\. A path the task does not need.+ is a finding/)
    for (const body of [null, 'a body'])
      expect(promptOn(body)).not.toContain('<widened>')
  })
})
