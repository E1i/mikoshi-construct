import type { AuthorityRule } from '../policy/policy.js'
import type { Programs } from '../ports/child-process.js'
import type { JsonForms, JsonKeys, ObservedCli } from './json-samples.js'
import type { SurfaceReading, Unbaselined } from './semantic-diff.js'
import type { ScriptSurface } from './surface-scripts.js'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { ATLAS_EXIT } from '../../src/atlas/index.js'
import { CLIENT_EXIT, MCP_EXIT, SAY_EXIT, VERIFY_CLIENT_EXIT } from '../../src/command-tree.js'
import { ATTACH_EXIT, SETTINGS_FILE } from '../../src/commands/attach/index.js'
import { BOARD_EXIT } from '../../src/commands/board/index.js'
import { COST_EXIT } from '../../src/commands/cost/index.js'
import { DETACH_EXIT } from '../../src/commands/detach/index.js'
import { DOCTOR_EXIT } from '../../src/commands/doctor/index.js'
import { GRAPH_EXIT } from '../../src/commands/graph.js'
import { INIT_EXIT } from '../../src/commands/init.js'
import { INTAKE_EXIT } from '../../src/commands/intake/index.js'
import { LIMIT_EXIT } from '../../src/commands/limit.js'
import { MUTATE_APPLY_EXIT, MUTATE_JUDGE_EXIT } from '../../src/commands/mutate/index.js'
import { RUN_RECORD_EXIT } from '../../src/commands/run-record.js'
import { SOULKILL_EXIT } from '../../src/commands/soulkill.js'
import { SYNC_APPLY_EXIT, SYNC_EXIT } from '../../src/commands/sync/index.js'
import { FAILED_EXIT } from '../../src/failure.js'
import { DISCOVERY_MARKERS } from '../../src/manifest.js'
import { blockMarkers, discoveryTags } from '../../src/materialize/strategies.js'
import { PRESET_LIST } from '../../src/presets/index.js'
import { repositoryRoot } from '../core/layout/built-entry.js'
import { treeReportPath } from '../core/session/places.js'
import { MATRIX_COUNT_LINE, pathWithoutMatrix } from '../policy/policy.js'
import { outputOf } from '../ports/child-process.js'
import { processGit } from '../ports/git.js'
import { contourSchemaNames, readContourSchema, schemaId } from './contours.js'
import { commandFromHelp, listsCommands, usageCommands } from './help.js'
import { cliArgs, cliEnv, failureLine, HEAD_CLI, headJson, tagCli, tagJsonKeys, typescriptLoader } from './json-samples.js'
import { isUnbaselined, unbaselined } from './semantic-diff.js'
import { headCommands, ownCommands, unknownFlagRefusals } from './surface-observed.js'
import { JSON_FLAG, renderScriptsTable, scriptRegistry, scriptSurfaces, UNDECLARED_FLAG_PROBE } from './surface-scripts.js'

const REPO_ROOT = repositoryRoot(import.meta.dirname, '../..')
const ATTACH_SAMPLE = path.join(REPO_ROOT, 'tests/fixtures/existing-monorepo')
const GIT_EXCLUDE = '.git/info/exclude'
const EXITS_NOT_OBSERVABLE = 'exit codes are not observable from the tag\'s output'
const MARKERS_NOT_OBSERVABLE = 'block and discovery markers are read from the source\'s exports, not from the tag\'s output'
const CONTOURS_NOT_OBSERVABLE = 'contour schemas are read from contract/contours/, not from the tag\'s output'
const JSON_FORMS_NOT_OBSERVABLE = 'json forms are the flags of the head\'s samples, not an output of the tag'
const OUTSIDE_NOT_OBSERVABLE = 'what lies outside the contract is a recorded decision, not an output of the tag'
const AVAILABLE_PRESETS = 'import(\'./src/presets/index.ts\').then(m => console.log(JSON.stringify(m.PRESET_LIST.filter(p => p.available !== false).map(p => p.id))))'
const CONTRIBUTING_FILE = 'CONTRIBUTING.md'
const FLAGS_OF_EVERY_FORM = new Set([JSON_FLAG, 'plain', 'johnny'])
const SYNC_APPLY_FORM = 'sync --apply'
const REPORT_VERSION = 1
const COUNT_LINE_REFUSAL: AuthorityRule = 'no_matrix_count_line'
const COUNT_LINE_READ_FROM = 'pull request description'
const NOT_A_SOURCE_ROOT = new Set(['.git', 'node_modules'])
const VERSION_CONSTANT = 'SURFACE_VERSION'

