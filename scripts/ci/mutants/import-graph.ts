import type TS from 'typescript'
import type { Graph } from '../layers.js'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { messageOf } from '../../core/layout/errors.js'

interface Resolution { options: TS.CompilerOptions, cache: TS.ModuleResolutionCache }

export const VITEST = 'vitest/node'

const TSCONFIG = 'tsconfig.json'
const DECLARATION = /\.d\.([cm]?)ts$/

function installedAtOrAbove(folder: string, name: string): boolean {
  const above = path.dirname(folder)
  return existsSync(path.join(folder, 'node_modules', name)) || (above !== folder && installedAtOrAbove(above, name))
}

export function resolvedInProject(root: string, module: string): string {
  const name = module.split('/')[0]!
  if (!installedAtOrAbove(path.resolve(root), name))
    throw new Error(`${name} is missing in ${root}: the mutation run loads it from the project it judges, so install ${name} there`)
  try {
    return createRequire(path.join(root, 'package.json')).resolve(module)
  }
  catch (error) {
    throw new Error(`the ${name} of ${root} gives no ${module}: ${messageOf(error).split('\n')[0]}`)
  }
}

export async function loadedFromProject<Module>(root: string, module: string): Promise<Module> {
  return await import(pathToFileURL(resolvedInProject(root, module)).href) as Module
}

class ProjectImports {
  private readonly root: string
  private readonly files: ReadonlySet<string>
  private readonly resolutions = new Map<string | undefined, Resolution>()

  constructor(private readonly ts: typeof TS, root: string, files: readonly string[]) {
    this.root = realpathSync(root)
    this.files = new Set(files.filter(file => existsSync(path.join(this.root, file))))
  }

  graph(): Graph {
    return new Map([...this.files].map(file => [file, this.importsOf(file)]))
  }

  private importsOf(file: string): string[] {
    const from = path.join(this.root, file)
    const { options, cache } = this.resolutionFor(path.dirname(from))
    const { importedFiles } = this.ts.preProcessFile(readFileSync(from, 'utf8'), true, true)
    const targets = importedFiles.flatMap(({ fileName }) => {
      const { resolvedModule } = this.ts.resolveModuleName(fileName, from, options, this.ts.sys, cache)
      return resolvedModule === undefined ? [] : this.trackedAt(resolvedModule.resolvedFileName)
    })
    return [...new Set(targets)]
  }

  private trackedAt(resolved: string): string[] {
    const file = path.relative(this.root, resolved)
    const described = file.replace(DECLARATION, '.$1js')
    return [described, file].filter(each => this.files.has(each)).slice(0, 1)
  }

  private resolutionFor(directory: string): Resolution {
    const nearest = this.ts.findConfigFile(directory, this.ts.sys.fileExists, TSCONFIG)
    const config = nearest?.startsWith(`${this.root}/`) === true ? nearest : undefined
    const known = this.resolutions.get(config)
    if (known !== undefined)
      return known
    const options = this.optionsOf(config)
    const resolution = { options, cache: this.ts.createModuleResolutionCache(this.root, name => name, options) }
    this.resolutions.set(config, resolution)
    return resolution
  }

  private optionsOf(config: string | undefined): TS.CompilerOptions {
    const { ts } = this
    const asVitestResolves = { module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, allowJs: true }
    if (config === undefined)
      return asVitestResolves
    const written: unknown = ts.readConfigFile(config, ts.sys.readFile).config ?? {}
    const { options } = ts.parseJsonConfigFileContent(written, { ...ts.sys, readDirectory: () => [] }, path.dirname(config), undefined, config)
    return { ...options, ...asVitestResolves }
  }
}

export function importGraph(ts: typeof TS, root: string, files: readonly string[]): Graph {
  return new ProjectImports(ts, root, files).graph()
}
