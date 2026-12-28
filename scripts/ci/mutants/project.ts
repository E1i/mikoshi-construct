import type TS from 'typescript'
import type { Graph } from '../layers.js'
import type { Git } from '../select.js'
import type { TestWeights } from '../shard.js'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { processGit } from '../../ports/git.js'
import { isMutated } from '../gate-mutations.js'
import { isTest } from '../layers.js'
import { cruise, readTestWeights } from '../select.js'
import { REPO_ROOT } from '../test-command.js'
import { WEIGHTS_PATH } from '../weights-law.js'
import { importGraph, loadedFromProject, resolvedInProject, VITEST } from './import-graph.js'

export interface MutatedProject {
  root: string
  graph: () => Promise<Graph>
  isMutated: (file: string) => boolean
  isTest: (file: string) => boolean
  weights: () => TestWeights
  typescript: () => Promise<typeof TS>
  requireVitest: () => void
}

const TRACKED_FILES_BUFFER = 256 * 1024 * 1024
const CODE = /\.[cm]?[jt]sx?$/
const DECLARATIONS_ONLY = /\.d\.[cm]?ts$/
const RUN_BY_VITEST = /\.(?:test|spec)\.[cm]?[jt]sx?$/
const PART_OF_THE_TESTS = /\.(?:test|spec)-d\.[cm]?tsx?$|(?:^|\/)(?:__tests__|__mocks__|tests)\/|^test\//
const CONFIG_AT_THE_ROOT = /^(?:\.[^/]+|[^/]+\.(?:config|conf|workspace)(?:\.[^/]+)?)\.[cm]?[jt]s$/

function toolsOf(root: string): Pick<MutatedProject, 'typescript' | 'requireVitest'> {
  return {
    typescript: async () => (await loadedFromProject<{ default: typeof TS }>(root, 'typescript')).default,
    requireVitest: () => void resolvedInProject(root, VITEST),
  }
}

export function thisRepository(): MutatedProject {
  return {
    root: REPO_ROOT,
    graph: async () => cruise(),
    isMutated,
    isTest,
    weights: () => readTestWeights(REPO_ROOT),
    ...toolsOf(REPO_ROOT),
  }
}

export function projectAt(root: string, read: Git = args => processGit.read(root, args, { maxBuffer: TRACKED_FILES_BUFFER })): MutatedProject {
  const tools = toolsOf(root)
  const code = read(['ls-files', '-z']).split('\0').filter(file => CODE.test(file))
  const tracked = new Set(code)
  return {
    root,
    graph: async () => importGraph(await tools.typescript(), root, code),
    isMutated: file => tracked.has(file) && [DECLARATIONS_ONLY, RUN_BY_VITEST, PART_OF_THE_TESTS, CONFIG_AT_THE_ROOT].every(other => !other.test(file)),
    isTest: file => RUN_BY_VITEST.test(file),
    weights: () => existsSync(path.join(root, WEIGHTS_PATH)) ? readTestWeights(root) : {},
    ...tools,
  }
}