export const GENERATED_SURFACE_FROM = `export const ${VERSION_CONSTANT} = `

export const SURFACE_VERSION = 3

export const CONTRACT_FORMATS = {
  manifestVersion: 6,
  modelVersion: 6,
  recordVersion: 4,
} as const

export type ContractFormat = keyof typeof CONTRACT_FORMATS

export const CONTRACT_COMMANDS = [
  'atlas',
  'attach',
  'board',
  'client',
  'cost',
  'detach',
  'doctor',
  'graph',
  'init',
  'intake',
  'limit',
  'mcp',
  'mutate apply',
  'mutate judge',
  'run-record',
  'say',
  'soulkill',
  'sync',
  'verify-client',
] as const

export type ContractCommand = typeof CONTRACT_COMMANDS[number]

export function formatVersion(file: string, field: ContractFormat): number {
  const value = (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>)[field]
  if (typeof value !== 'number')
    throw new Error(`${file} carries no numeric ${field} that contract/surface.json declares in formats`)
  return value
}

export const OUTSIDE_THE_CONTRACT = [
  '.construct/turns.jsonl',
  'graph --out HTML',
  'human-readable output text',
  'lore strings',
]

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }

export interface Flag {
  type: string
  alias?: string
  options?: string[]
}

export type CommandSurface = { flags: Record<string, Flag> } | { aliasOf: string }

export interface Surface {
  surfaceVersion: number
  commands: Record<string, CommandSurface>
  exits: Record<string, Record<string, number>>
  jsonKeys: JsonKeys
  jsonForms: JsonForms
  unknownFlag: Record<string, number>
  formats: { manifestVersion: number, modelVersion: number, recordVersion: number }
  paths: { init: Record<string, string[]>, attach: { writes: string[], edits: string[] } }
  markers: { block: string[][], discover: { tags: string[], markers: string[] } }
  contours: Record<string, string>
  outside: string[]
  scripts: Record<string, ScriptSurface>
  report?: ReportContract
}

export interface ReportContract {
  countLine: string
  countLineRefusal: AuthorityRule
  countLineUnder: string[]
  readFrom: typeof COUNT_LINE_READ_FROM
  writtenIn: string
  reportVersion: number
}

export function reportContract(root = REPO_ROOT): ReportContract {
  const roots = readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory() && !NOT_A_SOURCE_ROOT.has(entry.name)).map(entry => `${entry.name}/`)
  return {
    countLine: MATRIX_COUNT_LINE.source,
    countLineRefusal: COUNT_LINE_REFUSAL,
    countLineUnder: roots.filter(candidate => pathWithoutMatrix('', [candidate]) !== undefined).sort(),
    readFrom: COUNT_LINE_READ_FROM,
    writtenIn: path.relative(root, treeReportPath(root)),
    reportVersion: REPORT_VERSION,
  }
}

function writeScriptsTable(root: string): string {
  const contributing = path.join(root, CONTRIBUTING_FILE)
  writeFileSync(contributing, renderScriptsTable(readFileSync(contributing, 'utf8'), scriptRegistry(root)))
  return contributing
}

function withFailed(table: Record<string, number>): Record<string, number> {
  return { ...table, failed: FAILED_EXIT }
}

