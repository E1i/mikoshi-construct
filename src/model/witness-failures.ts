import type { RepositoryFiles } from '../detect/repository-files.js'
import type { Fact, RepositoryModel } from './schema.js'
import type { FactEvaluation, ModelEvidence } from './state.js'
import { surfaceOf } from './coverage.js'
import { failuresOf, parseTestReport } from './test-report.js'

function coveringTestsFailed(fact: Fact, files: RepositoryFiles, constructPaths: readonly string[]): boolean {
  const report = parseTestReport(fact.format ?? 'vitest-json', files.root, files.text(fact.path))
  if ('unreadable' in report)
    return false
  const surface = new Set(surfaceOf(fact, files, new Set(constructPaths)))
  return failuresOf(report).some(failure => surface.has(failure.file))
}

export function failedWitnesses(model: RepositoryModel, files: RepositoryFiles, evaluations: Record<string, FactEvaluation>, evidence: ModelEvidence): ReadonlySet<string> {
  if (evidence.reports !== 'read')
    return new Set()
  const { constructPaths } = evidence
  return new Set(model.facts
    .filter(fact => fact.kind === 'report-covers' && evaluations[fact.id] === 'holds' && coveringTestsFailed(fact, files, constructPaths))
    .map(fact => fact.id))
}
