import type { PrOpenedBus, TreePrCliPorts, TreePrWait } from '../../../nodes/launch/tree-pr-process.js'
import type { MergeBench } from '../../bus/merge-bench.js'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { parkingFileText } from '../../../../src/card/parking.js'
import { textSha } from '../../../../src/card/text-sha.js'
import { CARD_ADMITTED, PR_OPENED, SCOPE_WIDENED } from '../../../core/events/events.js'
import { Rejection } from '../../../core/events/stored-event.js'
import { treePullRequestsOf } from '../../../core/repositories/tree-pull-request-repository.js'
import { busCardText, busPrOpened, busScopeWidened, runTreePr } from '../../../nodes/launch/tree-pr-process.js'
import { CONCEPT_WIDENING_REASON } from '../../../nodes/launch/tree-pr-widening.js'
import { busOnFakeStore, treePrBusOnFakeStore } from '../../bus/bus-fake.js'
import { BUS_CONTRACT, eventsOf, mergeBench } from '../../bus/merge-bench.js'

const CARD_ID = 1128
const PR = 954
const BRANCH = 'feat/review-worker'
const CARD_LINE = `#${CARD_ID} review-worker [implement/netwatch/S/cheap/auto] · depends — · blocks —`
const TOUCH = 'scripts/nodes/review/review-worker.ts'
const IMPORTER = 'scripts/nodes/review/review-entry.ts'
const OWNER_IMPORTER = 'scripts/nodes/review/review-owned.ts'
const GUARDED_IMPORTER = '.claude/hooks/review-hook.ts'
const UNRELATED = 'scripts/nodes/merge/merge-worker.ts'
const CREATED = 'scripts/nodes/review/review-created.ts'
const OTHER_JSON = 'contract/other.json'
const REGISTRY = ['declarations/modules/node-review.json', 'scripts/contract/factory/modules.ts']
const OWNER_MERGES_FILE = 'architecture/owner-merges.md'

const TREE_PR_BUS = treePullRequestsOf(treePrBusOnFakeStore(DatabaseSync, Rejection))
const { appendEvent } = busOnFakeStore(DatabaseSync, Rejection)

function importing(specifier: string, version: number): string {
  return `import { runReviewWorker } from '${specifier}'\n\nexport const ran = runReviewWorker() + ${version}\n`
}

const EDITS: Record<string, (version: number) => string> = {
  [TOUCH]: version => `export function runReviewWorker(): number {\n  return ${version}\n}\n`,
  [IMPORTER]: version => importing('./review-worker.js', version),
  [OWNER_IMPORTER]: version => importing('./review-worker.js', version),
  [GUARDED_IMPORTER]: version => importing('../../scripts/nodes/review/review-worker.js', version),
  [UNRELATED]: version => `export const merged = ${version}\n`,
  [OTHER_JSON]: version => `{ "other": ${version} }\n`,
  [REGISTRY[0]!]: version => `{ "version": ${version} }\n`,
  [REGISTRY[1]!]: version => `export const MODULE_GRAPH = ${version}\n`,
  [OWNER_MERGES_FILE]: () => `# Owner-merged kinds (data)\n\n| kind | paths (globs) | what it covers |\n|---|---|---|\n| review | \`${OWNER_IMPORTER}\` | an owner path |\n`,
}

const roots: string[] = []
const benches: MergeBench[] = []

afterEach(() => {
  for (const made of benches.splice(0))
    made.close()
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

function at(version: number, files: readonly string[]): Record<string, string> {
  return Object.fromEntries(files.map(file => [file, EDITS[file]!(version)]))
}

function cardTree(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'launch-widens-'))
  roots.push(root)
  const origin = path.join(root, 'origin.git')
  const worktree = path.join(root, 'tree')
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
  execFileSync('git', ['init', '-q', '-b', 'main', worktree])
  git(worktree, ['config', 'user.email', 'shift@example.com'])
  git(worktree, ['config', 'user.name', 'shift'])
  git(worktree, ['config', 'commit.gpgsign', 'false'])
  write(worktree, at(1, Object.keys(EDITS)))
  git(worktree, ['add', '-A'])
  git(worktree, ['commit', '-q', '-m', 'base'])
  git(worktree, ['remote', 'add', 'origin', origin])
  git(worktree, ['push', '-q', 'origin', 'main'])
  git(worktree, ['fetch', '-q', 'origin'])
  git(worktree, ['checkout', '-q', '-b', BRANCH])
  return worktree
}

function admittedCard(creates: readonly string[]): MergeBench {
  const made = mergeBench()
  benches.push(made)
  const text = parkingFileText({ card: CARD_LINE, branch: BRANCH, touches: [TOUCH], creates, continue: 'stop', who: 'shift', body: 'Do the card.' })
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId: CARD_ID, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD_ID}`, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${CARD_ID}`, text, textSha: textSha(text) }, legacy: false })
  made.tick()
  return made
}

interface Launched {
  made: MergeBench
  exit: number
  waits: TreePrWait[]
}

