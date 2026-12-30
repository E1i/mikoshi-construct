import type { Measured, Refusal } from '../contract.js'
import type { ResetForm } from '../reset-date.js'
import { isUnmeasured } from '../contract.js'
import { RESET_FORMS } from '../reset-date.js'

export const PLACES = ['tree', 'provider', 'model', 'session', 'prompt'] as const

export type Place = (typeof PLACES)[number]

const PLACE_NAMES: ReadonlySet<string> = new Set(PLACES)

export type DescribedWord = string | readonly string[]

export type Conditions = Readonly<Record<string, string | number | boolean>>

export interface FieldAt {
  when: Conditions
  path: string
}

export interface FailureAt {
  when: Conditions
  text: string
  retryable: Conditions | null
}

export interface CommandAt extends FieldAt {
  id: string | null
  exit: string | null
  output: string | null
}

const COUNTS = ['input', 'cached', 'cacheWrite', 'output', 'reasoning'] as const
const TAKES = ['last', 'sum'] as const
const CACHED = ['inside', 'beside'] as const

export type CountPaths = Readonly<Record<(typeof COUNTS)[number], string>>

export interface UsageAt {
  when: Conditions
  take: (typeof TAKES)[number]
  cached: (typeof CACHED)[number]
  counts: CountPaths
}

export interface LimitWords {
  openings: readonly string[]
  reset: ResetForm | null
}

export interface StreamDescription {
  session: Measured<FieldAt>
  end: Measured<readonly Conditions[]>
  failure: Measured<FailureAt>
  commands: Measured<readonly CommandAt[]>
  writes: Measured<readonly FieldAt[]>
  usage: Measured<UsageAt>
  message: Measured<FieldAt>
  limit: Measured<LimitWords>
}

export interface FolderVariable {
  name: string
  subfolder: string
}

export interface FolderDescription {
  path: string
  variables: readonly FolderVariable[]
}

export interface ClientDescription {
  id: string
  program: string
  start: Measured<readonly DescribedWord[]>
  resume: Measured<readonly DescribedWord[]>
  version: Measured<readonly string[]>
  sandboxOff: Measured<readonly string[]>
  folder: Measured<FolderDescription>
  hosts: Measured<readonly string[]>
  prefixes: Measured<readonly string[]>
  stream: Measured<StreamDescription>
}

export const ENV_NAMES_OF_THE_CORE = [
  'PATH',
  'HOME',
  'TMPDIR',
  'LANG',
  'LC_',
  'PNPM_HOME',
  'XDG_CACHE_HOME',
  'XDG_DATA_HOME',
  'HTTPS_PROXY',
  'HTTP_PROXY',
  'NO_PROXY',
  'USER',
  'LOGNAME',
  'SHELL',
  'TERM',
  'GH_TOKEN',
  'GIT_CONFIG_GLOBAL',
  'NODE_EXTRA_CA_CERTS',
  'NODE_OPTIONS',
  'CONSTRUCT_',
] as const

const MOVES_MANY_CLIENTS = /^XDG_/
const PROGRAMS_THAT_RUN_ANOTHER = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'csh', 'tcsh', 'env', 'exec', 'eval', 'xargs', 'sudo', 'nohup', 'node', 'deno', 'bun', 'bunx', 'npx', 'npm', 'pnpm', 'yarn', 'python', 'python3', 'perl', 'ruby', 'osascript'])

const ID = /^[a-z0-9][a-z0-9-]*$/
const PROGRAM = /^[a-z0-9][\w.-]*$/i
const WORD = /^[\w./=:@%+,-]+$/
const PLACE_IN_A_WORD = /\{([^{}]*)\}/g
const FOLDER_PATH = /^[\w.-]+(?:\/[\w.-]+)*$/
const VARIABLE = /^[A-Z][A-Z0-9_]*$/
const PREFIX = /^[A-Z][A-Z0-9_]*_$/
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z](?:[a-z0-9-]*[a-z0-9])?$/
const FIELD_PATH = /^[A-Z_][\w-]*(?:\.[A-Z_][\w-]*)*$/i

type Fields = Readonly<Record<string, unknown>>
type Read<T> = (value: unknown, field: string) => T

