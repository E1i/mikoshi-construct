import { describe, expect, it } from 'vitest'
import { MODULE_GRAPH } from '../../../contract/factory/modules.js'
import { repositoryReport } from '../../../contract/module-graph/report.js'

const REPO_RUN_TIMEOUT = 180_000

const ADAPTERS = [
  'scripts/ports/git.ts',
  'scripts/ports/gh-account.ts',
  'scripts/ports/disk.ts',
  'scripts/ports/prompt-store.ts',
  'scripts/ports/client/contract.ts',
  'scripts/ports/client/role-policy.ts',
  'scripts/ports/client/codex/adapter.ts',
  'scripts/ports/host-fault.ts',
  'scripts/ports/host-thermal.ts',
  'scripts/ports/host/macos-thermal.ts',
]

const CONTOUR_READER = 'scripts/contract/contours.ts'

const DECLARED_IN_BUS = [
  'scripts/ports/worktree-home.ts',
]

const DECLARED_IN_NODE_ANSWER = ['scripts/ports/card-tree.ts']

const DECLARED_IN_QUALITY = ['scripts/ports/witnesses.ts']

const DECLARED_IN_PROJECT = ['scripts/ports/serve-record.ts', 'scripts/ports/shift-settings.ts', 'scripts/ports/prepare-tree.ts']

const DECLARED_IN_SESSION = ['scripts/ports/result.ts']

const COMPOSITION_ROOTS_IN_PORTS = ['scripts/ports/netwatch.ts', 'scripts/ports/task-start.ts']

const NODE_TO_ADAPTER = [
  ['scripts/nodes/review/review-trees.ts', 'scripts/ports/git.ts'],
  ['scripts/nodes/answer/answerer.ts', 'scripts/ports/client/contract.ts'],
  ['scripts/ladder/verdict.ts', CONTOUR_READER],
] as const

const PORTS_GRANTED_BY_D778 = ['card']

const NOT_ABOVE_PORTS = ['layout', 'command-registry', 'ui', 'ports']

describe('ports holds the adapters it merged in', () => {
  it('a node imports an adapter without a violation', { timeout: REPO_RUN_TIMEOUT }, () => {
    const report = repositoryReport()
    const imported = new Set(report.graph.imports.map(({ from, to }) => `${from} -> ${to}`))
    const violating = new Set(report.violations.map(({ from, to }) => `${from} -> ${to}`))

    for (const [node, adapter] of NODE_TO_ADAPTER) {
      expect(imported, `${node} imports ${adapter}`).toContain(`${node} -> ${adapter}`)
      expect(violating, `${node} -> ${adapter} is lawful`).not.toContain(`${node} -> ${adapter}`)
    }
  })

  it('ports owns the adapters and the contour reader, and carves out only what other modules declare', () => {
    const ports = MODULE_GRAPH.modules.ports

    expect(MODULE_GRAPH.modules['ports-adapters']).toBeUndefined()
    expect(ports?.status).toBe('decided')
    expect(ports?.may_use).toEqual(['layout', 'command-registry', 'ui'])
    expect(ports?.owns).toContain(CONTOUR_READER)
    expect([...ADAPTERS, CONTOUR_READER].filter(file => !ports?.contract.includes(file))).toEqual([])
    expect(ports?.owns.filter(glob => glob.startsWith('!scripts/ports/')).map(glob => glob.slice(1)).sort()).toEqual([...DECLARED_IN_BUS, ...DECLARED_IN_NODE_ANSWER, ...DECLARED_IN_QUALITY, ...DECLARED_IN_PROJECT, ...DECLARED_IN_SESSION, ...COMPOSITION_ROOTS_IN_PORTS].sort())
    expect(COMPOSITION_ROOTS_IN_PORTS.filter(file => MODULE_GRAPH.composition_roots.includes(file))).toEqual(COMPOSITION_ROOTS_IN_PORTS)
    expect(DECLARED_IN_BUS.filter(file => MODULE_GRAPH.modules.bus?.owns.includes(file))).toEqual(DECLARED_IN_BUS)
    expect(DECLARED_IN_NODE_ANSWER.filter(file => MODULE_GRAPH.modules['node-answer']?.owns.includes(file))).toEqual(DECLARED_IN_NODE_ANSWER)
    expect(DECLARED_IN_QUALITY.filter(file => MODULE_GRAPH.modules.quality?.owns.includes(file))).toEqual(DECLARED_IN_QUALITY)
    expect(DECLARED_IN_PROJECT.filter(file => MODULE_GRAPH.modules.project?.owns.includes(file))).toEqual(DECLARED_IN_PROJECT)
    expect(DECLARED_IN_SESSION.filter(file => MODULE_GRAPH.modules.session?.owns.includes(file))).toEqual(DECLARED_IN_SESSION)
  })

  it('the importers of the adapters are granted ports, and card keeps the ports grant D-778 gives it', () => {
    const granted = Object.entries(MODULE_GRAPH.modules).filter(([, spec]) => spec.may_use.includes('ports')).map(([id]) => id)

    expect(granted).toEqual(expect.arrayContaining(['node-answer', 'node-close', 'node-launch', 'node-merge', 'node-restart', 'node-review', 'node-update', 'node-witness', 'session', 'ladder', ...PORTS_GRANTED_BY_D778]))
    expect(granted.filter(id => NOT_ABOVE_PORTS.includes(id))).toEqual([])
  })
})