export function exitTables(): Record<ContractCommand | typeof SYNC_APPLY_FORM, Record<string, number>> {
  return {
    'init': withFailed(INIT_EXIT),
    'attach': withFailed(ATTACH_EXIT),
    'detach': withFailed(DETACH_EXIT),
    'soulkill': withFailed(SOULKILL_EXIT),
    'doctor': withFailed(DOCTOR_EXIT),
    'sync': withFailed(SYNC_EXIT),
    [SYNC_APPLY_FORM]: withFailed(SYNC_APPLY_EXIT),
    'board': withFailed(BOARD_EXIT),
    'cost': withFailed(COST_EXIT),
    'graph': withFailed(GRAPH_EXIT),
    'intake': withFailed(INTAKE_EXIT),
    'mutate apply': withFailed(MUTATE_APPLY_EXIT),
    'mutate judge': withFailed(MUTATE_JUDGE_EXIT),
    'atlas': withFailed(ATLAS_EXIT),
    'say': withFailed(SAY_EXIT),
    'client': withFailed(CLIENT_EXIT),
    'limit': withFailed(LIMIT_EXIT),
    'run-record': withFailed(RUN_RECORD_EXIT),
    'mcp': withFailed(MCP_EXIT),
    'verify-client': withFailed(VERIFY_CLIENT_EXIT),
  }
}

function runCli(cli: ObservedCli, args: string[], dir: string, home: string, programs?: Programs): void {
  outputOf(process.execPath, cliArgs(cli, [...args, '--dir', dir]), { env: cliEnv(home), output: 'dropped', errors: 'dropped' }, programs)
}

function filesUnder(root: string, relative = ''): string[] {
  return readdirSync(path.join(root, relative), { withFileTypes: true }).flatMap((entry) => {
    const child = relative === '' ? entry.name : `${relative}/${entry.name}`
    if (child === '.git')
      return []
    return entry.isDirectory() ? filesUnder(root, child) : [child]
  })
}

interface Runs {
  formats: Surface['formats']
  paths: Surface['paths']
}