class FieldRefused extends Error {
  constructor(field: string, why: string) {
    super(`${field} ${why}`)
  }
}

function under(parent: string, key: string): string {
  return parent === '' ? key : `${parent}.${key}`
}

function fieldsOf(value: unknown, field: string): Fields {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new FieldRefused(field === '' ? 'the description' : field, 'is not an object')
  return value as Fields
}

function knownFields(value: unknown, field: string, known: readonly string[]): Fields {
  const fields = fieldsOf(value, field)
  const unknown = Object.keys(fields).find(key => !known.includes(key))
  if (unknown !== undefined)
    throw new FieldRefused(under(field, unknown), `is not a field of a description; known: ${known.join(', ')}`)
  return fields
}

function given<T>(fields: Fields, parent: string, key: string, read: Read<T>): T {
  const field = under(parent, key)
  if (fields[key] === undefined)
    throw new FieldRefused(field, 'is not given')
  return read(fields[key], field)
}

function orNull<T>(fields: Fields, parent: string, key: string, read: Read<T>): T | null {
  return fields[key] === undefined ? null : given(fields, parent, key, read)
}

function measured<T>(fields: Fields, parent: string, key: string, read: Read<T>): Measured<T> {
  return fields[key] === undefined ? { unmeasured: `the description gives no ${under(parent, key)}` } : given(fields, parent, key, read)
}

function textLike(form: RegExp, what: string): Read<string> {
  return (value, field) => {
    if (typeof value !== 'string' || !form.test(value))
      throw new FieldRefused(field, `is not ${what}: ${JSON.stringify(value)}`)
    return value
  }
}

function oneOf<T extends string>(known: readonly T[]): Read<T> {
  return (value, field) => {
    const found = known.find(each => each === value)
    if (found === undefined)
      throw new FieldRefused(field, `is not one of ${known.join(', ')}: ${JSON.stringify(value)}`)
    return found
  }
}

function listOf<T>(read: Read<T>, atLeast = 1): Read<readonly T[]> {
  return (value, field) => {
    if (!Array.isArray(value) || value.length < atLeast)
      throw new FieldRefused(field, atLeast === 0 ? 'is not a list' : 'is not a list with an entry')
    return value.map((each, at) => read(each, `${field}[${at}]`))
  }
}

export function placesIn(words: readonly DescribedWord[]): Place[] {
  return words.flat().flatMap(word => [...word.matchAll(PLACE_IN_A_WORD)].map(([, name]) => name as Place))
}

export function withPlacesFilled(word: string, values: Partial<Record<Place, string>>): string {
  return word.replace(PLACE_IN_A_WORD, (whole, name: Place) => values[name] ?? whole)
}

const plainWord = textLike(WORD, 'a plain word; it holds no place and no shell character')

function wordWithPlaces(value: unknown, field: string): string {
  if (typeof value !== 'string')
    throw new FieldRefused(field, `is not a word: ${JSON.stringify(value)}`)
  const unknown = [...value.matchAll(PLACE_IN_A_WORD)].map(([, name]) => name!).find(name => !PLACE_NAMES.has(name))
  if (unknown !== undefined)
    throw new FieldRefused(field, `names the place {${unknown}}; known: ${PLACES.join(', ')}`)
  if (!WORD.test(value.replace(PLACE_IN_A_WORD, '_')))
    throw new FieldRefused(field, `holds a shell character: ${JSON.stringify(value)}`)
  return value
}

const MAY_HAVE_NO_VALUE: readonly Place[] = ['provider', 'model']

function describedWord(value: unknown, field: string): DescribedWord {
  if (!Array.isArray(value)) {
    const word = wordWithPlaces(value, field)
    const mayBeEmpty = placesIn([word]).find(place => MAY_HAVE_NO_VALUE.includes(place))
    if (mayBeEmpty !== undefined)
      throw new FieldRefused(field, `holds {${mayBeEmpty}}, which has no value when no model is named, so it stands in a group: ["-m", "{model}"]`)
    return word
  }
  const group = listOf(wordWithPlaces)(value, field)
  const places = placesIn(group)
  if (places.length === 0 || places.some(place => !MAY_HAVE_NO_VALUE.includes(place)))
    throw new FieldRefused(field, `is a group, which is left out with no model named, so it holds only ${MAY_HAVE_NO_VALUE.map(place => `{${place}}`).join(' or ')}`)
  return group
}

