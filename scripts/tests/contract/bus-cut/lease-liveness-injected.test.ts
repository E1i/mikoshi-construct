import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { repositoryReport } from '../../../contract/module-graph/report.js'
import { SILENT_MS } from '../../../supervisor/liveness-sites.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const LEASE = 'scripts/core/lease.ts'
const NODE = 'scripts/core/node.ts'
const LIVENESS_SITES = 'scripts/supervisor/liveness-sites.ts'
const COMPOSITION = 'scripts/supervisor/composition.ts'

describe('the lease takes its silence window from its caller', () => {
  it('repositoryReport() holds no import scripts/core/lease.ts -> scripts/supervisor/liveness-sites.ts', () => {
    const { graph } = repositoryReport()
    expect(graph.imports.filter(({ from, to }) => (from === LEASE || from === NODE) && to === LIVENESS_SITES)).toEqual([])
    expect(graph.imports.some(({ from, to }) => from === COMPOSITION && to === LIVENESS_SITES)).toBe(true)
  })

  it('the composition fills the node parts with the silence window of the liveness sites', () => {
    const composition = readFileSync(path.join(ROOT, COMPOSITION), 'utf8')
    expect(composition).toContain(`import { SILENT_MS } from './liveness-sites.js'`)
    expect(composition).toContain('export function nodeLiveness(): NodeLiveness {\n  return { silentMs: SILENT_MS }\n}')
    expect(SILENT_MS).toBeGreaterThan(0)
  })
})
