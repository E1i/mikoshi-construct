import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

export interface GeneratedFile {
  path: string
  rebuild: readonly string[] | null
  check: readonly string[] | null
  rebuiltOnUpdate: boolean
  seamSources: readonly string[] | null
  followSources: readonly string[] | null
  measure?: boolean
}

export interface GeneratedRow extends GeneratedFile {
  id: string
  module: string
}

export const DECLARATIONS_FOLDER = 'declarations'
export const GENERATED_KIND = 'generated'
export const DECLARATION_SUFFIX = '.json'

const ROWS_IN_THE_SOURCE_TREE = path.join(import.meta.dirname, '..', '..', '..', 'declarations', 'generated')
const ROWS_FROM_A_PACKAGE_ROOT = [DECLARATIONS_FOLDER, GENERATED_KIND]

const LIST_FIELDS = ['rebuild', 'check', 'seamSources', 'followSources'] as const

type ListField = typeof LIST_FIELDS[number]

const ROWS_THE_CODE_NAMES = {
  'earlierCarriers': ['rebuild', 'check'],
  'surface': ['rebuild', 'followSources'],
  'factory': ['rebuild', 'followSources'],
  'model': ['rebuild'],
  'addPopulation': ['followSources'],
  'selfHostingDrift': ['followSources'],
  'knownViolations': ['rebuild', 'followSources'],
  'moduleFiles': ['rebuild'],
  'moduleOwns': ['rebuild'],
  'ui-version': ['followSources'],
} as const satisfies Record<string, readonly ListField[]>

export const SCRIPTS_THE_ROWS_RUN: readonly string[] = ['scripts/attach/earlier-carriers.ts']

const SCRIPT_ARGUMENT = /^(?:scripts|src)\/.+\.ts$/

type WithPresent<Field extends ListField> = GeneratedRow & { readonly [Name in Field]: NonNullable<GeneratedRow[Name]> }

type NamedRows = { readonly [Id in keyof typeof ROWS_THE_CODE_NAMES]: WithPresent<typeof ROWS_THE_CODE_NAMES[Id][number]> }

function isTextList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(entry => typeof entry === 'string' && entry !== '')
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value !== ''
}

export function rowProblems(key: string, value: unknown): string[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return ['is not a JSON object']
  const row = value as Record<string, unknown>
  const problems: string[] = []
  if (row.id !== key)
    problems.push(`its key "${String(row.id)}" differs from its file name "${key}"`)
  for (const field of ['module', 'path'] as const) {
    if (!isText(row[field]))
      problems.push(`${field} is not a non-empty string`)
  }
  if (typeof row.rebuiltOnUpdate !== 'boolean')
    problems.push('rebuiltOnUpdate is not a boolean')
  if (row.measure !== undefined && typeof row.measure !== 'boolean')
    problems.push('measure is neither absent nor a boolean')
  if (row.measure === true && row.rebuild === null)
    problems.push('measure is true with no rebuild to measure by')
  for (const field of LIST_FIELDS) {
    if (row[field] !== null && !isTextList(row[field]))
      problems.push(`${field} is neither null nor a list of non-empty strings`)
  }
  if (row.rebuiltOnUpdate === true && row.rebuild === null)
    problems.push('rebuiltOnUpdate is true with no rebuild')
  return problems
}

export function readGeneratedRows(folder: string): GeneratedRow[] {
  return readdirSync(folder).filter(file => file.endsWith(DECLARATION_SUFFIX)).sort().map((file) => {
    const key = file.slice(0, -DECLARATION_SUFFIX.length)
    const value: unknown = JSON.parse(readFileSync(path.join(folder, file), 'utf8'))
    const problems = rowProblems(key, value)
    if (problems.length > 0)
      throw new Error(`${DECLARATIONS_FOLDER}/${GENERATED_KIND}/${file}: ${problems.join('; ')}`)
    return value as GeneratedRow
  })
}

export function rowsFolderAbove(start: string): string | null {
  let folder = start
  while (!existsSync(path.join(folder, ...ROWS_FROM_A_PACKAGE_ROOT))) {
    const parent = path.dirname(folder)
    if (parent === folder)
      return null
    folder = parent
  }
  return path.join(folder, ...ROWS_FROM_A_PACKAGE_ROOT)
}

