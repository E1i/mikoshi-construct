import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const RATCHET = 'contract/ratchet.json'
const DECLARED_MODULES = 'declarations/modules'
const BOUNDARY = 'boundary:'
const ARROW = '->'
const COMPOSITION_ROOT = 'composition-root'
const BOUNDARY_SUM_CAP = 114

const TARGET_MODEL = ['layout', 'command-registry', 'ui', 'ports', 'events', 'bus', 'card', 'project', 'model', 'plan', 'decisions', 'quality', 'intake', 'rules', 'pr', 'session', 'ladder', 'node-answer', 'node-close', 'node-launch', 'node-merge', 'node-restart', 'node-review', 'node-update', 'node-witness', 'cli', 'atlas', 'release', 'cost', 'window', 'board']
const MERGED_AWAY = ['ports-adapters', 'card-model', 'card-record', 'pr-record', 'order', 'node-laws', 'factory-contract']
const MERGED_INTO = ['card', 'pr']

function boundaryRows(): [string, number][] {
  const ratchet = JSON.parse(readFileSync(path.join(REPO_ROOT, RATCHET), 'utf8')) as Record<string, unknown>
  return Object.entries(ratchet).filter((entry): entry is [string, number] => entry[0].startsWith(BOUNDARY) && typeof entry[1] === 'number')
}

function endsOf(row: string): string[] {
  return row.slice(BOUNDARY.length).split(ARROW)
}

function declared(module: string): boolean {
  return existsSync(path.join(REPO_ROOT, DECLARED_MODULES, `${module}.json`))
}

it('every ratchet row is named by the merged modules of the target model, no old module name remains and only the merged declarations remain', () => {
  const known = new Set([...TARGET_MODEL, COMPOSITION_ROOT])
  const rows = boundaryRows()

  expect(rows.filter(([row]) => !endsOf(row).every(end => known.has(end))).map(([row]) => row)).toEqual([])
  expect(rows.filter(([row]) => endsOf(row).some(end => MERGED_AWAY.includes(end))).map(([row]) => row)).toEqual([])
  expect(rows.reduce((sum, [, value]) => sum + value, 0)).toBeLessThanOrEqual(BOUNDARY_SUM_CAP)
  expect(MERGED_INTO.filter(module => !declared(module))).toEqual([])
  expect(MERGED_AWAY.filter(declared)).toEqual([])
})
