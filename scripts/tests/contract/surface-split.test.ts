import { readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { describe, expect, it, vi } from 'vitest'
import { specifiersIn } from '../../contract/module-graph/imports.js'
import { headCommands, ownCommands, unknownFlagRefusals } from '../../contract/surface-observed.js'
import { UNDECLARED_FLAG_PROBE } from '../../contract/surface-scripts.js'
import * as surface from '../../contract/surface.js'
import { InMemoryPrograms } from '../../ports/child-process.js'

vi.mock('node:child_process', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:child_process')>()
  const refused = (): never => {
    throw new Error('a process was started past the port in memory')
  }
  return { ...real, spawn: refused, spawnSync: refused, exec: refused, execSync: refused, execFile: refused, execFileSync: refused }
})

const ROOT = path.resolve(import.meta.dirname, '../../..')
const RECORDED = path.join(ROOT, 'contract/surface.json')
const LINE_LIMIT = 700
const PARTS = ['surface.ts', 'surface-scripts.ts', 'surface-observed.ts']
const MOVED = ['scriptRegistry', 'scriptNames', 'scriptSurfaces', 'undeclaredScripts', 'renderScriptsTable', 'headCommands', 'refusalCode', 'unknownFlagRefusals']
const TREE = '/tag-tree'
const REFUSED = 2

function sourceOf(part: string): string {
  return readFileSync(path.join(ROOT, 'scripts/contract', part), 'utf8')
}

describe('the reading of the published surface is split by duty', () => {
  it('the surface and the parts split from it have at most 700 lines each', () => {
    for (const part of PARTS)
      expect(sourceOf(part).trimEnd().split('\n').length, part).toBeLessThanOrEqual(LINE_LIMIT)
  })

  it('the surface re-exports no moved name and the reading of the scripts loads neither other part', () => {
    expect(MOVED.filter(name => name in surface)).toEqual([])
    const loaded = specifiersIn('surface-scripts.ts', sourceOf('surface-scripts.ts')).map(({ text }) => text)
    expect(loaded).toContain('typescript')
    expect(loaded.filter(text => text.startsWith('./'))).toEqual([])
  })

  it('an unknown flag is observed through the port without writing the surface', () => {
    const recorded = readFileSync(RECORDED, 'utf8')
    const programs = new InMemoryPrograms(() => ({ exitCode: REFUSED }))
    const commands = headCommands()
    const own = ownCommands(commands).map(([name]) => name)

    const refusals = unknownFlagRefusals({ root: TREE, holdsHeadInvariants: false }, commands, programs)

    expect(own).toContain('mutate judge')
    expect(refusals).toEqual(Object.fromEntries(own.map(name => [name, REFUSED])))
    expect(programs.calls.map(({ program }) => program)).toEqual(own.map(() => process.execPath))
    expect(programs.calls.map(({ args }) => args.slice(2))).toEqual(own.map(name => [...name.split(' '), UNDECLARED_FLAG_PROBE]))
    expect(readFileSync(RECORDED, 'utf8')).toBe(recorded)
  })
})