function rowsFolder(): string {
  if (existsSync(ROWS_IN_THE_SOURCE_TREE))
    return ROWS_IN_THE_SOURCE_TREE
  const found = rowsFolderAbove(import.meta.dirname)
  if (found === null)
    throw new Error(`no ${DECLARATIONS_FOLDER}/${GENERATED_KIND}/ above ${import.meta.dirname}`)
  return found
}

export function namedRowProblems(rows: readonly GeneratedRow[]): string[] {
  const byId = new Map(rows.map(row => [row.id, row]))
  const named = Object.entries(ROWS_THE_CODE_NAMES).flatMap(([id, fields]) => {
    const row = byId.get(id)
    if (row === undefined)
      return [`${DECLARATIONS_FOLDER}/${GENERATED_KIND}/ has no row ${id}, which the code names`]
    return fields.filter(field => row[field] === null).map(field => `${DECLARATIONS_FOLDER}/${GENERATED_KIND}/${id}${DECLARATION_SUFFIX}: ${field} is null, and the code reads it`)
  })
  const unpacked = rows.flatMap(row => [...(row.rebuild ?? []), ...(row.check ?? [])]
    .filter(argument => SCRIPT_ARGUMENT.test(argument) && !SCRIPTS_THE_ROWS_RUN.includes(argument))
    .map(script => `${DECLARATIONS_FOLDER}/${GENERATED_KIND}/${row.id}${DECLARATION_SUFFIX}: runs ${script}, which SCRIPTS_THE_ROWS_RUN does not name, so the factory build does not pack it`))
  return [...named, ...[...new Set(unpacked)]]
}

function namedRows(rows: readonly GeneratedRow[]): NamedRows {
  const problems = namedRowProblems(rows)
  if (problems.length > 0)
    throw new Error(problems.join('; '))
  return Object.fromEntries(rows.map(row => [row.id, row])) as unknown as NamedRows
}

const ROWS: readonly GeneratedRow[] = readGeneratedRows(rowsFolder())

export const GENERATED_ROWS: readonly GeneratedRow[] = ROWS

export const GENERATED_FILES: NamedRows = namedRows(ROWS)

export const RATCHET_FILE = {
  path: 'contract/ratchet.json',
  rebuild: ['exec', 'node', '--import', 'tsx', 'scripts/contract/ratchet.ts'],
  module: 'factory-contract',
  measure: true,
} as const

export const NAMED_BY_THEIR_READERS: readonly string[] = [GENERATED_FILES.knownViolations.path]

export const NAMED_BY_AN_UNMOVED_READER: readonly string[] = [GENERATED_FILES['ui-version'].path]

export interface Twin {
  path: string
  sources: readonly string[]
}

const EVERY_FILE_UNDER = '/**'

export const UNREGISTERED_TWINS: readonly Twin[] = [
  { path: GENERATED_FILES['ui-version'].path, sources: GENERATED_FILES['ui-version'].followSources },
  { path: `tests/fixtures/cli-help${EVERY_FILE_UNDER}`, sources: ['src/program.ts', 'src/commands'] },
]

export const GENERATED_PATHS: readonly string[] = ROWS.map(row => row.path).filter(file => !NAMED_BY_THEIR_READERS.includes(file) && !NAMED_BY_AN_UNMOVED_READER.includes(file))

export const REBUILT_ON_UPDATE: readonly { path: string, rebuild: readonly string[] }[] = [
  ...ROWS.flatMap(row => row.rebuiltOnUpdate && row.rebuild !== null ? [{ path: row.path, rebuild: row.rebuild }] : []),
  { path: RATCHET_FILE.path, rebuild: RATCHET_FILE.rebuild },
]

export const REBUILD_COMMANDS: readonly (readonly string[])[] = [
  ...ROWS.flatMap(row => row.rebuild === null ? [] : [row.rebuild]),
  RATCHET_FILE.rebuild,
]

export const FACTORY_CONCEPT_FOLDER = path.posix.join(path.posix.dirname(GENERATED_FILES.factory.path), path.posix.basename(GENERATED_FILES.factory.path, DECLARATION_SUFFIX))

