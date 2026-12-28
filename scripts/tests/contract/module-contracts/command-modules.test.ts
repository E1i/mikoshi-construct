import { expect, it } from 'vitest'
import { MODULE_GRAPH } from '../../../contract/factory/modules.js'
import { boundaryReport } from '../../../contract/module-graph/boundary.js'
import { ownerOf } from '../../../contract/module-graph/ownership.js'
import { repositoryRoot } from '../../../core/layout/built-entry.js'
import { readDeclarations } from '../../../core/layout/declarations.js'

const REPO_ROOT = repositoryRoot(import.meta.dirname, '../../../..')
const COMMAND_MODULES = ['card', 'cli', 'command-registry', 'cost']

function byModule(filesOf: (module: string) => readonly string[]): Record<string, string[]> {
  return Object.fromEntries(COMMAND_MODULES.map(module => [module, [...filesOf(module)].sort()]))
}

function importedFromOutside(): Record<string, string[]> {
  const holderOf = (file: string): string | undefined => ownerOf(MODULE_GRAPH, file)[0]
  const crossing = boundaryReport(REPO_ROOT).graph.filter(({ from, to }) => holderOf(from) !== holderOf(to))
  return byModule(module => [...new Set(crossing.filter(({ to }) => holderOf(to) === module).map(({ to }) => to))])
}

it('card, cli, command-registry and cost declare a contract that names exactly the files imported from outside', () => {
  const declared = readDeclarations(REPO_ROOT).modules
  const imported = importedFromOutside()

  expect(byModule(module => declared.find(declaration => declaration.module === module)?.contract ?? [])).toEqual(imported)
  expect(byModule(module => MODULE_GRAPH.modules[module]!.contract)).toEqual(imported)
})