function observedRuns(cli: ObservedCli, presets: string[], programs?: Programs): Runs {
  const scratch = mkdtempSync(path.join(tmpdir(), 'construct-surface-'))
  try {
    const home = path.join(scratch, 'home')
    mkdirSync(home)
    const init: Record<string, string[]> = {}
    let initialised = ''
    for (const preset of presets) {
      const dir = path.join(scratch, `init-${preset}`)
      mkdirSync(dir)
      runCli(cli, ['init', '--yes', '--preset', preset], dir, home, programs)
      init[preset] = filesUnder(dir).sort()
      initialised = dir
    }

    const repository = path.join(scratch, 'attach')
    outputOf('cp', ['-R', ATTACH_SAMPLE, repository], { errors: 'shown' }, programs)
    processGit.read(repository, ['init', '-q'])
    const before = new Set(filesUnder(repository))
    runCli(cli, ['attach', '--yes', '--harness', 'pnpm run quality', '--required-check', 'quality'], repository, home, programs)
    const writes = filesUnder(repository).filter(file => !before.has(file)).sort()

    return {
      formats: {
        manifestVersion: formatVersion(path.join(initialised, 'construct.json'), 'manifestVersion'),
        modelVersion: formatVersion(path.join(initialised, 'construct.model.json'), 'modelVersion'),
        recordVersion: formatVersion(path.join(repository, '.construct/attach.json'), 'recordVersion'),
      },
      paths: { init, attach: { writes, edits: [GIT_EXCLUDE, SETTINGS_FILE] } },
    }
  }
  finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

function markers(): Surface['markers'] {
  return {
    block: [blockMarkers('AGENTS.md'), blockMarkers('.gitignore')],
    discover: { tags: discoveryTags('<marker>'), markers: [...DISCOVERY_MARKERS] },
  }
}

function contours(): Record<string, string> {
  return Object.fromEntries(contourSchemaNames().map(name => [name, schemaId(readContourSchema(name))]))
}

function kebab(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()
}

function formsOf(command: string, forms: JsonForms): Set<string> {
  return new Set(Object.entries(forms).filter(([form]) => form === command || form.startsWith(`${command} --`)).flatMap(([, flags]) => flags))
}

function undeclaredFlags(name: string, flags: Record<string, Flag>, recorded: CommandSurface | undefined): string[] {
  if (recorded == null)
    return [`${name}: the command is not declared`]
  if ('aliasOf' in recorded)
    return [`${name}: declared as an alias of ${recorded.aliasOf}, the command line has it as a command`]
  return Object.entries(flags).flatMap(([flag, declared]) => recorded.flags[flag]?.type === declared.type ? [] : [`${name} --${kebab(flag)}: the flag is not declared as ${declared.type}`])
}

function undeclaredForms(name: string, flags: Record<string, Flag>, forms: JsonForms): string[] {
  if (!(JSON_FLAG in flags))
    return []
  const declared = formsOf(name, forms)
  return Object.entries(flags)
    .filter(([flag, declaredFlag]) => declaredFlag.type === 'boolean' && !FLAGS_OF_EVERY_FORM.has(flag) && !declared.has(`--${kebab(flag)}`))
    .map(([flag]) => `${name} --${kebab(flag)} --${JSON_FLAG}: the json form is not declared`)
}

export function undeclared(recorded: Pick<Surface, 'commands' | 'exits' | 'jsonForms' | 'jsonKeys' | 'unknownFlag'>, head: Record<string, CommandSurface>, refusal = FAILED_EXIT): string[] {
  const aliases = Object.entries(head).flatMap(([name, command]) => 'aliasOf' in command && !(name in recorded.commands) ? [`${name}: the alias is not declared`] : [])
  const own = ownCommands(head).flatMap(([name, flags]) => [
    ...undeclaredFlags(name, flags, recorded.commands[name]),
    ...undeclaredForms(name, flags, recorded.jsonForms),
    ...(recorded.exits[name] == null ? [`${name}: the exit codes are not declared`] : []),
    ...(recorded.unknownFlag[name] === refusal ? [] : [`${name} ${UNDECLARED_FLAG_PROBE}: the refusal of an unknown flag is not declared as exit ${refusal}`]),
  ])
  const unsampled = Object.keys(recorded.jsonForms).filter(form => recorded.jsonKeys[form] == null).map(form => `${form}: the json form has no recorded shape`)
  return [...aliases, ...own, ...unsampled]
}

export function generateSurface(programs?: Programs): Surface {
  const runs = observedRuns(HEAD_CLI, PRESET_LIST.filter(candidate => candidate.available !== false).map(preset => preset.id), programs)
  const commands = headCommands()
  const json = headJson(programs)
  return {
    surfaceVersion: SURFACE_VERSION,
    commands,
    exits: exitTables(),
    jsonKeys: json.keys,
    jsonForms: json.forms,
    unknownFlag: unknownFlagRefusals(HEAD_CLI, commands, programs),
    formats: runs.formats,
    paths: runs.paths,
    markers: markers(),
    contours: contours(),
    outside: [...OUTSIDE_THE_CONTRACT],
    scripts: scriptSurfaces(),
    report: reportContract(),
  }
}

function helpOf(cli: ObservedCli, args: string[], home: string, programs?: Programs): string {
  return outputOf(process.execPath, cliArgs(cli, args), { env: cliEnv(home) }, programs)
}

function commandsInHelp(cli: ObservedCli, prefix: string[], help: string, home: string, programs?: Programs): [string, CommandSurface][] {
  return usageCommands(help).flatMap((name) => {
    const words = [...prefix, name]
    const own = helpOf(cli, [...words, '--help'], home, programs)
    return listsCommands(own) ? commandsInHelp(cli, words, own, home, programs) : [[words.join(' '), commandFromHelp(words.join(' '), own)] as [string, CommandSurface]]
  })
}

export function commandsFromHelp(cli: ObservedCli, programs?: Programs): Record<string, CommandSurface> {
  const home = mkdtempSync(path.join(tmpdir(), 'construct-help-'))
  try {
    return Object.fromEntries(commandsInHelp(cli, [], helpOf(cli, ['--help'], home, programs), home, programs))
  }
  finally {
    rmSync(home, { recursive: true, force: true })
  }
}

function availablePresets(cli: ObservedCli, programs?: Programs): string[] {
  const listed = JSON.parse(outputOf(process.execPath, [...typescriptLoader(), '--eval', AVAILABLE_PRESETS], { cwd: cli.root }, programs)) as unknown
  if (!Array.isArray(listed) || !listed.every(id => typeof id === 'string'))
    throw new Error('the tag\'s PRESET_LIST is not a list of presets with ids')
  return listed as string[]
}

function observedOrUnbaselined<T>(what: string, observe: () => T): T | Unbaselined {
  try {
    return observe()
  }
  catch (error) {
    return unbaselined(`${what} could not be observed from the tag: ${failureLine(error)}`)
  }
}

export function tagSurfaceReading(worktree: string, programs?: Programs): SurfaceReading {
  const cli = tagCli(worktree)
  const runs = observedOrUnbaselined('init and attach', () => observedRuns(cli, availablePresets(cli, programs), programs))
  const commands = observedOrUnbaselined('--help', () => commandsFromHelp(cli, programs))
  return {
    commands,
    exits: unbaselined(EXITS_NOT_OBSERVABLE),
    jsonKeys: tagJsonKeys(cli, programs),
    jsonForms: unbaselined(JSON_FORMS_NOT_OBSERVABLE),
    unknownFlag: isUnbaselined(commands) ? commands : observedOrUnbaselined('the refusal of an unknown flag', () => unknownFlagRefusals(cli, commands, programs)),
    formats: 'formats' in runs ? runs.formats : runs,
    paths: 'paths' in runs ? runs.paths : runs,
    markers: unbaselined(MARKERS_NOT_OBSERVABLE),
    contours: unbaselined(CONTOURS_NOT_OBSERVABLE),
    outside: unbaselined(OUTSIDE_NOT_OBSERVABLE),
  }
}

function sortedKeys(value: JsonValue): JsonValue {
  if (Array.isArray(value))
    return value.map(sortedKeys)
  if (value != null && typeof value === 'object')
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, sortedKeys(value[key])]))
  return value
}

