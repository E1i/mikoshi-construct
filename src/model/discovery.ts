import type { EngramPlace } from '../../scripts/core/layout/factory-paths.js'
import type { CommandReading } from '../detect/git.js'
import type { RepositoryFiles } from '../detect/repository-files.js'
import type { ReadModule, ResolveImport } from './channels.js'
import type { SpecifierTargets } from './imports/specifiers.js'
import type { ModuleReading } from './scan.js'
import type { CommandSource, Component, Mechanics, Relation, RepositoryModel } from './schema.js'
import path from 'node:path'
import { engramFile } from '../../scripts/core/layout/factory-paths.js'
import { readHead, readTrackedFiles } from '../detect/git.js'
import { fileChannels } from './channels.js'
import { discoverContours } from './contours.js'
import { discoverEntries } from './entries/index.js'
import { importReaderFor } from './imports/index.js'
import { readPathAliases } from './imports/path-aliases.js'
import { readWorkspaces } from './imports/workspaces.js'
import { MECHANICS_FILE, MODEL_FILE, MODEL_VERSION, parseMechanicsDocument } from './schema.js'
import { modelRecordText, readModel } from './write.js'

export interface GitReadings {
  head: CommandReading
  tracked: CommandReading
}

export interface EngramText {
  path: string
  text: string
}

const RESOLVED_EXTENSIONS: Record<string, string[]> = {
  '.js': ['.ts', '.tsx', '.js', '.jsx'],
  '.jsx': ['.tsx', '.jsx'],
  '.mjs': ['.mts', '.mjs'],
  '.cjs': ['.cts', '.cjs'],
}
const IMPLICIT_SUFFIXES = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '/index.ts', '/index.tsx', '/index.js']
const FULL_SHA = /^[0-9a-f]{40,64}$/

function compare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function sourceOf(reading: CommandReading): CommandSource {
  return { command: reading.command, exit: reading.exit, effects: reading.effects }
}

export function readGit(root: string): GitReadings {
  return { head: readHead(root), tracked: readTrackedFiles(root) }
}

function candidates(target: string): string[] {
  const extension = path.posix.extname(target)
  const swapped = (RESOLVED_EXTENSIONS[extension] ?? []).map(replacement => `${target.slice(0, -extension.length)}${replacement}`)
  return [target, ...swapped, ...IMPLICIT_SUFFIXES.map(suffix => `${target}${suffix}`)]
}

interface Resolution {
  tracked: Set<string>
  nonRelative: SpecifierTargets[]
}

function targetsOf(from: string, specifier: string, resolution: Resolution): string[] | null {
  if (specifier.startsWith('.'))
    return [path.posix.normalize(path.posix.join(path.posix.dirname(from), specifier))]
  for (const targets of resolution.nonRelative) {
    const found = targets(from, specifier)
    if (found != null)
      return found
  }
  return null
}

function resolve(targets: string[], tracked: Set<string>): string | null {
  return targets.flatMap(candidates).find(candidate => tracked.has(candidate)) ?? null
}

interface ComponentReading {
  component: Component
  relations: Relation[]
  module: ReadModule | null
}

function readComponent(repository: RepositoryFiles, file: string, resolution: Resolution): ComponentReading {
  const reader = importReaderFor(file)
  if (reader === undefined)
    return { component: { id: file, path: file, relations: 'unknown', reason: 'type-not-scanned' }, relations: [], module: null }
  const source = repository.textInsideRoot(file)
  if (source == null)
    return { component: { id: file, path: file, relations: 'unknown', reason: 'unreadable' }, relations: [], module: null }
  const reading = reader.read(source)
  return { component: { id: file, path: file, relations: 'found' }, relations: relationsOf(reading, file, resolution), module: { path: file, reading } }
}

function importResolver(resolution: Resolution): ResolveImport {
  return (from, specifier) => {
    const targets = targetsOf(from, specifier, resolution)
    return targets == null ? null : resolve(targets, resolution.tracked)
  }
}

