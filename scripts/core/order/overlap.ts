import type { ContentionArea, Declarations, MayUse, ModuleDeclaration } from '../declarations.js'
import { matches, ownershipOf, readDeclarations } from '../declarations.js'

export interface OverlapDeclarations {
  modules: readonly ModuleDeclaration[]
  contention: readonly ContentionArea[]
  derived: readonly string[]
}

export const NO_DECLARATIONS: OverlapDeclarations = { modules: [], contention: [], derived: [] }

export function overlapDeclarationsOf(declarations: Pick<Declarations, 'modules' | 'contention' | 'generated'>): OverlapDeclarations {
  return { modules: declarations.modules, contention: declarations.contention, derived: rebuiltOnUpdatePaths(declarations.generated) }
}

function rebuiltOnUpdatePaths(generated: Declarations['generated']): string[] {
  return generated.filter(row => row.rebuiltOnUpdate && row.rebuild !== null).map(row => row.path)
}

export function orderDeclarationsAt(root: string): OverlapDeclarations {
  return overlapDeclarationsOf(readDeclarations(root))
}

export function effectivePaths(paths: Iterable<string>, declarations: OverlapDeclarations): string[] {
  return [...new Set(paths)].filter(file => !declarations.derived.includes(file)).sort()
}

export function areasOf(paths: Iterable<string>, declarations: OverlapDeclarations): string[] {
  const files = effectivePaths(paths, declarations)
  return declarations.contention.filter(area => files.some(file => area.paths.some(entry => matches(entry, file)))).map(area => area.id).sort()
}

export function modulesOf(paths: Iterable<string>, declarations: OverlapDeclarations): string[] {
  return [...new Set(effectivePaths(paths, declarations).flatMap((file) => {
    const owner = ownershipOf(declarations.modules, file).owner
    return owner === null ? [] : [owner]
  }))].sort()
}

export function overlaps(a: Iterable<string>, b: Iterable<string>, declarations: OverlapDeclarations): boolean {
  const left = effectivePaths(a, declarations)
  const right = new Set(effectivePaths(b, declarations))
  if (left.some(file => right.has(file)))
    return true
  const leftAreas = areasOf(left, declarations)
  return areasOf(right, declarations).some(area => leftAreas.includes(area))
}

export type ModuleUses = readonly Pick<MayUse, 'module' | 'may_use'>[]

export interface SessionOrder {
  declarations: OverlapDeclarations
  uses: ModuleUses
}

export function sessionOrderAt(root: string): SessionOrder {
  const read = readDeclarations(root)
  return { declarations: overlapDeclarationsOf(read), uses: read.mayUse }
}

export function adjacentModules(a: string, b: string, uses: ModuleUses): boolean {
  const usesOf = (module: string): readonly string[] => uses.find(row => row.module === module)?.may_use ?? []
  return a === b || usesOf(a).includes(b) || usesOf(b).includes(a)
}

export function sameOrAdjacentModules(a: Iterable<string>, b: Iterable<string>, declarations: OverlapDeclarations, uses: ModuleUses): boolean {
  const right = modulesOf(b, declarations)
  return modulesOf(a, declarations).some(left => right.some(module => adjacentModules(left, module, uses)))
}

export function compatibleCards(ended: Iterable<string>, next: Iterable<string>, declarations: OverlapDeclarations, uses: ModuleUses): boolean {
  const left = [...ended]
  const right = [...next]
  return !overlaps(left, right, declarations) && sameOrAdjacentModules(left, right, declarations, uses)
}

export interface FreedSession {
  cardId: number
  session: string
  touches: readonly string[]
  atContextLine: boolean
}

export interface NextCard {
  cardId: number
  touches: readonly string[]
}

export type SessionNext
  = { kind: 'take', cardId: number }
    | { kind: 'end', reason: 'context-line' | 'no-compatible-card' }

export function sessionTaking(card: NextCard, freed: readonly FreedSession[], declarations: OverlapDeclarations, uses: ModuleUses): FreedSession | null {
  return freed.find(session => session.cardId !== card.cardId && !session.atContextLine && compatibleCards(session.touches, card.touches, declarations, uses)) ?? null
}

export function sessionNext(ended: FreedSession, queued: readonly NextCard[], declarations: OverlapDeclarations, uses: ModuleUses): SessionNext {
  if (ended.atContextLine)
    return { kind: 'end', reason: 'context-line' }
  const next = queued.find(card => sessionTaking(card, [ended], declarations, uses) !== null)
  return next === undefined ? { kind: 'end', reason: 'no-compatible-card' } : { kind: 'take', cardId: next.cardId }
}
