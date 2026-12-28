import type { ModuleDeclaration } from '../../core/layout/declarations.js'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { heldBy, moduleGraphOf, moduleOwnsOf } from '../../contract/factory/modules.js'
import { partIndex } from '../../contract/module-graph/boundary.js'
import { faultLine, ownerOf, ownershipFaults } from '../../contract/module-graph/ownership.js'
import { readDeclarations } from '../../core/layout/declarations.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const DECLARED = readDeclarations(REPO_ROOT).modules
const MODULES_FILE = 'scripts/contract/factory/modules.ts'

const ADDED: Readonly<Record<string, { file: string, part: string }>> = {
  rules: { file: 'scripts/policy/added-beside-the-module.ts', part: 'policy' },
  session: { file: 'scripts/core/added-beside-the-session.ts', part: 'session' },
  quality: { file: 'scripts/core/added-beside-the-checks.ts', part: 'checks' },
  ports: { file: 'scripts/core/added-beside-the-ports.ts', part: 'ports' },
}

function declaredWith(module: string, file: string): ModuleDeclaration[] {
  const declared = DECLARED.find(declaration => declaration.module === module)!
  const added: ModuleDeclaration = declared.contract === undefined
    ? { ...declared, paths: [...declared.paths, file] }
    : { ...declared, paths: [...declared.paths, file], contract: [...declared.contract, file] }
  return [...DECLARED.filter(declaration => declaration.module !== module), added]
}

function graphWith(module: string, file: string): ReturnType<typeof moduleGraphOf> {
  const derived = moduleOwnsOf(declaredWith(module, file))
  expect(derived.problems).toEqual([])
  return moduleGraphOf(derived)
}

