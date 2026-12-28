import type { Detector } from './detectors.js'
import type { ScanMemory } from './scan-memory.js'
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { FACTORY_NAMED } from '../../core/layout/factory-paths.js'
import { GENERATED_FILES, GENERATED_PATHS } from '../../core/layout/generated-files.js'
import {
  adjacentLiterals,
  called,
  calledOnARead,
  copiedProperty,
  declaredFunction,
  declaredIn,
  entriesOfTable,
  literal,
  outside,
  pidProbe,
  programCall,
  propertyRead,
  readOfAFileNamed,
  referenced,
  referencedRegex,
  regexLiteral,
} from './detectors.js'

export const AXES = ['autonomy', 'cost', 'self-learning', 'interface', 'architecture'] as const

export type Axis = typeof AXES[number]

interface BuiltOwner {
  ownerExists: true
  ownerExport: string
}

interface ProposedOwner {
  ownerExists: false
  ownerExport: null
}

export type Concept = {
  id: string
  title: string
  owner: string
  axis: Axis
  word: string
  detectors: readonly Detector[]
} & (BuiltOwner | ProposedOwner)

function exportModifiers(statement: ts.Statement): { exported: boolean, isDefault: boolean } {
  const modifiers = ts.canHaveModifiers(statement) ? ts.getModifiers(statement) ?? [] : []
  return {
    exported: modifiers.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword),
    isDefault: modifiers.some(modifier => modifier.kind === ts.SyntaxKind.DefaultKeyword),
  }
}

function namesExportedBy(statement: ts.Statement): string[] {
  if (ts.isExportAssignment(statement))
    return ['default']
  if (ts.isExportDeclaration(statement)) {
    const clause = statement.exportClause
    if (clause === undefined)
      return []
    return ts.isNamedExports(clause) ? clause.elements.map(element => element.name.text) : [clause.name.text]
  }
  const { exported, isDefault } = exportModifiers(statement)
  if (!exported)
    return []
  if (ts.isVariableStatement(statement))
    return statement.declarationList.declarations.flatMap(declaration => ts.isIdentifier(declaration.name) ? [declaration.name.text] : [])
  if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement) || ts.isEnumDeclaration(statement))
    return [isDefault || statement.name === undefined ? 'default' : statement.name.text]
  return []
}

export function exportedNames(file: string): ReadonlySet<string> {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, false)
  return new Set(source.statements.flatMap(namesExportedBy))
}

export type ExportedLiteral = number | string | readonly ExportedLiteral[]

function withoutAssertions(expression: ts.Expression): ts.Expression {
  if (ts.isAsExpression(expression) || ts.isSatisfiesExpression(expression) || ts.isParenthesizedExpression(expression))
    return withoutAssertions(expression.expression)
  return expression
}

function literalValueOf(expression: ts.Expression, where: string): ExportedLiteral {
  const bare = withoutAssertions(expression)
  if (ts.isNumericLiteral(bare))
    return Number(bare.text)
  if (ts.isStringLiteral(bare) || ts.isNoSubstitutionTemplateLiteral(bare))
    return bare.text
  if (ts.isArrayLiteralExpression(bare))
    return bare.elements.map(element => literalValueOf(element, where))
  throw new Error(`${where} is not a number, string or array literal`)
}

export function exportedLiteral(file: string, name: string): ExportedLiteral {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, false)
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement) || !exportModifiers(statement).exported)
      continue
    const declaration = statement.declarationList.declarations.find(candidate => ts.isIdentifier(candidate.name) && candidate.name.text === name)
    if (declaration?.initializer !== undefined)
      return literalValueOf(declaration.initializer, `${name} in ${file}`)
  }
  throw new Error(`${file} exports no constant ${name}`)
}

export function exportedNumber(file: string, name: string): number {
  const value = exportedLiteral(file, name)
  if (typeof value !== 'number')
    throw new Error(`${name} in ${file} is not a number`)
  return value
}

