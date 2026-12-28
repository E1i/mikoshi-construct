import type { Linter } from 'eslint'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'

interface ModuleDeclaration { module: string, paths: string[], exclude: string[] }

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const MODULES_DIR = path.join(REPO_ROOT, 'declarations/modules')
const CONFIG_URL = pathToFileURL(path.join(REPO_ROOT, 'eslint.config.mjs')).href
const { FOREIGN_TABLE_SQL_POLICY, JOURNAL_HISTORY_REPLAYS } = await import(CONFIG_URL) as { FOREIGN_TABLE_SQL_POLICY: Linter.Config[], JOURNAL_HISTORY_REPLAYS: Record<string, string> }
const EXCEPTED = Object.keys(JOURNAL_HISTORY_REPLAYS)

const RULE = 'tables/no-foreign-table-sql'
const NAMED_TABLE = /^SQL names (\w+),/
const LINT_MS = 300_000

const READERS_OF_MODULE: Record<string, readonly string[]> = {
  'board': ['src/commands/board/bus.ts', 'src/commands/board/bus-sessions.ts', 'src/commands/board/bus-lanes.ts', 'src/commands/board/bus-panel.ts', 'src/commands/board/drain.ts', 'src/commands/board/heal.ts', 'scripts/cli/board-warnings.ts', 'scripts/cli/board-page.ts'],
  'bus': ['scripts/core/lease.ts', 'scripts/core/observations.ts', 'scripts/core/dependency-wait.ts', 'scripts/core/db.ts', 'scripts/core/bus-readings.ts', 'scripts/core/tasks-query.ts', 'scripts/core/events-query.ts', 'scripts/core/queue.ts', 'scripts/core/bus-read/index.ts'],
  'card': ['scripts/core/card/card-automaton.ts', 'scripts/core/card/card-hold.ts', 'scripts/core/card/card-wait-rows.ts', 'scripts/supervisor/card-waits.ts'],
  'cli': ['scripts/cli/card.ts'],
  'decisions': ['scripts/core/decisions/inbox.ts', 'scripts/core/decisions/card-decisions.ts', 'scripts/policy/decisions/index.ts'],
  'intake': ['scripts/intake/intake.ts'],
  'ladder': ['src/commands/cost/bus.ts', 'src/commands/cost/ledger.ts', 'scripts/ladder/ledger.ts', 'scripts/ladder/task-start.ts', 'scripts/ladder/journal.ts'],
  'node-answer': ['scripts/nodes/answer/answer-candidates.ts', 'scripts/nodes/answer/answer-worker.ts', 'scripts/nodes/answer/duties/publishing.ts', 'scripts/nodes/answer/duties/source.ts', 'scripts/nodes/answer/duties/stale-question.ts', 'scripts/nodes/answer/card-tree.ts'],
  'node-close': ['scripts/nodes/close/close-executor.ts', 'scripts/nodes/close/task-close.ts', 'scripts/nodes/close/ended-card-trees.ts', 'scripts/nodes/close/task-merged.ts'],
  'node-launch': ['scripts/nodes/launch/launch-worker.ts', 'scripts/nodes/launch/card-lives.ts', 'scripts/nodes/launch/launch-candidates.ts', 'scripts/nodes/launch/launch-holds.ts', 'scripts/nodes/launch/lane-assign.ts', 'scripts/nodes/launch/tree-pr-cli.ts', 'scripts/nodes/launch/launch-executor.ts', 'scripts/nodes/launch/launch-withdraw.ts'],
  'node-merge': ['scripts/nodes/merge/merge-candidates.ts', 'scripts/nodes/merge/merge-worker.ts'],
  'node-restart': ['scripts/nodes/restart/role.ts', 'scripts/nodes/restart/restart-executor.ts'],
  'node-review': ['scripts/nodes/review/review-executor.ts', 'scripts/nodes/review/divergence-alarm.ts', 'scripts/nodes/review/review-worker.ts'],
  'node-update': ['scripts/nodes/update/update-candidates.ts', 'scripts/nodes/update/update-executor.ts', 'scripts/nodes/update/update-done.ts'],
  'node-witness': ['scripts/nodes/witness/witness-candidates.ts', 'scripts/nodes/witness/witness-executor.ts'],
  'plan': ['scripts/cli/card-chain.ts', 'scripts/window/plan-folds.ts', 'scripts/core/plan/plan-readings.ts'],
  'ports': ['scripts/ports/netwatch.ts'],
  'pr': ['scripts/nodes/answer/answer-source.ts', 'scripts/core/pr/pr-readings.ts', 'scripts/nodes/review/pr-close.ts', 'scripts/core/pr/pr-status.ts', 'scripts/core/pr/pr-folds.ts', 'scripts/nodes/review/pr-reopen.ts', 'scripts/nodes/review/record-verdict.ts'],
  'quality': ['scripts/ci/card-runs.ts', 'scripts/cli/check-catalog.ts'],
  'release': ['scripts/release/evidence.ts'],
  'rules': ['scripts/policy/round-limit-decision.ts', 'scripts/policy/policy.ts', 'scripts/policy/shards.ts', 'scripts/policy/witness-denial.ts'],
  'session': ['scripts/supervisor/derive-queues.ts', 'scripts/core/session/tasks.ts', 'scripts/core/session/chain.ts', 'scripts/core/repositories/queue-repository.ts', 'scripts/core/repositories/update-repository.ts', 'scripts/supervisor/stalled-sessions.ts', 'scripts/intake/witness-fields-backfill.ts', 'scripts/supervisor/bus-heal.ts', 'scripts/supervisor/heartbeat.ts', 'scripts/supervisor/bus-snapshot.ts', 'src/commands/liveness.ts', 'scripts/supervisor/reducer-loop.ts', 'scripts/supervisor/supervisor.ts', 'scripts/window/eddies-measure.ts'],
  'window': ['scripts/window/window-heartbeat.ts', 'scripts/window/board.ts', 'scripts/window/requests/context.ts', 'scripts/window/requests/amend.ts', 'scripts/window/requests/requeue.ts', 'scripts/window/requests/takeover.ts', 'scripts/window/requests/plan.ts', 'scripts/window/requests/owner-answer.ts', 'scripts/window/requests/drop.ts', 'scripts/window/requests/owner-wait-close.ts', 'scripts/window/requests/owner-launch.ts', 'scripts/window/requests/request.ts', 'scripts/window/requests/tree-cut.ts', 'scripts/window/window-requests.ts', 'scripts/window/window-request-tools.ts', 'scripts/window/watch.ts', 'scripts/window/window-session-end.ts', 'scripts/window/window-prs.ts', 'scripts/window/card-measure.ts', 'scripts/window/turn-watch.ts', 'scripts/window/window.ts', 'scripts/window/window-agents.ts', 'scripts/window/handoff-write.ts', 'src/commands/board/goal.ts'],
}
const REPLAY_TABLES: Record<string, { module: string, tables: readonly string[] }> = {
  'scripts/core/session/report.ts': { module: 'session', tables: ['events'] },
}

