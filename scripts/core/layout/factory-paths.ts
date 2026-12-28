import type { GeneratedFile } from './generated-files.js'
import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { GENERATED_FILES } from './generated-files.js'

export { GENERATED_FILES, RATCHET_FILE, SEAM_SOURCES } from './generated-files.js'

export const FACTORY_ROOT = 'scripts'

export const BUS_CORE = /^scripts\/core\/(?:db|reducer|sqlite|stored|identifiers)\.ts$/
export const BUS_SERVICE = /^scripts\/(?:nodes\/[a-z]+|ladder)\/([a-z]+)-(?:worker|executor|starter|root)\.ts$/

function generatedPath(id: string): string {
  const row = (GENERATED_FILES as Readonly<Record<string, GeneratedFile>>)[id]
  if (row === undefined)
    throw new Error(`declarations/generated/ has no row ${id}`)
  return row.path
}

export const FACTORY_RUNTIME = {
  busRunEntry: 'scripts/supervisor/run-root.ts',
  busSupervisor: 'scripts/supervisor/supervisor-root.ts',
  busWindow: 'scripts/window/window-root.ts',
  knownLivenessSites: 'scripts/supervisor/liveness-sites.known.json',
  layerMap: generatedPath('layer-map'),
  livenessJudge: 'scripts/supervisor/liveness-judge.ts',
  mikoLoopEntry: 'scripts/window/loop-root.ts',
  shiftBriefFinish: 'scripts/ladder/brief-finish-entry.ts',
  shiftHeader: 'scripts/nodes/launch/header.md',
  shiftTreePr: 'scripts/nodes/launch/tree-pr-cli.ts',
  windowMcpConfig: 'scripts/window/window-mcp.json',
} as const

export const FACTORY_WORKERS = {
  answer: 'scripts/nodes/answer/answer-root.ts',
  close: 'scripts/nodes/close/close-root.ts',
  launch: 'scripts/nodes/launch/launch-root.ts',
  merge: 'scripts/nodes/merge/merge-root.ts',
  restart: 'scripts/nodes/restart/restart-root.ts',
  review: 'scripts/nodes/review/review-root.ts',
  update: 'scripts/nodes/update/update-root.ts',
  witness: 'scripts/nodes/witness/witness-root.ts',
} as const

export const FACTORY_NAMED = {
  busCloseExecutor: 'scripts/nodes/close/close-executor.ts',
  busComposition: 'scripts/supervisor/composition.ts',
  busDatabase: 'scripts/core/db.ts',
  busErrors: 'scripts/core/layout/errors.ts',
  busEventsQuery: 'scripts/core/events-query.ts',
  busLease: 'scripts/core/lease.ts',
  busMergeExecutor: 'scripts/nodes/merge/merge-executor.ts',
  busNode: 'scripts/core/node.ts',
  busQueue: 'scripts/core/queue.ts',
  busReducer: 'scripts/core/reducer.ts',
  busRoundLimitDecision: 'scripts/policy/round-limit-decision.ts',
  busStamping: 'scripts/supervisor/stamp.ts',
  busStored: 'scripts/core/stored.ts',
  busUpdateDone: 'scripts/nodes/update/update-done.ts',
  busWatermark: 'scripts/core/watermark.ts',
  clientSealTest: 'scripts/tests/client/seal.test.ts',
  eventsTest: 'scripts/tests/core/events.test.ts',
  factoryPathsTest: 'scripts/tests/core/factory-paths.test.ts',
  factoryRegistry: generatedPath('factory-paths'),
  ghCallers: 'scripts/core/ports/gh-callers.ts',
  ghPort: 'scripts/ports/gh.ts',
  ghostsApproval: 'scripts/ladder/approval.ts',
  ghostsApprove: 'scripts/ladder/approve.ts',
  ghostsHashing: 'scripts/ladder/hash.ts',
  ghostsLaunch: 'scripts/ladder/launch.ts',
  gitPort: 'scripts/ports/git.ts',
  journalGuardTest: 'scripts/tests/bus/journal-guard.test.ts',
  knownGhCallers: 'scripts/core/ports/gh-callers.known.json',
  knownProjectionWrites: 'scripts/core/projection-writes.known.json',
  launchdDirectory: 'scripts/supervisor/launchd',
  layersTest: 'scripts/tests/ci/layers.test.ts',
  livenessSites: 'scripts/supervisor/liveness-sites.ts',
  noParkingReadsTest: 'scripts/tests/bus/no-parking-reads.test.ts',
  ownerMergesTest: 'scripts/tests/shredder/owner-merges.test.ts',
  sqliteTest: 'scripts/tests/bus/sqlite.test.ts',
} as const