export const REBUILT_FOLDERS: readonly { path: string, rebuild: readonly string[], twin: string }[] = [
  { path: `${FACTORY_CONCEPT_FOLDER}/`, rebuild: GENERATED_FILES.factory.rebuild, twin: GENERATED_FILES.factory.path },
]

const REBUILT_PATHSPECS = [...REBUILT_ON_UPDATE, ...REBUILT_FOLDERS]

export const REBUILT_FOLDER_PATHS: readonly string[] = REBUILT_FOLDERS.map(row => row.path)

export function pathCovers(spec: string, file: string): boolean {
  return spec.endsWith('/') ? file.startsWith(spec) : file === spec
}

export function twinOf(file: string): string {
  return REBUILT_FOLDERS.find(row => pathCovers(row.path, file))?.twin ?? file
}

export interface GeneratorOfFile {
  twin: string
  inputs: readonly string[]
}

const ENTRY_GLOB_TAIL = /\/(?:\*\*?)?$/

export const ADMITTED_ONLY_BY_THE_OWNER: readonly string[] = [GENERATED_FILES.knownViolations.path]

export const LEFT_OUT_OF_THE_UPDATE: Readonly<Record<string, string>> = {
  'knownViolations': 'only the owner admits a violation, so no command rewrites the list',
  'addPopulation': 'no generator yet',
  'selfHostingDrift': 'no generator yet',
  'ui-version': 'no generator yet',
}

function inputsOfRow(row: GeneratedRow): string[] {
  return [...new Set([...row.followSources ?? [], ...row.seamSources ?? []])]
}

function inputsOfTwin(twin: string): string[] {
  const row = ROWS.find(each => each.path === twin)
  return row === undefined ? [] : inputsOfRow(row)
}

export const GENERATORS_OF_FILES: readonly GeneratorOfFile[] = [
  ...ROWS.filter(row => !ADMITTED_ONLY_BY_THE_OWNER.includes(row.path)).map(row => ({ twin: row.path, inputs: inputsOfRow(row) })),
  ...REBUILT_FOLDERS.map(folder => ({ twin: folder.path, inputs: inputsOfTwin(folder.twin) })),
]

export function generatorOf(file: string): GeneratorOfFile | null {
  return GENERATORS_OF_FILES.find(entry => pathCovers(entry.twin, file)) ?? null
}

export function judgedBySource(file: string): boolean {
  return (generatorOf(file)?.inputs.length ?? 0) > 0
}

function scopeOfEntry(entry: string): string {
  return entry.replace(ENTRY_GLOB_TAIL, '')
}

function entriesMeet(touch: string, input: string): boolean {
  const touched = scopeOfEntry(touch)
  const source = scopeOfEntry(input)
  return touched === source || touched.startsWith(`${source}/`) || source.startsWith(`${touched}/`)
}

export function sourcesOf(entries: readonly string[]): string[] {
  return entries.filter(entry => generatorOf(scopeOfEntry(entry)) === null)
}

export function sourceTouched(file: string, touches: readonly string[]): boolean {
  const generator = generatorOf(file)
  return generator !== null && sourcesOf(touches).some(touch => generator.inputs.some(input => entriesMeet(touch, input)))
}

export function admittedBySource(file: string, touches: readonly string[], regeneratedOnMain: (file: string) => boolean = () => false): boolean {
  return generatorOf(file) !== null && (sourceTouched(file, touches) || regeneratedOnMain(file))
}

export const APPEND_ONLY_LOGS: readonly string[] = ['scripts/ci/sandbox-failing.jsonl']

export const ROW_REGISTRIES: readonly string[] = ['modules', 'may-use'].map(kind => `${DECLARATIONS_FOLDER}/${kind}${EVERY_FILE_UNDER}`)

export function isRowRegistry(file: string): boolean {
  return ROW_REGISTRIES.some(registry => file.startsWith(registry.slice(0, -EVERY_FILE_UNDER.length + 1)))
}

export const SHARED_APPEND_PATHS: readonly string[] = [...REBUILT_ON_UPDATE.map(row => row.path), ...APPEND_ONLY_LOGS]

