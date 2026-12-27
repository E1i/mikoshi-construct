import type { HomeFile } from '../../contract/factory/files.js'
import type { ParsedFile } from '../../contract/factory/walk.js'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import ts from 'typescript'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { filesSection } from '../../contract/factory/files.js'
import { findSites } from '../../contract/factory/overlaps.js'
import { ScanMemory } from '../../contract/factory/scan-memory.js'
import { eachNode } from '../../contract/factory/walk.js'

vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  return { ...real, readFileSync: vi.fn(real.readFileSync) }
})

const SURFACE = 'contract/surface.json'
const NO_SOURCES = { events: new Set<string>(), tables: new Set<string>() }
const STORE = 'scripts/store.ts'
const THINGS: HomeFile = { path: '~/.construct/bus.db#things', names: ['bus.db'], source: { kind: 'owner' } }
const RECORD: HomeFile = { path: '.construct/record.json', names: ['record.json'], source: { kind: 'owner' } }

const scratchRoots: string[] = []

function fixtureTree(text: string): string {
  const root = mkdtempSync(path.join(tmpdir(), 'scan-memory-'))
  scratchRoots.push(root)
  mkdirSync(path.join(root, 'src'))
  mkdirSync(path.join(root, 'scripts'))
  writeFileSync(path.join(root, STORE), text)
  return root
}

function parsed(text: string): ParsedFile {
  return { file: STORE, source: ts.createSourceFile(STORE, text, ts.ScriptTarget.Latest, true) }
}

function literalWith(source: ts.SourceFile, text: string): ts.StringLiteral {
  const found: ts.StringLiteral[] = []
  eachNode(source, (node) => {
    if (ts.isStringLiteral(node) && node.text === text)
      found.push(node)
  })
  return found[0]!
}

function surfaceReads(): number {
  return vi.mocked(readFileSync).mock.calls.filter(([file]) => String(file).endsWith(SURFACE)).length
}

function literalReadsOfAScan(entries: readonly HomeFile[]): number {
  const text = 'INSERT INTO things VALUES (1)'
  const file = parsed(`export const sql = '${text}'\n`)
  let reads = 0
  Object.defineProperty(literalWith(file.source, text), 'text', { get: () => {
    reads += 1
    return text
  } })
  filesSection([file], NO_SOURCES, entries)
  return reads
}

beforeEach(() => {
  vi.mocked(readFileSync).mockClear()
})

afterAll(() => {
  scratchRoots.forEach(root => rmSync(root, { recursive: true, force: true }))
})

describe('the memory of a contract scan', () => {
  it('two scans share nothing they read', () => {
    const insert = 'INSERT INTO things VALUES (1)'
    const table = parsed(`export const sql = '${insert}'\n`)
    expect(filesSection([table], NO_SOURCES, [THINGS]).entries[THINGS.path]!.writers).toEqual([STORE])
    literalWith(table.source, insert).text = 'SELECT 1 FROM things'
    expect(filesSection([table], NO_SOURCES, [THINGS]).entries[THINGS.path]!.writers, 'the literals').toEqual([])

    const named = parsed(`const NAME = 'record.json'\nwriteFileSync(join('.construct', NAME), '')\n`)
    expect(filesSection([named], NO_SOURCES, [RECORD]).entries[RECORD.path]!.writers).toEqual([STORE])
    literalWith(named.source, 'record.json').text = 'other.json'
    expect(() => filesSection([named], NO_SOURCES, [RECORD]), 'the constants').toThrow(/\.construct\/other\.json/)

    const root = fixtureTree(`export const told = 'construct doctor'\n`)
    findSites(root)
    findSites(root)
    expect(surfaceReads(), 'the construct command').toBe(2)
  })

  it('one scan reads the literals of a source once', () => {
    const once = literalReadsOfAScan([THINGS])
    expect(once).toBeGreaterThan(0)
    expect(literalReadsOfAScan([THINGS, { ...THINGS, path: '~/.construct/other.db#things' }, { ...THINGS, path: '~/.construct/third.db#things' }])).toBe(once)
  })

  it('one scan reads the construct commands once, and a scan with no string reads none', () => {
    findSites(fixtureTree(`export const told = ['construct doctor', 'construct init']\n`))
    expect(surfaceReads()).toBe(1)
    findSites(fixtureTree('export const told = 1\n'))
    expect(surfaceReads()).toBe(1)
  })

  it('reads each kind of value of a source once, and again in another memory', () => {
    const { source } = parsed('')
    const literals = vi.fn(() => ['a'])
    const constants = vi.fn(() => new Map([['A', 'a']]))
    const names = vi.fn(() => new Set(['A']))
    const memory = new ScanMemory()
    for (const each of [memory, memory, new ScanMemory()]) {
      expect(each.literalsOf(source, literals)).toEqual(['a'])
      expect(each.constantsOf(source, constants)).toEqual(new Map([['A', 'a']]))
      expect(each.namesRunIn(source, names)).toEqual(new Set(['A']))
    }
    for (const read of [literals, constants, names])
      expect(read).toHaveBeenCalledTimes(2)
  })
})
