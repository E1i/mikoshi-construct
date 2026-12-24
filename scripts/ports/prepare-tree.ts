import type { LauncherStarter, NativeLoader } from './native-files.js'
import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { browserLabInstalledScript } from '../../src/commands/attach/settings.js'
import { processGit } from './git.js'
import { treeRefusesLine } from './native-files.js'
import { PREPARE_ENV_KEYS } from './session.js'

export type TreePreparer = (tree: string) => void

export const PREPARE_TREE = ['pnpm', 'install', '--frozen-lockfile', '--prefer-offline', '--ignore-scripts']

export const PREPARE_MS = 10 * 60_000

const LOCKFILE = 'pnpm-lock.yaml'
const BROWSER_LAB = 'scripts/construct/browser-lab.mjs'
const FACTORY_LAB = path.join(import.meta.dirname, '..', '..', BROWSER_LAB)
const PUBLIC_REGISTRY = 'https://registry.npmjs.org/'
const NODE_MODULES = 'node_modules'
const VIRTUAL_STORE = '.pnpm'
const PACKAGE_MANIFEST = 'package.json'

const LAB_TOOLS = [
  { declared: /\bPLAYWRIGHT_CORE = '(playwright-core@\d+\.\d+\.\d+)'/, name: 'playwright-core', bin: 'playwright-core', install: 'playwright-core install chromium', readByBrowserWitnessThroughTree: true },
  { declared: /\bPLAYWRIGHT_CLI = '(@playwright\/cli@\d+\.\d+\.\d+)'/, name: '@playwright/cli', bin: 'playwright-cli', install: 'playwright-cli install-browser chromium', readByBrowserWitnessThroughTree: false },
] as const

type LabTool = typeof LAB_TOOLS[number]

export function prepareEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(PREPARE_ENV_KEYS.filter(key => env[key] !== undefined).map(key => [key, env[key]]))
}

const RESTORE_PACKAGES = '--force'

type InstallRunner = (tree: string, args: readonly string[]) => void

const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies'] as const

function directDependencies(tree: string): string[] {
  const manifest = path.join(tree, 'package.json')
  if (!existsSync(manifest))
    return []
  let declared: Partial<Record<typeof DEPENDENCY_FIELDS[number], Record<string, string>>>
  try {
    declared = JSON.parse(readFileSync(manifest, 'utf8')) as typeof declared
  }
  catch {
    return []
  }
  return [...new Set(DEPENDENCY_FIELDS.flatMap(field => Object.keys(declared[field] ?? {})))]
}

function holdsAPackage(dir: string): boolean {
  return existsSync(path.join(dir, PACKAGE_MANIFEST))
}

function packagesLinkedIn(modules: string): string[] {
  return readdirSync(modules).filter(name => !name.startsWith('.')).flatMap(name => name.startsWith('@') ? readdirSync(path.join(modules, name)).map(scoped => path.join(modules, name, scoped)) : [path.join(modules, name)])
}

function modulesOfStoreEntry(store: string, entry: string): string {
  return entry === NODE_MODULES ? path.join(store, entry) : path.join(store, entry, NODE_MODULES)
}

function isLink(entry: string): boolean {
  return lstatSync(entry, { throwIfNoEntry: false })?.isSymbolicLink() ?? false
}

function isInside(dir: string, file: string): boolean {
  return file.startsWith(`${dir}${path.sep}`)
}

function linksIntoTheLab(link: string, cache: string): boolean {
  return isInside(cache, readlinkSync(link))
}

function resolvesOutside(root: string, link: string): boolean {
  return existsSync(link) && !isInside(root, realpathSync(link))
}

function linksAmongPackages(modules: string): string[] {
  return readdirSync(modules, { withFileTypes: true })
    .filter(entry => entry.name === VIRTUAL_STORE || !entry.name.startsWith('.'))
    .flatMap((entry) => {
      const held = path.join(modules, entry.name)
      return entry.name.startsWith('@') && entry.isDirectory() ? readdirSync(held).map(scoped => path.join(held, scoped)) : [held]
    })
    .filter(isLink)
}

