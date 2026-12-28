import type { RepositoryFiles } from '../detect/repository-files.js'
import type { Fact } from './schema.js'
import type { FactEvaluation } from './state.js'
import type { ReportedFile } from './test-report.js'
import path from 'node:path'
import { matchesAnyGlob } from './glob.js'
import { parseTestReport, wasExecuted } from './test-report.js'

export function surfaceOf(fact: Fact, files: RepositoryFiles, constructPaths: ReadonlySet<string>): string[] {
  return files.list().filter(file => file !== fact.path && !constructPaths.has(file) && matchesAnyGlob(file, fact.surface ?? []))
}

function isMapped(entry: ReportedFile): boolean {
  return !path.isAbsolute(entry.file) && !entry.file.startsWith('../')
}

function reportIsNewerThan(surface: readonly string[], reportFile: string, files: RepositoryFiles): boolean {
  const reportedAt = files.modifiedAt(reportFile)
  if (reportedAt == null)
    return false
  return surface.every((file) => {
    const modifiedAt = files.modifiedAt(file)
    return modifiedAt != null && modifiedAt < reportedAt
  })
}

export function evaluateCoverage(fact: Fact, files: RepositoryFiles, constructPaths: readonly string[]): FactEvaluation {
  const report = parseTestReport(fact.format ?? 'vitest-json', files.root, files.text(fact.path))
  if ('unreadable' in report)
    return 'unevaluable'
  const surface = surfaceOf(fact, files, new Set(constructPaths))
  if (surface.length === 0)
    return 'unevaluable'
  if (!reportIsNewerThan(surface, fact.path, files))
    return 'unevaluable'
  const inSurface = new Set(surface)
  if (report.files.some(entry => wasExecuted(entry) && inSurface.has(entry.file)))
    return 'holds'
  if (!report.files.every(isMapped))
    return 'unevaluable'
  return 'does-not-hold'
}
