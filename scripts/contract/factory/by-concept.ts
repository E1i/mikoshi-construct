import type { ConceptFiles, ConceptObject as JsonObject, ConceptJson as JsonValue } from '../../core/layout/generated-files.js'
import type { GitRunner } from '../../ports/git.js'
import { Buffer } from 'node:buffer'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { assembleConcepts, BUCKET_MARK, byCodePoint, FACTORY_CONCEPT_FOLDER, GENERATED_FILES, isConceptObject as isObject, NESTED_SUFFIX, RECORDS_SUFFIX, ROOT_CONCEPT, sectionOf } from '../../core/layout/generated-files.js'

export const CONCEPT_FILE_LIMIT = 20 * 1024
export const CONCEPT_FOLDER = FACTORY_CONCEPT_FOLDER
export const SECTION_GENERATORS_FOLDER = 'scripts/contract/factory'

const SEGMENT = /^[\w-]+$/
const SAFE_LABEL_CHAR = /^[a-z\d_-]$/

function sortedKeys(value: JsonValue): JsonValue {
  if (Array.isArray(value))
    return value.map(sortedKeys)
  if (isObject(value))
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, sortedKeys(value[key]!)]))
  return value
}

function shapeOf(value: JsonObject): string {
  return Object.keys(value).sort().join('\n')
}

const LIST_OF_OBJECTS_SHAPE = '[]'

function recordShape(value: JsonValue): string | null {
  if (isObject(value))
    return shapeOf(value)
  if (Array.isArray(value) && value.every(isObject))
    return LIST_OF_OBJECTS_SHAPE
  return null
}

export function isListOfLikeRecords(value: JsonValue): value is JsonObject {
  if (!isObject(value))
    return false
  const shapes = Object.values(value).map(recordShape)
  if (shapes.length < 2 || shapes[0] === null)
    return false
  return shapes.every(shape => shape === shapes[0])
}

function nestedText(value: JsonValue): string {
  return `${JSON.stringify(sortedKeys(value), null, 2)}\n`
}

function recordsText(value: JsonObject, keys: readonly string[]): string {
  return keys.map(key => `${JSON.stringify({ key, value: sortedKeys(value[key]!) })}\n`).join('')
}

function sizeOf(text: string): number {
  return Buffer.byteLength(text, 'utf8')
}

function bucketLabel(prefix: string): string {
  return [...prefix].map(char => SAFE_LABEL_CHAR.test(char) ? char : `+${char.codePointAt(0)!.toString(16).padStart(2, '0')}`).join('')
}

function bucketsByPrefix(value: JsonObject, keys: readonly string[], prefix: string): Array<[string, string[]]> {
  if (keys.length < 2 || sizeOf(recordsText(value, keys)) <= CONCEPT_FILE_LIMIT)
    return [[prefix, [...keys]]]
  const depth = prefix.length + 1
  const groups = new Map<string, string[]>()
  for (const key of keys)
    groups.set(key.slice(0, depth), [...(groups.get(key.slice(0, depth)) ?? []), key])
  return [...groups].flatMap(([groupPrefix, groupKeys]) => bucketsByPrefix(value, groupKeys, groupPrefix))
}

function sharedPrefix(sorted: readonly string[]): string {
  const first = sorted[0] ?? ''
  const last = sorted.at(-1) ?? ''
  let length = 0
  while (length < first.length && first[length] === last[length])
    length += 1
  return first.slice(0, length)
}

function recordFiles(name: string, value: JsonObject): Array<[string, string]> {
  const keys = Object.keys(value).sort(byCodePoint)
  const shared = sharedPrefix(keys)
  const buckets = bucketsByPrefix(value, keys, shared)
  if (buckets.length === 1)
    return [[`${name}${RECORDS_SUFFIX}`, recordsText(value, buckets[0]![1])]]
  return buckets.map(([prefix, bucket]) => [`${name}${BUCKET_MARK}${bucketLabel(prefix.slice(shared.length))}${RECORDS_SUFFIX}`, recordsText(value, bucket)])
}

function splitConcept(name: string, value: JsonValue): Array<[string, string]> {
  if (isListOfLikeRecords(value))
    return recordFiles(name, value)
  const whole = nestedText(value)
  if (sizeOf(whole) <= CONCEPT_FILE_LIMIT || !isObject(value))
    return [[`${name}${NESTED_SUFFIX}`, whole]]
  const own: JsonObject = {}
  const parts: Array<[string, string]> = []
  for (const key of Object.keys(value).sort()) {
    const child = value[key]!
    if (isObject(child) && SEGMENT.test(key))
      parts.push(...splitConcept(`${name}.${key}`, child))
    else
      own[key] = child
  }
  return Object.keys(own).length === 0 ? parts : [[`${name}${NESTED_SUFFIX}`, nestedText(own)], ...parts]
}