function linksOutOfTheTree(tree: string): string[] {
  const modules = path.join(tree, NODE_MODULES)
  if (isLink(modules))
    return [modules]
  if (!existsSync(modules))
    return []
  const root = realpathSync(tree)
  const outside = linksAmongPackages(modules).filter(link => resolvesOutside(root, link))
  const cache = labCache(process.env)
  if (!existsSync(cache))
    return outside
  const realCache = realpathSync(cache)
  return outside.filter(link => !linksIntoTheLab(link, realCache))
}

function storeIsBroken(tree: string): boolean {
  const store = path.join(tree, NODE_MODULES, VIRTUAL_STORE)
  if (!existsSync(store))
    return false
  try {
    const entries = readdirSync(store, { withFileTypes: true }).filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
    return entries.some((entry) => {
      const modules = modulesOfStoreEntry(store, entry.name)
      return !existsSync(modules) || packagesLinkedIn(modules).some(linked => !holdsAPackage(linked))
    })
  }
  catch {
    return true
  }
}

export function lacksItsPackages(tree: string): boolean {
  if (!existsSync(path.join(tree, LOCKFILE)))
    return false
  if (!existsSync(path.join(tree, NODE_MODULES)) || linksOutOfTheTree(tree).length > 0)
    return true
  return directDependencies(tree).some(name => !holdsAPackage(path.join(tree, NODE_MODULES, name))) || storeIsBroken(tree)
}

function runInstall(tree: string, args: readonly string[]): void {
  execFileSync(PREPARE_TREE[0]!, args, { cwd: tree, env: prepareEnv(process.env), timeout: PREPARE_MS, stdio: ['ignore', 'pipe', 'pipe'] })
}

export function packagesStayBrokenLine(tree: string): string {
  return `the packages of ${tree} stay broken after ${PREPARE_TREE.join(' ')} ${RESTORE_PACKAGES}: a direct dependency or a package of node_modules/${VIRTUAL_STORE} is missing or links outside the tree`
}

function brokenAfterInstall(tree: string, load?: NativeLoader, start?: LauncherStarter): string | null {
  return lacksItsPackages(tree) ? packagesStayBrokenLine(tree) : treeRefusesLine(tree, load, start)
}

export function prepareTree(tree: string, run: InstallRunner = runInstall, load?: NativeLoader, start?: LauncherStarter): void {
  const plain = PREPARE_TREE.slice(1)
  const forced = lacksItsPackages(tree)
  for (const link of linksOutOfTheTree(tree))
    unlinkSync(link)
  run(tree, forced ? [...plain, RESTORE_PACKAGES] : plain)
  let broken = brokenAfterInstall(tree, load, start)
  if (broken !== null && !forced) {
    run(tree, [...plain, RESTORE_PACKAGES])
    broken = brokenAfterInstall(tree, load, start)
  }
  if (broken !== null)
    throw new Error(broken)
}

function labHome(env: NodeJS.ProcessEnv): string {
  return path.join(env.HOME ?? os.homedir(), '.construct', 'browser-lab')
}

function labCache(env: NodeJS.ProcessEnv): string {
  return path.join(labHome(env), 'npm-cache')
}

function installLabScript(factoryLab: string, env: NodeJS.ProcessEnv): void {
  const installed = browserLabInstalledScript(env.HOME ?? os.homedir())
  const temporary = `${installed}.${process.pid}.tmp`
  mkdirSync(path.dirname(installed), { recursive: true })
  try {
    copyFileSync(factoryLab, temporary)
    renameSync(temporary, installed)
  }
  catch (error) {
    rmSync(temporary, { force: true })
    throw error
  }
}

