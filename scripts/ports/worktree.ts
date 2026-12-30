import type { GitCommand, GitRunner } from './git.js'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { processGit } from './git.js'
import { ownNativeFiles } from './native-files.js'
import { thisSystem } from './process/index.js'
import { witnessEnv } from './session.js'

export const TECHNOLOGY_WORDS = ['git', 'pnpm', 'shell'] as const

export function taskWorktree(home: string, id: string): string {
  return path.join(home, `mc-${id}`)
}

export interface ShellResult { status: number | null, output: string }
export type Shell = (command: string, cwd: string) => ShellResult

const SHELL_BUFFER = 1 << 28
const TAIL_LINES = 20
const FROZEN_INSTALL_ARGS = ['install', '--frozen-lockfile', '--prefer-offline']
const LOCKLESS_INSTALL_ARGS = ['install', '--prefer-offline']
const LOCKFILE = 'pnpm-lock.yaml'
export const FETCH_MAIN_OVER_HTTPS = ['-c', 'url.https://github.com/.insteadOf=git@github.com:', '-c', 'url.https://github.com/.insteadOf=ssh://git@github.com/', 'fetch', 'origin', 'main']
const UNABLE_TO_CREATE = /unable to create file (.+?): /g
const ADD_FOUND_ANOTHER_CUT = /already exists/
export const FREE_TREES = '.free'
export const LEAVING_TREES = '.leaving'
const GIT_POINTER = /^gitdir:(.+)$/m
const LOCK = 'locked'
const MOVING = 'the tree pool is moving this tree\n'
const LONGEST_MOVE_MS = 10 * 60 * 1000
const CLEAN_ALL_BUT_INSTALLED = ['clean', '-fdxq', '-e', 'node_modules']
const LINK_FROM_THE_SHARED_STORE = '--config.packageImportMethod=hardlink'
const START_NO_BUILD = '--ignore-scripts'
const NEVER_INDEX_MARKER = '.metadata_never_index'

export const FREE_TREE_CAPACITY = 8

export function realShell(command: string, cwd: string): ShellResult {
  const result = spawnSync(thisSystem.commandShell, ['-c', command], { cwd, env: witnessEnv(), encoding: 'utf8', maxBuffer: SHELL_BUFFER })
  return { status: result.status, output: `${result.stdout ?? ''}${result.stderr ?? ''}` }
}

export function gitIn(cwd: string, args: string[]): string {
  return processGit.read(cwd, args, { maxBuffer: SHELL_BUFFER }).trim()
}

export type GitAsync = (cwd: string, args: string[]) => Promise<string>

export const gitInAsync: GitAsync = async (cwd, args) => {
  return (await processGit.readLater(cwd, args, { maxBuffer: SHELL_BUFFER })).trim()
}

export function lastLine(output: string): string {
  const lines = output.split('\n').map(line => line.trim()).filter(line => line !== '')
  return lines.at(-1) ?? 'no output'
}

export function tailLines(output: string, count = TAIL_LINES): string {
  return output.split('\n').filter(line => line.trim() !== '').slice(-count).join('\n')
}

export function withWorktree<T>(repo: string, base: string, run: (tree: string) => T): T {
  const dir = mkdtempSync(path.join(tmpdir(), 'ghosts-preflight-'))
  const tree = path.join(dir, 'tree')
  gitIn(repo, ['worktree', 'add', '--detach', tree, base])
  try {
    return run(tree)
  }
  finally {
    try {
      gitIn(repo, ['worktree', 'remove', '--force', tree])
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
      gitIn(repo, ['worktree', 'prune'])
    }
  }
}

export class SetupTurns {
  private last: Promise<void> = Promise.resolve()

  async take<T>(step: () => Promise<T>): Promise<T> {
    const previous = this.last
    let finish = (): void => {}
    this.last = new Promise((resolve) => {
      finish = resolve
    })
    await previous
    try {
      return await step()
    }
    finally {
      finish()
    }
  }
}

export async function withWorktreeAsync<T>(repo: string, base: string, run: (tree: string) => Promise<T>, turns: SetupTurns, git: GitAsync = gitInAsync): Promise<T> {
  const dir = mkdtempSync(path.join(tmpdir(), 'ghosts-preflight-'))
  const tree = path.join(dir, 'tree')
  await turns.take(() => git(repo, ['worktree', 'add', '--detach', tree, base]))
  try {
    return await run(tree)
  }
  finally {
    await turns.take(async () => {
      try {
        await git(repo, ['worktree', 'remove', '--force', tree])
      }
      finally {
        rmSync(dir, { recursive: true, force: true })
        await git(repo, ['worktree', 'prune'])
      }
    })
  }
}