export function conceptFiles(factory: object): ConceptFiles {
  const contract = factory as JsonObject
  const root: JsonObject = {}
  const files: Array<[string, string]> = []
  for (const key of Object.keys(contract).sort()) {
    const section = contract[key]!
    if (isObject(section) && SEGMENT.test(key) && key !== ROOT_CONCEPT)
      files.push(...splitConcept(key, section))
    else
      root[key] = section
  }
  if (Object.keys(root).length > 0)
    files.push([`${ROOT_CONCEPT}${NESTED_SUFFIX}`, nestedText(root)])
  return Object.fromEntries(files.sort(([left], [right]) => byCodePoint(left, right)))
}

export function generatorOf(file: string): string | null {
  const section = sectionOf(file)
  return section === null ? null : `${SECTION_GENERATORS_FOLDER}/${section}.ts`
}

export interface FactoryIndex {
  index: Record<string, string[]>
}

export function factoryIndex(files: ConceptFiles): FactoryIndex {
  const index: Record<string, string[]> = {}
  for (const file of Object.keys(files).sort(byCodePoint)) {
    const section = sectionOf(file) ?? ROOT_CONCEPT
    index[section] = [...index[section] ?? [], `${CONCEPT_FOLDER}/${file}`]
  }
  return { index }
}

export function renderFactoryIndex(files: ConceptFiles): string {
  return nestedText({ ...factoryIndex(files) })
}

export function staleConceptFiles(expected: ConceptFiles, recorded: ConceptFiles): string[] {
  const missing = Object.keys(expected).filter(file => !(file in recorded)).map(file => `${CONCEPT_FOLDER}/${file} is missing`)
  const changed = Object.keys(expected).filter(file => file in recorded && recorded[file] !== expected[file]).map(file => `${CONCEPT_FOLDER}/${file} is not in the form its generator writes`)
  const extra = Object.keys(recorded).filter(file => !(file in expected)).map(file => `${CONCEPT_FOLDER}/${file} is no concept of the factory contract`)
  return [...missing, ...changed, ...extra].sort()
}

export function recordedConcepts(root: string): ConceptFiles {
  const folder = path.join(root, CONCEPT_FOLDER)
  if (!existsSync(folder))
    return {}
  return Object.fromEntries(readdirSync(folder).sort().map(file => [file, readFileSync(path.join(folder, file), 'utf8')]))
}

export function recordedFactory(root: string): unknown {
  const concepts = recordedConcepts(root)
  return Object.keys(concepts).length > 0 ? assembleConcepts(concepts) : JSON.parse(readFileSync(path.join(root, GENERATED_FILES.factory.path), 'utf8'))
}

export function factoryAtRef(git: Pick<GitRunner, 'read' | 'readOrNull'>, root: string, ref: string): unknown {
  const listed = (git.readOrNull(root, ['ls-tree', '--name-only', ref, `${CONCEPT_FOLDER}/`]) ?? '').split('\n').filter(file => file !== '')
  if (listed.length > 0)
    return assembleConcepts(Object.fromEntries(listed.map(file => [path.posix.basename(file), git.read(root, ['show', `${ref}:${file}`])])))
  const whole = git.readOrNull(root, ['show', `${ref}:${GENERATED_FILES.factory.path}`])
  return whole === null ? null : JSON.parse(whole)
}

function staleLines(recorded: ConceptFiles, indexText: string): string[] {
  try {
    const stale = staleConceptFiles(conceptFiles(assembleConcepts(recorded)), recorded)
    return indexText === renderFactoryIndex(recorded) ? stale : [...stale, `${GENERATED_FILES.factory.path} is not the index of the files in ${CONCEPT_FOLDER}/`]
  }
  catch (error) {
    return [error instanceof Error ? error.message : String(error)]
  }
}

export function conceptGate(recorded: ConceptFiles, indexText: string): Gate {
  const stale = staleLines(recorded, indexText)
  if (stale.length === 0)
    return { red: false, lines: [`[contract:bump] ${GENERATED_FILES.factory.path} is the index of ${CONCEPT_FOLDER}/, concept by concept`] }
  return { red: true, lines: [`[contract:bump] ${CONCEPT_FOLDER}/ or its index ${GENERATED_FILES.factory.path} is stale: run pnpm ${GENERATED_FILES.factory.rebuild.join(' ')}`, ...stale.map(line => `  red ${line}`)] }
}

export interface Gate {
  red: boolean
  lines: string[]
}

export interface BumpGates {
  lines: string[]
  weaker: string | null
  factory: Gate
  concepts: Gate
  reportContract: Gate
}

export function conceptsGateAt(root: string): Gate {
  return conceptGate(recordedConcepts(root), readFileSync(path.join(root, GENERATED_FILES.factory.path), 'utf8'))
}

export function bumpVerdict(gates: BumpGates): { exit: number, report: string } {
  const { lines, weaker, factory, concepts, reportContract } = gates
  const report = [...lines, ...(weaker === null ? [] : [weaker]), ...factory.lines, ...concepts.lines, ...reportContract.lines].join('\n')
  return { exit: weaker !== null || factory.red || concepts.red || reportContract.red ? 1 : 0, report }
}
