import { describe, expect, it } from 'vitest'
import { DRAWN, unusedPermissions } from '../../contract/factory/modules.js'
import { repositoryReport } from '../../contract/module-graph/report.js'

const REPO_RUN_TIMEOUT = 180_000

describe('a module may use only the modules it uses (D-1158)', () => {
  it('every permission of a decided module is used by an import', { timeout: REPO_RUN_TIMEOUT }, () => {
    const measured = repositoryReport().graph.modules

    expect(measured.length).toBeGreaterThan(0)
    expect(unusedPermissions(DRAWN, measured)).toEqual([])
  })

  it('a permission nobody uses is named by its module and the module it permits', () => {
    const drawn = {
      high: { may_use: ['middle', 'low'], status: 'decided' },
      middle: { may_use: ['low'], status: 'decided' },
      low: { may_use: [], status: 'decided' },
    } as const

    expect(unusedPermissions(drawn, [{ from: 'high', to: 'middle' }, { from: 'middle', to: 'low' }])).toEqual(['high -> low'])
    expect(unusedPermissions(drawn, [{ from: 'high', to: 'middle' }, { from: 'high', to: 'low' }, { from: 'low', to: 'middle' }])).toEqual(['middle -> low'])
  })
})
