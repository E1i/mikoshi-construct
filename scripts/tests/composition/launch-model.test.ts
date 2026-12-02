import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { REPO_ROOT } from '../../composition/files.js'
import { parseCompositionModel } from '../../composition/model.js'

const MODEL_FILE = 'architecture/composition/launch.yaml'
const DOC_FILE = 'architecture/composition/launch.md'
const LAUNCH_NODE = 'scripts/nodes/launch/launch-worker.ts'
const NAMED_PATHS = [
  LAUNCH_NODE,
  'scripts/nodes/launch/continuation.ts',
  'scripts/nodes/launch/launch-starter.ts',
  'scripts/nodes/launch/launch-root.ts',
]
const READERS = [
  'scripts/nodes/launch/continuation.ts',
  'scripts/nodes/launch/report-collect.ts',
  'scripts/nodes/launch/body-amend.ts',
]
const STOP_ENDED_ROUTES = [
  'continueAtContextLine',
  'continueAfterOverspend',
  'relaunchAfterTheReset',
  'waitForTheReset',
  'waitForApproval',
  'publishAtEddiesWarn',
  'publishACommit',
  'closeProbeByReport',
  'body amended since the start',
]

const textOf = (file: string): string => readFileSync(path.join(REPO_ROOT, file), 'utf8')
const launchModel = () => parseCompositionModel(textOf(MODEL_FILE), MODEL_FILE)
const pathsById = () => new Map(launchModel().nodes.map(node => [node.id, node.path]))

describe('launch composition model', () => {
  it('the launch composition model names the continuation, the decision point, the starter and the root, and its doc carries the block', () => {
    const model = launchModel()
    expect(model.id).toBe('launch')
    expect(model.doc).toBe(DOC_FILE)
    expect(model.nodes.map(node => node.path)).toEqual(expect.arrayContaining(NAMED_PATHS))
    const doc = textOf(DOC_FILE)
    expect(doc).toContain('<!-- composition:launch -->')
    expect(doc).toContain('<!-- /composition:launch -->')
  })

  it('every route starts at the LaunchNode', () => {
    const pathOf = pathsById()
    const routes = launchModel().edges.filter(edge => edge.kind === 'route')
    expect(routes.length).toBeGreaterThan(0)
    expect(routes.map(edge => pathOf.get(edge.from))).toEqual(routes.map(() => LAUNCH_NODE))
  })

  it('the readers of what a session left route nothing and are only read by the LaunchNode', () => {
    const pathOf = pathsById()
    const edges = launchModel().edges
    expect(edges.filter(edge => READERS.includes(pathOf.get(edge.from) ?? ''))).toEqual([])
    const into = edges.filter(edge => READERS.includes(pathOf.get(edge.to) ?? ''))
    expect(into.map(edge => [pathOf.get(edge.from), edge.kind])).toEqual(into.map(() => [LAUNCH_NODE, 'wires']))
  })

  it('the routes out of the LaunchNode name every branch of stopEnded', () => {
    const pathOf = pathsById()
    const labels = launchModel().edges.filter(edge => edge.kind === 'route' && pathOf.get(edge.from) === LAUNCH_NODE).map(edge => edge.label ?? '')
    for (const branch of STOP_ENDED_ROUTES)
      expect(labels.some(label => label.includes(branch)), branch).toBe(true)
  })

  it('names no function production code does not call', () => {
    const source = textOf(MODEL_FILE)
    expect(source).not.toContain('exitReason')
    expect(source).not.toContain('continues(')
  })

  it('says a continued session reopens the same card in the same tree until #2645 and #2526 land', () => {
    const description = launchModel().description ?? ''
    expect(description).toContain('same card in the same tree')
    expect(description).toContain('#2645')
    expect(description).toContain('#2526')
    expect(description).toContain('its own tree, its own branch and its own pull request')
  })
})