export function exportedString(file: string, name: string): string {
  const value = exportedLiteral(file, name)
  if (typeof value !== 'string')
    throw new Error(`${name} in ${file} is not a string`)
  return value
}

export function exportedStrings(file: string, name: string): readonly string[] {
  const value = exportedLiteral(file, name)
  if (!Array.isArray(value) || !value.every(entry => typeof entry === 'string'))
    throw new Error(`${name} in ${file} is not an array of strings`)
  return value as readonly string[]
}

function isFile(file: string): boolean {
  return existsSync(file) && statSync(file).isFile()
}

const FOLDER_ENTRY = 'index.ts'

function ownerModuleOf(owner: string): string {
  return owner.endsWith('/') ? `${owner}${FOLDER_ENTRY}` : owner
}

export function ownerExportFault(concept: Concept, root: string): string | null {
  if (!concept.ownerExists)
    return existsSync(path.join(root, concept.owner)) ? `${concept.id}: ${concept.owner} exists, so name the export it owns the concept by and set ownerExists true` : null
  const ownerModule = ownerModuleOf(concept.owner)
  const ownerPath = path.join(root, ownerModule)
  if (!isFile(ownerPath))
    return `${concept.id}: ownerExists is true but ${ownerModule} is not a file`
  return exportedNames(ownerPath).has(concept.ownerExport) ? null : `${concept.id}: ${ownerModule} does not export ${concept.ownerExport}`
}

export function assertOwnersExport(concepts: readonly Concept[], root: string): void {
  const faults = concepts.flatMap(concept => ownerExportFault(concept, root) ?? [])
  if (faults.length > 0)
    throw new Error(`a concept's owner exports the name it declares: ${faults.join('; ')}`)
}

export type WordConflicts = Readonly<Record<string, readonly string[]>>

export function wordConflicts(concepts: readonly Pick<Concept, 'id' | 'word'>[]): WordConflicts {
  const holders = new Map<string, string[]>()
  for (const { id, word } of concepts)
    holders.set(word, [...holders.get(word) ?? [], id])
  return Object.fromEntries([...holders].filter(([, ids]) => ids.length > 1).sort(([a], [b]) => a.localeCompare(b)))
}

export function assertNoWordConflict(concepts: readonly Pick<Concept, 'id' | 'word'>[]): void {
  const conflicts = Object.entries(wordConflicts(concepts))
  if (conflicts.length > 0)
    throw new Error(`one word per concept: ${conflicts.map(([word, ids]) => `${word} is held by ${ids.join(', ')}`).join('; ')}`)
}

const PROCESS_TABLE_OWNER = 'scripts/ports/process-table.ts'
const SESSION_LIVENESS = 'scripts/ports/session-liveness.ts'
const PID_ALIVE = 'scripts/quality/pid-alive.ts'
const PROCESS_TABLE_PROGRAMS = 'ps lsof top'.split(' ')
const ANSWER_EXECUTOR = 'scripts/nodes/answer/answer-executor.ts'
const ANSWERER = 'scripts/nodes/answer/answerer.ts'
const WINDOW_REQUESTS = 'scripts/window/window-requests.ts'
const LEADING_PARENTS = /^(?:\.\.\/)+/
const GENERATED_PATH_SET = new Set(GENERATED_PATHS)
const HANDOFF_STATUS_LINE = /\^STATUS:/
const PNPM_COMMAND = /\bpnpm (?!(?:at|in|is|monorepo|on)\b)(?:--[\w-]+ )*(?:run |exec )?[a-z][\w:-]*/
const COMMANDS_A_GENERATED_REPOSITORY_RUNS = new Set(['scripts/composition/check.ts', 'scripts/harness-command/render.ts', 'src/model/write.ts', 'src/presets/index.ts'])
export const GIT_BEYOND_THE_PORT_BY_REASON = {
  'src-imports-no-scripts': ['src/detect/git.ts'],
  'a-template-carrier-runs-without-the-factory': ['scripts/construct/check-acceptance.mjs'],
} as const
export const GIT_BEYOND_THE_PORT: ReadonlySet<string> = new Set(Object.values(GIT_BEYOND_THE_PORT_BY_REASON).flat())
const SURFACE_FILE = path.resolve(import.meta.dirname, '../../..', GENERATED_FILES.surface.path)
const GH_RUN_VERBS = new Set(['view', 'list', 'cancel', 'download', 'watch', 'rerun'])

