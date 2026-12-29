import type { Options } from 'tsup'
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { build, defineConfig } from 'tsup'
import { PACKAGE_SCRIPT_LAUNCHER, packageScriptStarter } from './scripts/core/layout/built-entry.js'
import { FACTORY_FOLDERS, FACTORY_NAMED, FACTORY_ROOT, FACTORY_RUNTIME, GENERATED_FILES } from './scripts/core/layout/factory-paths.js'
import { FACTORY_CONCEPT_FOLDER } from './scripts/core/layout/generated-files.js'

export const OUT_DIR = 'dist'
export const FACTORY_DIRECTORIES = FACTORY_FOLDERS.entries

const FACTORY_SCRIPT = new RegExp(`^${packageScriptStarter()} (${FACTORY_ROOT}/(?:${FACTORY_DIRECTORIES.join('|')})(?:/[\\w-]+)*/[\\w-]+\\.ts)(?:\\s|$)`)
const LAUNCHED_SCRIPT = new RegExp(`(?:^|\\s)${PACKAGE_SCRIPT_LAUNCHER.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')} (${FACTORY_ROOT}/(?:[\\w-]+/)*[\\w-]+\\.ts)(?=\\s|$)`, 'g')
const RUNTIME_ASSETS = Object.values(FACTORY_RUNTIME).filter(file => !file.endsWith('.ts'))
const FENCE_STARTER = 'scripts/ports/fence/fence-run.ts'
const RUNTIME_SOURCES = [...Object.values(FACTORY_RUNTIME).filter(file => file.endsWith('.ts')), FENCE_STARTER]
const STATIC_IMPORT = /^(?:import|export) (?!type )(?:(?:\{[^}]*\}|\* as \w+|\*|\w+(?:, \{[^}]*\})?) from )?['"](\.{1,2}\/[^'"]+)['"]/gm
const DYNAMIC_IMPORT = /\bimport\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g
const NAMED_SCRIPT = /(?<![\w./-])((?:scripts|src)\/[\w./-]+\.ts)\b/g
const NAMED_FILE = /['"]((?:scripts|src)\/[\w./-]+\.\w+)['"]/g
const BESIDE_THE_MODULE = /path\.(?:join|resolve)\(import\.meta\.dirname((?:,\s*'[^']*')*)\)/g
const ROOT_CONSTANT = /const (\w+) = (?:path\.(?:join|resolve)|repositoryRoot)\(import\.meta\.dirname((?:,\s*'[^']*')*)\)/g
const SEGMENT = /'([^']*)'/g
const BESIDE_THE_URL = /new URL\(\s*'(\.{1,2}\/[^']*\.\w+)',\s*import\.meta\.url\s*\)/g
const ANCHORED_AT_THE_MODULE = /\bimport\.meta\.(?:dirname|url)\b/
const GENERATED_ROW = /\bGENERATED_FILES\.(\w+)\.path\b/g
const CONCEPT_FOLDER_NAMED = /\bFACTORY_CONCEPT_FOLDER\b/
const FOLDER_ROW = '/'
const TEST_SOURCES = `${FACTORY_FOLDERS.tests[0]}/`
const INSTALLED_DEPENDENCIES = 'node_modules/'
const TYPESCRIPT = '.ts'
const PLAIN_MODULE = '.mjs'
const ROOT_FILES_ONLY = '!*/**'
const NESTED_FILES_ONLY = '!*'
const PACK_IGNORE = '.npmignore'
const BUILT_MODULE = '.js'
export const LOADED_ONLY_AT_RUNTIME = ['node-pty']

function packageScripts(): Record<string, string> {
  return (JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> }).scripts
}

function segmentsOf(list: string): string[] {
  return [...list.matchAll(SEGMENT)].map(([, segment]) => segment!)
}

function escaped(name: string): string {
  return name.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function launchedBy(command: string): string[] {
  return [...command.matchAll(LAUNCHED_SCRIPT)].map(([, script]) => script!)
}

export function factoryEntries(scripts: Record<string, string> = packageScripts()): string[] {
  return [...new Set(Object.values(scripts).flatMap(command => FACTORY_SCRIPT.exec(command)?.[1] ?? []))].sort()
}

export function importsOf(source: string, text: string): string[] {
  return [...text.matchAll(STATIC_IMPORT), ...text.matchAll(DYNAMIC_IMPORT)]
    .map(([, specifier]) => path.join(path.dirname(source), specifier!).replace(/\.js$/, TYPESCRIPT))
}

export function scriptsNamedBy(text: string): string[] {
  return [...text.matchAll(NAMED_SCRIPT)].map(([, named]) => named!).filter(named => !named.startsWith(TEST_SOURCES))
}

export function assetsNamedBy(text: string): string[] {
  return [...text.matchAll(NAMED_FILE)].map(([, named]) => named!).filter(named => !named.endsWith(TYPESCRIPT) && !named.startsWith(TEST_SOURCES))
}

export function locatedBy(source: string, text: string): string[] {
  const here = path.dirname(source)
  const roots = [...text.matchAll(ROOT_CONSTANT)].map(([, name, segments]) => [name!, path.join(here, ...segmentsOf(segments!))] as const)
  const fromRoots = roots.flatMap(([name, root]) => [...text.matchAll(new RegExp(`path\\.(?:join|resolve)\\(${escaped(name)}((?:,\\s*'[^']*')+)\\)`, 'g'))]
    .map(([, segments]) => path.join(root, ...segmentsOf(segments!))))
  const beside = [...text.matchAll(BESIDE_THE_MODULE)].map(([, segments]) => path.join(here, ...segmentsOf(segments!)))
  const besideTheUrl = [...text.matchAll(BESIDE_THE_URL)].map(([, relative]) => path.join(here, relative!))
  return [...beside, ...besideTheUrl, ...fromRoots].filter(located => path.relative(located, here).startsWith('..') && !located.startsWith(INSTALLED_DEPENDENCIES))
}

export function generatedRecordsReadBy(text: string): string[] {
  if (!ANCHORED_AT_THE_MODULE.test(text))
    return []
  const rows: Readonly<Record<string, { path: string }>> = GENERATED_FILES
  const records = [...new Set([...text.matchAll(GENERATED_ROW)].flatMap(([, id]) => rows[id!]?.path ?? []))]
    .filter(record => !record.endsWith(TYPESCRIPT) && !record.endsWith(FOLDER_ROW))
  return CONCEPT_FOLDER_NAMED.test(text) ? [...records, FACTORY_CONCEPT_FOLDER] : records
}

function reach(entries: readonly string[]): { sources: string[], assets: string[] } {
  const sources = new Set<string>()
  const assets = new Set<string>()
  const pending = [...entries, ...RUNTIME_SOURCES]
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (sources.has(next))
      continue
    sources.add(next)
    const text = readFileSync(next, 'utf8')
    const registry = next === FACTORY_NAMED.factoryRegistry
    const located = [...locatedBy(next, text), ...(registry ? [] : [...assetsNamedBy(text), ...generatedRecordsReadBy(text)])].filter(file => existsSync(file))
    const imported = importsOf(next, text)
    pending.push(...imported.filter(file => !file.endsWith(PLAIN_MODULE)), ...(registry ? [] : scriptsNamedBy(text).filter(file => existsSync(file))), ...located.filter(file => file.endsWith(TYPESCRIPT)))
    for (const asset of [...located.filter(file => !file.endsWith(TYPESCRIPT)), ...imported.filter(file => file.endsWith(PLAIN_MODULE))])
      assets.add(asset)
  }
  return { sources: [...sources].sort(), assets: [...assets].sort() }
}

export function factoryGraph(entries: readonly string[] = factoryEntries()): string[] {
  return reach(entries).sources
}

export function factoryAssets(entries: readonly string[] = factoryEntries()): string[] {
  return [...new Set([...reach(entries).assets, ...RUNTIME_ASSETS.filter(file => existsSync(file))])].sort()
}

export function checkoutEntries(scripts: Record<string, string> = packageScripts()): string[] {
  return [...new Set(Object.values(scripts).flatMap(launchedBy))].sort()
}

export function checkoutOnlyGraph(entries: readonly string[] = checkoutEntries()): string[] {
  const factory = new Set(factoryGraph())
  return reach(entries).sources.filter(source => !factory.has(source))
}

export function packIgnores(sources: readonly string[]): Record<string, string[]> {
  const ignores: Record<string, string[]> = {}
  for (const source of sources) {
    const [top, ...rest] = source.split('/')
    ;(ignores[top!] ??= []).push(`/${rest.join('/').replace(/\.ts$/, BUILT_MODULE)}`)
  }
  return ignores
}

export function copyFactoryAssets(outDir: string): void {
  for (const asset of factoryAssets())
    cpSync(asset, path.join(outDir, asset), { recursive: true })
}

const shared = {
  format: ['esm'],
  target: 'node22',
  outDir: OUT_DIR,
  removeNodeProtocol: false,
  banner: { js: '#!/usr/bin/env -S node --disable-warning=ExperimentalWarning' },
} satisfies Options

export function checkoutBuild(outDir: string = OUT_DIR): Options {
  const sources = checkoutOnlyGraph()
  return {
    ...shared,
    entry: sources,
    outDir,
    bundle: false,
    clean: false,
    esbuildOptions(options) {
      options.outbase = '.'
    },
    async onSuccess() {
      for (const [top, lines] of Object.entries(packIgnores(sources))) {
        mkdirSync(path.join(outDir, top), { recursive: true })
        writeFileSync(path.join(outDir, top, PACK_IGNORE), `${lines.join('\n')}\n`)
      }
    },
  }
}

export const productBuild = {
  ...shared,
  entry: ['src/cli.ts'],
  external: LOADED_ONLY_AT_RUNTIME,
  clean: [ROOT_FILES_ONLY],
} satisfies Options

export const factoryBuild = {
  ...shared,
  entry: factoryGraph(),
  bundle: false,
  clean: [NESTED_FILES_ONLY],
  esbuildOptions(options) {
    options.outbase = '.'
  },
  async onSuccess(this: { outDir: string }) {
    copyFactoryAssets(this.outDir)
    await build({ ...checkoutBuild(this.outDir), config: false, silent: true })
  },
} satisfies Options

export default defineConfig([productBuild, factoryBuild])