function untouchable(): never {
  throw new Error('no call is expected')
}

function launched(changes: Record<string, string>, creates: readonly string[] = []): Launched {
  return launchedOn(cardTree(), admittedCard(creates), changes)
}

function launchedOn(worktree: string, made: MergeBench, changes: Record<string, string>, open: { body: string } | null = null): Launched {
  write(worktree, changes)
  const shift: PrOpenedBus = {
    bus: TREE_PR_BUS,
    busPath: made.busPath,
    pid: 1,
    now: made.clock.now,
    err: (line) => {
      throw new Error(line)
    },
  }
  const waits: TreePrWait[] = []
  const ports: TreePrCliPorts = {
    git,
    gh: (args) => {
      if (args[1] === 'list')
        return open === null ? '[]' : JSON.stringify([{ number: PR }])
      if (args[1] === 'view')
        return open?.body ?? ''
      if (args[1] === 'edit' && open !== null)
        open.body = args[args.indexOf('--body') + 1]!
      return `https://github.com/owner/repo/pull/${PR}\n`
    },
    card: busCardText(TREE_PR_BUS, made.busPath),
    opened: busPrOpened(shift),
    widened: busScopeWidened(shift),
    waited: (_, wait) => waits.push(wait),
    stopped: untouchable,
    lastRefusal: untouchable,
    returned: untouchable,
    resume: untouchable,
  }
  const exit = runTreePr([String(CARD_ID), worktree], ports, () => {})
  return { made, exit, waits }
}

function admissionOf(made: MergeBench): number {
  return (made.db.prepare('SELECT id FROM events WHERE type = ?').get(CARD_ADMITTED) as { id: number }).id
}

function expectWidened({ made, exit, waits }: Launched, paths: readonly string[]): void {
  expect({ exit, waits }).toEqual({ exit: 0, waits: [] })
  expect(eventsOf(made.db, PR_OPENED)).toMatchObject([{ pr: PR }])
  expect(eventsOf(made.db, SCOPE_WIDENED)).toEqual([{ paths, admission: admissionOf(made), detail: CONCEPT_WIDENING_REASON }])
  expect(BUS_CONTRACT.widenedOnTheAdmission(made.db, CARD_ID, admissionOf(made))).toEqual(paths)
}

function expectStopped({ made, exit, waits }: Launched, paths: readonly string[]): void {
  expect({ exit, waits }).toMatchObject({ exit: 1, waits: [{ code: 'b:outside-touches', widen: paths }] })
  expect(eventsOf(made.db, PR_OPENED)).toEqual([])
  expect(eventsOf(made.db, SCOPE_WIDENED)).toEqual([])
}

const CREATED_MODULE = { [CREATED]: importing('./review-worker.js', 1) }

describe('launch holds the concept verdict the answer node holds', () => {
  it('launch widens a direct importer of a touch and records scope.widened on the admission', () => {
    expectWidened(launched(at(2, [TOUCH, IMPORTER])), [IMPORTER])
  })

  it('launch records no scope.widened when the change stays within the touches', () => {
    const { made, exit } = launched(at(2, [TOUCH]))
    expect(exit).toBe(0)
    expect(eventsOf(made.db, SCOPE_WIDENED)).toEqual([])
  })

  it('a later session on the open PR records the path it widens beyond the first, and the same set only once', () => {
    const worktree = cardTree()
    const made = admittedCard([])
    const open = { body: 'a body' }
    expectWidened(launchedOn(worktree, made, at(2, [TOUCH, IMPORTER])), [IMPORTER])

    for (const version of [3, 4]) {
      expect(launchedOn(worktree, made, at(version, [IMPORTER, UNRELATED]), open)).toMatchObject({ exit: 0, waits: [] })
      expect(eventsOf(made.db, SCOPE_WIDENED).map(event => event.paths)).toEqual([[IMPORTER], [UNRELATED, IMPORTER]])
    }
    expect(BUS_CONTRACT.widenedOnTheAdmission(made.db, CARD_ID, admissionOf(made))).toContain(UNRELATED)
  })

  it('launch widens the registry row of a module file the card creates', () => {
    expectWidened(launched({ ...at(2, REGISTRY), ...CREATED_MODULE }, [CREATED]), REGISTRY)
  })

  it('launch widens a registry row when the card creates no file the change adds', () => {
    expectWidened(launched(at(2, [TOUCH, ...REGISTRY]), [CREATED]), REGISTRY)
    expectWidened(launched(at(2, [TOUCH, ...REGISTRY])), REGISTRY)
  })

  it('launch widens a path no touch links to, code or data', () => {
    expectWidened(launched(at(2, [TOUCH, UNRELATED, OTHER_JSON])), [OTHER_JSON, UNRELATED])
  })

  it('launch still stops on an owner path and a .claude path, and names no path it would widen', () => {
    expectStopped(launched(at(2, [TOUCH, IMPORTER, GUARDED_IMPORTER, OWNER_IMPORTER, UNRELATED])), [GUARDED_IMPORTER, OWNER_IMPORTER])
  })
})
