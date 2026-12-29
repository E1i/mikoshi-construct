import type { MutationsRecord } from '../../manifest.js'
import type { FileOp } from '../../materialize/plan.js'
import type { AttachRecord } from './record.js'
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { repositoryRoot } from '../../../scripts/core/layout/bus-path.js'
import { DECISIONS_FILE } from '../../../scripts/policy/decisions/decisions.js'
import { mutationsOf, mutationsWorkflowVars, sha256 } from '../../manifest.js'
import { strategyFor } from '../../materialize/strategies.js'
import { listTemplateFiles, render } from '../../materialize/templates.js'
import { ATTACH_WINDOW_HOOKS, mutationsGroups } from '../../presets/index.js'
import { VERSION } from '../../version.js'
import { readTrackedPaths } from '../detach/index-reader.js'
import { factoryHomeFor } from './beside.js'
import { directoriesToCreate } from './carriers.js'
import { MUTATIONS_WORKFLOW_FILE } from './record.js'

export const OWNER_DECISIONS_HEADER = '# Owner decisions\n\nAppend-only. One dated line per decision; a later line may supersede an earlier one by naming it, never by editing it.\n'

export function writeOwnerDecisionsBeside(root: string, env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string | undefined {
  if (repositoryRoot(root) == null)
    return undefined
  const factoryHome = factoryHomeFor(root, env, home)
  if (factoryHome == null)
    return undefined
  const file = path.join(factoryHome, DECISIONS_FILE)
  if (existsSync(file))
    return undefined
  mkdirSync(factoryHome, { recursive: true })
  writeFileSync(file, OWNER_DECISIONS_HEADER, { flag: 'wx' })
  return file
}

export function planWindowHooks(): FileOp[] {
  const wanted: string[] = [ATTACH_WINDOW_HOOKS.target, ATTACH_WINDOW_HOOKS.rules]
  const ops: FileOp[] = listTemplateFiles(ATTACH_WINDOW_HOOKS.group)
    .filter(file => wanted.includes(file.target))
    .map(file => ({ target: file.target, strategy: strategyFor(file.target), action: 'create', content: readFileSync(file.source, 'utf8') }))
  if (ops.length !== wanted.length)
    throw new Error(`attach window hooks missing from the templates: ${wanted.join(', ')}`)
  return ops
}

export interface CarrierWrite {
  written: FileOp[]
  collided: string | null
}

function alreadyExists(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'EEXIST'
}

export function writeCarriersExclusively(root: string, ops: FileOp[]): CarrierWrite {
  const written: FileOp[] = []
  for (const op of ops) {
    const absolute = path.join(root, op.target)
    mkdirSync(path.dirname(absolute), { recursive: true })
    try {
      writeFileSync(absolute, op.content, { flag: 'wx' })
    }
    catch (error) {
      if (alreadyExists(error))
        return { written, collided: op.target }
      throw error
    }
    written.push(op)
  }
  return { written, collided: null }
}

export interface CarrierUpgrade {
  rewrite: FileOp[]
  create: FileOp[]
  adopted: string[]
  changed: string[]
  collided: string[]
}

type CarrierOnDisk = { kind: 'absent' } | { kind: 'not-a-carrier' } | { kind: 'file', sha: string }

function presentAt(absolute: string): boolean {
  try {
    lstatSync(absolute)
    return true
  }
  catch {
    return false
  }
}

function resolvesInsideRoot(root: string, target: string): boolean {
  let relative = target
  while (relative !== '.' && !presentAt(path.join(root, relative)))
    relative = path.dirname(relative)
  const realRoot = realpathSync(root)
  try {
    return realpathSync(path.join(root, relative)) === path.join(realRoot, relative)
  }
  catch {
    return false
  }
}

function carrierOnDisk(root: string, target: string): CarrierOnDisk {
  if (!resolvesInsideRoot(root, target))
    return { kind: 'not-a-carrier' }
  const absolute = path.join(root, target)
  if (!presentAt(absolute))
    return { kind: 'absent' }
  if (!lstatSync(absolute).isFile())
    return { kind: 'not-a-carrier' }
  return { kind: 'file', sha: sha256(readFileSync(absolute, 'utf8')) }
}

export function planMutationsWorkflow(mutations: MutationsRecord): FileOp {
  const template = mutationsGroups('ci').flatMap(listTemplateFiles).find(file => file.target === MUTATIONS_WORKFLOW_FILE)
  if (template == null)
    throw new Error(`the mutations workflow is missing from the templates: ${MUTATIONS_WORKFLOW_FILE}`)
  const content = render(readFileSync(template.source, 'utf8'), { constructVersion: VERSION, ...mutationsWorkflowVars(mutations) })
  return { target: template.target, strategy: strategyFor(template.target), action: 'create', content }
}

export type WorkflowObstacle = 'exists' | 'exists-tracked' | 'exists-index-unreadable' | 'tracked' | 'not-plain-directories' | 'index-unreadable'

function throughPlainDirectories(root: string, target: string): boolean {
  const parents = target.split('/').slice(0, -1).map((_, index, segments) => path.join(root, ...segments.slice(0, index + 1)))
  return parents.every(parent => !presentAt(parent) || lstatSync(parent).isDirectory())
}

export function mutationsWorkflowObstacle(root: string): WorkflowObstacle | null {
  if (!throughPlainDirectories(root, MUTATIONS_WORKFLOW_FILE))
    return 'not-plain-directories'
  const present = presentAt(path.join(root, MUTATIONS_WORKFLOW_FILE))
  const index = readTrackedPaths(root)
  if ('unreadable' in index)
    return present ? 'exists-index-unreadable' : 'index-unreadable'
  if (index.tracked.has(MUTATIONS_WORKFLOW_FILE))
    return present ? 'exists-tracked' : 'tracked'
  return present ? 'exists' : null
}

export type WorkflowWrite
  = | { kind: 'written', directories: string[] }
    | { kind: 'held', obstacle: WorkflowObstacle }
    | { kind: 'failed', directories: string[], why: string }

export function writeMutationsWorkflow(root: string, op: FileOp): WorkflowWrite {
  const directories = directoriesToCreate(root, [op.target])
  try {
    const obstacle = mutationsWorkflowObstacle(root)
    if (obstacle != null)
      return { kind: 'held', obstacle }
    return writeCarriersExclusively(root, [op]).collided == null ? { kind: 'written', directories } : { kind: 'held', obstacle: 'exists' }
  }
  catch (error) {
    return { kind: 'failed', directories, why: error instanceof Error ? error.message : String(error) }
  }
}

export interface WorkflowRenewal {
  op: FileOp
  state: 'current' | 'renew' | 'left'
}

export function planWorkflowRenewal(root: string, record: AttachRecord): WorkflowRenewal | null {
  const mutations = mutationsOf(record)
  const recordedSha = record.files[MUTATIONS_WORKFLOW_FILE]
  if (mutations.run === 'off' || recordedSha === undefined)
    return null
  const op = planMutationsWorkflow(mutations)
  const disk = carrierOnDisk(root, op.target)
  if (disk.kind !== 'file' || disk.sha !== recordedSha)
    return { op, state: 'left' }
  return { op, state: disk.sha === sha256(op.content) ? 'current' : 'renew' }
}

export function planCarrierUpgrade(root: string, ops: FileOp[], recorded: Readonly<Record<string, string>>, tracked: ReadonlySet<string>): CarrierUpgrade {
  const upgrade: CarrierUpgrade = { rewrite: [], create: [], adopted: [], changed: [], collided: [] }
  for (const op of ops) {
    const recordedSha = recorded[op.target]
    const disk = carrierOnDisk(root, op.target)
    if (tracked.has(op.target))
      upgrade.adopted.push(op.target)
    else if (recordedSha === undefined && disk.kind === 'absent')
      upgrade.create.push(op)
    else if (recordedSha === undefined)
      upgrade.collided.push(op.target)
    else if (disk.kind === 'not-a-carrier')
      upgrade.changed.push(op.target)
    else if (disk.kind === 'absent' || (disk.sha === recordedSha && disk.sha !== sha256(op.content)))
      upgrade.rewrite.push(op)
    else if (disk.sha !== sha256(op.content))
      upgrade.changed.push(op.target)
  }
  return upgrade
}

export function rewriteCarrier(root: string, op: FileOp): void {
  const absolute = path.join(root, op.target)
  const temporary = `${absolute}.${process.pid}.tmp`
  mkdirSync(path.dirname(absolute), { recursive: true })
  try {
    writeFileSync(temporary, op.content, { flag: 'wx' })
    if (presentAt(absolute))
      chmodSync(temporary, statSync(absolute).mode & 0o777)
    renameSync(temporary, absolute)
  }
  catch (error) {
    rmSync(temporary, { force: true })
    throw error
  }
}
