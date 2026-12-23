import type { ModuleDeclaration } from '../../core/declarations.js'
import type { Concept } from './concepts.js'
import { realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { repositoryRoot } from '../../core/built-entry.js'
import { declarationFileOf, readDeclarations } from '../../core/declarations.js'
import { FACTORY_ROOT, FACTORY_WORKERS } from '../../core/factory-paths.js'
import { commandLine, GENERATED_FILES } from '../../core/generated-files.js'
import { CONCEPTS } from './concepts.js'
import { MODULE_OWNS } from './module-owns.js'

export const MODULE_STATUSES = ['decided', 'undecided', 'tool'] as const

export type ModuleStatus = typeof MODULE_STATUSES[number]

export interface ModuleSpec {
  owns: readonly string[]
  contract: readonly string[]
  may_use: readonly string[]
  status: ModuleStatus
}

export const EXCLUSION_KINDS = ['tests', 'fixtures', 'templates', 'generated', 'tooling'] as const

export type ExclusionKind = typeof EXCLUSION_KINDS[number]

export interface ModulePart {
  id: string
  owns: readonly string[]
  contract: readonly string[]
}

export type ModuleParts = Readonly<Record<string, readonly ModulePart[]>>

export interface ModuleGraphSpec {
  modules: Readonly<Record<string, ModuleSpec>>
  composition_roots: readonly string[]
  composition_imports: Readonly<Record<string, readonly string[]>>
  exclusions: Readonly<Record<ExclusionKind, readonly string[]>>
  parts?: ModuleParts
}

export const SOURCE_TREES = ['src', FACTORY_ROOT] as const

export const CARVED_OUT = '!'

const ANY_DEPTH = '/**'

const factory = (entry: string): string => `${FACTORY_ROOT}/${entry}`
const tree = (entry: string): string => `${factory(entry)}${ANY_DEPTH}`

const within = (folder: string, ...names: string[]): string[] => names.map(name => `${folder}/${name}`)
const core = (...names: string[]): string[] => within(factory('core'), ...names)
const supervisor = (...names: string[]): string[] => within(factory('supervisor'), ...names.map(name => `${name}.ts`))

const BUS_CONTRACT = [
  ...core('db.ts', 'sqlite.ts', 'queue.ts', 'dependency-wait.ts', 'lease.ts', 'node.ts', 'stored.ts', 'bus-readings.ts', 'bus-version.ts', 'reducer.ts', 'every.ts', 'watermark.ts', 'events-query.ts', 'tasks-query.ts', 'entry.ts', 'observations.ts', 'task-must-wait.ts', 'bus-adapter.ts', 'identifiers.ts', 'legacy-history.ts', 'bus-history.ts', 'archive.ts', 'bus-read/index.ts'),
  factory('ports/worktree-home.ts'),
]

const SESSION_CONTRACT = [
  ...core('eddies.ts', 'tasks.ts', 'handoff-fields.ts', 'handoff-status.ts', 'chain.ts', 'places.ts', 'report.ts', 'import-closure.ts', 'cadence.ts', 'window-live.ts'),
  factory('intake/witness-fields-backfill.ts'),
  ...within(factory('window'), 'eddies-measure.ts', 'handoff-check.ts'),
  factory('nodes/launch/continuation.ts'),
  factory('nodes/restart/chain-process.ts'),
  factory('ports/result.ts'),
  factory('cli/slot.ts'),
  'src/commands/liveness.ts',
  ...supervisor('bg', 'expected-time', 'heartbeat', 'liveness-sites', 'readmission', 'scheduler', 'stamp', 'workers'),
  ...supervisor('run-process', 'review-bg-process', 'supervisor-process', 'start-process', 'launchd/install-process'),
  ...supervisor('bus-heal', 'bus-snapshot', 'dead-ends', 'derive-queues', 'executor-lease', 'gate-run-spool', 'generation-handover', 'liveness-judge', 'package-generation', 'process-groups', 'recorded-worker', 'reducer-loop', 'release-waits', 'session-view', 'shard-term', 'signal-sent', 'stalled-sessions', 'wait-lifts', 'worker-keeper'),
]

const INTAKE_COMMAND = 'src/commands/intake'
const CI_COMMAND = 'src/commands/ci'

const INTAKE_PORTS = factory('intake/intake-ports.ts')

const INTAKE_CONTRACT = [
  factory('intake/bus-intake.ts'),
  INTAKE_PORTS,
  ...within(INTAKE_COMMAND, 'admit.ts', 'amend.ts', 'bash-syntax.ts', 'check.ts', 'confirm.ts', 'draft.ts', 'export.ts', 'facts.ts', 'index.ts', 'move.ts', 'numbers.ts', 'parking-tree.ts', 'shared-code-masks.ts', 'slice.ts'),
]

const QUALITY_CI = tree('ci')
const QUALITY_FOLDER = tree('quality')

const QUALITY_CONTRACT = [
  ...(MODULE_OWNS.quality ?? []).filter(glob => glob !== QUALITY_CI && glob !== QUALITY_FOLDER),
  ...within(factory('quality'), 'lock.ts', 'pid-alive.ts', 'real-time-waits-excepted.json', 'table-owners.json', 'witness-records.ts'),
  ...within(factory('ci'), 'browser-tests-ran.mjs', 'card-automaton.ts', 'card-runs.ts', 'classify.ts', 'fast-path.ts', 'file-weights-reporter.ts', 'gate-mutations.ts', 'gate-runs.ts', 'layers.ts', 'no-match-reporter.ts', 'prepush.ts', 'sandbox-failing.jsonl', 'sandbox-failing.ts', 'sandbox-liveness.ts', 'sandbox-refusals.ts', 'sandbox-trace-child.mjs', 'sandbox-trace.config.ts', 'sandbox-trace.ts', 'select.ts', 'shard.ts', 'test-command.ts', 'test-weights.json', 'test-weights.ts', 'tree-scanners.ts', 'verdict.ts', 'vitest-report.ts', 'weights-law.ts'),
]

const PORTS_ADAPTERS = within(factory('ports'), 'git.ts', 'gh-account.ts', 'disk.ts', 'prompt-store.ts', 'client/contract.ts', 'client/role-policy.ts', 'client/codex/adapter.ts', 'host-fault.ts', 'host-thermal.ts', 'host/macos-thermal.ts')

const PORTS_CONTRACT = [
  ...PORTS_ADAPTERS,
  factory('contract/contours.ts'),
  ...within(factory('ports'), 'bus-process-flags.ts', 'bus-shapes.ts', 'card-grants.ts', 'ci-reading.ts', 'client/claude/adapter.ts', 'client/index.ts', 'diff.ts', 'gh.ts', 'github-status.ts', 'github.ts', 'identifier-shapes.ts', 'isolation.ts', 'machine-limit-file.ts', 'main-merge.ts', 'meter.ts', 'process-table.ts', 'review-planner.ts', 'session-liveness.ts', 'session.ts', 'snapshot.ts', 'tree-publish.ts', 'wide-vitest-guard.ts', 'worktree.ts'),
  ...core('bus-contract.ts', 'process-listing.ts'),
  factory('ci/required.ts'),
  'src/client-record.ts',
  `${CI_COMMAND}/state.ts`,
  `${INTAKE_COMMAND}/command-word.ts`,
]

const WINDOW_CONTRACT = [...within(factory('window'), 'board.ts', 'card-measure.ts', 'exit.ts', 'handoff-write.ts', 'loop.ts', 'owner-command.ts', 'requests/limit.ts', 'role-bus.ts', 'role-end.ts', 'tab.ts', 'takeover-push-release.ts', 'turn-watch.ts', 'watch-holds.ts', 'watch-owner-answer.ts', 'watch-refusal.ts', 'watch-store.ts', 'watch.ts', 'window-agents.ts', 'window-heartbeat.ts', 'window-prs.ts', 'window-request-tools.ts', 'window-requests.ts', 'window-session-end.ts', 'window-subagents.ts', 'window.ts'), factory('supervisor/window-subagent-tick.ts'), 'src/commands/board/goal.ts']

const UI_CONTRACT = within('src/ui', 'console.ts', 'limit-lore.ts', 'lore/index.ts', 'signal.ts', 'theme.ts')

export const COMPOSITION_MODULE = factory('supervisor/composition.ts')

export const BUS_PORTS: readonly string[] = [factory('cli/board-page/board-bus.ts'), INTAKE_PORTS, factory('owner/shell-bus.ts')]

const WINDOW_DOOR = factory('window/window-door.ts')

const WINDOW_ROOTS = within(factory('window'), 'card-measure-root.ts', 'exit-root.ts', 'handoff-check-root.ts', 'handoff-write-root.ts', 'loop-root.ts', 'owner-command-root.ts', 'turn-watch-root.ts', 'watch-root.ts', 'window-requests-root.ts', 'window-root.ts', 'window-subagents-root.ts')

export const COMPOSITION_ROOTS: readonly string[] = ['src/cli.ts', 'src/command-tree.ts', 'src/program.ts', factory('window/miko.ts'), factory('intake/intake.ts'), factory('supervisor/start.ts'), factory('supervisor/run.ts'), factory('supervisor/review-bg.ts'), factory('supervisor/supervisor.ts'), factory('supervisor/reducer-thread.ts'), factory('supervisor/launchd/install.ts'), factory('supervisor/netwatch-root.ts'), factory('ports/netwatch.ts'), factory('cli/task-start.ts'), factory('ports/task-start.ts'), factory('cli/card-root.ts'), factory('cli/mutate-root.ts'), factory('cli/task-start-root.ts'), factory('cli/intake-root.ts'), factory('cli/decisions-add-root.ts'), factory('cli/release-evidence-root.ts'), factory('cli/task-close-root.ts'), factory('owner/session.ts'), factory('owner/answer.ts'), COMPOSITION_MODULE, WINDOW_DOOR, ...WINDOW_ROOTS]

export const OWNS_ARE_THE_CONTRACT = 'owns'

export interface DrawnModule {
  contract: readonly string[] | typeof OWNS_ARE_THE_CONTRACT
  may_use: readonly string[]
  status: ModuleStatus
}

interface Layer {
  modules: readonly string[]
  ordered: boolean
}

const NODES = ['node-answer', 'node-close', 'node-launch', 'node-merge', 'node-restart', 'node-review', 'node-update', 'node-witness']

const LAYERS: readonly Layer[] = [
  { modules: ['layout', 'command-registry', 'ui', 'ports'], ordered: true },
  { modules: ['events', 'bus'], ordered: true },
  { modules: ['card', 'project', 'model', 'plan', 'decisions', 'quality', 'intake', 'rules', 'pr', 'session', 'ladder'], ordered: true },
  { modules: NODES, ordered: false },
  { modules: ['cli', 'atlas', 'release', 'cost', 'window', 'board'], ordered: true },
]

function belowInTheLayers(id: string): string[] {
  const at = LAYERS.findIndex(layer => layer.modules.includes(id))
  if (at < 0)
    throw new Error(`${id} is in no layer of the module graph`)
  const { modules, ordered } = LAYERS[at]!
  return [...LAYERS.slice(0, at).flatMap(layer => layer.modules), ...(ordered ? modules.slice(0, modules.indexOf(id)) : [])]
}

function node(name: string, ...alsoContract: string[]): DrawnModule {
  return { contract: [factory(`nodes/${name}/${name}-worker.ts`), ...alsoContract], may_use: belowInTheLayers(`node-${name}`), status: 'decided' }
}

function decided(id: string): DrawnModule {
  return { contract: OWNS_ARE_THE_CONTRACT, may_use: belowInTheLayers(id), status: 'decided' }
}

function decidedWith(id: string, contract: readonly string[]): DrawnModule {
  return { contract, may_use: belowInTheLayers(id), status: 'decided' }
}

const TOOL: DrawnModule = { contract: [], may_use: [], status: 'tool' }

export function isTool(spec: ModuleSpec | undefined): boolean {
  return spec?.status === 'tool'
}

export const DRAWN: Readonly<Record<string, DrawnModule>> = {
  'bus': decidedWith('bus', BUS_CONTRACT),
  'session': decidedWith('session', SESSION_CONTRACT),
  'card': decided('card'),
  'plan': decided('plan'),
  'pr': decided('pr'),
  'command-registry': decided('command-registry'),
  'node-answer': node('answer', factory('ports/card-tree.ts'), ...within(factory('nodes/answer'), 'answer-executor.ts', 'answer-candidates.ts', 'answered-stop-route.ts', 'duties/source.ts')),
  'node-close': node('close', ...within(factory('nodes/close'), 'task-close.ts', 'task-merged.ts')),
  'node-launch': node('launch', ...within(factory('nodes/launch'), 'lane-assign.ts', 'launch-candidates.ts', 'launch-starter.ts')),
  'node-merge': node('merge', ...within(factory('nodes/merge'), 'merge-candidates.ts', 'weights-drift.ts')),
  'node-restart': node('restart', ...within(factory('nodes/restart'), 'role.ts', 'role-readings.ts')),
  'node-review': node('review', factory('nodes/review/review-executor.ts')),
  'node-update': node('update', ...within(factory('nodes/update'), 'update-executor.ts', 'update-candidates.ts')),
  'node-witness': node('witness', factory('nodes/witness/witness-candidates.ts')),
  'events': decided('events'),
  'layout': decided('layout'),
  'decisions': decided('decisions'),
  'rules': decided('rules'),
  'quality': decidedWith('quality', QUALITY_CONTRACT),
  'intake': decidedWith('intake', INTAKE_CONTRACT),
  'cost': decided('cost'),
  'ladder': decided('ladder'),
  'ports': decidedWith('ports', PORTS_CONTRACT),
  'window': decidedWith('window', WINDOW_CONTRACT),
  'board': decided('board'),
  'release': decided('release'),
  'contract-generator': TOOL,
  'project': decided('project'),
  'cli': decided('cli'),
  'model': decided('model'),
  'atlas': decided('atlas'),
  'ui': decidedWith('ui', UI_CONTRACT),
}

export function drawnWithOwns(owns: Readonly<Record<string, readonly string[]>>, drawn: Readonly<Record<string, DrawnModule>> = DRAWN): Record<string, ModuleSpec> {
  return Object.fromEntries(Object.entries(drawn).map(([id, { contract, may_use, status }]) => {
    const held = owns[id] ?? []
    return [id, { owns: held, contract: contract === OWNS_ARE_THE_CONTRACT ? held : contract, may_use, status }]
  }))
}

function isFolderGlob(glob: string): boolean {
  return glob.endsWith(ANY_DEPTH)
}

function insideFolder(glob: string, file: string): boolean {
  return file.startsWith(glob.slice(0, -ANY_DEPTH.length + 1))
}

export function matchesGlob(glob: string, file: string): boolean {
  return isFolderGlob(glob) ? insideFolder(glob, file) : file === glob
}

export function heldBy(globs: readonly string[], file: string): boolean {
  const carved = globs.filter(glob => glob.startsWith(CARVED_OUT)).map(glob => glob.slice(CARVED_OUT.length))
  return !carved.includes(file) && globs.some(glob => !glob.startsWith(CARVED_OUT) && matchesGlob(glob, file))
}

function namedFiles(modules: Readonly<Record<string, ModuleSpec>>): Map<string, string> {
  const named = new Map<string, string>(COMPOSITION_ROOTS.map(file => [file, '']))
  for (const [id, { owns }] of Object.entries(modules)) {
    for (const glob of owns.filter(glob => !isFolderGlob(glob)))
      named.set(glob, id)
  }
  return named
}

export function carvedOut(modules: Readonly<Record<string, ModuleSpec>>): Record<string, ModuleSpec> {
  const named = [...namedFiles(modules)]
  return Object.fromEntries(Object.entries(modules).map(([id, spec]) => {
    const taken = spec.owns.filter(isFolderGlob).flatMap(folder => named.filter(([file, holder]) => holder !== id && insideFolder(folder, file)).map(([file]) => `${CARVED_OUT}${file}`))
    if (taken.length === 0)
      return [id, spec]
    const owns = [...spec.owns, ...taken.sort()]
    return [id, { ...spec, owns, contract: spec.contract === spec.owns ? owns : spec.contract }]
  }))
}

export const EXCLUSIONS: Readonly<Record<ExclusionKind, readonly string[]>> = {
  tests: [tree('tests')],
  fixtures: [],
  templates: [tree('construct')],
  generated: [],
  tooling: [tree('scratch')],
}

const DECLARED_FOLDER = '/'
const DECLARED_PATTERN = '*'

function inSourceTree(entry: string): boolean {
  return SOURCE_TREES.some(root => entry.startsWith(`${root}${DECLARED_FOLDER}`))
}

function graphGlobOf(entry: string): string {
  return entry.endsWith(DECLARED_FOLDER) ? `${entry.slice(0, -DECLARED_FOLDER.length)}${ANY_DEPTH}` : entry
}

function heldByAnExclusion(glob: string): boolean {
  return Object.values(EXCLUSIONS).flat().some(exclusion => exclusion === glob || (isFolderGlob(exclusion) && insideFolder(exclusion, glob)))
}

export interface DerivedOwns {
  owns: Record<string, string[]>
  problems: string[]
}

export function moduleOwnsOf(declarations: readonly ModuleDeclaration[]): DerivedOwns {
  const owns: Record<string, string[]> = {}
  const problems: string[] = []
  for (const declared of [...declarations].sort((left, right) => left.module.localeCompare(right.module))) {
    const at = declarationFileOf(declared.module)
    for (const entry of declared.exclude.filter(inSourceTree))
      problems.push(`${at}: exclude entry "${entry}" lies in a source tree, and the module graph carves out only files another module names`)
    for (const entry of [...declared.paths, ...declared.shared].filter(inSourceTree).filter(entry => entry.includes(DECLARED_PATTERN)))
      problems.push(`${at}: "${entry}" is a pattern, and the module graph holds only files and whole folders`)
    const held = [...declared.paths, ...declared.shared]
      .filter(entry => inSourceTree(entry) && !entry.includes(DECLARED_PATTERN) && !COMPOSITION_ROOTS.includes(entry))
      .map(graphGlobOf)
      .filter(glob => !heldByAnExclusion(glob))
    if (held.length > 0)
      owns[declared.module] = held
  }
  return { owns, problems }
}

const GRAPH_SOURCE = 'the hand-drawn part of the module graph'

export function moduleOwnershipProblems(generated: Readonly<Record<string, readonly string[]>>, declarations: readonly ModuleDeclaration[], drawn: Readonly<Record<string, DrawnModule>> = DRAWN): string[] {
  const { owns, problems } = moduleOwnsOf(declarations)
  const rebuild = commandLine(GENERATED_FILES.moduleOwns.rebuild)
  const ids = [...new Set([...Object.keys(owns), ...Object.keys(generated)])].sort()
  const stale = ids
    .filter(id => JSON.stringify(owns[id] ?? []) !== JSON.stringify(generated[id] ?? []))
    .map(id => `${GENERATED_FILES.moduleOwns.path}: the owns of ${id} differ from ${declarationFileOf(id)}; run ${rebuild}`)
  const undrawn = Object.keys(owns).filter(id => !(id in drawn)).map(id => `${declarationFileOf(id)} gives ${id} source files, and ${GRAPH_SOURCE} draws no ${id}`)
  const undeclared = Object.keys(drawn).filter(id => !(id in owns)).map(id => `${GRAPH_SOURCE} draws ${id}, and no declaration gives it a source file`)
  return [...problems, ...stale, ...undrawn, ...undeclared]
}

const QUOTE = '\''

export function renderModuleOwns(owns: Readonly<Record<string, readonly string[]>>): string {
  const quoted = (text: string): string => `${QUOTE}${text}${QUOTE}`
  const underFactory = `${FACTORY_ROOT}/`
  const entry = (glob: string): string => glob.startsWith(underFactory) ? `\`\${FACTORY_ROOT}/${glob.slice(underFactory.length)}\`` : quoted(glob)
  const rows = Object.keys(owns).sort().map(id => [`  ${quoted(id)}: [`, ...owns[id]!.map(glob => `    ${entry(glob)},`), '  ],'].join('\n'))
  return `import { FACTORY_ROOT } from '../../core/factory-paths.js'\n\nexport const MODULE_OWNS: Readonly<Record<string, readonly string[]>> = {\n${rows.join('\n')}\n}\n`
}

export const MODULES: Readonly<Record<string, ModuleSpec>> = carvedOut(drawnWithOwns(MODULE_OWNS))

const WORKER_ENTRIES = Object.values(FACTORY_WORKERS)
const BACKFILL_ROOT = factory('intake/witness-fields-backfill-root.ts')

const SESSION_ENTRIES = [...supervisor('heartbeat-process', 'slot-root', 'report-root'), BACKFILL_ROOT, ...WINDOW_ROOTS]
const PROCESS_ROOTS = [...supervisor('start', 'run', 'supervisor', 'review-bg', 'netwatch-root', 'reducer-thread', 'reduce-root'), ...WORKER_ENTRIES, factory('nodes/review/review-planner-worker.ts'), factory('nodes/launch/tree-pr-cli.ts'), WINDOW_DOOR, factory('owner/inbox-root.ts'), ...SESSION_ENTRIES]

export const COMPOSITION_IMPORTS: Readonly<Record<string, readonly string[]>> = { [COMPOSITION_MODULE]: PROCESS_ROOTS, [WINDOW_DOOR]: [factory('cli/decisions-add-root.ts'), factory('owner/answer.ts')] }

export interface DrawnPart {
  id: string
  owns: readonly string[]
  contract: readonly string[] | typeof OWNS_ARE_THE_CONTRACT
}

export function partsOf(drawn: Readonly<Record<string, readonly DrawnPart[]>>): ModuleParts {
  return Object.fromEntries(Object.entries(drawn).map(([id, parts]) => [id, parts.map(({ id: part, owns, contract }) => ({ id: part, owns, contract: contract === OWNS_ARE_THE_CONTRACT ? owns : contract }))]))
}

const carving = (...files: string[]): string[] => files.map(file => `${CARVED_OUT}${file}`)

const LADDER_FOLDER = factory('ladder')
const LADDER_RECORDS = within(LADDER_FOLDER, 'role-sample.ts', 'expect-sample.ts', 'expect.ts', 'watch-ledger.ts', 'ledger.ts', 'sketch.ts')
const REVIEW_CARRY = factory('nodes/update/review-carry.ts')

const LADDER_PARTS: readonly DrawnPart[] = [
  { id: 'readings', owns: [...within('src/commands/cost', 'bus.ts', 'cheap.ts', 'claude-code.ts', 'expect.ts', 'ledger.ts', 'sample.ts', 'source.ts', 'step-cache.ts', 'steps.ts', 'turns.ts', 'usage.ts'), 'src/commands/run-record.ts'], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'records', owns: LADDER_RECORDS, contract: OWNS_ARE_THE_CONTRACT },
  { id: 'journal', owns: [factory('core/journal.ts')], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'review-carry', owns: [REVIEW_CARRY], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'ladder', owns: [tree('ladder'), tree('done'), ...carving(...LADDER_RECORDS)], contract: OWNS_ARE_THE_CONTRACT },
]

const LAUNCH_FOLDER = factory('nodes/launch')
const LAUNCH_ROOT = within(LAUNCH_FOLDER, 'launch-root.ts', 'tree-pr-cli.ts')
const LADDER_STARTER = factory('ladder/ladder-starter.ts')

const NODE_LAUNCH_PARTS: readonly DrawnPart[] = [
  { id: 'node', owns: [tree('nodes/launch'), ...carving(...LAUNCH_ROOT)], contract: within(LAUNCH_FOLDER, 'launch-executor.ts', 'launch-starter.ts', 'launch-withdraw.ts', 'launch-worker.ts', 'prompt.ts', 'report-collect.ts', 'session-journal.ts', 'tree-pr-process.ts') },
  { id: 'ladder-starter', owns: [LADDER_STARTER], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'root', owns: LAUNCH_ROOT, contract: OWNS_ARE_THE_CONTRACT },
]

const BOARD_GOAL = 'src/commands/board/goal.ts'

const WINDOW_PARTS: readonly DrawnPart[] = [
  { id: 'goal', owns: [BOARD_GOAL], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'window', owns: [tree('window'), tree('conveyor'), factory('cli/measures-root.ts'), factory('supervisor/window-subagent-tick.ts')], contract: OWNS_ARE_THE_CONTRACT },
]

const HANDOFF_CHECK = factory('window/handoff-check.ts')
const CONTINUATION = factory('nodes/launch/continuation.ts')

const SESSION_PARTS: readonly DrawnPart[] = [
  { id: 'session', owns: [...SESSION_CONTRACT.filter(file => file !== HANDOFF_CHECK && file !== CONTINUATION), BACKFILL_ROOT, tree('supervisor')], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'handoff-check', owns: [HANDOFF_CHECK], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'continuation', owns: [CONTINUATION], contract: OWNS_ARE_THE_CONTRACT },
]

function workerAbove(folder: string, workers: readonly string[], below: readonly string[] = []): readonly DrawnPart[] {
  const entries = within(factory(folder), ...workers)
  return [
    { id: 'node', owns: [tree(folder), ...below, ...carving(...entries)], contract: OWNS_ARE_THE_CONTRACT },
    { id: 'worker', owns: entries, contract: OWNS_ARE_THE_CONTRACT },
  ]
}

export const NODE_MODULES_PARTS: Readonly<Record<string, readonly DrawnPart[]>> = {
  'node-answer': workerAbove('nodes/answer', ['answer-root.ts'], [factory('ports/card-tree.ts')]),
  'node-close': workerAbove('nodes/close', ['close-root.ts']),
  'node-merge': workerAbove('nodes/merge', ['merge-root.ts']),
  'node-restart': workerAbove('nodes/restart', ['restart-root.ts']),
  'node-review': workerAbove('nodes/review', ['review-root.ts', 'review-planner-worker.ts']),
  'node-update': workerAbove('nodes/update', ['update-root.ts']),
  'node-witness': workerAbove('nodes/witness', ['witness-root.ts']),
}

const productTree = (entry: string): string => `src/${entry}${ANY_DEPTH}`

function productBelowScripts(folder: string): readonly DrawnPart[] {
  return [
    { id: 'product', owns: [productTree(folder)], contract: OWNS_ARE_THE_CONTRACT },
    { id: 'scripts', owns: [tree(folder)], contract: OWNS_ARE_THE_CONTRACT },
  ]
}

const LAYOUT_PARTS: readonly DrawnPart[] = [
  { id: 'paths', owns: core('built-entry.ts', 'generated-files.ts', 'generated-update.ts', 'factory-paths.ts', 'factory-paths-tail.ts', 'bus-path.ts', 'handoff-dir.ts', 'known-sites.ts', 'session-marks.ts', 'errors.ts'), contract: OWNS_ARE_THE_CONTRACT },
  { id: 'declarations', owns: core('declarations.ts', 'declared-events.ts'), contract: OWNS_ARE_THE_CONTRACT },
]

const EVENTS_PARTS: readonly DrawnPart[] = [
  { id: 'stored-event', owns: core('stored-event.ts'), contract: OWNS_ARE_THE_CONTRACT },
  { id: 'catalog', owns: core('events.ts'), contract: OWNS_ARE_THE_CONTRACT },
  { id: 'entry-line', owns: core('entry-line.ts'), contract: OWNS_ARE_THE_CONTRACT },
  { id: 'node-rows', owns: [factory('nodes/node-rows.ts')], contract: OWNS_ARE_THE_CONTRACT },
]

const COMMAND_REGISTRY_PARTS: readonly DrawnPart[] = [
  { id: 'consumer', owns: core('consumer-commands.ts'), contract: OWNS_ARE_THE_CONTRACT },
  { id: 'owner', owns: core('owner-commands.ts'), contract: OWNS_ARE_THE_CONTRACT },
]

const LEAF_A_PARTS: Readonly<Record<string, readonly DrawnPart[]>> = {
  atlas: productBelowScripts('atlas'),
  layout: LAYOUT_PARTS,
  model: productBelowScripts('model'),
  events: EVENTS_PARTS,
}

const DECISIONS_PARTS: readonly DrawnPart[] = [
  { id: 'channel', owns: within(factory('owner'), 'channel.ts', 'say.ts', 'shell-bus.ts'), contract: OWNS_ARE_THE_CONTRACT },
  { id: 'inbox', owns: [...core('inbox.ts'), ...within(factory('owner'), 'inbox.ts', 'inbox-root.ts')], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'decisions', owns: [tree('policy/decisions'), factory('policy/live-decision.ts'), factory('cli/decisions-root.ts'), ...core('card-decisions.ts')], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'answer', owns: [factory('owner/answer-process.ts')], contract: OWNS_ARE_THE_CONTRACT },
]

const RELEASE_PARTS: readonly DrawnPart[] = [
  { id: 'notes', owns: [tree('release-notes')], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'docs', owns: [tree('docs')], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'publish', owns: [tree('release')], contract: OWNS_ARE_THE_CONTRACT },
]

const UI_PARTS: readonly DrawnPart[] = [
  { id: 'style', owns: within('src/ui', 'theme.ts', 'signal.ts'), contract: OWNS_ARE_THE_CONTRACT },
  { id: 'words', owns: within('src/ui', 'header-lore.ts', 'limit-lore.ts', 'lore/expect.ts', 'lore/index.ts', 'lore/lore.ts', 'lore/plain.ts', 'lore/shared.ts', 'lore/types.ts'), contract: within('src/ui', 'header-lore.ts', 'limit-lore.ts', 'lore/index.ts') },
  { id: 'console', owns: within('src/ui', 'console.ts'), contract: OWNS_ARE_THE_CONTRACT },
]

const COST_PARTS: readonly DrawnPart[] = [
  { id: 'readings', owns: within('src/commands/cost', 'daemon.ts', 'runtime.ts'), contract: OWNS_ARE_THE_CONTRACT },
  { id: 'command', owns: within('src/commands/cost', 'report.ts', 'index.ts'), contract: OWNS_ARE_THE_CONTRACT },
]

const LEAF_B_PARTS: Readonly<Record<string, readonly DrawnPart[]>> = {
  'decisions': DECISIONS_PARTS,
  'release': RELEASE_PARTS,
  'ui': UI_PARTS,
  'command-registry': COMMAND_REGISTRY_PARTS,
  'cost': COST_PARTS,
}

const BOARD_PARTS: readonly DrawnPart[] = [
  { id: 'command', owns: [productTree('commands/board')], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'page', owns: [factory('cli/board-page.ts'), tree('cli/board-page'), factory('cli/board-root.ts'), factory('cli/board-warnings.ts')], contract: OWNS_ARE_THE_CONTRACT },
]

const PLAN_PARTS: readonly DrawnPart[] = [
  { id: 'order', owns: [tree('core/order')], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'plan', owns: [...within(factory('window'), 'plan-export.ts', 'plan-folds.ts'), factory('core/plan-readings.ts'), factory('cli/card-chain.ts'), 'src/card/slice-depends.ts'], contract: OWNS_ARE_THE_CONTRACT },
]

const BOARD_PLAN_PARTS: Readonly<Record<string, readonly DrawnPart[]>> = {
  board: BOARD_PARTS,
  plan: PLAN_PARTS,
}

const RULES_PARTS: readonly DrawnPart[] = [
  { id: 'morse', owns: [tree('policy/morse'), tree('morse')], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'shards', owns: [...within(factory('policy'), 'shard.ts', 'shards.ts'), factory('cli/shard-root.ts')], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'policy', owns: [...within(factory('policy'), 'policy.ts', 'repeat-finding.ts', 'round-limit-decision.ts', 'version-branch.ts', 'widening.ts'), tree('policy/shredder'), ...core('push-policy.ts', 'question.ts')], contract: OWNS_ARE_THE_CONTRACT },
]

const PORTS_PARTS: readonly DrawnPart[] = [
  { id: 'adapters', owns: PORTS_ADAPTERS, contract: OWNS_ARE_THE_CONTRACT },
  { id: 'ports', owns: [...(MODULE_OWNS.ports ?? []), ...carving(...PORTS_ADAPTERS)], contract: OWNS_ARE_THE_CONTRACT },
]

const PR_PARTS: readonly DrawnPart[] = [
  { id: 'readings', owns: [...core('merge-event.ts', 'pr-folds.ts', 'pr-readings.ts', 'pr-live-verdict.ts', 'cards-nobody-holds.ts', 'pr-status.ts', 'withdrawn-status.ts'), factory('nodes/answer/answer-source.ts')], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'actions', owns: [...within(factory('nodes/review'), 'pr-close.ts', 'pr-reopen.ts', 'pr-rerun.ts', 'ci-rerun-runs.ts', 'record-verdict.ts', 'dry-run-record.ts'), factory('nodes/launch/tree-pr.ts')], contract: OWNS_ARE_THE_CONTRACT },
]

const QUALITY_PRODUCT = [...within('src/commands/mutate', 'apply.ts', 'journal.ts', 'judge.ts', 'lines.ts', 'record.ts'), 'src/commands/test-runner.ts', 'src/card/covering-tests.ts']

const QUALITY_PARTS: readonly DrawnPart[] = [
  { id: 'product', owns: QUALITY_PRODUCT, contract: OWNS_ARE_THE_CONTRACT },
  { id: 'checks', owns: (MODULE_OWNS.quality ?? []).filter(glob => !QUALITY_PRODUCT.includes(glob)), contract: OWNS_ARE_THE_CONTRACT },
]

const INTAKE_PARTS: readonly DrawnPart[] = [
  { id: 'command', owns: [`${INTAKE_COMMAND}${ANY_DEPTH}`], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'bus', owns: [tree('intake'), factory('cli/import-root.ts')], contract: OWNS_ARE_THE_CONTRACT },
]

const isProduct = (glob: string): boolean => glob.startsWith('src/')
const PROJECT_OWNS = MODULE_OWNS.project ?? []

const PROJECT_PARTS: readonly DrawnPart[] = [
  { id: 'product', owns: PROJECT_OWNS.filter(isProduct), contract: OWNS_ARE_THE_CONTRACT },
  { id: 'scripts', owns: PROJECT_OWNS.filter(glob => !isProduct(glob)), contract: OWNS_ARE_THE_CONTRACT },
]

const CLI_SHARED = ['src/failure.ts', 'src/known-flags.ts', 'src/ui/prompts.ts']

const CLI_PARTS: readonly DrawnPart[] = [
  { id: 'shared', owns: CLI_SHARED, contract: OWNS_ARE_THE_CONTRACT },
  { id: 'commands', owns: (MODULE_OWNS.cli ?? []).filter(glob => !CLI_SHARED.includes(glob)), contract: OWNS_ARE_THE_CONTRACT },
]

const CARD_SCOPE = within(factory('policy'), 'touch-scope.ts', 'derived-files.ts', 'placement-growth.ts')
const CARD_GRAMMAR = within('src/card', 'grammar.ts', 'parking.ts', 'task-file.ts', 'risk.ts', 'complexity.ts', 'closed.ts', 'text-sha.ts', 'witness-fields.ts')

const CARD_PARTS: readonly DrawnPart[] = [
  { id: 'scope', owns: CARD_SCOPE, contract: OWNS_ARE_THE_CONTRACT },
  { id: 'grammar', owns: CARD_GRAMMAR, contract: OWNS_ARE_THE_CONTRACT },
  { id: 'records', owns: (MODULE_OWNS.card ?? []).filter(glob => !CARD_SCOPE.includes(glob) && !CARD_GRAMMAR.includes(glob)), contract: OWNS_ARE_THE_CONTRACT },
]

const BUS_PRIMITIVES = core('sqlite.ts', 'bus-version.ts', 'tasks-query.ts', 'task-must-wait.ts', 'executor-holds.ts', 'identifiers.ts', 'stored.ts', 'projection-types.ts', 'entry.ts')

const BUS_PARTS: readonly DrawnPart[] = [
  { id: 'primitives', owns: BUS_PRIMITIVES, contract: OWNS_ARE_THE_CONTRACT },
  { id: 'bus', owns: (MODULE_OWNS.bus ?? []).filter(glob => !BUS_PRIMITIVES.includes(glob)), contract: OWNS_ARE_THE_CONTRACT },
]

const CONTRACT_COMMANDS = within(factory('contract'), 'action-inputs-fetch.ts', 'action-inputs.ts', 'bump.ts', 'debt-counters.ts', 'declared.ts', 'factory-bump.ts', 'factory-laws.ts', 'help.ts', 'json-samples.ts', 'overlaps.ts', 'ratchet.ts', 'semantic-diff.ts', 'surface.ts', 'target-closed-symbols.ts', 'target-closed.ts', 'update.ts')

const CONTRACT_GENERATOR_PARTS: readonly DrawnPart[] = [
  { id: 'factory', owns: [tree('contract/factory'), factory('contract/factory.ts'), factory('nodes/laws.ts')], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'module-graph', owns: [tree('contract/module-graph')], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'commands', owns: CONTRACT_COMMANDS, contract: OWNS_ARE_THE_CONTRACT },
]

export const DRAWN_PARTS: Readonly<Record<string, readonly DrawnPart[]>> = {
  'bus': BUS_PARTS,
  'card': CARD_PARTS,
  ...LEAF_A_PARTS,
  ...LEAF_B_PARTS,
  ...BOARD_PLAN_PARTS,
  'rules': RULES_PARTS,
  'ports': PORTS_PARTS,
  'pr': PR_PARTS,
  'intake': INTAKE_PARTS,
  'quality': QUALITY_PARTS,
  'project': PROJECT_PARTS,
  'cli': CLI_PARTS,
  'contract-generator': CONTRACT_GENERATOR_PARTS,
  'ladder': LADDER_PARTS,
  'node-launch': NODE_LAUNCH_PARTS,
  'window': WINDOW_PARTS,
  'session': SESSION_PARTS,
  ...NODE_MODULES_PARTS,
}

export const MODULE_PARTS: ModuleParts = partsOf(DRAWN_PARTS)

export const MODULE_GRAPH: ModuleGraphSpec = { modules: MODULES, composition_roots: COMPOSITION_ROOTS, composition_imports: COMPOSITION_IMPORTS, exclusions: EXCLUSIONS, parts: MODULE_PARTS }

export interface FactoryModule extends ModuleSpec {
  concepts: string[]
}

export interface ModulesSection extends Omit<ModuleGraphSpec, 'modules'> {
  modules: Record<string, FactoryModule>
}

const FOLDER_ENTRY = 'index.ts'

function ownerFile(owner: string): string {
  return owner.endsWith('/') ? `${owner}${FOLDER_ENTRY}` : owner
}

export function graphOfSection({ modules, composition_roots, composition_imports, exclusions, parts }: ModulesSection): ModuleGraphSpec {
  return {
    modules: Object.fromEntries(Object.entries(modules).map(([id, { concepts: _heldInTheSection, ...spec }]) => [id, spec])),
    composition_roots,
    composition_imports,
    exclusions,
    ...(parts === undefined ? {} : { parts }),
  }
}

export function modulesSection(graph: ModuleGraphSpec = MODULE_GRAPH, concepts: readonly Pick<Concept, 'id' | 'owner'>[] = CONCEPTS): ModulesSection {
  return {
    ...graph,
    modules: Object.fromEntries(Object.entries(graph.modules).map(([id, spec]) => [
      id,
      { ...spec, concepts: concepts.filter(concept => heldBy(spec.owns, ownerFile(concept.owner))).map(concept => concept.id).sort() },
    ])),
  }
}

const REPO_ROOT = repositoryRoot(import.meta.dirname, '..', '..', '..')

export function writeModuleOwns(root: string = REPO_ROOT): string[] {
  const declarations = readDeclarations(root)
  const { owns, problems } = moduleOwnsOf(declarations.modules)
  const found = [...declarations.problems, ...problems]
  if (found.length === 0)
    writeFileSync(path.join(root, GENERATED_FILES.moduleOwns.path), renderModuleOwns(owns))
  return found
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const refused = writeModuleOwns(process.argv[2] ?? REPO_ROOT)
  if (refused.length > 0) {
    console.error(refused.join('\n'))
    process.exitCode = 1
  }
}