function installedBinary(cache: string, spec: string, tool: LabTool, env: NodeJS.ProcessEnv): string {
  const said = execFileSync('npx', ['--yes', '--package', spec, '-c', `${tool.install} && command -v ${tool.bin}`], { cwd: cache, env, encoding: 'utf8', timeout: PREPARE_MS, stdio: ['ignore', 'pipe', 'pipe'] })
  return realpathSync(said.trim().split('\n').at(-1)!)
}

function packageRoot(binary: string, tool: LabTool): string {
  const inPackage = `${path.join(NODE_MODULES, tool.name)}${path.sep}`
  const at = binary.lastIndexOf(inPackage)
  if (at === -1)
    throw new Error(`${binary} is not inside a ${tool.name} package`)
  return binary.slice(0, at + inPackage.length - 1)
}

function linkUnlessTheRepositorysOwn(link: string, target: string, cache: string): void {
  const held = lstatSync(link, { throwIfNoEntry: false })
  if (held !== undefined) {
    if (!held.isSymbolicLink() || !linksIntoTheLab(link, cache))
      return
    rmSync(link)
  }
  mkdirSync(path.dirname(link), { recursive: true })
  symlinkSync(target, link)
}

export function preinstallBrowser(tree: string, env: NodeJS.ProcessEnv = process.env, factoryLab: string = FACTORY_LAB): void {
  if (!existsSync(path.join(tree, BROWSER_LAB)))
    return
  const prepared = prepareEnv(env)
  processGit.read(tree, ['check-ignore', '-q', `${NODE_MODULES}/`], { env: prepared })
  const text = readFileSync(factoryLab, 'utf8')
  const npxEnv = { ...prepared, npm_config_registry: PUBLIC_REGISTRY, npm_config_cache: labCache(env), npm_config_ignore_scripts: 'true' }
  for (const tool of LAB_TOOLS) {
    const spec = tool.declared.exec(text)?.[1]
    if (spec === undefined)
      continue
    mkdirSync(npxEnv.npm_config_cache, { recursive: true })
    const cache = realpathSync(npxEnv.npm_config_cache)
    const binary = installedBinary(cache, spec, tool, npxEnv)
    if (!tool.readByBrowserWitnessThroughTree)
      continue
    linkUnlessTheRepositorysOwn(path.join(tree, NODE_MODULES, tool.name), packageRoot(binary, tool), cache)
    linkUnlessTheRepositorysOwn(path.join(tree, NODE_MODULES, '.bin', tool.bin), binary, cache)
  }
  installLabScript(factoryLab, env)
}

export function failureOf(error: unknown): string {
  const stderr = (error as { stderr?: unknown }).stderr
  const said = Buffer.isBuffer(stderr) || typeof stderr === 'string' ? String(stderr).trim() : ''
  return said !== '' ? said : error instanceof Error ? error.message : String(error)
}

export function notPreparedLine(tree: string, why: string): string {
  return `the bus could not run ${PREPARE_TREE.join(' ')} in ${tree} before the session, so the session starts on the tree as it stands: ${why}`
}

export function browserNotPreinstalledLine(tree: string, why: string): string {
  return `the bus could not preinstall the browser lab in ${tree} before the session, so a browser-lab run in that session ends as unobserved when a tool is missing from the lab cache: ${why}`
}

function failureLine(step: TreePreparer, tree: string, lineOf: (tree: string, why: string) => string): string | null {
  try {
    step(tree)
    return null
  }
  catch (error) {
    return lineOf(tree, failureOf(error))
  }
}

export function prepareBeforeSession(tree: string, prepare: TreePreparer = prepareTree, preinstall: TreePreparer = preinstallBrowser): string | null {
  const unprepared = existsSync(path.join(tree, LOCKFILE)) ? failureLine(prepare, tree, notPreparedLine) : null
  const noBrowser = failureLine(preinstall, tree, browserNotPreinstalledLine)
  return unprepared === null || noBrowser === null ? unprepared ?? noBrowser : `${unprepared}\n${noBrowser}`
}

export class TreePackagesBroken extends Error {}