export function stageSketch(tree: string, base: string, sketchSha: string): void {
  gitIn(tree, ['reset', '--hard', '-q', base])
  gitIn(tree, ['clean', '-fdq'])
  gitIn(tree, ['read-tree', '-m', '-u', base, sketchSha])
}

function linkedInstall(cwd: string, args: string[]): void {
  execFileSync('pnpm', [...args, LINK_FROM_THE_SHARED_STORE], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

export function pnpmInstall(cwd: string, args: string[]): void {
  try {
    linkedInstall(cwd, args)
  }
  catch {
    ownNativeFiles(cwd)
    linkedInstall(cwd, [...args, START_NO_BUILD])
  }
  ownNativeFiles(cwd)
}

export function freeTreeHome(tree: string): string {
  return path.join(path.dirname(tree), FREE_TREES)
}

function realOrAsWritten(where: string): string {
  return existsSync(where) ? realpathSync(where) : where
}

export function realSpelling(file: string): string {
  return existsSync(file) ? realpathSync(file) : path.join(realSpelling(path.dirname(file)), path.basename(file))
}

export function treeText(worktree: string, file: string): string | null {
  const where = path.join(worktree, file)
  return existsSync(where) ? readFileSync(where, 'utf8') : null
}

function registeredTrees(git: GitCommand, repo: string): string[] {
  return git(repo, ['worktree', 'list', '--porcelain'])
    .split('\n')
    .filter(line => line.startsWith('worktree '))
    .map(line => line.slice('worktree '.length))
}

function freeTreesIn(registered: readonly string[], home: string): string[] {
  const inside = realOrAsWritten(home)
  return registered.filter(tree => path.dirname(realOrAsWritten(tree)) === inside && existsSync(tree))
}

export function gitDirOf(tree: string): string | null {
  const pointer = path.join(tree, '.git')
  const found = lstatSync(pointer, { throwIfNoEntry: false })
  if (found === undefined || found.isDirectory())
    return found === undefined ? null : pointer
  const named = GIT_POINTER.exec(treeText(tree, '.git') ?? '')?.[1]?.trim()
  return named === undefined ? pointer : realOrAsWritten(path.resolve(tree, named))
}

function moveStartedAt(lock: string): number | null {
  try {
    return readFileSync(lock, 'utf8') === MOVING ? statSync(lock).mtimeMs : null
  }
  catch {
    return null
  }
}

export function forgetDeadMove(gitDir: string, startedBefore = Number.POSITIVE_INFINITY): void {
  const lock = path.join(gitDir, LOCK)
  const startedAt = moveStartedAt(lock)
  if (startedAt !== null && startedAt < startedBefore)
    rmSync(lock, { force: true })
}

export function forgetDeadMoves(git: GitCommand, repo: string): void {
  const records = path.join(git(repo, ['rev-parse', '--path-format=absolute', '--git-common-dir']).trim(), 'worktrees')
  if (!existsSync(records))
    return
  for (const record of readdirSync(records))
    forgetDeadMove(path.join(records, record), Date.now() - LONGEST_MOVE_MS)
}

function movedSafeFromPrune(git: GitCommand, repo: string, from: string, to: string): boolean {
  if (existsSync(to))
    return false
  const gitDir = gitDirOf(from)
  if (gitDir === null) {
    renameSync(from, to)
    return true
  }
  const lock = path.join(gitDir, LOCK)
  writeFileSync(lock, MOVING, { flag: 'wx' })
  try {
    git(repo, ['worktree', 'move', '--force', '--force', from, to])
    return true
  }
  finally {
    rmSync(lock, { force: true })
  }
}

function moved(git: GitCommand, repo: string, from: string, to: string): boolean {
  try {
    return movedSafeFromPrune(git, repo, from, to)
  }
  catch {
    return false
  }
}

export function parkTree(git: GitCommand, repo: string, tree: string, capacity: number): string | null {
  const home = freeTreeHome(tree)
  const registered = registeredTrees(git, repo)
  if (freeTreesIn(registered, home).length >= capacity)
    return null
  mkdirSync(home, { recursive: true })
  const parked = path.join(home, path.basename(tree))
  if (registered.includes(realSpelling(parked)))
    return null
  git(tree, ['reset', '--hard', '-q'])
  git(tree, ['checkout', '-q', '--detach'])
  git(tree, CLEAN_ALL_BUT_INSTALLED)
  return moved(git, repo, tree, parked) ? parked : null
}

function settled(git: GitCommand, tree: string, settle: (tree: string) => void): boolean {
  try {
    settle(tree)
    git(tree, CLEAN_ALL_BUT_INSTALLED)
    return git(tree, ['status', '--porcelain']).trim() === ''
  }
  catch {
    return false
  }
}

export function takeParkedTree(git: GitCommand, repo: string, parked: string, target: string): boolean {
  return moved(git, repo, parked, target)
}

export function takeFreeTree(git: GitCommand, repo: string, target: string, settle: (tree: string) => void): boolean {
  const registered = registeredTrees(git, repo)
  if (registered.includes(realSpelling(target)))
    return false
  for (const free of freeTreesIn(registered, freeTreeHome(target))) {
    if (!takeParkedTree(git, repo, free, target))
      continue
    if (settled(git, target, settle))
      return true
    git(repo, ['worktree', 'remove', '--force', target])
  }
  return false
}

function excludedFromIndexing(home: string): boolean {
  try {
    mkdirSync(home, { recursive: true })
    writeFileSync(path.join(home, NEVER_INDEX_MARKER), '')
    return true
  }
  catch {
    return false
  }
}

export interface TreeDeps {
  cwd: string
  git: (cwd: string, args: string[]) => string
  install: (cwd: string, args: string[]) => void
  exists: (target: string) => boolean
  worktreeHome?: string
  treeOf?: (id: string) => string
  holds?: (tree: string) => boolean
}

export class InMemoryShell {
  readonly ran: { command: string, cwd: string }[] = []

  constructor(private readonly answer: (command: string, cwd: string) => ShellResult) {}

  readonly shell: Shell = (command, cwd) => {
    this.ran.push({ command, cwd })
    return this.answer(command, cwd)
  }
}

export interface InMemoryTreeState {
  present?: Iterable<string>
  held?: Iterable<string>
  installRefusal?: string
}

export class InMemoryTrees implements TreeDeps {
  readonly installs: { cwd: string, args: string[] }[] = []
  readonly present: Set<string>
  private readonly held: Set<string>

  constructor(readonly cwd: string, private readonly runner: GitRunner, private readonly state: InMemoryTreeState = {}) {
    this.present = new Set(state.present)
    this.held = new Set(state.held)
  }

  readonly git: GitCommand = (cwd, args) => this.runner.read(cwd, args)

  readonly install = (cwd: string, args: string[]): void => {
    this.installs.push({ cwd, args: [...args] })
    if (this.state.installRefusal !== undefined)
      throw new Error(this.state.installRefusal)
  }

  readonly exists = (target: string): boolean => this.present.has(target)

  readonly holds = (tree: string): boolean => this.held.has(tree)
}

export type TreeOrigin = 'reused' | 'cut'

const TREE_ORIGIN_LABEL = 'tree_origin'

export function treeOriginLine(origin: TreeOrigin): string {
  return `${TREE_ORIGIN_LABEL}: ${origin}`
}

export function treeOriginIn(output: string): TreeOrigin | null {
  const found = new RegExp(`^${TREE_ORIGIN_LABEL}: (reused|cut)$`, 'm').exec(output)
  return found === null ? null : found[1] as TreeOrigin
}

export interface ReadyTree {
  worktree: string
  origin?: TreeOrigin
  how: string
  failedAppend: string
}

export interface RefusedTree { refused: string }

function firstLine(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).split('\n')[0]!
}

function gitMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).trim().split('\n').map(line => line.trim()).filter(line => line !== '').join(' / ')
}

