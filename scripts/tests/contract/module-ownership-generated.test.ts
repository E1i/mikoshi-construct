import type { ModuleDeclaration } from '../../core/layout/declarations.js'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { MODULE_CONTRACTS, MODULE_OWNS } from '../../contract/factory/module-owns.js'
import { DRAWN, MODULE_GRAPH, moduleGraphOf, moduleOwnershipProblems, moduleOwnsOf, renderModuleOwns, writeModuleOwns } from '../../contract/factory/modules.js'
import { ownerOf, sourceFiles } from '../../contract/module-graph/ownership.js'
import { ownershipOf, readDeclarations } from '../../core/layout/declarations.js'
import { GENERATED_FILES, GENERATED_PATHS } from '../../core/layout/generated-files.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const DECLARED = readDeclarations(REPO_ROOT).modules
const RECORDED = { owns: MODULE_OWNS, contracts: MODULE_CONTRACTS }
const MOVED = 'scripts/cli/board-warnings.ts'
const STRAY = 'scripts/stray/'
const WRITER = path.join(REPO_ROOT, 'scripts/contract/factory/modules.ts')

function declarationOf(module: string): ModuleDeclaration {
  return DECLARED.find(declared => declared.module === module)!
}

function withDeclaration(changed: ModuleDeclaration): ModuleDeclaration[] {
  return [...DECLARED.filter(declared => declared.module !== changed.module), changed]
}

const CORE = 'scripts/core/'
const FLAT_CORE_MODULE = 'bus'
const OLDER_CORE_FOLDERS: Record<string, string> = { 'order': 'plan', 'repositories': 'session', 'bus-read': 'bus' }

