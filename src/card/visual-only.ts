import path from 'node:path'
import { CHANGESET_COMPANION, entryScope, isTestOrGenerated, scopePath, under } from '../../scripts/policy/touch-scope.js'

export interface VisualAdapter {
  name: string
  styles: readonly string[]
  markup: readonly string[]
  logic: readonly string[]
}

export interface VisualChange {
  path: string
  lines: readonly string[] | null
}

export type VisualVerdict = { kind: 'visual', paths: string[] } | { kind: 'ordinary', why: string }

export const NO_VISUAL_ADAPTER = 'the repository declares no visual adapter'
const CHANGESET_SUFFIX = '.md'
const ANY_FILE_OF_A_SCOPE = 'any-file-of-the-scope'
const GEOMETRY_WITNESS = /`([^`]*\bgeometry-witness\.mjs\b[^`]*)`/
const WITNESS_ID = /^(W[1-9]\d*):/

function ordinary(why: string): VisualVerdict {
  return { kind: 'ordinary', why }
}

function isChangeset(entry: string): boolean {
  return entry === CHANGESET_COMPANION || (under(entry, scopePath(CHANGESET_COMPANION)) && entry.endsWith(CHANGESET_SUFFIX))
}

function standsAside(entry: string): boolean {
  return isTestOrGenerated(entry) || isChangeset(entry)
}

function samplesOf(entry: string): string[] {
  const scope = entryScope(entry)
  return scope.prefix ? [`${scope.path}/${ANY_FILE_OF_A_SCOPE}`, `${scope.path}/${ANY_FILE_OF_A_SCOPE}/${ANY_FILE_OF_A_SCOPE}`] : [scope.path]
}

function heldBy(entry: string, globs: readonly string[]): boolean {
  return samplesOf(entry).every(sample => globs.some(glob => path.matchesGlob(sample, glob)))
}

export function visualPaths(adapter: VisualAdapter | null, entries: readonly string[]): VisualVerdict {
  if (adapter === null)
    return ordinary(NO_VISUAL_ADAPTER)
  const judged = entries.filter(entry => !standsAside(entry))
  if (judged.length === 0)
    return ordinary(`nothing changes a path of the ${adapter.name} adapter`)
  const outside = judged.find(entry => !heldBy(entry, [...adapter.styles, ...adapter.markup]))
  return outside === undefined ? { kind: 'visual', paths: judged } : ordinary(`${outside} is outside the paths of the ${adapter.name} adapter`)
}

function logicIn(adapter: VisualAdapter, change: VisualChange): string | undefined {
  if (!heldBy(change.path, adapter.markup))
    return undefined
  return adapter.logic.find(pattern => change.lines?.some(line => new RegExp(pattern).test(line)))
}

export function visualOnly(adapter: VisualAdapter | null, changes: readonly VisualChange[]): VisualVerdict {
  const verdict = visualPaths(adapter, changes.map(change => change.path))
  if (adapter === null || verdict.kind === 'ordinary')
    return verdict
  for (const change of changes.filter(each => verdict.paths.includes(each.path))) {
    if (change.lines === null)
      return ordinary(`the changed lines of ${change.path} could not be read`)
    const pattern = logicIn(adapter, change)
    if (pattern !== undefined)
      return ordinary(`a changed line of ${change.path} holds ${pattern}, which the ${adapter.name} adapter marks as logic`)
  }
  return verdict
}

export function geometryWitnessOf(witnesses: readonly string[]): string | null {
  for (const witness of witnesses) {
    const command = GEOMETRY_WITNESS.exec(witness)?.[1]
    if (command !== undefined)
      return WITNESS_ID.exec(witness.trim())?.[1] ?? command.trim()
  }
  return null
}

export function visualLineOf(adapter: VisualAdapter | null, entries: readonly string[], witnesses: readonly string[]): string | null {
  const geometry = geometryWitnessOf(witnesses)
  if (adapter === null || geometry === null || visualPaths(adapter, entries).kind === 'ordinary')
    return null
  return `visual: ${adapter.name} — local gate: the repository's style lint and the affected tests, the full quality stays in CI — geometry witness: ${geometry}, its shots kept in the card's tree and named in the pull request`
}

export function withVisualLine(task: string, line: string | null): string {
  return line === null ? task : `${task.trimEnd()}\n\n${line}`
}