function wordsHolding(needed: readonly Place[], barred: readonly Place[] = []): Read<readonly DescribedWord[]> {
  return (value, field) => {
    const words = listOf(describedWord)(value, field)
    const places = placesIn(words)
    const missing = needed.find(place => !places.includes(place))
    if (missing !== undefined)
      throw new FieldRefused(field, `holds no word with {${missing}}`)
    const wrong = barred.find(place => places.includes(place))
    if (wrong !== undefined)
      throw new FieldRefused(field, `holds {${wrong}}, which has no value there: the client names its session itself`)
    return words
  }
}

function programName(value: unknown, field: string): string {
  const program = textLike(PROGRAM, 'the bare name of a program, with no path')(value, field)
  if (PROGRAMS_THAT_RUN_ANOTHER.has(program.toLowerCase()))
    throw new FieldRefused(field, `names ${program}, a shell or a program that runs another, and not the client`)
  return program
}

function folderPath(value: unknown, field: string): string {
  const folder = textLike(FOLDER_PATH, 'a folder under the one that holds it')(value, field)
  if (folder.split('/').some(part => part === '.' || part === '..'))
    throw new FieldRefused(field, `leaves the folder that holds it: ${folder}`)
  return folder
}

function subfolder(value: unknown, field: string): string {
  return value === '' ? '' : folderPath(value, field)
}

function folderVariable(value: unknown, field: string): string {
  const name = textLike(VARIABLE, 'the name of a variable')(value, field)
  if (!MOVES_MANY_CLIENTS.test(name) && ENV_NAMES_OF_THE_CORE.some(own => own.endsWith('_') ? name.startsWith(own) : name === own))
    throw new FieldRefused(field, `names ${name}, which the core sets itself`)
  return name
}

function variableOfTheFolder(value: unknown, field: string): FolderVariable {
  const fields = knownFields(value, field, ['name', 'subfolder'])
  return { name: given(fields, field, 'name', folderVariable), subfolder: given(fields, field, 'subfolder', subfolder) }
}

function folderOf(value: unknown, field: string): FolderDescription {
  const fields = knownFields(value, field, ['path', 'variables'])
  return { path: given(fields, field, 'path', folderPath), variables: given(fields, field, 'variables', listOf(variableOfTheFolder)) }
}

function prefixOf(value: unknown, field: string): string {
  const prefix = textLike(PREFIX, 'a prefix of variables that ends with an underscore')(value, field)
  const caught = ENV_NAMES_OF_THE_CORE.find(own => own.startsWith(prefix.slice(0, -1)) || (own.endsWith('_') && prefix.startsWith(own)))
  if (caught !== undefined)
    throw new FieldRefused(field, `is ${prefix}, which takes in ${caught} of the core`)
  return prefix
}

const fieldPath = textLike(FIELD_PATH, 'a path of field names joined by dots')

function conditionsOf(value: unknown, field: string): Conditions {
  const fields = fieldsOf(value, field)
  for (const [path, equal] of Object.entries(fields)) {
    fieldPath(path, under(field, path))
    if (!['string', 'number', 'boolean'].includes(typeof equal))
      throw new FieldRefused(under(field, path), 'is not equal to a text, a number, true or false')
  }
  return fields as Conditions
}

function namedConditions(value: unknown, field: string): Conditions {
  const conditions = conditionsOf(value, field)
  if (Object.keys(conditions).length === 0)
    throw new FieldRefused(field, 'names no condition, so every event would meet it')
  return conditions
}

function sessionAt(value: unknown, field: string): FieldAt {
  const fields = knownFields(value, field, ['when', 'path'])
  return { when: given(fields, field, 'when', conditionsOf), path: given(fields, field, 'path', fieldPath) }
}

function fieldAt(value: unknown, field: string): FieldAt {
  const fields = knownFields(value, field, ['when', 'path'])
  return { when: given(fields, field, 'when', namedConditions), path: given(fields, field, 'path', fieldPath) }
}

