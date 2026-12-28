import type { ModuleDeclaration } from '../../core/layout/declarations.js'
import path from 'node:path'
import { ownershipOf } from '../../core/layout/declarations.js'
import { generatorOf, isRebuiltOnUpdate } from '../../core/layout/generated-files.js'
import { isTestScope } from '../../policy/touch-scope.js'

export const UNKNOWN_CONTOUR = 'unknown'
const EVERY_FILE_UNDER = '/**'
const CHANGESETS = '.changeset/'

export interface CardContour {
  contour: string
  others: string[]
}

function placeOf(entry: string): string {
  return entry.endsWith(EVERY_FILE_UNDER) ? entry.slice(0, 1 - EVERY_FILE_UNDER.length) : entry
}

function folderOf(entry: string): string {
  return entry.endsWith(EVERY_FILE_UNDER) ? entry.slice(0, -EVERY_FILE_UNDER.length) : path.posix.dirname(entry)
}

function isCounted(entry: string): boolean {
  const place = placeOf(entry)
  return !isTestScope(entry) && !place.startsWith(CHANGESETS) && generatorOf(place) === null && !isRebuiltOnUpdate(place)
}

export function contourOfFile(file: string, modules: readonly ModuleDeclaration[]): string | null {
  return ownershipOf(modules, placeOf(file)).owner
}

function byFilesThenName(names: readonly string[]): string[] {
  const files = new Map<string, number>()
  for (const name of names)
    files.set(name, (files.get(name) ?? 0) + 1)
  return [...files].sort(([left, more], [right, less]) => less - more || (left < right ? -1 : 1)).map(([name]) => name)
}

export function cardContour(touches: readonly string[], creates: readonly string[], modules: readonly ModuleDeclaration[]): CardContour {
  const counted = [...new Set([...touches, ...creates])].filter(isCounted)
  const owners = counted.map(file => contourOfFile(file, modules)).filter(owner => owner !== null)
  const [contour, ...others] = byFilesThenName(owners.length > 0 ? owners : counted.map(folderOf))
  return { contour: contour ?? UNKNOWN_CONTOUR, others }
}
