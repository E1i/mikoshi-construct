import { isRegisteredDerived, pathsOutside } from '../../policy/touch-scope.js'

export interface WidenScope {
  readonly touches: readonly string[]
  readonly creates: readonly string[]
}

export interface QuestionWiden {
  readonly uncovered: string[]
  readonly widened: string[]
}

export type OutsideTouchesStop
  = | { readonly kind: 'regenerate', readonly twins: string[] }
    | { readonly kind: 'widen', readonly paths: string[] }

function sourcesOf(paths: readonly string[]): string[] {
  return paths.filter(file => !isRegisteredDerived(file))
}

export function questionWidenOf(scope: WidenScope | null, paths: readonly string[]): QuestionWiden {
  const widened = sourcesOf(paths)
  return { uncovered: scope === null ? widened : pathsOutside(scope.touches, scope.creates, widened), widened }
}

export function outsideTouchesStopOf(paths: readonly string[]): OutsideTouchesStop {
  const sources = sourcesOf(paths)
  return sources.length === 0 ? { kind: 'regenerate', twins: [...paths] } : { kind: 'widen', paths: sources }
}
