import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { recordedFactory } from '../../contract/factory/by-concept.js'
import { decided } from '../../contract/factory/modules.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')

interface Layer {
  modules: readonly string[]
  ordered: boolean
}

const NODES = ['node-answer', 'node-close', 'node-launch', 'node-merge', 'node-restart', 'node-review', 'node-update', 'node-witness']

const TARGET_LAYERS: readonly Layer[] = [
  { modules: ['layout', 'command-registry', 'ui', 'ports'], ordered: true },
  { modules: ['events', 'bus'], ordered: true },
  { modules: ['card', 'project', 'model', 'plan', 'decisions', 'quality', 'intake', 'rules', 'pr', 'session', 'ladder'], ordered: true },
  { modules: NODES, ordered: false },
  { modules: ['cli', 'atlas', 'release', 'cost', 'window', 'board'], ordered: true },
]

const TOOLS = ['contract-generator']

interface RecordedModule {
  may_use: string[]
  status: string
}

const MODULES = (recordedFactory(REPO_ROOT) as { modules: { modules: Record<string, RecordedModule> } }).modules.modules

const PLACES = new Map(TARGET_LAYERS.flatMap(({ modules, ordered }, layer) => modules.map((id, position) => [id, { layer, position, ordered }] as const)))

function isBelow(user: string, used: string): boolean {
  const [from, to] = [PLACES.get(user)!, PLACES.get(used)!]
  return to.layer < from.layer || (to.layer === from.layer && from.ordered && to.position < from.position)
}

const graphModules = Object.entries(MODULES).filter(([, spec]) => spec.status !== 'tool').map(([id]) => id)

describe('every module of the factory graph is placed in its layer', () => {
  it('no module of the factory graph is undecided', () => {
    expect(Object.entries(MODULES).filter(([, spec]) => spec.status === 'undecided').map(([id]) => id)).toEqual([])
    expect(TOOLS.map(id => MODULES[id]?.status)).toEqual(TOOLS.map(() => 'tool'))
  })

  it('may_use reaches only lower layers and earlier modules of the same layer', () => {
    expect(graphModules.filter(id => !PLACES.has(id))).toEqual([])
    expect([...PLACES.keys()].filter(id => MODULES[id] === undefined)).toEqual([])
    const upward = graphModules.flatMap(id => MODULES[id]!.may_use.filter(used => !PLACES.has(used) || !isBelow(id, used)).map(used => `${id} -> ${used}`))
    const nodeToNode = NODES.flatMap(id => MODULES[id]!.may_use.filter(used => NODES.includes(used)).map(used => `${id} -> ${used}`))

    expect(upward).toEqual([])
    expect(nodeToNode).toEqual([])
  })

  it('a placed module may use only the modules named for it, and a name above or beside it is refused', () => {
    expect(decided('bus', ['ports']).may_use).toEqual(['ports'])
    expect(() => decided('bus', ['ports', 'card'])).toThrow('bus may use only the modules below it in the layers, not card')
    expect(() => decided('ports', ['ports'])).toThrow('not ports')
    expect(() => decided('node-merge', ['node-review'])).toThrow('not node-review')
    expect(() => decided('nowhere', [])).toThrow('nowhere is in no layer of the module graph')
  })
})