export function packagesStayBrokenAfterRebuildLine(tree: string, why: string | null): string {
  return `the packages of ${tree} stay broken after the bus reinstalled them and rebuilt its node_modules from nothing, so no session starts on it${why === null ? '' : `: ${why}`}`
}

export function readyForSession(tree: string, prepare: TreePreparer = prepareTree, preinstall: TreePreparer = preinstallBrowser, load?: NativeLoader, start?: LauncherStarter): string | null {
  const unprepared = prepareBeforeSession(tree, prepare, preinstall)
  if (!lacksItsPackages(tree)) {
    const refused = treeRefusesLine(tree, load, start)
    if (refused === null)
      return unprepared
    if (!existsSync(path.join(tree, LOCKFILE)))
      throw new TreePackagesBroken(`${refused}; ${tree} has no ${LOCKFILE} to rebuild it from, so no session starts on it`)
  }
  rmSync(path.join(tree, NODE_MODULES), { recursive: true, force: true })
  const rebuilt = failureLine(prepare, tree, notPreparedLine)
  const lacks = lacksItsPackages(tree)
  const stillRefused = lacks ? null : treeRefusesLine(tree, load, start)
  if (lacks || stillRefused !== null)
    throw new TreePackagesBroken(packagesStayBrokenAfterRebuildLine(tree, stillRefused ?? rebuilt ?? unprepared))
  return unprepared
}

export interface SessionReadiness { said: string | null, broken: string | null }

export function sessionReadiness(tree: string, prepare?: TreePreparer, load?: NativeLoader, start?: LauncherStarter): SessionReadiness {
  try {
    return { said: readyForSession(tree, prepare, undefined, load, start), broken: null }
  }
  catch (error) {
    return { said: null, broken: failureOf(error) }
  }
}

export interface TreePackages {
  whole: (worktree: string) => boolean
  restore: (worktree: string) => string | null
  discard: (worktree: string, branch: string) => void
}

function restoredPackages(worktree: string): string | null {
  try {
    prepareTree(worktree)
    return null
  }
  catch (error) {
    return failureOf(error)
  }
}

function holdsCommit(worktree: string, commit: string, tip: string): boolean {
  try {
    processGit.read(worktree, ['merge-base', '--is-ancestor', commit, tip])
    return true
  }
  catch {
    return false
  }
}

function discardTree(repo: string, worktree: string, branch: string): void {
  if (processGit.read(worktree, ['status', '--porcelain']).trim() !== '')
    throw new TreePackagesBroken(`the card tree ${worktree} has broken packages and uncommitted changes; the bus does not recreate it over them`)
  processGit.read(worktree, ['fetch', '-q', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`])
  if (!holdsCommit(worktree, 'HEAD', `origin/${branch}`))
    throw new TreePackagesBroken(`the card tree ${worktree} has broken packages and commits origin/${branch} lacks; the bus does not recreate it over them`)
  processGit.read(repo, ['worktree', 'remove', '--force', worktree])
}

export function gitTreePackages(repo: string): TreePackages {
  return { whole: worktree => !lacksItsPackages(worktree), restore: restoredPackages, discard: (worktree, branch) => discardTree(repo, worktree, branch) }
}

export function packagesStayBrokenAfterRecreateLine(worktree: string, branch: string, why: string | null): string {
  return `the packages of the card tree ${worktree} stay broken after the bus reinstalled them and recreated the tree on ${branch}${why === null ? '' : `: ${why}`}`
}

export function wholeOrRecreated(worktree: string, branch: string, packages: TreePackages, recreate: (worktree: string, branch: string) => void): void {
  if (packages.whole(worktree))
    return
  const restoring = packages.restore(worktree)
  if (packages.whole(worktree))
    return
  packages.discard(worktree, branch)
  recreate(worktree, branch)
  if (!packages.whole(worktree))
    throw new TreePackagesBroken(packagesStayBrokenAfterRecreateLine(worktree, branch, restoring))
}