export const FACTORY_FORMER_FOLDERS = {
  ghosts: ['scripts/ladder', 'scripts/core/entry.ts', 'scripts/core/every.ts', 'scripts/core/session/tasks.ts', 'scripts/nodes/close/task-close.ts', 'scripts/nodes/close/task-merged.ts', 'scripts/nodes/update/review-carry.ts', 'scripts/window/handoff-check.ts'],
  shift: ['scripts/cli/shard-root.ts', 'scripts/core/session/places.ts', 'scripts/ladder/brief-finish-cli.ts', 'scripts/ladder/brief-finish-entry.ts', 'scripts/ladder/brief-finish.ts', 'scripts/ladder/ladder.ts', 'scripts/nodes/launch/continuation.ts', 'scripts/nodes/launch/header.md', 'scripts/nodes/launch/overlap.ts', 'scripts/nodes/launch/prompt.ts', 'scripts/nodes/launch/tree-pr-cli.ts', 'scripts/nodes/launch/tree-pr-format.ts', 'scripts/nodes/launch/tree-pr-widening.ts', 'scripts/nodes/launch/tree-pr.ts', 'scripts/window/day-archive.ts', 'scripts/window/handoff-write.ts', 'scripts/window/owner-command.ts', 'scripts/window/role-bus.ts'],
} as const satisfies Record<string, readonly string[]>

export const FACTORY_FOLDERS = {
  busTests: ['scripts/tests/bus'],
  entries: ['cli', 'intake', 'ladder', 'nodes', 'owner', 'supervisor', 'window'],
  sharedCode: ['scripts/cli', 'scripts/core', 'scripts/intake', 'scripts/ladder', 'scripts/nodes', 'scripts/policy', 'scripts/ports', 'scripts/supervisor', 'scripts/window'],
  tests: ['scripts/tests'],
} as const satisfies Record<string, readonly string[]>

export const FACTORY_LISTS = {
  busShared: ['scripts/core/card/card-automaton.ts', 'scripts/core/card/card-reads.ts', 'scripts/core/events/stored-event.ts', 'scripts/core/layout/errors.ts', 'scripts/core/ports/bus-contract.ts', 'scripts/core/reducer.ts', 'scripts/nodes/node-rows.ts', 'scripts/ports/git.ts', 'scripts/ports/process-table.ts', 'scripts/supervisor/composition.ts', 'scripts/supervisor/stamp.ts'],
  changesetReaders: ['tests/changesets-one-line.test.ts'],
  layers: ['atlas', 'attach', 'bus', 'bus-core', 'bus:answer', 'bus:close', 'bus:ladder', 'bus:launch', 'bus:merge', 'bus:restart', 'bus:review', 'bus:update', 'bus:witness', 'ci', 'cli', 'composition', 'contract', 'core', 'docs', 'done', 'ghosts', 'harness-command', 'intake', 'ladder', 'model', 'morse', 'nodes', 'owner', 'policy', 'ports', 'privacy', 'quality', 'release', 'release-notes', 'scratch', 'src', 'supervisor', 'window'],
} as const satisfies Record<string, readonly string[]>

export const WEIGHTS_PATH = 'scripts/ci/test-weights.json'
export const SESSION_HOSTS_FILE = 'construct.hosts.json'

export function reportPath(dir: string, number: string): string {
  return path.join(dir, `report-${number}.md`)
}

export function treeReportPath(worktree: string): string {
  return path.join(worktree, '.construct', 'report.md')
}

export function browserLabInstalledScript(home: string = homedir()): string {
  return path.join(home, '.construct', 'browser-lab', 'bin', 'browser-lab.mjs')
}

export function scopeOf(entry: string): string {
  return path.posix.extname(entry) === '' ? `${entry}/` : entry
}

export function inScopes(file: string, entries: readonly string[]): boolean {
  return entries.map(scopeOf).some(scope => scope.endsWith('/') ? file.startsWith(scope) : file === scope)
}

export const ENGRAM_HOME_DIR = '.construct/engram'
export const ENGRAM_FILE_NAME = 'construct.model.json'

const ENGRAM_PATH_HASH_LENGTH = 12

export interface EngramPlace {
  attached: boolean
  home: string
}

export function engramDirectoryName(root: string): string {
  const real = realpathSync(path.resolve(root))
  const hash = createHash('sha256').update(real).digest('hex').slice(0, ENGRAM_PATH_HASH_LENGTH)
  return `${path.basename(real)}-${hash}`
}

export function engramFile(root: string, place: EngramPlace): string {
  const resolved = path.resolve(root)
  return place.attached ? path.join(place.home, ENGRAM_HOME_DIR, engramDirectoryName(resolved), ENGRAM_FILE_NAME) : path.join(resolved, ENGRAM_FILE_NAME)
}

export const FACTORY_PATH_ROOTS = [FACTORY_ROOT] as const

export const FACTORY_PATH_EXCLUSIONS = {
  modelEvidence: [ENGRAM_FILE_NAME],
  fixtures: ['tests/**', 'scripts/tests/**'],
  history: ['docs/release-notes/**', 'architecture/decisions/**'],
  productTwins: ['scripts/construct/**', 'templates/**'],
  generated: [GENERATED_FILES.surface.path, GENERATED_FILES.factory.path],
} as const satisfies Record<string, readonly string[]>
