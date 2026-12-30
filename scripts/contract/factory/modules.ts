import type { ModuleDeclaration } from '../../core/layout/declarations.js'
import type { Concept } from './concepts.js'
import { realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { repositoryRoot } from '../../core/layout/built-entry.js'
import { declarationFileOf, readDeclarations } from '../../core/layout/declarations.js'
import { FACTORY_ROOT, FACTORY_WORKERS } from '../../core/layout/factory-paths.js'
import { commandLine, GENERATED_FILES } from '../../core/layout/generated-files.js'
import { CONCEPTS } from './concepts.js'
import { MODULE_CONTRACTS, MODULE_OWNS } from './module-owns.js'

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

const INTAKE_COMMAND = 'src/commands/intake'

const INTAKE_PORTS = factory('intake/intake-ports.ts')

const PORTS_ADAPTERS = ['src/client-record.ts', ...within(factory('ports'), 'git.ts', 'gh-account.ts', 'disk.ts', 'prompt-store.ts', 'client/contract.ts', 'client/role-policy.ts', 'client/codex/adapter.ts', 'client/codex/limit.ts', 'client/codex/stream.ts', 'client/described/adapter.ts', 'client/described/reader.ts', 'client/described/schema.ts', 'client/reset-date.ts', 'machine-client-file.ts', 'machine-limit-file.ts', 'host-fault.ts', 'host-thermal.ts', 'host/macos-thermal.ts', 'process/contract.ts')]

export const COMPOSITION_MODULE = factory('supervisor/composition.ts')

const NODE_COMPOSITIONS = supervisor('composition-answer', 'composition-close', 'composition-launch', 'composition-merge', 'composition-review', 'composition-update', 'composition-witness')

export const BUS_PORTS: readonly string[] = [factory('cli/board-page/board-bus.ts'), INTAKE_PORTS, factory('owner/shell-bus.ts')]

const WINDOW_DOOR = factory('window/window-door.ts')

const WINDOW_ROOTS = within(factory('window'), 'card-measure-root.ts', 'compact-start-root.ts', 'exit-root.ts', 'handoff-check-root.ts', 'handoff-write-root.ts', 'loop-root.ts', 'owner-command-root.ts', 'pre-compact-root.ts', 'tab-root.ts', 'turn-watch-root.ts', 'watch-root.ts', 'window-requests-root.ts', 'window-root.ts', 'window-subagents-root.ts')

const NODE_ROOTS = within(factory('nodes'), 'answer/answer-root.ts', 'close/close-root.ts', 'launch/launch-root.ts', 'merge/merge-root.ts', 'restart/restart-root.ts', 'review/review-root.ts', 'update/update-root.ts', 'witness/witness-root.ts')

const COMMAND_ROOTS = within(factory('cli'), 'board-root.ts', 'board-server-root.ts', 'decisions-root.ts', 'import-root.ts', 'measures-root.ts', 'mutations-root.ts', 'shard-root.ts')

const MCP_ROOT = factory('supervisor/mcp-root.ts')

const CLIENT_ROOT = factory('supervisor/client-root.ts')

const SCRATCH_ROOT = factory('scratch/run-root.ts')

const BACKFILL_ROOT = factory('intake/witness-fields-backfill-root.ts')

const TAILS_ROOT = factory('intake/tails-to-records-root.ts')

export const COMPOSITION_ROOTS: readonly string[] = ['src/cli.ts', 'src/command-tree.ts', 'src/program.ts', factory('window/miko.ts'), factory('intake/intake.ts'), factory('supervisor/start-root.ts'), factory('supervisor/run.ts'), factory('supervisor/run-root.ts'), factory('supervisor/review-bg.ts'), factory('supervisor/review-bg-root.ts'), factory('supervisor/supervisor.ts'), factory('supervisor/supervisor-root.ts'), factory('supervisor/reducer-thread.ts'), factory('supervisor/reducer-thread-root.ts'), factory('supervisor/launchd/install-root.ts'), factory('supervisor/environment-root.ts'), factory('supervisor/machine-table.ts'), factory('supervisor/netwatch-root.ts'), factory('supervisor/heartbeat-root.ts'), factory('supervisor/reduce-root.ts'), factory('supervisor/report-root.ts'), factory('supervisor/slot-root.ts'), factory('ports/netwatch.ts'), factory('cli/task-start.ts'), factory('ladder/task-start.ts'), factory('ladder/supervise-entry.ts'), factory('ci/prepush-entry.ts'), factory('cli/card-root.ts'), factory('cli/mutate-root.ts'), factory('cli/task-start-root.ts'), factory('cli/intake-root.ts'), MCP_ROOT, CLIENT_ROOT, factory('cli/decisions-add-root.ts'), factory('cli/decisions-drop-root.ts'), factory('cli/release-evidence-root.ts'), factory('cli/task-close-root.ts'), factory('owner/session.ts'), factory('owner/answer.ts'), factory('owner/inbox-root.ts'), SCRATCH_ROOT, BACKFILL_ROOT, TAILS_ROOT, ...COMMAND_ROOTS, ...NODE_ROOTS, COMPOSITION_MODULE, ...NODE_COMPOSITIONS, WINDOW_DOOR, ...WINDOW_ROOTS]

export const OWNS_ARE_THE_CONTRACT = 'owns'

export interface DrawnModule {
  may_use: readonly string[]
  status: ModuleStatus
}

export type ModuleRecord = Readonly<Record<string, readonly string[]>>

export interface ModuleRecords {
  owns: ModuleRecord
  contracts: ModuleRecord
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

export function decided(id: string, uses: readonly string[]): DrawnModule {
  const below = belowInTheLayers(id)
  const outside = uses.filter(used => !below.includes(used))
  if (outside.length > 0)
    throw new Error(`${id} may use only the modules below it in the layers, not ${outside.join(', ')}`)
  return { may_use: uses, status: 'decided' }
}

const TOOL: DrawnModule = { may_use: [], status: 'tool' }

export function isTool(spec: ModuleSpec | undefined): boolean {
  return spec?.status === 'tool'
}

export const DRAWN: Readonly<Record<string, DrawnModule>> = {
  'bus': decided('bus', ['layout', 'ui', 'ports', 'events']),
  'session': decided('session', ['layout', 'command-registry', 'ports', 'events', 'bus', 'card', 'plan', 'decisions', 'quality', 'intake', 'rules', 'pr']),
  'card': decided('card', ['layout', 'command-registry', 'ports', 'events']),
  'plan': decided('plan', ['layout', 'ports', 'events', 'card']),
  'pr': decided('pr', ['layout', 'ports', 'events', 'card', 'project', 'quality', 'intake', 'rules']),
  'command-registry': decided('command-registry', []),
  'node-answer': decided('node-answer', ['layout', 'ports', 'events', 'card', 'project', 'plan', 'decisions', 'quality', 'intake', 'rules', 'pr', 'session']),
  'node-close': decided('node-close', ['layout', 'command-registry', 'ui', 'ports', 'events', 'card', 'project', 'decisions', 'quality', 'rules', 'pr', 'session', 'ladder']),
  'node-launch': decided('node-launch', ['layout', 'command-registry', 'ui', 'ports', 'events', 'card', 'project', 'plan', 'decisions', 'quality', 'rules', 'pr', 'session']),
  'node-merge': decided('node-merge', ['layout', 'ports', 'events', 'card', 'project', 'decisions', 'quality', 'rules', 'pr', 'session']),
  'node-restart': decided('node-restart', ['layout', 'command-registry', 'ports', 'events', 'card', 'session']),
  'node-review': decided('node-review', ['layout', 'command-registry', 'ports', 'events', 'card', 'project', 'decisions', 'quality', 'rules', 'pr', 'session']),
  'node-update': decided('node-update', ['layout', 'ports', 'events', 'card', 'project', 'rules', 'pr', 'session']),
  'node-witness': decided('node-witness', ['ports', 'events', 'project', 'quality', 'rules', 'session']),
  'events': decided('events', ['ui']),
  'layout': decided('layout', []),
  'decisions': decided('decisions', ['layout', 'command-registry', 'ports', 'events', 'bus', 'card']),
  'rules': decided('rules', ['layout', 'command-registry', 'ports', 'events', 'card', 'decisions', 'quality']),
  'quality': decided('quality', ['layout', 'command-registry', 'ui', 'ports', 'events', 'card', 'model']),
  'intake': decided('intake', ['layout', 'command-registry', 'ui', 'ports', 'events', 'bus', 'card', 'project', 'model', 'plan', 'decisions', 'quality']),
  'cost': decided('cost', ['layout', 'ui', 'project', 'ladder']),
  'ladder': decided('ladder', ['layout', 'command-registry', 'ui', 'ports', 'events', 'bus', 'card', 'project', 'quality', 'rules', 'pr', 'session']),
  'ports': decided('ports', ['layout', 'command-registry']),
  'window': decided('window', ['layout', 'command-registry', 'ui', 'ports', 'events', 'card', 'project', 'plan', 'decisions', 'quality', 'intake', 'rules', 'pr', 'session', 'ladder', 'node-answer', 'node-launch', 'node-restart', 'node-review', 'cli', 'release']),
  'board': decided('board', ['layout', 'command-registry', 'ui', 'ports', 'events', 'bus', 'card', 'project', 'plan', 'decisions', 'quality', 'rules', 'pr', 'session', 'ladder', 'node-launch', 'node-review', 'node-update', 'window']),
  'release': decided('release', ['layout', 'command-registry', 'ports', 'events', 'card', 'project', 'intake', 'rules', 'session', 'node-close']),
  'contract-generator': TOOL,
  'project': decided('project', ['layout', 'ports']),
  'cli': decided('cli', ['layout', 'command-registry', 'ui', 'ports', 'events', 'card', 'project', 'model', 'plan', 'decisions', 'quality', 'session']),
  'model': decided('model', ['layout', 'command-registry', 'project']),
  'atlas': decided('atlas', ['command-registry', 'ui', 'ports', 'project', 'model']),
  'ui': decided('ui', ['command-registry']),
}

export interface UsedModule {
  from: string
  to: string
}

export function unusedPermissions(drawn: Readonly<Record<string, DrawnModule>>, used: readonly UsedModule[]): string[] {
  return Object.entries(drawn).flatMap(([id, { may_use }]) => may_use
    .filter(permitted => !used.some(({ from, to }) => from === id && to === permitted))
    .map(permitted => `${id} -> ${permitted}`))
}

const NO_CONTRACT: readonly string[] = []

export function drawnWithOwns({ owns, contracts }: ModuleRecords, drawn: Readonly<Record<string, DrawnModule>> = DRAWN): Record<string, ModuleSpec> {
  return Object.fromEntries(Object.entries(drawn).map(([id, { may_use, status }]) => {
    const held = owns[id] ?? []
    const contract = status === TOOL.status ? NO_CONTRACT : contracts[id] ?? held
    return [id, { owns: held, contract, may_use, status }]
  }))
}

export function isFolderGlob(glob: string): boolean {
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
  return !carved.some(glob => matchesGlob(glob, file)) && globs.some(glob => !glob.startsWith(CARVED_OUT) && matchesGlob(glob, file))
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
  tooling: [tree('scratch'), `${CARVED_OUT}${SCRATCH_ROOT}`],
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
  contracts: Record<string, string[]>
  problems: string[]
}

export function moduleOwnsOf(declarations: readonly ModuleDeclaration[]): DerivedOwns {
  const owns: Record<string, string[]> = {}
  const contracts: Record<string, string[]> = {}
  const problems: string[] = []
  for (const declared of [...declarations].sort((left, right) => left.module.localeCompare(right.module))) {
    const at = declarationFileOf(declared.module)
    const contract = declared.contract ?? []
    for (const entry of declared.exclude.filter(inSourceTree))
      problems.push(`${at}: exclude entry "${entry}" lies in a source tree, and the module graph carves out only files another module names`)
    for (const entry of [...[...declared.paths, ...declared.shared].filter(inSourceTree), ...contract].filter(entry => entry.includes(DECLARED_PATTERN)))
      problems.push(`${at}: "${entry}" is a pattern, and the module graph holds only files and whole folders`)
    const held = [...declared.paths, ...declared.shared]
      .filter(entry => inSourceTree(entry) && !entry.includes(DECLARED_PATTERN) && !COMPOSITION_ROOTS.includes(entry))
      .map(graphGlobOf)
      .filter(glob => !heldByAnExclusion(glob))
    if (held.length > 0)
      owns[declared.module] = held
    if (declared.contract !== undefined)
      contracts[declared.module] = contract.filter(entry => !entry.includes(DECLARED_PATTERN)).map(graphGlobOf)
  }
  return { owns, contracts, problems }
}

const GRAPH_SOURCE = 'the hand-drawn part of the module graph'

function staleRecords(differs: (id: string) => string, derived: ModuleRecord, generated: ModuleRecord): string[] {
  const rebuild = commandLine(GENERATED_FILES.moduleOwns.rebuild)
  return [...new Set([...Object.keys(derived), ...Object.keys(generated)])].sort().filter(id => JSON.stringify(derived[id]) !== JSON.stringify(generated[id])).map(id => `${GENERATED_FILES.moduleOwns.path}: ${differs(id)} from ${declarationFileOf(id)}; run ${rebuild}`)
}

export function moduleOwnershipProblems(generated: ModuleRecords, declarations: readonly ModuleDeclaration[], drawn: Readonly<Record<string, DrawnModule>> = DRAWN): string[] {
  const { owns, contracts, problems } = moduleOwnsOf(declarations)
  const stale = [...staleRecords(id => `the owns of ${id} differ`, owns, generated.owns), ...staleRecords(id => `the contract of ${id} differs`, contracts, generated.contracts)]
  const undrawn = Object.keys(owns).filter(id => !(id in drawn)).map(id => `${declarationFileOf(id)} gives ${id} source files, and ${GRAPH_SOURCE} draws no ${id}`)
  const undeclared = Object.keys(drawn).filter(id => !(id in owns)).map(id => `${GRAPH_SOURCE} draws ${id}, and no declaration gives it a source file`)
  return [...problems, ...stale, ...undrawn, ...undeclared]
}

const QUOTE = '\''

function renderRecord(name: string, record: ModuleRecord): string {
  const quoted = (text: string): string => `${QUOTE}${text}${QUOTE}`
  const underFactory = `${FACTORY_ROOT}/`
  const entry = (glob: string): string => glob.startsWith(underFactory) ? `\`\${FACTORY_ROOT}/${glob.slice(underFactory.length)}\`` : quoted(glob)
  const rows = Object.keys(record).sort().map(id => [`  ${quoted(id)}: [`, ...record[id]!.map(glob => `    ${entry(glob)},`), '  ],\n'].join('\n'))
  return `export const ${name}: Readonly<Record<string, readonly string[]>> = {\n${rows.join('')}}\n`
}

export function renderModuleOwns({ owns, contracts }: ModuleRecords): string {
  return `import { FACTORY_ROOT } from '../../core/layout/factory-paths.js'\n\n${renderRecord('MODULE_OWNS', owns)}\n${renderRecord('MODULE_CONTRACTS', contracts)}`
}

const WORKER_ENTRIES = Object.values(FACTORY_WORKERS)

const SESSION_ENTRIES = [...supervisor('heartbeat-root', 'slot-root', 'report-root'), BACKFILL_ROOT, TAILS_ROOT, MCP_ROOT, ...WINDOW_ROOTS]
const PROCESS_ROOTS = [...supervisor('start-root', 'run', 'run-root', 'supervisor', 'review-bg', 'review-bg-root', 'netwatch-root', 'reducer-thread', 'reduce-root'), ...WORKER_ENTRIES, factory('nodes/review/review-planner-worker.ts'), factory('nodes/launch/tree-pr-cli.ts'), factory('ladder/supervise-entry.ts'), CLIENT_ROOT, factory('contract/update.ts'), WINDOW_DOOR, factory('owner/inbox-root.ts'), ...SESSION_ENTRIES]

export const COMPOSITION_IMPORTS: Readonly<Record<string, readonly string[]>> = { [COMPOSITION_MODULE]: PROCESS_ROOTS, [WINDOW_DOOR]: [factory('cli/board-server-root.ts'), factory('cli/decisions-add-root.ts'), factory('cli/decisions-drop-root.ts'), factory('owner/answer.ts')] }

export const THE_REST = 'rest'

export interface DrawnPart {
  id: string
  owns: readonly string[] | typeof THE_REST
  contract: readonly string[] | typeof OWNS_ARE_THE_CONTRACT
}

const carving = (...files: string[]): string[] => files.map(file => `${CARVED_OUT}${file}`)

function restOf(held: readonly string[], named: readonly string[]): string[] {
  const kept = held.filter(glob => !named.includes(glob))
  const inside = named.filter(glob => !glob.startsWith(CARVED_OUT) && !kept.includes(`${CARVED_OUT}${glob}`) && kept.some(folder => isFolderGlob(folder) && insideFolder(folder, glob)))
  return [...kept, ...carving(...inside)]
}

export function partsOver(modules: Readonly<Record<string, ModuleSpec>>, drawn: Readonly<Record<string, readonly DrawnPart[]>>): ModuleParts {
  return Object.fromEntries(Object.entries(drawn).map(([id, parts]) => {
    const named = parts.flatMap(({ owns }) => owns === THE_REST ? [] : owns)
    return [id, parts.map(({ id: part, owns, contract }) => {
      const held = owns === THE_REST ? restOf(modules[id]?.owns ?? [], named) : owns
      return { id: part, owns: held, contract: contract === OWNS_ARE_THE_CONTRACT ? held : contract }
    })]
  }))
}

const LADDER_FOLDER = factory('ladder')
const LADDER_RECORDS = within(LADDER_FOLDER, 'role-sample.ts', 'expect-sample.ts', 'expect.ts', 'watch-ledger.ts', 'ledger.ts', 'sketch.ts')
const LADDER_JOURNAL = factory('ladder/journal.ts')
const REVIEW_CARRY = factory('nodes/update/review-carry.ts')

const LADDER_PARTS: readonly DrawnPart[] = [
  { id: 'readings', owns: [...within('src/commands/cost', 'bus.ts', 'cheap.ts', 'claude-code.ts', 'eddies.ts', 'expect.ts', 'ledger.ts', 'sample.ts', 'source.ts', 'step-cache.ts', 'steps.ts', 'turns.ts', 'usage.ts'), 'src/commands/run-record.ts'], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'records', owns: LADDER_RECORDS, contract: OWNS_ARE_THE_CONTRACT },
  { id: 'journal', owns: [LADDER_JOURNAL], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'review-carry', owns: [REVIEW_CARRY], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'ladder', owns: [tree('ladder'), tree('done'), ...carving(...LADDER_RECORDS, LADDER_JOURNAL)], contract: OWNS_ARE_THE_CONTRACT },
]

const LAUNCH_FOLDER = factory('nodes/launch')
const LAUNCH_ENTRIES = within(LAUNCH_FOLDER, 'tree-pr-cli.ts')
const LADDER_STARTER = factory('ladder/ladder-starter.ts')

const NODE_LAUNCH_PARTS: readonly DrawnPart[] = [
  { id: 'node', owns: [tree('nodes/launch'), ...carving(...LAUNCH_ENTRIES)], contract: within(LAUNCH_FOLDER, 'launch-executor.ts', 'launch-starter.ts', 'launch-withdraw.ts', 'launch-worker.ts', 'prompt.ts', 'report-collect.ts', 'session-journal.ts', 'tree-pr-process.ts') },
  { id: 'ladder-starter', owns: [LADDER_STARTER], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'root', owns: LAUNCH_ENTRIES, contract: OWNS_ARE_THE_CONTRACT },
]

const BOARD_GOAL = 'src/commands/board/goal.ts'

const WINDOW_PARTS: readonly DrawnPart[] = [
  { id: 'goal', owns: [BOARD_GOAL], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'window', owns: THE_REST, contract: OWNS_ARE_THE_CONTRACT },
]

const HANDOFF_CHECK = factory('window/handoff-check.ts')
const CONTINUATION = factory('nodes/launch/continuation.ts')

const SESSION_PARTS: readonly DrawnPart[] = [
  { id: 'session', owns: THE_REST, contract: OWNS_ARE_THE_CONTRACT },
  { id: 'handoff-check', owns: [HANDOFF_CHECK], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'continuation', owns: [CONTINUATION], contract: OWNS_ARE_THE_CONTRACT },
]

function workerAbove(...workers: readonly string[]): readonly DrawnPart[] {
  return [
    { id: 'node', owns: THE_REST, contract: OWNS_ARE_THE_CONTRACT },
    { id: 'worker', owns: within(factory('nodes'), ...workers), contract: OWNS_ARE_THE_CONTRACT },
  ]
}

export const NODE_MODULES_PARTS: Readonly<Record<string, readonly DrawnPart[]>> = {
  'node-answer': workerAbove('answer/answer-worker.ts'),
  'node-close': workerAbove('close/close-worker.ts'),
  'node-merge': workerAbove('merge/merge-worker.ts'),
  'node-restart': workerAbove('restart/restart-worker.ts'),
  'node-review': workerAbove('review/review-worker.ts', 'review/review-planner-worker.ts'),
  'node-update': workerAbove('update/update-worker.ts'),
  'node-witness': workerAbove('witness/witness-worker.ts'),
}

const productTree = (entry: string): string => `src/${entry}${ANY_DEPTH}`

function productBelowScripts(folder: string): readonly DrawnPart[] {
  return [
    { id: 'product', owns: [productTree(folder)], contract: OWNS_ARE_THE_CONTRACT },
    { id: 'scripts', owns: [tree(folder)], contract: OWNS_ARE_THE_CONTRACT },
  ]
}

const LAYOUT_PARTS: readonly DrawnPart[] = [
  { id: 'paths', owns: THE_REST, contract: OWNS_ARE_THE_CONTRACT },
  { id: 'declarations', owns: core('layout/declarations.ts', 'layout/declared-events.ts'), contract: OWNS_ARE_THE_CONTRACT },
]

const EVENTS_PARTS: readonly DrawnPart[] = [
  { id: 'stored-event', owns: core('events/stored-event.ts'), contract: OWNS_ARE_THE_CONTRACT },
  { id: 'catalog', owns: THE_REST, contract: OWNS_ARE_THE_CONTRACT },
  { id: 'entry-line', owns: core('events/entry-line.ts'), contract: OWNS_ARE_THE_CONTRACT },
  { id: 'node-rows', owns: [factory('nodes/node-rows.ts')], contract: OWNS_ARE_THE_CONTRACT },
]

const COMMAND_REGISTRY_PARTS: readonly DrawnPart[] = [
  { id: 'consumer', owns: THE_REST, contract: OWNS_ARE_THE_CONTRACT },
  { id: 'owner', owns: core('command-registry/owner-commands.ts'), contract: OWNS_ARE_THE_CONTRACT },
]

const LEAF_A_PARTS: Readonly<Record<string, readonly DrawnPart[]>> = {
  atlas: productBelowScripts('atlas'),
  layout: LAYOUT_PARTS,
  model: productBelowScripts('model'),
  events: EVENTS_PARTS,
}

const DECISIONS_PARTS: readonly DrawnPart[] = [
  { id: 'channel', owns: within(factory('owner'), 'channel.ts', 'say.ts', 'shell-bus.ts'), contract: OWNS_ARE_THE_CONTRACT },
  { id: 'inbox', owns: [...core('decisions/inbox.ts'), factory('owner/inbox.ts')], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'decisions', owns: THE_REST, contract: OWNS_ARE_THE_CONTRACT },
  { id: 'answer', owns: [factory('owner/answer-process.ts')], contract: OWNS_ARE_THE_CONTRACT },
]

const RELEASE_PARTS: readonly DrawnPart[] = [
  { id: 'notes', owns: [tree('release-notes')], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'docs', owns: [tree('docs')], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'publish', owns: [tree('release')], contract: OWNS_ARE_THE_CONTRACT },
]

const UI_PARTS: readonly DrawnPart[] = [
  { id: 'style', owns: within('src/ui', 'theme.ts', 'signal.ts'), contract: OWNS_ARE_THE_CONTRACT },
  { id: 'words', owns: THE_REST, contract: within('src/ui', 'header-lore.ts', 'limit-lore.ts', 'lore/index.ts') },
  { id: 'console', owns: within('src/ui', 'console.ts'), contract: OWNS_ARE_THE_CONTRACT },
]

const COST_PARTS: readonly DrawnPart[] = [
  { id: 'readings', owns: within('src/commands/cost', 'daemon.ts', 'runtime.ts'), contract: OWNS_ARE_THE_CONTRACT },
  { id: 'command', owns: THE_REST, contract: OWNS_ARE_THE_CONTRACT },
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
  { id: 'page', owns: [factory('cli/board-page.ts'), tree('cli/board-page'), factory('cli/board-warnings.ts')], contract: OWNS_ARE_THE_CONTRACT },
]

const PLAN_PARTS: readonly DrawnPart[] = [
  { id: 'order', owns: [tree('core/order')], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'plan', owns: THE_REST, contract: OWNS_ARE_THE_CONTRACT },
]

const BOARD_PLAN_PARTS: Readonly<Record<string, readonly DrawnPart[]>> = {
  board: BOARD_PARTS,
  plan: PLAN_PARTS,
}

const RULES_PARTS: readonly DrawnPart[] = [
  { id: 'morse', owns: [tree('policy/morse'), tree('morse')], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'shards', owns: within(factory('policy'), 'shard.ts', 'shards.ts'), contract: OWNS_ARE_THE_CONTRACT },
  { id: 'policy', owns: THE_REST, contract: OWNS_ARE_THE_CONTRACT },
]

const PORTS_PARTS: readonly DrawnPart[] = [
  { id: 'adapters', owns: PORTS_ADAPTERS, contract: OWNS_ARE_THE_CONTRACT },
  { id: 'ports', owns: THE_REST, contract: OWNS_ARE_THE_CONTRACT },
]

const PR_PARTS: readonly DrawnPart[] = [
  { id: 'readings', owns: THE_REST, contract: OWNS_ARE_THE_CONTRACT },
  { id: 'actions', owns: [...within(factory('nodes/review'), 'pr-close.ts', 'pr-reopen.ts', 'pr-rerun.ts', 'ci-rerun-runs.ts', 'record-verdict.ts', 'dry-run-record.ts'), ...within(LAUNCH_FOLDER, 'tree-pr.ts', 'tree-pr-format.ts', 'tree-pr-widening.ts')], contract: OWNS_ARE_THE_CONTRACT },
]

const QUALITY_PRODUCT = [...within('src/commands/mutate', 'apply.ts', 'journal.ts', 'judge.ts', 'lines.ts', 'record.ts'), 'src/card/test-runner.ts', 'src/card/covering-tests.ts']

const QUALITY_PARTS: readonly DrawnPart[] = [
  { id: 'product', owns: QUALITY_PRODUCT, contract: OWNS_ARE_THE_CONTRACT },
  { id: 'checks', owns: THE_REST, contract: OWNS_ARE_THE_CONTRACT },
]

const INTAKE_PARTS: readonly DrawnPart[] = [
  { id: 'command', owns: [`${INTAKE_COMMAND}${ANY_DEPTH}`], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'bus', owns: [tree('intake')], contract: OWNS_ARE_THE_CONTRACT },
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
  { id: 'commands', owns: THE_REST, contract: OWNS_ARE_THE_CONTRACT },
]

const CARD_SCOPE = within(factory('policy'), 'touch-scope.ts', 'derived-files.ts', 'placement-growth.ts')
const CARD_GRAMMAR = within('src/card', 'grammar.ts', 'parking.ts', 'task-file.ts', 'risk.ts', 'complexity.ts', 'closed.ts', 'text-sha.ts', 'witness-fields.ts')

const CARD_PARTS: readonly DrawnPart[] = [
  { id: 'scope', owns: CARD_SCOPE, contract: OWNS_ARE_THE_CONTRACT },
  { id: 'grammar', owns: CARD_GRAMMAR, contract: OWNS_ARE_THE_CONTRACT },
  { id: 'records', owns: THE_REST, contract: OWNS_ARE_THE_CONTRACT },
]

const BUS_PRIMITIVES = core('sqlite.ts', 'bus-version.ts', 'tasks-query.ts', 'task-must-wait.ts', 'executor-holds.ts', 'identifiers.ts', 'stored.ts', 'projection-types.ts', 'entry.ts')

const BUS_PARTS: readonly DrawnPart[] = [
  { id: 'primitives', owns: BUS_PRIMITIVES, contract: OWNS_ARE_THE_CONTRACT },
  { id: 'bus', owns: THE_REST, contract: OWNS_ARE_THE_CONTRACT },
]

const CONTRACT_GENERATOR_PARTS: readonly DrawnPart[] = [
  { id: 'factory', owns: [tree('contract/factory'), factory('contract/factory.ts'), factory('nodes/laws.ts')], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'module-graph', owns: [tree('contract/module-graph')], contract: OWNS_ARE_THE_CONTRACT },
  { id: 'commands', owns: THE_REST, contract: OWNS_ARE_THE_CONTRACT },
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

export function moduleGraphOf(records: ModuleRecords): ModuleGraphSpec & { parts: ModuleParts } {
  const modules = carvedOut(drawnWithOwns(records))
  return { modules, composition_roots: COMPOSITION_ROOTS, composition_imports: COMPOSITION_IMPORTS, exclusions: EXCLUSIONS, parts: partsOver(modules, DRAWN_PARTS) }
}

export const MODULE_GRAPH = moduleGraphOf({ owns: MODULE_OWNS, contracts: MODULE_CONTRACTS })

export const MODULES: Readonly<Record<string, ModuleSpec>> = MODULE_GRAPH.modules

export const MODULE_PARTS: ModuleParts = MODULE_GRAPH.parts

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
  const { owns, contracts, problems } = moduleOwnsOf(declarations.modules)
  const found = [...declarations.problems, ...problems]
  if (found.length === 0)
    writeFileSync(path.join(root, GENERATED_FILES.moduleOwns.path), renderModuleOwns({ owns, contracts }))
  return found
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const refused = writeModuleOwns(process.argv[2] ?? REPO_ROOT)
  if (refused.length > 0) {
    console.error(refused.join('\n'))
    process.exitCode = 1
  }
}
