import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SOURCE_MODULE = /\.ts$/
const BUILT_MODULE = '.js'
const SOURCE_LOADER: readonly string[] = Object.freeze(['--import', 'tsx'])
const TYPE_ONLY_IMPORT = /^[ \t]*(?:import|export)[ \t]+type[ \t]+(?:\{[^}]*\}|\*[ \t]+as[ \t]+\w+|\w+)\s+from\s*'[^']+'/gm

export const CHECKOUT_BUILD_DIR = 'dist'
export const BUILT_FROM_FILE = 'built-from'

export interface BuiltEntry {
  url: URL
  file: string
  loader: readonly string[]
}

export function runsFromTheBuild(module: string): boolean {
  return !SOURCE_MODULE.test(new URL(module).pathname)
}

export function builtEntry(source: URL, module: string): BuiltEntry {
  if (!SOURCE_MODULE.test(source.pathname))
    throw new Error(`${source.href} names no .ts source, so it has no built twin to resolve`)
  const fromTheBuild = runsFromTheBuild(module)
  const url = fromTheBuild ? new URL(source.pathname.replace(SOURCE_MODULE, BUILT_MODULE), source) : source
  return { url, file: fileURLToPath(url), loader: fromTheBuild ? [] : SOURCE_LOADER }
}

export function runtimeSourceOf(root: string): (file: string) => string | null {
  return (file) => {
    try {
      return readFileSync(path.join(root, file), 'utf8').replace(TYPE_ONLY_IMPORT, '')
    }
    catch {
      return null
    }
  }
}

export function builtFromFile(root: string): string {
  return path.join(root, CHECKOUT_BUILD_DIR, BUILT_FROM_FILE)
}

export function builtFrom(root: string): string | null {
  const file = builtFromFile(root)
  if (!existsSync(file))
    return null
  const head = readFileSync(file, 'utf8').trim()
  return head === '' ? null : head
}

export function repositoryRoot(moduleDir: string, ...up: string[]): string {
  const root = path.resolve(moduleDir, ...up)
  if (path.basename(root) !== CHECKOUT_BUILD_DIR)
    return root
  const checkout = path.dirname(root)
  return existsSync(builtFromFile(checkout)) ? checkout : root
}

export function buildOf(root: string, head: string | undefined): string | null {
  return head !== undefined && head !== '' && builtFrom(root) === head ? root : null
}

export type BuildRun = (root: string) => { ok: boolean, output: string }

export class CheckoutBuild {
  private failedOn: string | null = null
  private readonly root: string
  private readonly run: BuildRun
  private readonly prefix: string

  constructor(root: string, run: BuildRun, prefix: string) {
    this.root = root
    this.run = run
    this.prefix = prefix
  }

  ensure(head: string | undefined): string[] {
    if (head === undefined || head === '' || buildOf(this.root, head) !== null || this.failedOn === head)
      return []
    const built = this.run(this.root)
    if (!built.ok) {
      this.failedOn = head
      return [`${this.prefix}the factory build of ${head} failed, so bus processes start from their sources through tsx until the next head: ${built.output.trim().split('\n').at(-1) ?? ''}`]
    }
    writeFileSync(builtFromFile(this.root), `${head}\n`)
    return [`${this.prefix}built the factory once for ${head}; bus processes start from ${CHECKOUT_BUILD_DIR}, not through tsx`]
  }
}

const GIT_ENTRY = '.git'
const GIT_DIR_POINTER = /^gitdir:[ \t]*(\S.*)$/m
const SYMBOLIC_REF = /^ref:\s*(\S+)$/
const COMMON_DIR_FILE = 'commondir'
const PACKED_REFS_FILE = 'packed-refs'
const LAUNCHER_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')

export const PACKAGE_SCRIPT_LAUNCHER = 'node --disable-warning=ExperimentalWarning scripts/core/layout/built-entry.ts'
export const PACKAGE_SCRIPT_STARTERS: readonly string[] = Object.freeze([`node ${SOURCE_LOADER.join(' ')}`, PACKAGE_SCRIPT_LAUNCHER])

export function packageScriptStarter(): string {
  return `(?:${PACKAGE_SCRIPT_STARTERS.map(starter => starter.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`
}

function readOrNull(file: string): string | null {
  try {
    return readFileSync(file, 'utf8')
  }
  catch {
    return null
  }
}

function gitDirOf(root: string): string | null {
  const entry = path.join(root, GIT_ENTRY)
  if (!existsSync(entry))
    return null
  if (statSync(entry).isDirectory())
    return entry
  const pointer = GIT_DIR_POINTER.exec(readOrNull(entry) ?? '')?.[1]?.trim()
  return pointer === undefined ? null : path.resolve(root, pointer)
}

function packedRef(commonDir: string, ref: string): string | null {
  const line = (readOrNull(path.join(commonDir, PACKED_REFS_FILE)) ?? '').split('\n').find(row => row.endsWith(` ${ref}`))
  return line === undefined ? null : line.slice(0, line.indexOf(' '))
}

export function checkoutHead(root: string): string | null {
  const gitDir = gitDirOf(root)
  if (gitDir === null)
    return null
  const head = readOrNull(path.join(gitDir, 'HEAD'))?.trim()
  if (head === undefined || head === '')
    return null
  const ref = SYMBOLIC_REF.exec(head)?.[1]
  if (ref === undefined)
    return head
  const common = readOrNull(path.join(gitDir, COMMON_DIR_FILE))?.trim()
  const commonDir = common === undefined || common === '' ? gitDir : path.resolve(gitDir, common)
  const loose = (readOrNull(path.join(gitDir, ref)) ?? readOrNull(path.join(commonDir, ref)))?.trim()
  return loose === undefined || loose === '' ? packedRef(commonDir, ref) : loose
}

export function packageScriptEntry(root: string, script: string): BuiltEntry {
  const source = pathToFileURL(path.resolve(root, script))
  const twin = path.join(root, CHECKOUT_BUILD_DIR, script.replace(SOURCE_MODULE, BUILT_MODULE))
  const current = buildOf(root, checkoutHead(root) ?? undefined) !== null && existsSync(twin)
  return current ? { url: pathToFileURL(twin), file: twin, loader: [] } : { url: source, file: fileURLToPath(source), loader: SOURCE_LOADER }
}

export async function startPackageScript(argv: readonly string[] = process.argv, root: string = LAUNCHER_ROOT): Promise<void> {
  const [node, , script, ...rest] = argv
  if (script === undefined || !SOURCE_MODULE.test(script))
    throw new Error(`${PACKAGE_SCRIPT_LAUNCHER} needs the .ts source of a package script as its first argument`)
  const entry = packageScriptEntry(root, script)
  if (entry.loader.length > 0) {
    await import(entry.loader.at(-1)!)
    process.execArgv.push(...entry.loader)
  }
  process.argv = [node ?? process.execPath, realpathSync(entry.file), ...rest]
  await import(entry.url.href)
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === import.meta.filename) {
  void (async () => {
    try {
      await startPackageScript()
    }
    catch (error) {
      console.error(error)
      process.exitCode = 1
    }
  })()
}