describe('the contract and the parts of a module are held beside the module, in its declaration', () => {
  it('the added files exist nowhere yet, and modules.ts names none of them', () => {
    const drawn = readFileSync(path.join(REPO_ROOT, MODULES_FILE), 'utf8')
    for (const { file } of Object.values(ADDED)) {
      expect(existsSync(path.join(REPO_ROOT, file)), file).toBe(false)
      expect(drawn, file).not.toContain(path.basename(file))
    }
  })

  it('a file added to the declaration of its module is in the contract of the module with no edit of modules.ts', () => {
    for (const [module, { file }] of Object.entries(ADDED)) {
      const graph = graphWith(module, file)

      expect(ownerOf(graph, file).filter(holder => holder in graph.modules), file).toEqual([module])
      expect(heldBy(graph.modules[module]!.contract, file), `${module} contract holds ${file}`).toBe(true)
    }
  })

  it('a file added to the declaration of its module falls in exactly one part of the module', () => {
    for (const [module, { file, part }] of Object.entries(ADDED)) {
      const parts = graphWith(module, file).parts[module]!

      expect(parts.filter(({ owns }) => heldBy(owns, file)).map(({ id }) => id), file).toEqual([part])
      expect(parts[partIndex(parts, file)]!.id, file).toBe(part)
    }
  })

  it('the rest of a module leaves out a folder another part names, so no file falls in two parts', () => {
    const rest = ['scripts/contract/**', '!scripts/contract/factory/**']
    const parts = moduleGraphOf(moduleOwnsOf(DECLARED)).parts['contract-generator']!

    expect(heldBy(rest, 'scripts/contract/factory/walk.ts')).toBe(false)
    expect(heldBy(rest, 'scripts/contract/update.ts')).toBe(true)
    expect(parts.find(({ id }) => id === 'commands')!.owns).toContain('!scripts/contract/factory/**')
    expect(parts.filter(({ owns }) => heldBy(owns, 'scripts/contract/factory/walk.ts')).map(({ id }) => id)).toEqual(['factory'])
  })

  it('a new file in the owner folder falls in the rest part decisions, and channel keeps its list', () => {
    const file = 'scripts/owner/added-beside-the-decisions.ts'
    const graph = moduleGraphOf(moduleOwnsOf(declaredWith('decisions', file)))
    const parts = graph.parts.decisions!

    expect(existsSync(path.join(REPO_ROOT, file))).toBe(false)
    expect(parts.filter(({ owns }) => heldBy(owns, file)).map(({ id }) => id)).toEqual(['decisions'])
    expect(parts.find(({ id }) => id === 'channel')!.owns).toEqual(['scripts/owner/channel.ts', 'scripts/owner/say.ts', 'scripts/owner/shell-bus.ts'])
    expect(parts.filter(({ owns }) => heldBy(owns, 'scripts/owner/answer.ts'))).toEqual([])
  })

  it('a folder a part owns is inside the part even when every file in it lies in another part, and a file it carves out is not', () => {
    const files = ['scripts/alpha/one.ts', 'scripts/alpha/two.ts']
    const owns = ['scripts/alpha/**']
    const spec = {
      modules: { alpha: { owns, contract: owns, may_use: [], status: 'decided' as const } },
      composition_roots: [],
      composition_imports: {},
      exclusions: { tests: [], fixtures: [], templates: [], generated: [], tooling: [] },
      parts: {
        alpha: [
          { id: 'one', owns: ['scripts/alpha/one.ts'], contract: ['scripts/alpha/one.ts'] },
          { id: 'rest', owns: ['scripts/alpha/**', '!scripts/alpha/one.ts', '!scripts/alpha/two.ts'], contract: ['scripts/alpha/**', 'scripts/alpha/elsewhere/**'] },
          { id: 'two', owns: ['scripts/alpha/two.ts'], contract: ['scripts/alpha/two.ts'] },
          { id: 'carved', owns: ['scripts/alpha/one.ts', '!scripts/alpha/one.ts'], contract: ['scripts/alpha/one.ts'] },
        ],
      },
    }

    expect(ownershipFaults(spec, files).map(faultLine)).toEqual([
      'alpha: the contract scripts/alpha/elsewhere/** of part rest is not inside the part',
      'alpha: the contract scripts/alpha/one.ts of part carved is not inside the part',
    ])
  })

  it('a declared empty contract is an empty contract, not the owns', () => {
    const ui = DECLARED.find(({ module }) => module === 'ui')!
    const derived = moduleOwnsOf([...DECLARED.filter(({ module }) => module !== 'ui'), { ...ui, contract: [] }])

    expect(derived.contracts.ui).toEqual([])
    expect(moduleGraphOf(derived).modules.ui!.contract).toEqual([])
  })

  it('a contract that is not a list of non-empty strings is a problem of the declaration, and a declaration without one is valid', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'module-contract-'))
    try {
      const folder = path.join(root, 'declarations/modules')
      mkdirSync(folder, { recursive: true })
      const declare = (module: string, contract: unknown): void => {
        writeFileSync(path.join(folder, `${module}.json`), `${JSON.stringify({ module, layer: 'core', paths: [`scripts/${module}/`], exclude: [], shared: [], ...(contract === undefined ? {} : { contract }) })}\n`)
      }
      declare('plain', undefined)
      declare('word', 'scripts/word/')
      declare('blank', [''])
      declare('listed', ['scripts/listed/a.ts', 'scripts/listed/inner/'])

      const read = readDeclarations(root)

      expect(read.problems.filter(problem => problem.includes('contract'))).toEqual([
        'declarations/modules/blank.json: contract is not a list of non-empty strings',
        'declarations/modules/word.json: contract is not a list of non-empty strings',
      ])
      expect(read.modules.map(({ module, contract }) => [module, contract])).toEqual([
        ['listed', ['scripts/listed/a.ts', 'scripts/listed/inner/']],
        ['plain', undefined],
      ])
      expect(moduleOwnsOf(read.modules).contracts).toEqual({ listed: ['scripts/listed/a.ts', 'scripts/listed/inner/**'] })
    }
    finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
