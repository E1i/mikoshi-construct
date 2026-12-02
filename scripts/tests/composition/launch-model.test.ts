import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { REPO_ROOT } from '../../composition/files.js'
import { parseCompositionModel } from '../../composition/model.js'

const MODEL_FILE = 'architecture/composition/launch.yaml'
const DOC_FILE = 'architecture/composition/launch.md'
const NAMED_PATHS = [
  'scripts/nodes/launch/launch-worker.ts',
  'scripts/nodes/launch/continuation.ts',
  'scripts/nodes/launch/launch-starter.ts',
  'scripts/nodes/launch/launch-root.ts',
]

const textOf = (file: string): string => readFileSync(path.join(REPO_ROOT, file), 'utf8')

describe('launch composition model', () => {
  it('the launch composition model names the continuation, the decision point, the starter and the root, and its doc carries the block', () => {
    const source = textOf(MODEL_FILE)
    const model = parseCompositionModel(source, MODEL_FILE)
    expect(model.id).toBe('launch')
    expect(model.doc).toBe(DOC_FILE)
    expect(model.nodes.map(node => node.path)).toEqual(expect.arrayContaining(NAMED_PATHS))
    const doc = textOf(DOC_FILE)
    expect(doc).toContain('<!-- composition:launch -->')
    expect(doc).toContain('<!-- /composition:launch -->')
  })

  it('routes the continuation back to the starter of the same card and the result to that card\'s own pull request', () => {
    const model = parseCompositionModel(textOf(MODEL_FILE), MODEL_FILE)
    const pathOf = new Map(model.nodes.map(node => [node.id, node.path]))
    const routes = model.edges.filter(edge => pathOf.get(edge.from) === 'scripts/nodes/launch/continuation.ts').map(edge => pathOf.get(edge.to))
    expect(routes).toEqual(expect.arrayContaining(['scripts/nodes/launch/launch-starter.ts', 'scripts/nodes/launch/tree-pr.ts']))
  })
})