const BUS_READ_PORT = 'scripts/core/bus-read/'
const BUS_TABLES = exportedStrings(path.resolve(import.meta.dirname, '../../..', ownerModuleOf(BUS_READ_PORT)), 'BUS_TABLES')
const READ_OF_A_BUS_TABLE = new RegExp(`\\b(?:FROM|JOIN)\\s+"?(?:${BUS_TABLES.join('|')})\\b`)
const SQL_WRITE = /\b(?:INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER)\b/

export function readsABusTable(text: string): boolean {
  return READ_OF_A_BUS_TABLE.test(text) && !SQL_WRITE.test(text)
}

const REPOSITORY_ROOT = path.resolve(import.meta.dirname, '../../..')
const TABLE_OWNERS_FILE = 'scripts/quality/table-owners.json'
const MODULE_FILES_FILE = 'contract/module-files.json'
const TABLE_READ = /\b(?:FROM|JOIN)\s+"?([a-z_]\w*|\$\{\d+\})/gi
const SPAN = /^\$\{(\d+)\}$/
const RELATIVE_SPECIFIER = /^\.\.?\//
const FROM_LIST = /\bFROM\s+/gi
const INNERMOST_GROUP = /\([^()]*\)/g
const END_OF_THE_FROM_CLAUSE = /\b(?:WHERE|GROUP|ORDER|LIMIT|UNION|EXCEPT|INTERSECT|HAVING|WINDOW|RETURNING)\b|[;)]/i
const LIST_ITEM = /^\s*"?([a-z_]\w*|\$\{\d+\})"?\s*(\()?/i

const TABLE_OWNERS: ReadonlyMap<string, string> = new Map(Object.entries(JSON.parse(readFileSync(path.join(REPOSITORY_ROOT, TABLE_OWNERS_FILE), 'utf8')) as Record<string, string>))
const MODULE_OF_FILE: ReadonlyMap<string, string> = new Map(Object.entries(JSON.parse(readFileSync(path.join(REPOSITORY_ROOT, MODULE_FILES_FILE), 'utf8')) as Record<string, string[]>)
  .flatMap(([module, files]) => files.map(each => [each, module] as const)))

function stringInitializer(initializer: ts.Expression | undefined): string | undefined {
  return initializer !== undefined && ts.isStringLiteralLike(initializer) ? initializer.text : undefined
}

function importedString(source: ts.SourceFile, name: string): string | undefined {
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || !RELATIVE_SPECIFIER.test(statement.moduleSpecifier.text))
      continue
    const bindings = statement.importClause?.namedBindings
    const named = bindings !== undefined && ts.isNamedImports(bindings) ? bindings.elements.find(element => element.name.text === name) : undefined
    if (named === undefined)
      continue
    const target = path.resolve(path.dirname(source.fileName), statement.moduleSpecifier.text.replace(/\.js$/, '.ts'))
    try {
      return exportedString(target, (named.propertyName ?? named.name).text)
    }
    catch {
      return undefined
    }
  }
  return undefined
}

function stringOf(expression: ts.Expression, source: ts.SourceFile): string | undefined {
  if (ts.isStringLiteralLike(expression))
    return expression.text
  if (!ts.isIdentifier(expression))
    return undefined
  const local = source.statements
    .filter(ts.isVariableStatement)
    .flatMap(statement => [...statement.declarationList.declarations])
    .find(declaration => ts.isIdentifier(declaration.name) && declaration.name.text === expression.text)
  return local === undefined ? importedString(source, expression.text) : stringInitializer(local.initializer)
}

