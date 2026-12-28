import type { ModuleGraphSpec, ModulePart } from '../factory/modules.js'
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { CARVED_OUT, heldBy, isFolderGlob, isTool, matchesGlob, SOURCE_TREES } from '../factory/modules.js'

const COMPOSITION_ROOT = 'composition root'

export type OwnershipFault
  = | { kind: 'unowned', file: string }
    | { kind: 'owned-twice', file: string, holders: string[] }
    | { kind: 'contract-outside-owns', module: string, glob: string }
    | { kind: 'glob-matches-nothing', holder: string, glob: string }
    | { kind: 'unknown-may-use', module: string, target: string }
    | { kind: 'composition-import-not-root', root: string }
    | { kind: 'composition-importer-missing', root: string, importer: string }
    | { kind: 'parts-of-no-module', module: string }
    | { kind: 'part-unplaced', module: string, file: string }
    | { kind: 'part-twice', module: string, file: string, parts: string[] }
    | { kind: 'part-glob-matches-nothing', module: string, part: string, glob: string }
    | { kind: 'part-contract-outside-owns', module: string, part: string, glob: string }

export function sourceFiles(root: string, trees: readonly string[] = SOURCE_TREES): string[] {
  return trees
    .flatMap(tree => readdirSync(path.join(root, tree), { withFileTypes: true, recursive: true })
      .filter(entry => entry.isFile())
      .map(entry => path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join('/')))
    .sort()
}

function holdersOf(spec: ModuleGraphSpec): [string, readonly string[]][] {
  return [
    ...Object.entries(spec.modules).map(([id, { owns }]): [string, readonly string[]] => [id, owns]),
    [COMPOSITION_ROOT, spec.composition_roots],
    ...Object.entries(spec.exclusions).map(([kind, globs]): [string, readonly string[]] => [`exclusion:${kind}`, globs]),
  ]
}

export function ownerOf(spec: ModuleGraphSpec, file: string): string[] {
  return holdersOf(spec).filter(([, globs]) => heldBy(globs, file)).map(([holder]) => holder)
}

function fileFaults(spec: ModuleGraphSpec, files: readonly string[]): OwnershipFault[] {
  return files.flatMap((file): OwnershipFault[] => {
    const holders = ownerOf(spec, file)
    if (holders.length === 0)
      return [{ kind: 'unowned', file }]
    return holders.length > 1 ? [{ kind: 'owned-twice', file, holders }] : []
  })
}

function staleGlobs(spec: ModuleGraphSpec, files: readonly string[]): OwnershipFault[] {
  return holdersOf(spec).flatMap(([holder, globs]) => globs
    .filter(glob => !glob.startsWith(CARVED_OUT) && !files.some(file => matchesGlob(glob, file)))
    .map((glob): OwnershipFault => ({ kind: 'glob-matches-nothing', holder, glob })))
}

function contractFaults(spec: ModuleGraphSpec, files: readonly string[]): OwnershipFault[] {
  return Object.entries(spec.modules).flatMap(([module, { owns, contract }]) => contract
    .filter(glob => !glob.startsWith(CARVED_OUT))
    .filter((glob) => {
      const covered = files.filter(file => matchesGlob(glob, file) && heldBy(contract, file))
      return covered.length === 0 || covered.some(file => !heldBy(owns, file))
    })
    .map((glob): OwnershipFault => ({ kind: 'contract-outside-owns', module, glob })))
}

function mayUseFaults(spec: ModuleGraphSpec): OwnershipFault[] {
  return Object.entries(spec.modules).flatMap(([module, { may_use }]) => may_use
    .filter(target => target === module || spec.modules[target] === undefined || isTool(spec.modules[target]))
    .map((target): OwnershipFault => ({ kind: 'unknown-may-use', module, target })))
}

function compositionImportFaults(spec: ModuleGraphSpec, files: readonly string[]): OwnershipFault[] {
  return Object.entries(spec.composition_imports).flatMap(([root, importers]): OwnershipFault[] => [
    ...(spec.composition_roots.includes(root) ? [] : [{ kind: 'composition-import-not-root', root } as const]),
    ...importers.filter(importer => !files.includes(importer)).map((importer): OwnershipFault => ({ kind: 'composition-importer-missing', root, importer })),
  ])
}

function placementFaults(module: string, parts: readonly ModulePart[], held: readonly string[]): OwnershipFault[] {
  return held.flatMap((file): OwnershipFault[] => {
    const holding = parts.filter(({ owns }) => heldBy(owns, file)).map(({ id }) => id)
    if (holding.length === 0)
      return [{ kind: 'part-unplaced', module, file }]
    return holding.length > 1 ? [{ kind: 'part-twice', module, file, parts: holding }] : []
  })
}

function partGlobFaults(module: string, parts: readonly ModulePart[], held: readonly string[]): OwnershipFault[] {
  return parts.flatMap(({ id, owns, contract }) => [
    ...owns.filter(glob => !glob.startsWith(CARVED_OUT) && !held.some(file => matchesGlob(glob, file))).map((glob): OwnershipFault => ({ kind: 'part-glob-matches-nothing', module, part: id, glob })),
    ...contract.filter(glob => !glob.startsWith(CARVED_OUT) && !(isFolderGlob(glob) && owns.includes(glob)) && !held.some(file => matchesGlob(glob, file) && heldBy(owns, file))).map((glob): OwnershipFault => ({ kind: 'part-contract-outside-owns', module, part: id, glob })),
  ])
}

function partFaults(spec: ModuleGraphSpec, files: readonly string[]): OwnershipFault[] {
  return Object.entries(spec.parts ?? {}).flatMap(([module, parts]): OwnershipFault[] => {
    if (spec.modules[module] === undefined)
      return [{ kind: 'parts-of-no-module', module }]
    const held = files.filter(file => ownerOf(spec, file)[0] === module)
    return [...placementFaults(module, parts, held), ...partGlobFaults(module, parts, held)]
  })
}

export function ownershipFaults(spec: ModuleGraphSpec, files: readonly string[]): OwnershipFault[] {
  return [...fileFaults(spec, files), ...staleGlobs(spec, files), ...contractFaults(spec, files), ...mayUseFaults(spec), ...compositionImportFaults(spec, files), ...partFaults(spec, files)]
}

export function faultLine(fault: OwnershipFault): string {
  switch (fault.kind) {
    case 'unowned':
      return `${fault.file}: in no module and no exclusion`
    case 'owned-twice':
      return `${fault.file}: held by ${fault.holders.join(', ')}`
    case 'contract-outside-owns':
      return `${fault.module}: contract ${fault.glob} is not inside its owns`
    case 'glob-matches-nothing':
      return `${fault.holder}: ${fault.glob} matches no file`
    case 'unknown-may-use':
      return `${fault.module}: may_use names ${fault.target}, which is not another module`
    case 'composition-import-not-root':
      return `composition_imports: ${fault.root} is not a composition root`
    case 'composition-importer-missing':
      return `composition_imports: ${fault.root} lists ${fault.importer}, which matches no file`
    case 'parts-of-no-module':
      return `parts: ${fault.module} is not a module`
    case 'part-unplaced':
      return `${fault.module}: ${fault.file} is in none of its parts`
    case 'part-twice':
      return `${fault.module}: ${fault.file} is in the parts ${fault.parts.join(', ')}`
    case 'part-glob-matches-nothing':
      return `${fault.module}: part ${fault.part} names ${fault.glob}, which matches no file of the module`
    case 'part-contract-outside-owns':
      return `${fault.module}: the contract ${fault.glob} of part ${fault.part} is not inside the part`
  }
}
