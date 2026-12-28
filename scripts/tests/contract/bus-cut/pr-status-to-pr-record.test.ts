import { describe, expect, it } from 'vitest'
import { repositoryReport } from '../../../contract/module-graph/report.js'

const REPO_RUN_TIMEOUT = 180_000

const CORE_PR_STATUS = 'scripts/core/pr/pr-status.ts'
const PORTS_PR_STATUS = 'scripts/ports/pr-status.ts'
const VIOLATING_IMPORTS_AFTER_THE_MOVE = 1077

describe('the pure pr-status step lives in pr', () => {
  it('scripts/core/pr/pr-status.ts is held by pr and imports nothing from window or ports; ports/pr-status.ts is gone', { timeout: REPO_RUN_TIMEOUT }, () => {
    const report = repositoryReport()

    expect(report.files.find(({ file }) => file === CORE_PR_STATUS)?.holder).toBe('pr')
    expect(report.graph.imports.filter(({ from, to }) => from === CORE_PR_STATUS && (to.startsWith('scripts/window/') || to.startsWith('scripts/ports/')))).toEqual([])
    expect(report.files.some(({ file }) => file === PORTS_PR_STATUS)).toBe(false)
    expect(report.statistics.violatingImports).toBeLessThanOrEqual(VIOLATING_IMPORTS_AFTER_THE_MOVE)
  })
})
