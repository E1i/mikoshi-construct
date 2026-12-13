import { Buffer } from 'node:buffer'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { FACTORY_CONCEPT_FOLDER, GENERATED_FILES } from '../../core/generated-files.js'

type JsonValue = string | number | boolean | null | JsonValue[] | JsonObject
interface JsonObject { [key: string]: JsonValue }

export interface ConceptLine {
  key: string
  value: JsonValue
}

export type ConceptFiles = Readonly<Record<string, string>>

export const CONCEPT_FILE_LIMIT = 20 * 1024
export const CONCEPT_FOLDER = FACTORY_CONCEPT_FOLDER
export const ROOT_CONCEPT = 'index'
export const NESTED_SUFFIX = '.json'
export const RECORDS_SUFFIX = '.jsonl'
export const SECTION_GENERATORS_FOLDER = 'scripts/contract/factory'

export const BUCKET_MARK = '~'

const SEGMENT = /^[\w-]+$/
const SAFE_LABEL_CHAR = /^[a-z\d_-]$/

function byCodePoint(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function isObject(value: JsonValue | undefined): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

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

function parsedConcept(file: string, text: string): JsonValue {
  if (file.endsWith(RECORDS_SUFFIX)) {
    const lines = text.split('\n').filter(line => line !== '')
    return Object.fromEntries(lines.map((line) => {
      const { key, value } = JSON.parse(line) as ConceptLine
      return [key, value]
    }))
  }
  return JSON.parse(text) as JsonValue
}

function conceptPath(file: string): string[] {
  const name = file.endsWith(RECORDS_SUFFIX) ? file.slice(0, -RECORDS_SUFFIX.length).split(BUCKET_MARK)[0]! : file.slice(0, -NESTED_SUFFIX.length)
  return name === ROOT_CONCEPT ? [] : name.split('.')
}

function placed(target: JsonObject, segments: readonly string[], value: JsonValue, file: string): void {
  const [head, ...rest] = segments
  if (head === undefined) {
    if (!isObject(value))
      throw new Error(`${CONCEPT_FOLDER}/${file} is not an object, so it cannot sit at the root of the contract`)
    Object.assign(target, value)
    return
  }
  if (rest.length === 0 && !(isObject(target[head]) && isObject(value))) {
    if (head in target)
      throw new Error(`${CONCEPT_FOLDER}/${file} sets ${head}, which another concept file already set`)
    target[head] = value
    return
  }
  if (!(head in target))
    target[head] = {}
  const next = target[head]
  if (!isObject(next))
    throw new Error(`${CONCEPT_FOLDER}/${file} nests under ${head}, which another concept file set to a value that is not an object`)
  if (rest.length === 0)
    Object.assign(next, value)
  else
    placed(next, rest, value, file)
}

export function assembleConcepts(files: ConceptFiles): JsonObject {
  const contract: JsonObject = {}
  for (const file of Object.keys(files).sort((left, right) => conceptPath(left).length - conceptPath(right).length || byCodePoint(left, right)))
    placed(contract, conceptPath(file), parsedConcept(file, files[file]!), file)
  return contract
}

export function renderAssembled(files: ConceptFiles): string {
  return nestedText(assembleConcepts(files))
}

export function sectionOf(file: string): string | null {
  return conceptPath(file)[0] ?? null
}

export function generatorOf(file: string): string | null {
  const section = sectionOf(file)
  return section === null ? null : `${SECTION_GENERATORS_FOLDER}/${section}.ts`
}

export function staleConceptFiles(expected: ConceptFiles, recorded: ConceptFiles): string[] {
  const missing = Object.keys(expected).filter(file => !(file in recorded)).map(file => `${CONCEPT_FOLDER}/${file} is missing`)
  const changed = Object.keys(expected).filter(file => file in recorded && recorded[file] !== expected[file]).map(file => `${CONCEPT_FOLDER}/${file} differs from ${GENERATED_FILES.factory.path}`)
  const extra = Object.keys(recorded).filter(file => !(file in expected)).map(file => `${CONCEPT_FOLDER}/${file} is no concept of ${GENERATED_FILES.factory.path}`)
  return [...missing, ...changed, ...extra].sort()
}

export function recordedConcepts(root: string): ConceptFiles {
  const folder = path.join(root, CONCEPT_FOLDER)
  if (!existsSync(folder))
    return {}
  return Object.fromEntries(readdirSync(folder).sort().map(file => [file, readFileSync(path.join(folder, file), 'utf8')]))
}

export function conceptGate(factoryText: string, recorded: ConceptFiles): { red: boolean, lines: string[] } {
  const stale = staleConceptFiles(conceptFiles(JSON.parse(factoryText) as object), recorded)
  if (stale.length === 0)
    return { red: false, lines: [`[contract:bump] ${CONCEPT_FOLDER}/ holds ${GENERATED_FILES.factory.path} concept by concept`] }
  return { red: true, lines: [`[contract:bump] ${CONCEPT_FOLDER}/ is stale against ${GENERATED_FILES.factory.path}: run pnpm ${GENERATED_FILES.factory.rebuild.join(' ')}`, ...stale.map(line => `  red ${line}`)] }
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
  return conceptGate(readFileSync(path.join(root, GENERATED_FILES.factory.path), 'utf8'), recordedConcepts(root))
}

export function bumpVerdict(gates: BumpGates): { exit: number, report: string } {
  const { lines, weaker, factory, concepts, reportContract } = gates
  const report = [...lines, ...(weaker === null ? [] : [weaker]), ...factory.lines, ...concepts.lines, ...reportContract.lines].join('\n')
  return { exit: weaker !== null || factory.red || concepts.red || reportContract.red ? 1 : 0, report }
}
