import type { Surface } from '../../scripts/contract/surface.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { scriptSurfaces } from '../../scripts/contract/surface-scripts.js'
import { generateSurface, renderSurface } from '../../scripts/contract/surface.js'
import { MODE_FLAG } from '../../scripts/core/command-registry/owner-commands.js'
import { REPORT_FORMATS } from '../../src/commands/mutate/index.js'
import { AI_TARGETS, MUTATIONS_RUNS, PRESET_IDS, REVIEW_PROVIDERS } from '../../src/presets/index.js'

const RECORDED = path.resolve(import.meta.dirname, '../../contract/surface.json')

const ENUMERABLE_FLAG_OPTIONS: Record<string, readonly string[]> = {
  'init preset': PRESET_IDS,
  'init ai': AI_TARGETS,
  'init review': REVIEW_PROVIDERS,
  'init mutations': MUTATIONS_RUNS,
  'attach ai': AI_TARGETS,
  'attach mutations': MUTATIONS_RUNS,
  'mutate judge format': REPORT_FORMATS,
}

let generatedSurface: Surface | undefined

function generated(): Surface {
  generatedSurface ??= generateSurface()
  return generatedSurface
}

function recordedOptions(surface: Surface): Record<string, string[]> {
  return Object.fromEntries(Object.entries(surface.commands).flatMap(([name, command]) =>
    'flags' in command ? Object.entries(command.flags).flatMap(([flag, declared]) => declared.options == null ? [] : [[`${name} ${flag}`, declared.options]]) : []))
}

function leaves(value: unknown, at = ''): Map<string, string> {
  if (value != null && typeof value === 'object')
    return new Map(Object.entries(value).flatMap(([key, child]) => [...leaves(child, at === '' ? key : `${at}.${key}`)]))
  return new Map([[at, JSON.stringify(value)]])
}

function changedPaths(generated: string, recorded: string): string[] {
  const now = leaves(JSON.parse(generated))
  const then = leaves(JSON.parse(recorded))
  return [...new Set([...now.keys(), ...then.keys()])].filter(key => now.get(key) !== then.get(key)).sort()
}

describe('contract/surface.json records the surface the generator observes', () => {
  it('matches the generated surface byte for byte; the test compares and never writes', () => {
    const rendered = renderSurface(generated())
    const recorded = readFileSync(RECORDED, 'utf8')
    const changed = changedPaths(rendered, recorded)

    expect(changed, `the command-line surface changed at ${changed.join(', ')}: run \`pnpm contract:update\` and put its diff in the pull request`).toEqual([])
    expect(rendered, 'contract/surface.json differs in layout only: run `pnpm contract:update`').toBe(recorded)
  }, 180_000)

  it('records the options of every enumerable flag, taken from the constant that holds them', () => {
    expect(recordedOptions(generated())).toEqual(Object.fromEntries(Object.entries(ENUMERABLE_FLAG_OPTIONS).map(([key, options]) => [key, [...options]])))
  }, 180_000)
})

describe('the flags of a script entry are read through the constants it imports', () => {
  it('factory:start keeps --mode on its surface though its entry takes MODE_FLAG from owner-commands', () => {
    const start = readFileSync(path.resolve(import.meta.dirname, '../../scripts/supervisor/start-root.ts'), 'utf8')

    expect(start).not.toContain(`'${MODE_FLAG}'`)
    expect(start).toMatch(/import \{[^}]*\bMODE_FLAG\b[^}]*\} from '\.\.\/core\/command-registry\/owner-commands\.js'/)
    expect(scriptSurfaces()['factory:start']?.flags).toContain(MODE_FLAG.slice(2))
  })
})

describe('a flag constant core/node re-exports from a ports leaf stays on the surface', () => {
  it('bus:restart and bus:review keep --on, which they read as SWITCH_FLAG re-exported by core/node', () => {
    const surfaces = scriptSurfaces()

    expect(surfaces['bus:restart']?.flags).toContain('on')
    expect(surfaces['bus:review']?.flags).toContain('on')
  }, 180_000)
})