function withGroupsEmptied(text: string): string {
  const emptied = text.replace(INNERMOST_GROUP, '<>')
  return emptied === text ? text : withGroupsEmptied(emptied)
}

function tableOfAListItem(item: string): (string | undefined)[] {
  const read = LIST_ITEM.exec(item.replaceAll('<>', '()'))
  if (read === null)
    return [undefined]
  return read[2] === undefined ? [read[1]!] : []
}

function tablesAfterTheFirstOfAList(sql: string): (string | undefined)[] {
  return [...sql.matchAll(FROM_LIST)].flatMap(({ index, 0: from }) => {
    const rest = withGroupsEmptied(sql.slice(index + from.length))
    const end = END_OF_THE_FROM_CLAUSE.exec(rest)
    const itemsAfterTheFirst = rest.slice(0, end === null ? undefined : end.index).split(',').slice(1)
    return itemsAfterTheFirst.flatMap(tableOfAListItem)
  })
}

function sqlWithSpansMarked(node: ts.Node): { text: string, spans: readonly ts.Expression[] } | null {
  if (ts.isStringLiteralLike(node))
    return { text: node.text, spans: [] }
  if (!ts.isTemplateExpression(node))
    return null
  return {
    text: [node.head.text, ...node.templateSpans.map((span, at) => `\${${at}}${span.literal.text}`)].join(''),
    spans: node.templateSpans.map(span => span.expression),
  }
}

export function readsOnlyTablesItsModuleOwns(node: ts.Node, file: string): boolean {
  const module = MODULE_OF_FILE.get(file)
  const sql = module === undefined ? null : sqlWithSpansMarked(node)
  if (sql === null)
    return false
  const source = node.getSourceFile()
  const named = [...[...sql.text.matchAll(TABLE_READ)].map(([, table]) => table!), ...tablesAfterTheFirstOfAList(sql.text)]
  const tables = named.map((table) => {
    const span = table === undefined ? null : SPAN.exec(table)
    return span === null ? table : stringOf(sql.spans[Number(span[1])]!, source)
  })
  return tables.length > 0 && tables.every(table => table !== undefined && (!BUS_TABLES.includes(table) || TABLE_OWNERS.get(table) === module))
}

function exceptOwnersOwnTables(detector: Detector): Detector {
  return (node, file, memory) => readsOnlyTablesItsModuleOwns(node, file) ? null : detector(node, file, memory)
}

const RUNNING_FUNCTION = /^(?:exec|spawn|run|shell)/
const RUNNING_METHOD = /^(?:exec|spawn|shell)/

function runsACommand(call: ts.CallExpression): boolean {
  const callee = call.expression
  if (ts.isIdentifier(callee))
    return RUNNING_FUNCTION.test(callee.text)
  return ts.isPropertyAccessExpression(callee) && RUNNING_METHOD.test(callee.name.text)
}

function isWrapping(node: ts.Node | undefined): boolean {
  return node !== undefined && (ts.isArrayLiteralExpression(node) || ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node))
}

function inRunPosition(node: ts.Node): boolean {
  let child = node
  while (isWrapping(child.parent))
    child = child.parent
  const parent = child.parent
  if (ts.isYieldExpression(parent))
    return true
  return ts.isCallExpression(parent) && parent.arguments.includes(child as ts.Expression) && runsACommand(parent)
}

function readNamesRun(source: ts.SourceFile): ReadonlySet<string> {
  const names = new Set<string>()
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && inRunPosition(node))
      names.add(node.text)
    ts.forEachChild(node, visit)
  }
  visit(source)
  return names
}