const READERS = Object.values(READERS_OF_MODULE).flat()
const LINTED = [...READERS, ...Object.keys(REPLAY_TABLES)]

const DECLARATIONS: ModuleDeclaration[] = readdirSync(MODULES_DIR).filter(file => file.endsWith('.json')).map(file => JSON.parse(readFileSync(path.join(MODULES_DIR, file), 'utf8')) as ModuleDeclaration)

function covers(declared: string, file: string): boolean {
  return declared.endsWith('/') ? file.startsWith(declared) : file === declared
}

function ownersOf(file: string, declarations: readonly ModuleDeclaration[] = DECLARATIONS): string[] {
  const claims = declarations.flatMap(declaration => declaration.exclude.some(excluded => covers(excluded, file)) ? [] : declaration.paths.filter(declared => covers(declared, file)).map(declared => ({ module: declaration.module, depth: declared.length })))
  const nearest = Math.max(...claims.map(claim => claim.depth))
  return [...new Set(claims.filter(claim => claim.depth === nearest).map(claim => claim.module))]
}

async function ruleWithoutExceptions(): Promise<ESLint> {
  const eslint = new ESLint({ cwd: REPO_ROOT })
  const config = await eslint.calculateConfigForFile(path.join(REPO_ROOT, LINTED[0]!)) as { languageOptions: { parser: Linter.Parser } }
  return new ESLint({
    cwd: REPO_ROOT,
    overrideConfigFile: true,
    overrideConfig: [
      { files: ['**/*.{ts,mts,cts,js,mjs,cjs}'], languageOptions: { parser: config.languageOptions.parser, sourceType: 'module' }, linterOptions: { reportUnusedDisableDirectives: 'off' } },
      ...FOREIGN_TABLE_SQL_POLICY.map(block => ({ ...block, ignores: (block.ignores ?? []).filter(ignored => !EXCEPTED.includes(ignored)) })),
    ],
  })
}

async function foreignTablesOf(files: readonly string[]): Promise<Record<string, string[]>> {
  const results = await (await ruleWithoutExceptions()).lintFiles([...files])
  return Object.fromEntries(results.map(result => [
    path.relative(REPO_ROOT, result.filePath),
    [...new Set(result.messages.filter(message => message.ruleId === RULE).map(message => NAMED_TABLE.exec(message.message)?.[1] ?? message.message))].sort(),
  ]))
}

describe('every listed reader reads the tables of other owners only through their contracts', () => {
  it('each row names a module declarations/modules declares', () => {
    const declared = DECLARATIONS.map(declaration => declaration.module)
    expect(Object.keys(READERS_OF_MODULE).filter(module => !declared.includes(module))).toEqual([])
  })

  it('each reader belongs to the module of its row, and each replay to its own', () => {
    const owned = Object.fromEntries([...Object.entries(READERS_OF_MODULE).flatMap(([module, files]) => files.map(file => [file, module])), ...Object.entries(REPLAY_TABLES).map(([file, replay]) => [file, replay.module])])
    expect(Object.fromEntries(Object.keys(owned).map(file => [file, ownersOf(file)]))).toEqual(Object.fromEntries(Object.entries(owned).map(([file, module]) => [file, [module]])))
  })

  it('a file a module excludes falls to the next module that declares it, however near the excluding one claims it', () => {
    const declarations = [
      { module: 'near', paths: ['scripts/near/'], exclude: ['scripts/near/left.ts'] },
      { module: 'far', paths: ['scripts/'], exclude: [] },
    ]
    expect(ownersOf('scripts/near/left.ts', declarations)).toEqual(['far'])
    expect(ownersOf('scripts/near/kept.ts', declarations)).toEqual(['near'])
  })

  it('only the replays of the journal history stay on the excepted list', () => {
    expect(EXCEPTED.filter(file => LINTED.includes(file)).sort()).toEqual(Object.keys(REPLAY_TABLES).sort())
  })

  it('the rule without exceptions finds no table of another owner in any reader, and in a replay only the tables it replays into', async () => {
    const expected = { ...Object.fromEntries(READERS.map(file => [file, []])), ...Object.fromEntries(Object.entries(REPLAY_TABLES).map(([file, replay]) => [file, [...replay.tables]])) }
    expect(await foreignTablesOf(LINTED)).toEqual(expected)
  }, LINT_MS)
})
