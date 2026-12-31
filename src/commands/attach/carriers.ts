import type { FileOp } from '../../materialize/plan.js'
import type { TemplateVars } from '../../presets/index.js'
import type { AttachHarness } from './record.js'
import { existsSync, lstatSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { planMaterialize } from '../../materialize/plan.js'
import { realLocation } from '../../materialize/same-file.js'
import { ATTACH_CARRIERS, ATTACH_GUARD, defaultProjectName } from '../../presets/index.js'
import { VERSION } from '../../version.js'
import { NO_HARNESS } from './record.js'

function carrierVars(root: string, harness: AttachHarness): TemplateVars {
  const projectName = defaultProjectName(root)
  return {
    projectName,
    scope: `@${projectName}`,
    nodeMajor: '',
    contracts: 'false',
    contractPath: '',
    contractTypesOutput: '',
    compositionDir: '',
    harnessCommand: harness === NO_HARNESS ? NO_HARNESS : harness.command,
    packageManager: '',
    pnpmVersion: '',
    reviewModel: '',
    constructVersion: VERSION,
  }
}

export const ATTACH_WRITES: readonly string[] = [...ATTACH_CARRIERS.targets, ATTACH_GUARD.target, ATTACH_GUARD.parser, ATTACH_GUARD.environmentPrint]

export const ATTACH_RUNTIME_FILES: readonly string[] = [
  '.construct/runs.jsonl',
  '.construct/steps.jsonl',
  '.construct/implement-agreed.txt',
  '.construct/implement-args.json',
  '.construct/atlas.html',
]

export const ATTACH_RUNTIME_BROWSER = '.construct/browser'
export const ATTACH_RUNTIME_RUN_DIRECTORY = /^\d{8}T\d{9}Z-\d+$/
export const ATTACH_RUNTIME_SHOT_SUFFIX = '.png'
export const ATTACH_RUNTIME_DAEMON = '.construct/daemon'

function presentOnDisk(absolute: string): boolean {
  try {
    lstatSync(absolute)
    return true
  }
  catch {
    return false
  }
}

export function runtimeHeldAtAttach(root: string): string[] {
  return [...ATTACH_RUNTIME_FILES, ATTACH_RUNTIME_BROWSER, ATTACH_RUNTIME_DAEMON].filter(target => presentOnDisk(path.join(root, target)))
}

export function browserEntriesHeldAtAttach(root: string): string[] {
  try {
    return readdirSync(path.join(root, ATTACH_RUNTIME_BROWSER)).sort()
  }
  catch {
    return []
  }
}

const ATTACH_GROUPS: string[] = [...ATTACH_CARRIERS.groups, ATTACH_GUARD.group]

export function carrierPathOnDisk(root: string, target: string): string {
  return path.relative(realLocation(path.resolve(root)), realLocation(path.resolve(root, target))).split(path.sep).join('/')
}

function carriersWhereTheyLie(root: string, ops: FileOp[]): FileOp[] {
  const carriers = new Map<string, FileOp>()
  for (const op of ops) {
    const onDisk = carrierPathOnDisk(root, op.target)
    const outsideTheRepository = onDisk.startsWith('../')
    if (!carriers.has(onDisk))
      carriers.set(onDisk, outsideTheRepository ? op : { ...op, target: onDisk })
  }
  return [...carriers.values()]
}

export function planCarriers(root: string, harness: AttachHarness, carriedByItsConstruct: readonly string[] = []): FileOp[] {
  const targets = ATTACH_WRITES.filter(target => !carriedByItsConstruct.includes(target))
  const plan = planMaterialize(root, ATTACH_GROUPS, carrierVars(root, harness), { emptyTarget: false, ai: 'claude' })
  const ops = targets.flatMap(target => plan.ops.filter(op => op.target === target))
  const missing = targets.filter(target => !ops.some(op => op.target === target))
  if (missing.length > 0)
    throw new Error(`attach carriers missing from the plan: ${missing.join(', ')}`)
  return carriersWhereTheyLie(root, ops)
}

function ancestors(target: string): string[] {
  const segments = target.split('/').slice(0, -1)
  return segments.map((_, index) => segments.slice(0, index + 1).join('/'))
}

export function directoriesToCreate(root: string, targets: string[]): string[] {
  const created: string[] = []
  for (const target of targets) {
    for (const dir of ancestors(target)) {
      if (!created.includes(dir) && !existsSync(path.join(root, dir)))
        created.push(dir)
    }
  }
  return created
}