function boundName(node: ts.Node): string | null {
  let value = node
  while (ts.isAsExpression(value.parent) || ts.isSatisfiesExpression(value.parent) || ts.isParenthesizedExpression(value.parent))
    value = value.parent
  const declaration = value.parent
  return ts.isVariableDeclaration(declaration) && declaration.initializer === value && ts.isIdentifier(declaration.name) ? declaration.name.text : null
}

function runByTheCode(node: ts.Node, memory: ScanMemory): boolean {
  if (inRunPosition(node))
    return true
  const name = boundName(node)
  return name !== null && memory.namesRunIn(node.getSourceFile(), readNamesRun).has(name)
}

function toldToTheOwner(detector: Detector): Detector {
  return (node, file, memory) => {
    const form = detector(node, file, memory)
    return form === null || runByTheCode(node, memory) ? null : form
  }
}

function readConstructCommand(): RegExp {
  const { commands } = JSON.parse(readFileSync(SURFACE_FILE, 'utf8')) as { commands: Record<string, unknown> }
  const names = [...new Set(Object.keys(commands).map(command => command.split(' ')[0]!))].sort()
  return new RegExp(`\\bconstruct (?:${names.join('|')})\\b`)
}

function namesAConstructCommand(text: string, memory: ScanMemory): boolean {
  return memory.constructCommand(readConstructCommand).test(text)
}

export const CLIENT_LIVENESS_CONCEPT = 'live-session'

export type ClientNamed = (name: string) => boolean

export function clientNameInLsofArguments(isClient: ClientNamed): Detector {
  return adjacentLiterals('-c', isClient, 'the client process name in lsof arguments')
}

export function withClientDetectors(concepts: readonly Concept[], isClient: ClientNamed): readonly Concept[] {
  return concepts.map(concept => concept.id === CLIENT_LIVENESS_CONCEPT ? { ...concept, detectors: [...concept.detectors, clientNameInLsofArguments(isClient)] } : concept)
}

