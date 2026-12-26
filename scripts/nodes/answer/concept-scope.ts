import type { CardConcept, Importers, WidenedPath } from '../launch/tree-pr-widening.js'
import { CONCEPT_RULES, conceptWidening, NO_IMPORT_LINK, widenedPaths } from '../launch/tree-pr-widening.js'

export type { CardConcept, Importers } from '../launch/tree-pr-widening.js'
export { CONCEPT_WIDENING_REASON, conceptWidening, weightsTableAsOnMain, weightsTableLine } from '../launch/tree-pr-widening.js'

interface WidenedAndProbes {
  widened: WidenedPath[]
  probes: string[]
}

export interface AnswerScope extends WidenedAndProbes {
  outside: string[]
}

function importedByProbesNoMore(importers: Importers, widened: readonly string[], probes: readonly string[]): Importers {
  return new Map([...importers].map(([file, importing]) => [file, widened.includes(file) ? importing.filter(importer => !probes.includes(importer)) : importing]))
}

function linkedApartFromProbes(widened: readonly string[], concept: CardConcept, importers: Importers, suspects: readonly string[]): WidenedAndProbes {
  const listed = widenedPaths(widened, concept, CONCEPT_RULES, () => importedByProbesNoMore(importers, widened, suspects))
  const linked = new Set(listed.filter(each => each.reason !== NO_IMPORT_LINK).map(each => each.path))
  const probes = suspects.filter(file => !linked.has(file))
  return probes.length === suspects.length ? { widened: listed.filter(each => !probes.includes(each.path)), probes } : linkedApartFromProbes(widened, concept, importers, probes)
}

export function answerScope(touchedOutside: readonly string[], concept: CardConcept | null, importers: () => Importers, probesAmong: (files: readonly string[]) => string[]): AnswerScope {
  const { widened, outside } = concept === null ? { widened: [], outside: [...touchedOutside] } : conceptWidening(touchedOutside, concept, CONCEPT_RULES)
  const suspects = probesAmong([...outside, ...widened])
  const scope = concept === null || widened.length === 0 ? { widened: [], probes: suspects } : linkedApartFromProbes(widened, concept, importers(), suspects)
  return { ...scope, outside: outside.filter(file => !scope.probes.includes(file)) }
}
