import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import * as busShapes from '../../../ports/bus-shapes.js'
import * as identifierShapes from '../../../ports/identifier-shapes.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const BUS_SHAPES = 'scripts/ports/bus-shapes.ts'
const IDENTIFIER_SHAPES = 'scripts/ports/identifier-shapes.ts'
const DB = 'scripts/core/db.ts'
const IDENTIFIERS = 'scripts/core/identifiers.ts'
const MODULE_OWNS = 'scripts/contract/factory/module-owns.ts'
const FACTORY_ROOT_TEMPLATE = ['$', '{FACTORY_ROOT}/'].join('')
const FACTORY_ROOT = 'scripts/'
const SPECIFIER = /\b(?:import|export)\s[^;'"]*from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]/g
const BUS_BLOCK = /'bus':\s*\[([^\]]*)\]/
const OWNED_PATH = /[`'"]([^`'"]+)[`'"]/g
const JS_SUFFIX = /\.js$/
const NODE_BUILTIN = /^node:/
const PORT_SHAPE = /^scripts\/ports\/[\w-]+-shapes\.ts$/

const BUS_SHAPE_DEFINITIONS = [
  /\bexport\s+const\s+BUSY_TIMEOUT_MS\b/,
  /\bexport\s+const\s+DECISION_IN_FORCE\b/,
  /\bexport\s+const\s+DECISION_ARCHIVED\b/,
  /\bexport\s+interface\s+BusEvent\b/,
]
const PR_OF_DEFINITION = /\bexport\s+function\s+prOf\b/

function read(file: string): string {
  return readFileSync(path.join(ROOT, file), 'utf8')
}

function specifiers(source: string): string[] {
  return [...source.matchAll(SPECIFIER)].map(match => match[1] ?? match[2] ?? match[3] ?? '')
}

function resolved(file: string, specifier: string): string {
  return path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)).replace(JS_SUFFIX, '.ts')
}

function busOwnedPaths(moduleOwns: string): string[] {
  const block = BUS_BLOCK.exec(moduleOwns)?.[1] ?? ''
  return [...block.matchAll(OWNED_PATH)].map(match => match[1]!.replace(FACTORY_ROOT_TEMPLATE, FACTORY_ROOT))
}

function foreignImportsOf(file: string, source: string, busPaths: readonly string[]): string[] {
  return specifiers(source).flatMap((specifier) => {
    if (NODE_BUILTIN.test(specifier))
      return []
    if (!specifier.startsWith('.'))
      return [specifier]
    const target = resolved(file, specifier)
    return PORT_SHAPE.test(target) && !busPaths.includes(target) ? [] : [target]
  })
}

describe('the bus constants live in a leaf off the bus', () => {
  const busPaths = busOwnedPaths(read(MODULE_OWNS))

  it('the bus list read from module-owns holds db.ts and identifiers.ts', () => {
    expect(busPaths).toEqual(expect.arrayContaining([DB, IDENTIFIERS]))
  })

  it('the reader flags a bus file and a package, and passes a builtin and a ports shape', () => {
    const sample = [
      `import type { DatabaseSync } from 'node:sqlite'`,
      `import { isFullSha } from './identifier-shapes.js'`,
      `import { prOf } from '../core/identifiers.js'`,
      `import { z } from 'zod'`,
    ].join('\n')
    expect(foreignImportsOf(BUS_SHAPES, sample, busPaths)).toEqual([IDENTIFIERS, 'zod'])
  })

  it('bus-shapes defines the constants and BusEvent with their values', () => {
    const source = read(BUS_SHAPES)
    for (const definition of BUS_SHAPE_DEFINITIONS)
      expect(source).toMatch(definition)
    expect(busShapes.BUSY_TIMEOUT_MS).toBe(30_000)
    expect(busShapes.DECISION_IN_FORCE).toBe('in-force')
    expect(busShapes.DECISION_ARCHIVED).toBe('archived')
  })

  it('identifier-shapes defines prOf, which accepts only a positive integer', () => {
    expect(read(IDENTIFIER_SHAPES)).toMatch(PR_OF_DEFINITION)
    expect(identifierShapes.prOf(7)).toBe(7)
    expect(identifierShapes.prOf(0)).toBeNull()
    expect(identifierShapes.prOf('7')).toBeNull()
  })

  it('neither leaf imports a bus file or anything but builtins and ports shapes', () => {
    expect(foreignImportsOf(BUS_SHAPES, read(BUS_SHAPES), busPaths)).toEqual([])
    expect(foreignImportsOf(IDENTIFIER_SHAPES, read(IDENTIFIER_SHAPES), busPaths)).toEqual([])
  })

  it('db.ts and identifiers.ts no longer define the moved names', () => {
    const db = read(DB)
    for (const definition of BUS_SHAPE_DEFINITIONS)
      expect(db).not.toMatch(definition)
    expect(read(IDENTIFIERS)).not.toMatch(PR_OF_DEFINITION)
  })
})