function relationsOf(reading: ModuleReading, file: string, resolution: Resolution): Relation[] {
  const relations: Relation[] = []
  const owners = new Map<string, { to: string | null, specifier: string }>()
  for (const entry of reading.imports) {
    const targets = targetsOf(file, entry.specifier, resolution)
    if (targets == null)
      continue
    const to = resolve(targets, resolution.tracked)
    relations.push({ from: file, to, kind: 'imports', specifier: entry.specifier, status: to == null ? 'unknown' : 'found', source: { path: file, line: entry.line } })
    for (const name of [...entry.bindings, ...entry.namespaces])
      owners.set(name, { to, specifier: entry.specifier })
  }
  for (const call of reading.calls) {
    const owner = owners.get(call.name)
    if (owner === undefined)
      continue
    relations.push({ from: file, to: owner.to, kind: 'calls', specifier: owner.specifier, status: owner.to == null ? 'unknown' : 'found', source: { path: file, line: call.line } })
  }
  return relations
}

function relationKey(relation: Relation): string {
  return [relation.from, String(relation.source.line).padStart(9, '0'), relation.kind, relation.specifier, relation.to ?? ''].join('\u0000')
}

export function discoverMechanics(repository: RepositoryFiles, readings: GitReadings): Mechanics {
  const sha = readings.head.stdout.trim()
  const shaFound = readings.head.exit === 0 && FULL_SHA.test(sha)
  const treeFound = readings.tracked.exit === 0
  const files = treeFound ? readings.tracked.stdout.split('\0').filter(file => file !== '') : []
  const tracked = new Set(files)
  const readFile = (file: string): string | null => tracked.has(file) ? repository.textInsideRoot(file) : null
  const resolution: Resolution = { tracked, nonRelative: [readPathAliases(tracked, readFile), readWorkspaces(files, readFile)] }
  const read = [...files].sort(compare).map(file => readComponent(repository, file, resolution))
  const components: Component[] = read.map(reading => reading.component)
  const modules = read.flatMap(reading => reading.module == null ? [] : [reading.module])
  const unique = new Map<string, Relation>()
  for (const relation of [...read.flatMap(reading => reading.relations), ...discoverEntries(files, readFile), ...fileChannels(modules, importResolver(resolution))])
    unique.set(relationKey(relation), relation)
  return {
    identity: { sha: shaFound ? sha : null, status: shaFound ? 'found' : 'unknown', source: sourceOf(readings.head) },
    tree: { status: treeFound ? 'found' : 'unknown', source: sourceOf(readings.tracked) },
    contours: treeFound ? discoverContours(path.basename(path.resolve(repository.root.given)), files, readFile, target => resolve([target], tracked)) : [],
    components,
    relations: [...unique.entries()].sort(([left], [right]) => compare(left, right)).map(([, relation]) => relation),
  }
}

function emptyModel(): RepositoryModel {
  return { modelVersion: MODEL_VERSION, facts: [], claims: [], hypotheses: [], stages: [], nodes: [], links: [] }
}

function withoutMechanics(model: RepositoryModel): RepositoryModel {
  const tracked = { ...model }
  delete tracked.mechanics
  return tracked
}

function mechanicsText(mechanics: Mechanics): string {
  const source = `${JSON.stringify({ modelVersion: MODEL_VERSION, mechanics }, null, 2)}\n`
  parseMechanicsDocument(source, MECHANICS_FILE)
  return source
}

function readMechanics(repository: RepositoryFiles): Mechanics | null {
  if (!repository.exists(MECHANICS_FILE))
    return null
  const source = repository.text(MECHANICS_FILE)
  if (source == null)
    throw new Error(`${MECHANICS_FILE} is there and cannot be read: make it a readable file and run this again.`)
  return parseMechanicsDocument(source, MECHANICS_FILE)
}

export function engramFolder(root: string, place: EngramPlace): string {
  return path.dirname(engramFile(root, place))
}

export function engramFiles(engram: RepositoryFiles, repository: RepositoryFiles, place: Pick<EngramPlace, 'attached'>, mechanics: Mechanics): EngramText[] {
  const existing = { ...withoutMechanics(readModel(engram) ?? emptyModel()), modelVersion: MODEL_VERSION }
  const model = path.join(engram.root.given, MODEL_FILE)
  if (place.attached)
    return [{ path: model, text: modelRecordText({ ...existing, mechanics }) }]
  return [
    { path: model, text: modelRecordText(existing) },
    { path: path.join(path.resolve(repository.root.given), MECHANICS_FILE), text: mechanicsText(mechanics) },
  ]
}

export function readEngram(engram: RepositoryFiles, repository: RepositoryFiles, place: Pick<EngramPlace, 'attached'>): RepositoryModel | null {
  const model = readModel(engram)
  if (model == null || place.attached)
    return model
  const mechanics = readMechanics(repository)
  return mechanics == null ? withoutMechanics(model) : { ...model, mechanics }
}