export const GENERATORS: readonly { path: string, command: string }[] = ROWS.flatMap(row => row.rebuild === null ? [] : [{ path: row.path, command: commandLine(row.rebuild) }])

export const REGENERATED: readonly { path: string, check: readonly string[] }[] = ROWS.flatMap(row => row.check === null ? [] : [{ path: row.path, check: row.check }])

export const SEAM_SOURCES: Readonly<Record<string, readonly string[]>> = Object.fromEntries(ROWS.flatMap(row => row.seamSources === null ? [] : [[row.path, row.seamSources]]))

export function commandLine(args: readonly string[]): string {
  return `pnpm ${args.join(' ')}`
}

export function isRebuiltOnUpdate(file: string): boolean {
  return REBUILT_PATHSPECS.some(row => pathCovers(row.path, file))
}

export function pathsRebuiltBy(rebuild: readonly string[]): string[] {
  return REBUILT_PATHSPECS.filter(row => commandLine(row.rebuild) === commandLine(rebuild)).map(row => row.path)
}

export function rebuildsOf(files: readonly string[]): (readonly string[])[] {
  const selected = REBUILT_PATHSPECS.filter(row => files.some(file => pathCovers(row.path, file))).map(row => row.rebuild)
  return [...new Map(selected.map(rebuild => [commandLine(rebuild), rebuild])).values()]
}

export type ConceptJson = string | number | boolean | null | ConceptJson[] | ConceptObject
export interface ConceptObject { [key: string]: ConceptJson }

export interface ConceptLine {
  key: string
  value: ConceptJson
}

export type ConceptFiles = Readonly<Record<string, string>>

export const ROOT_CONCEPT = 'index'
export const NESTED_SUFFIX = '.json'
export const RECORDS_SUFFIX = '.jsonl'
export const BUCKET_MARK = '~'

export function byCodePoint(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

export function isConceptObject(value: ConceptJson | undefined): value is ConceptObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function parsedConcept(file: string, text: string): ConceptJson {
  if (file.endsWith(RECORDS_SUFFIX)) {
    const lines = text.split('\n').filter(line => line !== '')
    return Object.fromEntries(lines.map((line) => {
      const { key, value } = JSON.parse(line) as ConceptLine
      return [key, value]
    }))
  }
  return JSON.parse(text) as ConceptJson
}

function conceptPath(file: string): string[] {
  const name = file.endsWith(RECORDS_SUFFIX) ? file.slice(0, -RECORDS_SUFFIX.length).split(BUCKET_MARK)[0]! : file.slice(0, -NESTED_SUFFIX.length)
  return name === ROOT_CONCEPT ? [] : name.split('.')
}

function placed(target: ConceptObject, segments: readonly string[], value: ConceptJson, file: string): void {
  const [head, ...rest] = segments
  if (head === undefined) {
    if (!isConceptObject(value))
      throw new Error(`${FACTORY_CONCEPT_FOLDER}/${file} is not an object, so it cannot sit at the root of the contract`)
    Object.assign(target, value)
    return
  }
  if (rest.length === 0 && !(isConceptObject(target[head]) && isConceptObject(value))) {
    if (head in target)
      throw new Error(`${FACTORY_CONCEPT_FOLDER}/${file} sets ${head}, which another concept file already set`)
    target[head] = value
    return
  }
  if (!(head in target))
    target[head] = {}
  const next = target[head]
  if (!isConceptObject(next))
    throw new Error(`${FACTORY_CONCEPT_FOLDER}/${file} nests under ${head}, which another concept file set to a value that is not an object`)
  if (rest.length === 0)
    Object.assign(next, value)
  else
    placed(next, rest, value, file)
}

export function assembleConcepts(files: ConceptFiles): ConceptObject {
  const contract: ConceptObject = {}
  for (const file of Object.keys(files).sort((left, right) => conceptPath(left).length - conceptPath(right).length || byCodePoint(left, right)))
    placed(contract, conceptPath(file), parsedConcept(file, files[file]!), file)
  return contract
}

export function sectionOf(file: string): string | null {
  return conceptPath(file)[0] ?? null
}