function coreFiles(): string[] {
  return readdirSync(path.join(REPO_ROOT, CORE), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && !entry.name.startsWith('.'))
    .map(entry => path.relative(REPO_ROOT, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
}

function outOfPlace(files: readonly string[], declared: readonly ModuleDeclaration[]): string[] {
  return files.flatMap((file) => {
    const { owner } = ownershipOf(declared, file)
    if (owner === null)
      return [`${file}: no module owns it`]
    const [folder, ...inside] = file.slice(CORE.length).split('/')
    const place = inside.length === 0 ? FLAT_CORE_MODULE : OLDER_CORE_FOLDERS[folder!] ?? folder
    return owner === place ? [] : [`${file}: ${owner} owns it, and its place holds ${place}`]
  })
}

function withoutContract(name: string): ModuleDeclaration {
  const { module, layer, paths, exclude, shared } = declarationOf(name)
  return { module, layer, paths, exclude, shared }
}

describe('the module ownership of the module graph is generated from declarations/modules', () => {
  it('a declaration change changes the generated module ownership', () => {
    const board = declarationOf('board')
    const quality = declarationOf('quality')
    const moved = [...withDeclaration({ ...board, paths: board.paths.filter(entry => entry !== MOVED) }).filter(declared => declared.module !== 'quality'), { ...quality, paths: [...quality.paths, MOVED] }]

    const { owns, contracts, problems } = moduleOwnsOf(moved)

    expect(problems).toEqual([])
    expect(owns.board).not.toContain(MOVED)
    expect(owns.quality).toContain(MOVED)
    expect(owns).not.toEqual(MODULE_OWNS)
    expect(renderModuleOwns({ owns, contracts })).not.toBe(renderModuleOwns(RECORDED))
  })

  it('a contract change in a declaration changes the generated contracts and nothing else', () => {
    const ui = declarationOf('ui')

    const { owns, contracts } = moduleOwnsOf(withDeclaration({ ...ui, contract: [...ui.contract!, 'src/ui/lore/'] }))

    expect(owns).toEqual(MODULE_OWNS)
    expect(contracts.ui).toEqual([...MODULE_CONTRACTS.ui!, 'src/ui/lore/**'])
    expect(renderModuleOwns({ owns, contracts })).not.toBe(renderModuleOwns(RECORDED))
  })

  it('the generated file on the tree is what the declarations produce, and the graph takes its owns and contracts from it', () => {
    const generated = readFileSync(path.join(REPO_ROOT, GENERATED_FILES.moduleOwns.path), 'utf8')

    expect(GENERATED_PATHS).toContain(GENERATED_FILES.moduleOwns.path)
    expect(generated).toBe(renderModuleOwns(moduleOwnsOf(DECLARED)))
    expect(moduleOwnershipProblems(RECORDED, DECLARED)).toEqual([])
    expect(Object.keys(MODULE_GRAPH.modules)).toEqual(Object.keys(DRAWN))
    for (const [id, spec] of Object.entries(MODULE_GRAPH.modules))
      expect(spec.owns.filter(glob => !glob.startsWith('!'))).toEqual(MODULE_OWNS[id])
    for (const [id, contract] of Object.entries(MODULE_CONTRACTS))
      expect(MODULE_GRAPH.modules[id]!.contract).toEqual(contract)
  })

  it('a module with no declared contract has its owns for a contract, and a tool has none', () => {
    const records = moduleOwnsOf(withDeclaration(withoutContract('rules')))
    const { rules } = moduleGraphOf(records).modules

    expect(records.contracts.rules).toBeUndefined()
    expect(rules!.contract).toEqual(rules!.owns)
    expect(MODULE_GRAPH.modules['contract-generator']!.status).toBe('tool')
    expect(MODULE_GRAPH.modules['contract-generator']!.contract).toEqual([])
  })

  it('every source file the graph gives a module, the declarations give the same module', () => {
    const drift = sourceFiles(REPO_ROOT).flatMap((file) => {
      const held = ownerOf(MODULE_GRAPH, file).filter(holder => holder in MODULE_GRAPH.modules)
      const declared = ownershipOf(DECLARED, file).owner
      return held.length === 1 && held[0] !== declared ? [`${file}: graph ${held[0]}, declarations ${declared}`] : []
    })

    expect(drift).toEqual([])
  })

  it('every file directly in scripts/core belongs to bus and every other module stands in its folder', () => {
    const files = coreFiles()

    expect(files).toContain('scripts/core/queue.ts')
    expect(outOfPlace(files, DECLARED)).toEqual([])
  })

  it('a planted flat file of another module and a file no module owns are each found', () => {
    const card = declarationOf('card')
    const declared = withDeclaration({ ...card, paths: [...card.paths, 'scripts/core/planted-card.ts', 'scripts/core/order/planted-card.ts'] })
    const planted = ['scripts/core/planted-card.ts', 'scripts/core/planted-stray.ts', 'scripts/core/order/planted-card.ts', 'scripts/core/card/card-reads.ts', 'scripts/core/order/turn.ts', 'scripts/core/queue.ts']

    expect(outOfPlace(planted, declared)).toEqual([
      'scripts/core/planted-card.ts: card owns it, and its place holds bus',
      'scripts/core/planted-stray.ts: no module owns it',
      'scripts/core/order/planted-card.ts: card owns it, and its place holds plan',
    ])
  })

  it('a mismatch between the declarations and the generated ownership fails the check', () => {
    const handEdited = { ...RECORDED, owns: { ...MODULE_OWNS, board: [...MODULE_OWNS.board!, 'scripts/cli/extra.ts'] } }
    const board = declarationOf('board')
    const stale = withDeclaration({ ...board, paths: board.paths.filter(entry => entry !== MOVED) })

    expect(moduleOwnershipProblems(handEdited, DECLARED)).toEqual([`${GENERATED_FILES.moduleOwns.path}: the owns of board differ from declarations/modules/board.json; run pnpm declarations:update`])
    expect(moduleOwnershipProblems(RECORDED, stale)).toEqual([`${GENERATED_FILES.moduleOwns.path}: the owns of board differ from declarations/modules/board.json; run pnpm declarations:update`])
  })

  it('a contract that differs from its declaration fails the check, in either direction', () => {
    const ui = declarationOf('ui')
    const handEdited = { ...RECORDED, contracts: { ...MODULE_CONTRACTS, ui: [...MODULE_CONTRACTS.ui!, 'src/ui/extra.ts'] } }
    const undeclared = withDeclaration({ module: ui.module, layer: ui.layer, paths: ui.paths, exclude: ui.exclude, shared: ui.shared })
    const differs = `${GENERATED_FILES.moduleOwns.path}: the contract of ui differs from declarations/modules/ui.json; run pnpm declarations:update`

    expect(moduleOwnershipProblems(handEdited, DECLARED)).toEqual([differs])
    expect(moduleOwnershipProblems(RECORDED, undeclared)).toEqual([differs])
  })

  it('an empty contract declared where the generated file records none fails the check', () => {
    const recordsNone = moduleOwnsOf(withDeclaration(withoutContract('rules')))
    const emptied = withDeclaration({ ...declarationOf('rules'), contract: [] })

    expect(moduleOwnershipProblems(recordsNone, emptied)).toEqual([`${GENERATED_FILES.moduleOwns.path}: the contract of rules differs from declarations/modules/rules.json; run pnpm declarations:update`])
  })

  it('a module present in only one of the declarations and the hand-edited graph fails the check', () => {
    const stray: ModuleDeclaration = { module: 'stray', layer: 'core', paths: [STRAY], exclude: [], shared: [] }
    const declaredOnly = [...DECLARED, stray]
    const { owns } = moduleOwnsOf(declaredOnly)
    const drawnOnly = { ...DRAWN, ghost: DRAWN.ui! }

    expect(moduleOwnershipProblems({ ...RECORDED, owns }, declaredOnly)).toEqual(['declarations/modules/stray.json gives stray source files, and the hand-drawn part of the module graph draws no stray'])
    expect(moduleOwnershipProblems(RECORDED, DECLARED, drawnOnly)).toEqual(['the hand-drawn part of the module graph draws ghost, and no declaration gives it a source file'])
  })

  it('a declared path outside the source trees, a composition root or an excluded folder gives the graph no owns', () => {
    const { owns } = moduleOwnsOf(DECLARED)

    expect(owns.docs).toBeUndefined()
    expect(owns['factory-tests']).toBeUndefined()
    expect(owns.project).not.toContain('src/cli.ts')
    expect(owns.quality).not.toContain('scripts/scratch/**')
  })

  it('a pattern or an exclude inside a source tree is a problem the graph cannot carry', () => {
    const ui = declarationOf('ui')

    expect(moduleOwnsOf(withDeclaration({ ...ui, paths: ['src/ui/*.ts'], exclude: ['src/ui/lore.ts'] })).problems).toEqual([
      'declarations/modules/ui.json: exclude entry "src/ui/lore.ts" lies in a source tree, and the module graph carves out only files another module names',
      'declarations/modules/ui.json: "src/ui/*.ts" is a pattern, and the module graph holds only files and whole folders',
    ])
  })

  it('a pattern in a contract is a problem as it is in paths, and the generated contract leaves it out', () => {
    const ui = declarationOf('ui')

    const { contracts, problems } = moduleOwnsOf(withDeclaration({ ...ui, contract: ['src/ui/theme.ts', 'src/ui/lore/*.ts'] }))

    expect(problems).toEqual(['declarations/modules/ui.json: "src/ui/lore/*.ts" is a pattern, and the module graph holds only files and whole folders'])
    expect(contracts.ui).toEqual(['src/ui/theme.ts'])
  })

  it('the writer refuses declarations that carry a problem, names it and leaves the generated file as it was', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'module-owns-'))
    try {
      const ui = declarationOf('ui')
      const target = path.join(root, GENERATED_FILES.moduleOwns.path)
      const declare = (declaration: ModuleDeclaration): void => {
        mkdirSync(path.join(root, 'declarations/modules'), { recursive: true })
        writeFileSync(path.join(root, 'declarations/modules/ui.json'), `${JSON.stringify(declaration, null, 2)}\n`)
      }

      declare({ ...ui, paths: ['src/ui/*.ts'] })
      mkdirSync(path.dirname(target), { recursive: true })
      writeFileSync(target, 'before\n')

      expect(writeModuleOwns(root)).toEqual(['declarations/modules/ui.json: "src/ui/*.ts" is a pattern, and the module graph holds only files and whole folders'])
      expect(readFileSync(target, 'utf8')).toBe('before\n')

      declare({ ...ui, paths: ['src/ui/'], exclude: [], shared: [] })

      expect(writeModuleOwns(root)).toEqual([])
      expect(existsSync(target) && readFileSync(target, 'utf8')).toBe(renderModuleOwns({ owns: { ui: ['src/ui/**'] }, contracts: { ui: [...ui.contract!] } }))
    }
    finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('run as a script, the writer exits non-zero on refused declarations and prints each problem on stderr', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'module-owns-run-'))
    try {
      const ui = declarationOf('ui')
      const target = path.join(root, GENERATED_FILES.moduleOwns.path)
      mkdirSync(path.join(root, 'declarations/modules'), { recursive: true })
      writeFileSync(path.join(root, 'declarations/modules/ui.json'), `${JSON.stringify({ ...ui, paths: ['src/ui/*.ts'] }, null, 2)}\n`)

      const run = spawnSync(process.execPath, ['--import', 'tsx', WRITER, root], { cwd: REPO_ROOT, encoding: 'utf8' })

      expect(run.status).toBe(1)
      expect(run.stderr).toContain('declarations/modules/ui.json: "src/ui/*.ts" is a pattern, and the module graph holds only files and whole folders')
      expect(existsSync(target)).toBe(false)
    }
    finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