function commandAt(value: unknown, field: string): CommandAt {
  const fields = knownFields(value, field, ['when', 'path', 'id', 'exit', 'output'])
  return {
    when: given(fields, field, 'when', namedConditions),
    path: given(fields, field, 'path', fieldPath),
    id: orNull(fields, field, 'id', fieldPath),
    exit: orNull(fields, field, 'exit', fieldPath),
    output: orNull(fields, field, 'output', fieldPath),
  }
}

function failureAt(value: unknown, field: string): FailureAt {
  const fields = knownFields(value, field, ['when', 'text', 'retryable'])
  return {
    when: given(fields, field, 'when', namedConditions),
    text: given(fields, field, 'text', fieldPath),
    retryable: orNull(fields, field, 'retryable', namedConditions),
  }
}

function countPaths(value: unknown, field: string): CountPaths {
  const fields = knownFields(value, field, COUNTS)
  return Object.fromEntries(COUNTS.map(count => [count, given(fields, field, count, fieldPath)])) as CountPaths
}

function usageAt(value: unknown, field: string): UsageAt {
  const fields = knownFields(value, field, ['when', 'take', 'cached', 'counts'])
  return {
    when: given(fields, field, 'when', namedConditions),
    take: given(fields, field, 'take', oneOf(TAKES)),
    cached: given(fields, field, 'cached', oneOf(CACHED)),
    counts: given(fields, field, 'counts', countPaths),
  }
}

function limitWords(value: unknown, field: string): LimitWords {
  const fields = knownFields(value, field, ['openings', 'reset'])
  return {
    openings: given(fields, field, 'openings', listOf(textLike(/\S/, 'a text'))),
    reset: orNull(fields, field, 'reset', oneOf(RESET_FORMS)),
  }
}

function streamOf(value: unknown, field: string): StreamDescription {
  const fields = knownFields(value, field, ['session', 'end', 'failure', 'commands', 'writes', 'usage', 'message', 'limit'])
  return {
    session: measured(fields, field, 'session', sessionAt),
    end: measured(fields, field, 'end', listOf(namedConditions)),
    failure: measured(fields, field, 'failure', failureAt),
    commands: measured(fields, field, 'commands', listOf(commandAt, 0)),
    writes: measured(fields, field, 'writes', listOf(fieldAt, 0)),
    usage: measured(fields, field, 'usage', usageAt),
    message: measured(fields, field, 'message', fieldAt),
    limit: measured(fields, field, 'limit', limitWords),
  }
}

function refuseSandboxWordsLeftOut({ start, resume, sandboxOff }: ClientDescription): void {
  if (isUnmeasured(sandboxOff))
    return
  for (const [field, words] of Object.entries({ start, resume })) {
    const missing = isUnmeasured(words) ? undefined : sandboxOff.find(word => !words.includes(word))
    if (missing !== undefined)
      throw new FieldRefused('sandboxOff', `names ${missing}, which ${field} does not hold, so the client would start with its own sandbox on`)
  }
}

function descriptionOf(value: unknown): ClientDescription {
  const fields = knownFields(value, '', ['id', 'program', 'start', 'resume', 'version', 'sandboxOff', 'folder', 'hosts', 'prefixes', 'stream'])
  const description: ClientDescription = {
    id: given(fields, '', 'id', textLike(ID, 'an id of small letters, digits and hyphens')),
    program: given(fields, '', 'program', programName),
    start: measured(fields, '', 'start', wordsHolding(['prompt'], ['session'])),
    resume: measured(fields, '', 'resume', wordsHolding(['session', 'prompt'])),
    version: measured(fields, '', 'version', listOf(plainWord)),
    sandboxOff: measured(fields, '', 'sandboxOff', listOf(plainWord, 0)),
    folder: measured(fields, '', 'folder', folderOf),
    hosts: measured(fields, '', 'hosts', listOf(textLike(HOST, 'a plain host name'), 0)),
    prefixes: measured(fields, '', 'prefixes', listOf(prefixOf, 0)),
    stream: measured(fields, '', 'stream', streamOf),
  }
  refuseSandboxWordsLeftOut(description)
  return description
}

export function parsedDescription(value: unknown): ClientDescription | Refusal {
  try {
    return descriptionOf(value)
  }
  catch (error) {
    if (error instanceof FieldRefused)
      return { kind: 'refused', reason: error.message }
    throw error
  }
}