export const CONCEPTS: readonly Concept[] = [
  {
    id: 'process-table',
    title: 'the process table of the OS, read with ps, lsof or top and parsed',
    owner: PROCESS_TABLE_OWNER,
    ownerExists: true,
    ownerExport: 'OsProcessTable',
    axis: 'architecture',
    word: 'process table',
    detectors: [programCall(PROCESS_TABLE_PROGRAMS), declaredFunction(/^parsePs$/)],
  },
  {
    id: 'pid-liveness',
    title: 'whether a pid is alive',
    owner: PID_ALIVE,
    ownerExists: true,
    ownerExport: 'pidAlive',
    axis: 'architecture',
    word: 'pid alive',
    detectors: [pidProbe()],
  },
  {
    id: 'live-session',
    title: 'whether a client session is alive in a tree',
    owner: SESSION_LIVENESS,
    ownerExists: true,
    ownerExport: 'liveSessionIn',
    axis: 'architecture',
    word: 'live session',
    detectors: [
      declaredFunction(/^liveSession(?!s$)/),
      declaredFunction(/^(?:sessionGroupLives|markedSessionRuns|sessionLiveness|isSessionAlive)$/),
      referenced('claudeProcessCwds'),
    ],
  },
  {
    id: 'layers',
    title: 'which layer a file belongs to',
    owner: 'scripts/core/quality/layer-map.ts',
    ownerExists: true,
    ownerExport: 'layersOf',
    axis: 'architecture',
    word: 'layer',
    detectors: [declaredFunction(/^(?:(?:declared)?[lL]ayers?(?:Id)?(?:In|Of)(?:[A-Z]\w*)?|layersReachedBy\w+)$/)],
  },
  {
    id: 'owner-decisions',
    title: 'the owner decisions, read from the markdown file or the bus table',
    owner: 'scripts/policy/decisions/',
    ownerExists: true,
    ownerExport: 'inForceDecisions',
    axis: 'architecture',
    word: 'decision',
    detectors: [
      literal(text => text === 'owner-decisions.md', 'the file name owner-decisions.md'),
      called(['parseDecisions', 'decisionsFileOf']),
      readOfAFileNamed('readFileSync', /decisions/i),
      exceptOwnersOwnTables(literal(text => /\bFROM decisions\b/.test(text), 'SQL over the decisions table')),
    ],
  },
  {
    id: 'handoff-status',
    title: 'the STATUS line of a handoff',
    owner: 'scripts/core/session/handoff-status.ts',
    ownerExists: true,
    ownerExport: 'statusOf',
    axis: 'architecture',
    word: 'handoff status',
    detectors: [
      regexLiteral(HANDOFF_STATUS_LINE, 'a regex over the STATUS line'),
      literal(text => text === 'STATUS', 'the label STATUS'),
      referencedRegex('STATUS_LINE', HANDOFF_STATUS_LINE),
      referenced('HANDOFF_STATUS'),
      calledOnARead('statusOf', 'readFileSync'),
    ],
  },
  {
    id: 'ci-reading',
    title: 'the state of CI on a commit or a pull request',
    owner: 'src/ci-state.ts',
    ownerExists: true,
    ownerExport: 'ciOf',
    axis: 'architecture',
    word: 'CI reading',
    detectors: [
      declaredFunction(/^(?:ciOf|ciOfRuns|failedChecksOf|failedJobLog|ciLogForPrompt)$/),
      propertyRead('statusCheckRollup'),
      literal(text => /statusCheckRollup|\/check-runs|\/actions\/runs/.test(text), 'a CI request by its literal'),
      adjacentLiterals('run', verb => GH_RUN_VERBS.has(verb), 'a gh run command'),
      adjacentLiterals('pr', verb => verb === 'checks', 'a gh pr checks command'),
      copiedProperty('ci'),
    ],
  },
  {
    id: 'generated-files',
    title: 'the list of generated files',
    owner: 'scripts/core/layout/generated-files.ts',
    ownerExists: true,
    ownerExport: 'GENERATED_FILES',
    axis: 'architecture',
    word: 'generated file',
    detectors: [literal(text => GENERATED_PATH_SET.has(text.replace(LEADING_PARENTS, '')), 'a generated path by its literal')],
  },
  {
    id: 'owner-commands',
    title: 'the command lines the owner is told to run',
    owner: 'scripts/core/command-registry/owner-commands.ts',
    ownerExists: true,
    ownerExport: 'pnpmCommand',
    axis: 'interface',
    word: 'owner command',
    detectors: [
      outside(COMMANDS_A_GENERATED_REPOSITORY_RUNS, toldToTheOwner(literal(text => PNPM_COMMAND.test(text), 'a pnpm command in a string'))),
      outside(COMMANDS_A_GENERATED_REPOSITORY_RUNS, toldToTheOwner(literal(namesAConstructCommand, 'a construct command in a string'))),
    ],
  },
  {
    id: 'git',
    title: 'running git',
    owner: FACTORY_NAMED.gitPort,
    ownerExists: true,
    ownerExport: 'processGit',
    axis: 'architecture',
    word: 'git',
    detectors: [outside(GIT_BEYOND_THE_PORT, programCall(['git']))],
  },
  {
    id: 'bus-read',
    title: 'a read of a bus table by SQL, which the bus read port answers with a slice in the event contract',
    owner: BUS_READ_PORT,
    ownerExists: true,
    ownerExport: 'BusRead',
    axis: 'architecture',
    word: 'bus read',
    detectors: [exceptOwnersOwnTables(literal(readsABusTable, 'SQL reading a bus table'))],
  },
  {
    id: 'window-requests',
    title: 'one class for every kind of window request',
    owner: 'scripts/window/requests/',
    ownerExists: true,
    ownerExport: 'dispatchRequest',
    axis: 'architecture',
    word: 'window request',
    detectors: [entriesOfTable(WINDOW_REQUESTS, 'executors', 'a request kind inside the class:')],
  },
  {
    id: 'answer-duties',
    title: 'the duties of the answer executor and the answerer, one file each',
    owner: 'scripts/nodes/answer/duties/',
    ownerExists: true,
    ownerExport: 'AnswerOutcomes',
    axis: 'architecture',
    word: 'duty',
    detectors: [
      declaredIn(ANSWER_EXECUTOR, 'choosing the source', ['sourceOf', 'redWitness', 'boundDecisions', 'closedWaitLines', 'dirtyOnHead', 'conflict']),
      declaredIn(ANSWER_EXECUTOR, 'publishing', ['published', 'leftDirty', 'leftNothing']),
      declaredIn(ANSWER_EXECUTOR, 'the stale question', ['staleQuestion', 'asked', 'ownersQuestion', 'namesAnOwnerPath']),
      declaredIn(ANSWER_EXECUTOR, 'outcomes', ['stopped', 'ownersStop', 'windowWidens', 'denialEvent', 'denied', 'superseded', 'waitingForTheSupersededSession']),
      declaredIn(ANSWERER, 'the prompt', ['answerPrompt', 'mergePrompt', 'sourceLines', 'cardLines', 'decisionLines', 'diffLines', 'gateLine', 'handoffLines']),
      declaredIn(ANSWERER, 'the CI log', ['ciLogLines', 'redCiLines', 'asksAboutRedCi']),
      declaredIn(ANSWERER, 'reading the tree', ['localHead', 'remoteHead', 'git', 'diffAgainstBase', 'treeMergeOf', 'porcelainEntries', 'committedOnTheBranch', 'uncommitted', 'pendingPathsOf', 'treeDirtyOf']),
      declaredIn(ANSWERER, 'running the client', ['spawnClient']),
    ],
  },
  {
    id: 'card',
    title: 'what a card and its line are',
    owner: 'src/card/grammar.ts',
    ownerExists: true,
    ownerExport: 'Card',
    axis: 'architecture',
    word: 'card',
    detectors: [],
  },
  {
    id: 'task',
    title: 'a row of the bus queue, not the line of a tasks file',
    owner: FACTORY_NAMED.busQueue,
    ownerExists: true,
    ownerExport: 'TASKS_PROJECTION',
    axis: 'architecture',
    word: 'task',
    detectors: [],
  },
  {
    id: 'lane',
    title: 'the choice of the lane of a card',
    owner: 'scripts/nodes/launch/lane-assign.ts',
    ownerExists: true,
    ownerExport: 'chooseLane',
    axis: 'architecture',
    word: 'lane',
    detectors: [],
  },
  {
    id: 'shard',
    title: 'the delegation of the owner to the window, not a test shard',
    owner: 'scripts/policy/shards.ts',
    ownerExists: true,
    ownerExport: 'activeWindowShards',
    axis: 'architecture',
    word: 'shard',
    detectors: [],
  },
  {
    id: 'ghost',
    title: 'the run of the ladder itself, not its journal',
    owner: 'scripts/ladder/supervise.ts',
    ownerExists: true,
    ownerExport: 'runSupervisor',
    axis: 'architecture',
    word: 'Ghost',
    detectors: [],
  },
  {
    id: 'wait',
    title: 'a wait for the answer of the owner, not any wait of a card and not the delay of a task',
    owner: 'scripts/core/card/card-wait-rows.ts',
    ownerExists: true,
    ownerExport: 'waitRowsOf',
    axis: 'architecture',
    word: 'wait',
    detectors: [],
  },
  {
    id: 'stop',
    title: 'why a card stopped',
    owner: 'scripts/core/card/card-automaton.ts',
    ownerExists: true,
    ownerExport: 'STOP_REASONS',
    axis: 'architecture',
    word: 'stop',
    detectors: [],
  },
]

export function isOwnedBy(concept: Pick<Concept, 'owner'>, file: string): boolean {
  return concept.owner.endsWith('/') ? file.startsWith(concept.owner) : file === concept.owner
}
