import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { BOUNDARY_PREFIX, boundaryNumbers, boundaryReport, violationLine } from '../../contract/module-graph/boundary.js'
import { checkRatchet, readRatchet } from '../../contract/ratchet.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const DEPCRUISE = path.join(REPO_ROOT, 'node_modules', 'dependency-cruiser', 'bin', 'dependency-cruiser.mjs')
const LAYER_CONFIG = path.join(REPO_ROOT, '.dependency-cruiser.mjs')
const KNOWN_FILE = path.join(REPO_ROOT, '.dependency-cruiser-known-violations.json')
const CRUISE_TIMEOUT_MS = 240_000
const RETIRED_CONTOURS = ['policy', 'nodes', 'supervisor', 'window', 'intake', 'cli']
const RETIRED_RULES = ['ladder-imports-no-ranked-contour', 'no-factory-contour-imports-ladder', 'nodes-import-no-other-node']
const KEPT_RULES = ['bus-core-imports-no-service', 'src-imports-no-script', 'core-imports-no-factory', 'takes-event-names-from-core', 'no-circular-bus-core', 'composition-module-only-from-its-listed-roots']

async function ruleNames(): Promise<string[]> {
  const loaded = await import(pathToFileURL(LAYER_CONFIG).href) as { default: { forbidden: { name: string }[] } }
  return loaded.default.forbidden.map(rule => rule.name)
}

function layersCheck(): string[] {
  const script = (JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts['layers:check']!
  return script.split(' ').slice(1)
}

describe('the directory contour rules are retired and the module graph is the one guard', () => {
  it('layers:check passes with an empty known-violations file and declares no directory contour rule', async () => {
    expect(JSON.parse(readFileSync(KNOWN_FILE, 'utf8'))).toEqual([])
    const names = await ruleNames()
    expect(names.filter(name => name.endsWith('-imports-nothing-to-its-right'))).toEqual([])
    expect(names.filter(name => RETIRED_RULES.includes(name) || RETIRED_CONTOURS.some(contour => name.startsWith(`${contour}-imports-`)))).toEqual([])
    expect([...new Set(names)].sort()).toEqual([...KEPT_RULES].sort())
    const run = spawnSync(process.execPath, [DEPCRUISE, ...layersCheck()], { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
    expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 0, stderr: '' })
  }, CRUISE_TIMEOUT_MS)

  it('the module-graph boundary check passes on the same tree', () => {
    const violations = boundaryReport(REPO_ROOT).violations
    expect(violations.map(violationLine)).toEqual([])
    const ledger = Object.fromEntries(Object.entries(readRatchet(REPO_ROOT)).filter(([key]) => key.startsWith(BOUNDARY_PREFIX)))
    expect(checkRatchet(REPO_ROOT, ledger, boundaryNumbers(violations))).toEqual([])
  }, CRUISE_TIMEOUT_MS)
})
