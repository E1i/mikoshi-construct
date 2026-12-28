import { globSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { COMPOSITION_ROOTS, heldBy, MODULE_GRAPH, MODULE_PARTS, SOURCE_TREES } from '../../contract/factory/modules.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const ROOT_SUFFIX = '-root.ts'
const TESTS_FOLDER = 'scripts/tests/'

function rootFilesInTheTree(): string[] {
  return SOURCE_TREES
    .flatMap(folder => globSync(`${folder}/**/*${ROOT_SUFFIX}`, { cwd: REPO_ROOT }))
    .map(file => file.split(path.sep).join('/'))
    .filter(file => !file.startsWith(TESTS_FOLDER))
    .sort()
}

describe('every composition root is declared', () => {
  it('every file named *-root.ts is a declared composition root', () => {
    const found = rootFilesInTheTree()

    expect(found.length).toBeGreaterThan(0)
    expect(found.filter(file => !COMPOSITION_ROOTS.includes(file)), 'in the tree and not in COMPOSITION_ROOTS').toEqual([])
    expect(COMPOSITION_ROOTS.filter(file => file.endsWith(ROOT_SUFFIX) && !found.includes(file)), 'in COMPOSITION_ROOTS and not in the tree').toEqual([])
    expect(COMPOSITION_ROOTS.filter((file, index) => COMPOSITION_ROOTS.indexOf(file) !== index), 'declared twice').toEqual([])
  })

  it('no module owns a declared composition root', () => {
    const roots = [...new Set([...COMPOSITION_ROOTS, ...rootFilesInTheTree()])]
    const owners = Object.entries(MODULE_GRAPH.modules).flatMap(([id, { owns }]) => roots.filter(root => heldBy(owns, root)).map(root => `${id} owns ${root}`))
    const naming = Object.entries(MODULE_PARTS).flatMap(([id, parts]) => parts.flatMap(part => roots.filter(root => part.owns.includes(root)).map(root => `${id}/${part.id} names ${root}`)))

    expect(owners).toEqual([])
    expect(naming).toEqual([])
  })

  it('no part of a module is left with no file', () => {
    expect(Object.entries(MODULE_PARTS).flatMap(([id, parts]) => parts.filter(({ owns }) => owns.length === 0).map(part => `${id}/${part.id}`))).toEqual([])
  })
})