function branchExists(deps: TreeDeps, repo: string, branch: string): boolean {
  try {
    deps.git(repo, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`])
    return true
  }
  catch {
    return false
  }
}

function removeTree(deps: TreeDeps, repo: string, worktree: string, branch: string): string {
  try {
    deps.git(repo, ['worktree', 'remove', '--force', worktree])
    deps.git(repo, ['branch', '-D', branch])
    return `the tree and branch ${branch} were removed`
  }
  catch (error) {
    return `removing the tree failed (${firstLine(error)}); remove ${worktree} and branch ${branch} by hand`
  }
}

function undoFailedAdd(deps: TreeDeps, repo: string, worktree: string, branch: string): string {
  try {
    if (deps.exists(worktree))
      deps.git(repo, ['worktree', 'remove', '--force', worktree])
    deps.git(repo, ['worktree', 'prune'])
    if (!branchExists(deps, repo, branch))
      return 'nothing written'
    deps.git(repo, ['branch', '-D', branch])
    return `branch ${branch} was removed; nothing written`
  }
  catch (error) {
    return `removing what the failed add left failed (${firstLine(error)}); remove ${worktree} and branch ${branch} by hand`
  }
}

function unwritablePaths(message: string): string[] {
  return [...new Set([...message.matchAll(UNABLE_TO_CREATE)].map(match => match[1]!))]
}

function recoverCheckout(deps: TreeDeps, worktree: string, error: unknown): string[] | { failed: string } | null {
  const refused = unwritablePaths(error instanceof Error ? error.message : String(error))
  if (refused.length === 0 || !deps.exists(worktree))
    return null
  try {
    deps.git(worktree, ['read-tree', 'HEAD'])
    deps.git(worktree, ['checkout-index', '-a', '-f', '-u'])
  }
  catch (retry) {
    const stillRefused = unwritablePaths(retry instanceof Error ? retry.message : String(retry))
    if (stillRefused.length === 0)
      return { failed: gitMessage(retry) }
    refused.push(...stillRefused)
  }
  const absent = [...new Set(refused)]
  try {
    deps.git(worktree, ['update-index', '--skip-worktree', '--', ...absent])
  }
  catch (skip) {
    return { failed: gitMessage(skip) }
  }
  return absent
}

export function adoptTree(deps: TreeDeps, tree: string, branch: string): ReadyTree | RefusedTree {
  const worktree = path.resolve(deps.cwd, tree)
  let toplevel: string, commonDir: string, head: string, repoCommonDir: string
  try {
    [toplevel = '', commonDir = '', head = ''] = deps.git(worktree, ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir', '--abbrev-ref', 'HEAD']).trim().split('\n')
  }
  catch (error) {
    return { refused: `cannot adopt ${worktree}: it is not a git tree (${firstLine(error)}); nothing written` }
  }
  if (toplevel !== worktree)
    return { refused: `cannot adopt ${worktree}: it is not the top of a tree, ${toplevel} is; nothing written` }
  try {
    repoCommonDir = deps.git(deps.cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']).trim()
  }
  catch (error) {
    return { refused: `not inside a git repository: ${firstLine(error)}` }
  }
  if (commonDir !== repoCommonDir)
    return { refused: `cannot adopt ${worktree}: it belongs to the repository at ${commonDir}, not to ${repoCommonDir}; nothing written` }
  if (head !== branch)
    return { refused: `cannot adopt ${worktree}: its HEAD is on ${head}, not on the card's branch ${branch}; nothing written` }
  return { worktree, how: `adopts ${worktree}`, failedAppend: `${worktree} was adopted on ${branch}` }
}

function reuseFreeTree(deps: TreeDeps, repo: string, worktree: string, branch: string): boolean | string {
  try {
    if (takeFreeTree(deps.git, repo, worktree, tree => deps.git(tree, ['checkout', '-q', '-f', '--no-track', '-B', branch, 'origin/main'])))
      return true
    if (branchExists(deps, repo, branch))
      deps.git(repo, ['branch', '-D', branch])
    return false
  }
  catch (error) {
    return gitMessage(error)
  }
}

export type FreshTree = { kind: 'fresh', base: string } | { kind: 'kept', why: string } | { kind: 'refused', why: string }

function commitsOverMain(git: GitCommand, worktree: string): number {
  return Number(git(worktree, ['rev-list', '--count', 'origin/main..HEAD']).trim())
}

function trackedChanges(git: GitCommand, worktree: string): boolean {
  return git(worktree, ['status', '--porcelain', '--untracked-files=no']).trim() !== ''
}

export function freshenCardTree(git: GitCommand, worktree: string): FreshTree {
  try {
    git(worktree, FETCH_MAIN_OVER_HTTPS)
  }
  catch (error) {
    return { kind: 'refused', why: `origin/main could not be fetched into ${worktree}: ${firstLine(error)}` }
  }
  try {
    const ahead = commitsOverMain(git, worktree)
    if (ahead > 0)
      return { kind: 'kept', why: `${worktree} carries ${ahead} commit(s) over origin/main, so it was not brought to it` }
    if (trackedChanges(git, worktree))
      return { kind: 'kept', why: `${worktree} has uncommitted changes, so it was not brought to origin/main` }
    git(worktree, ['merge', '-q', '--ff-only', 'origin/main'])
    return { kind: 'fresh', base: git(worktree, ['rev-parse', 'HEAD']).trim() }
  }
  catch (error) {
    return { kind: 'kept', why: `${worktree} was not brought to origin/main: ${gitMessage(error)}` }
  }
}

export interface UnfinishedMerge {
  startedAt: number
  conflicted: string[]
  own: string[]
}

const MERGE_HEAD = 'MERGE_HEAD'
const CONFLICTS_LEFT = 1
const CONFLICT_LABEL = /^(<{7}|\|{7}|>{7}) .*$/gm

function pathsIn(output: string): string[] {
  return output.split('\0').filter(each => each !== '')
}

function mergedByGit(git: GitRunner, worktree: string, main: string): { tree: string, conflicted: string[] } {
  const asked = ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', 'HEAD', main]
  const answered = (output: string): { tree: string, conflicted: string[] } => {
    const [tree = '', ...conflicted] = pathsIn(output)
    return { tree, conflicted }
  }
  try {
    return answered(git.read(worktree, asked, { maxBuffer: SHELL_BUFFER }))
  }
  catch (error) {
    const { status, stdout } = error as { status?: unknown, stdout?: unknown }
    if (status !== CONFLICTS_LEFT || typeof stdout !== 'string')
      throw error
    return answered(stdout)
  }
}

function leftWithItsMarkers(git: GitRunner, worktree: string, tree: string, file: string): boolean {
  const unlabelled = (text: string): string => text.replace(CONFLICT_LABEL, '$1')
  try {
    const merged = git.readBytes(worktree, ['cat-file', 'blob', `${tree}:${file}`], SHELL_BUFFER).toString('latin1')
    return unlabelled(merged) === unlabelled(readFileSync(path.join(worktree, file), 'latin1'))
  }
  catch {
    return false
  }
}

export function unfinishedMergeOfMain(worktree: string, git: GitRunner = processGit): UnfinishedMerge | null {
  const listed = (args: string[]): string[] => pathsIn(git.read(worktree, args, { maxBuffer: SHELL_BUFFER }))
  const differingFrom = (tree: string): Set<string> => new Set(listed(['diff', '--no-ext-diff', '--no-renames', '--name-only', '-z', tree]))
  try {
    const record = git.read(worktree, ['rev-parse', '--path-format=absolute', '--git-path', MERGE_HEAD]).trim()
    const heads = readFileSync(record, 'utf8').split('\n').filter(line => line !== '')
    const main = heads[0]
    if (main === undefined || heads.length > 1 || !git.succeeds(worktree, ['merge-base', '--is-ancestor', main, 'origin/main']))
      return null
    const merged = mergedByGit(git, worktree, main)
    const [fromMain, fromMerged] = [differingFrom(main), differingFrom(merged.tree)]
    const untracked = new Set(listed(['ls-files', '--others', '--exclude-standard', '-z']))
    const withMarkers = new Set(merged.conflicted.filter(file => fromMain.has(file) && leftWithItsMarkers(git, worktree, merged.tree, file)))
    const own = [...differingFrom('HEAD')].filter(file => !untracked.has(file) && (!fromMain.has(file) || !fromMerged.has(file) || withMarkers.has(file)))
    const unmerged = listed(['diff', '--name-only', '--diff-filter=U', '-z'])
    return { startedAt: statSync(record).mtimeMs, conflicted: [...new Set([...unmerged, ...withMarkers])].sort(), own }
  }
  catch {
    return null
  }
}

function heldTreeKept(deps: TreeDeps, repo: string, worktree: string, branch: string): string | null {
  try {
    const current = deps.git(worktree, ['branch', '--show-current']).trim()
    if (current !== branch)
      return `it is on ${current === '' ? 'no branch' : current}, not on ${branch}`
    if (deps.git(worktree, ['status', '--porcelain', '--untracked-files=all']).trim() !== '')
      return 'it has uncommitted changes'
    deps.git(repo, FETCH_MAIN_OVER_HTTPS)
    const ahead = commitsOverMain(deps.git, worktree)
    if (ahead > 0)
      return `${branch} carries ${ahead} commit(s) over origin/main`
    if (deps.holds?.(worktree) ?? true)
      return 'a live session works in it'
    deps.git(repo, ['worktree', 'remove', '--force', worktree])
    deps.git(repo, ['branch', '-D', branch])
    return null
  }
  catch (error) {
    return firstLine(error)
  }
}

function staleBranch(deps: TreeDeps, repo: string, branch: string): boolean | string {
  if (!branchExists(deps, repo, branch))
    return false
  try {
    const own = Number(deps.git(repo, ['rev-list', '--count', `origin/main..refs/heads/${branch}`]).trim())
    return own === 0 ? true : `with ${own} commit(s) of its own over origin/main`
  }
  catch (error) {
    return `and its commits over origin/main could not be counted (${firstLine(error)})`
  }
}

export function cutTree(deps: TreeDeps, id: string, branch: string): ReadyTree | RefusedTree {
  let repo: string
  try {
    repo = deps.git(deps.cwd, ['rev-parse', '--show-toplevel']).trim()
  }
  catch (error) {
    return { refused: `not inside a git repository: ${firstLine(error)}` }
  }
  const worktree = deps.treeOf?.(id) ?? taskWorktree(deps.worktreeHome ?? path.dirname(repo), id)
  if (deps.exists(worktree)) {
    const kept = heldTreeKept(deps, repo, worktree, branch)
    if (kept !== null)
      return { refused: `${worktree} already exists and is kept (${kept}); nothing written` }
  }
  let absent: string[] = []
  try {
    deps.git(repo, FETCH_MAIN_OVER_HTTPS)
  }
  catch (error) {
    return { refused: `could not cut ${worktree}: ${firstLine(error)}; nothing written` }
  }
  const stale = staleBranch(deps, repo, branch)
  if (typeof stale === 'string')
    return { refused: `branch ${branch} already exists ${stale}; nothing written` }
  const unindexed = deps.treeOf === undefined || excludedFromIndexing(path.dirname(worktree))
  const reused = reuseFreeTree(deps, repo, worktree, branch)
  if (typeof reused === 'string')
    return { refused: `could not cut ${worktree}: ${reused}; nothing written` }
  if (!reused) {
    try {
      deps.git(repo, ['worktree', 'add', '-b', branch, worktree, 'origin/main'])
    }
    catch (error) {
      const recovered = recoverCheckout(deps, worktree, error)
      if (recovered === null) {
        const message = gitMessage(error)
        return { refused: `could not cut ${worktree}: ${message}; ${ADD_FOUND_ANOTHER_CUT.test(message) ? 'nothing written' : undoFailedAdd(deps, repo, worktree, branch)}` }
      }
      if (!Array.isArray(recovered))
        return { refused: `could not cut ${worktree}: ${recovered.failed}; ${undoFailedAdd(deps, repo, worktree, branch)}` }
      absent = recovered
    }
  }
  const installArgs = deps.exists(path.join(worktree, LOCKFILE)) ? FROZEN_INSTALL_ARGS : LOCKLESS_INSTALL_ARGS
  try {
    deps.install(worktree, installArgs)
  }
  catch (error) {
    return { refused: `pnpm ${installArgs.join(' ')} failed in ${worktree}: ${firstLine(error)}; ${removeTree(deps, repo, worktree, branch)}; nothing written` }
  }
  const left = `${absent.length === 0 ? '' : `; absent from the tree, kept out of git status with skip-worktree because the sandbox refused the write: ${absent.join(', ')}`}${unindexed ? '' : `; the Spotlight marker could not be written in ${path.dirname(worktree)}`}${stale ? `; branch ${branch} held no commit off origin/main and was reset to it` : ''}`
  return { worktree, origin: reused ? 'reused' : 'cut', how: `${reused ? 'reused a free tree as' : 'cut'} ${worktree} from origin/main${left}`, failedAppend: `${worktree} was cut on ${branch}${left}` }
}
