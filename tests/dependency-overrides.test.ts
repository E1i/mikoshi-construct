import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseAllDocuments } from 'yaml'

const root = new URL('../', import.meta.url)

function overridesIn(file: string): Record<string, string> | undefined {
  return parseAllDocuments(readFileSync(new URL(file, root), 'utf8'))
    .map(document => (document.toJS() as { overrides?: Record<string, string> } | null)?.overrides)
    .find(overrides => overrides !== undefined)
}

const workspaceOverrides = overridesIn('pnpm-workspace.yaml') ?? {}
const EXACT_VERSION = /^\d+\.\d+\.\d+$/
const SAME_MAJOR_FLOOR = /^\^\d+\.\d+\.\d+$/
const DOMPURIFY_FIXED_IN = [3, 5, 0]
const LOCKED_DOMPURIFY = /^ {2}dompurify@(\d+\.\d+\.\d+)(?:\([^)]*\))*:/gm
const VITE_FIXED_IN = [8, 3, 7]
const LOCKED_VITE = /^ {2}vite@(\d+\.\d+\.\d+)(?:\([^)]*\))*:/gm
const FRONTEND_TEMPLATE = 'templates/presets/node-frontend/baseline/package.json.eta'
const TEMPLATE_VITE_RANGE = /"vite": "(\^\d+\.\d+\.\d+)"/

function versionOf(text: string): number[] {
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(text)
  if (match === null)
    throw new Error(`no version in ${text}`)
  return match.slice(1, 4).map(Number)
}

function atLeast(version: number[], floor: number[]): boolean {
  const differing = version.findIndex((part, index) => part !== floor[index])
  return differing === -1 || version[differing]! > floor[differing]!
}

function lockedVersions(entry: RegExp): string[] {
  const lockfile = readFileSync(new URL('pnpm-lock.yaml', root), 'utf8')
  return [...lockfile.matchAll(entry)].map(match => match[1]!)
}

describe('dependency overrides', () => {
  it('every override that lifts a floor keeps its major', () => {
    const unbounded = Object.entries(workspaceOverrides)
      .filter(([, range]) => !EXACT_VERSION.test(range) && !SAME_MAJOR_FLOOR.test(range))
    expect(unbounded).toEqual([])
  })

  it('the lockfile records the overrides the workspace declares', () => {
    expect(overridesIn('pnpm-lock.yaml')).toEqual(workspaceOverrides)
  })

  it('the dompurify override and every locked dompurify clear GHSA-hrxw-jjj6-2g2j', () => {
    const override = workspaceOverrides.dompurify
    expect(override).toBeDefined()
    expect(atLeast(versionOf(override!), DOMPURIFY_FIXED_IN)).toBe(true)
    const locked = lockedVersions(LOCKED_DOMPURIFY)
    expect(locked.length).toBeGreaterThan(0)
    expect(locked.filter(version => !atLeast(versionOf(version), DOMPURIFY_FIXED_IN))).toEqual([])
  })

  it('the vite override and every locked vite clear GHSA-p4f5-76q4-ffq7', () => {
    const override = workspaceOverrides.vite
    expect(override).toBeDefined()
    expect(atLeast(versionOf(override!), VITE_FIXED_IN)).toBe(true)
    const locked = lockedVersions(LOCKED_VITE)
    expect(locked.length).toBeGreaterThan(0)
    expect(locked.filter(version => !atLeast(versionOf(version), VITE_FIXED_IN))).toEqual([])
  })

  it('the vite range of the node-frontend template clears GHSA-p4f5-76q4-ffq7', () => {
    const range = TEMPLATE_VITE_RANGE.exec(readFileSync(new URL(FRONTEND_TEMPLATE, root), 'utf8'))?.[1]
    expect(range).toBeDefined()
    expect(atLeast(versionOf(range!), VITE_FIXED_IN)).toBe(true)
  })
})