export function reportContractRefusals(base: ReportContract | undefined, head: ReportContract | undefined): string[] {
  if (base === undefined)
    return []
  if (head === undefined)
    return ['report: the report contract was removed']
  if (head.reportVersion < base.reportVersion)
    return [`report.reportVersion: ${base.reportVersion} → ${head.reportVersion} goes back`]
  const { reportVersion: _, ...was } = base
  const { reportVersion: __, ...is } = head
  return JSON.stringify(byName(Object.entries(was))) !== JSON.stringify(byName(Object.entries(is))) && head.reportVersion === base.reportVersion
    ? ['report: the report contract changed without its reportVersion growing']
    : []
}

const FORMAT_READER_CODE = [
  'export function formatVersion(file: string, field: ContractFormat): number {',
  `  const value = (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>)[field]`,
  `  if (typeof value !== 'number')`,
  `    throw new Error(\`\${file} carries no numeric \${field} that contract/surface.json declares in formats\`)`,
  '  return value',
  '}',
]

function byName<T>(entries: [string, T][]): [string, T][] {
  return entries.sort(([a], [b]) => a.localeCompare(b))
}

export function surfaceBoundaryCode(surface: Pick<Surface, 'surfaceVersion' | 'formats' | 'commands'>): string {
  const own = byName(Object.entries(surface.commands)).filter(([, command]) => 'flags' in command).map(([name]) => name)
  return [
    `${GENERATED_SURFACE_FROM}${surface.surfaceVersion}`,
    '',
    'export const CONTRACT_FORMATS = {',
    ...byName(Object.entries(surface.formats)).map(([field, version]) => `  ${field}: ${version},`),
    '} as const',
    '',
    'export type ContractFormat = keyof typeof CONTRACT_FORMATS',
    '',
    'export const CONTRACT_COMMANDS = [',
    ...own.map(name => `  '${name}',`),
    '] as const',
    '',
    'export type ContractCommand = typeof CONTRACT_COMMANDS[number]',
    '',
    ...FORMAT_READER_CODE,
    '',
  ].join('\n')
}

export function renderSurface(surface: Surface): string {
  return `${JSON.stringify(sortedKeys(surface as unknown as JsonValue), null, 2)}\n`
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.warn(`[contract] ${path.relative(process.cwd(), writeScriptsTable(process.argv[2] ?? REPO_ROOT))}`)
}
