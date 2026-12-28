import type { CloseRepository } from '../../core/repositories/close-repository.js'
import type { ProcessCwds } from '../../ports/client/contract.js'
import type { ClosedCards, CloseRepositories } from './close-executor.js'
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { CLOSED_CARD, DROPPED_CARD, MERGED_CARD } from '../../core/card/card-automaton.js'
import { ARTIFACT_REMOVED, BOARD_ALARM } from '../../core/events/events.js'
import { busDirOf } from '../../core/layout/bus-path.js'
import { retriedGit as git, processGit } from '../../ports/git.js'
import { failureOf } from '../../ports/prepare-tree.js'
import { liveSessionHolds } from '../../ports/session-liveness.js'
import { forgetDeadMove, forgetDeadMoves, FREE_TREE_CAPACITY, FREE_TREES, gitDirOf, LEAVING_TREES, takeParkedTree } from '../../ports/worktree.js'
import { CARD_TREES, CARD_TREES_BEFORE_THE_BUS, directoriesIn, DRY_RUN_TREES, ENDED_TREE_PATCHES, gib, isOffLimits, measured, PNPM_STORE, removedOrLeft, REVIEW_TREES, rootOfKind } from './artifact-lifetimes.js'
import { parkedOrNull, treeMayBeReused } from './close-executor.js'

export const DIRTY = 'dirty'
export const UNSAVED = 'unsaved'
export const BRANCH_LEFT = 'branch left'
export const TREE_PATCH = 'tree.patch'
const MAIN_REFS = ['origin/main', 'main']
const DETACHED = 'HEAD'
const PREFIXED_TREE_NAME = /^mc-(\d+)$/
const BARE_TREE_NAME = /^(\d+)$/
const DELETED_ONLY = /^[D ]{2} /
export const TREE_HOLDS_WORK = 'tree_holds_work'
const HELD_TREES = 'held'
const PREFLIGHT_TREES = 'ghosts-preflight-'
const PREFLIGHT_TREE = 'tree'
const INSTALLED = 'node_modules'
const NOT_CARD_TREES: readonly string[] = [HELD_TREES, FREE_TREES, LEAVING_TREES]
const LEFT_BY_A_DEAD_NODE = 'an earlier pass took it out of the pool and did not finish removing it'
const LISTED_CHANGES = 5
const LONGEST_RUN_MS = 6 * 60 * 60 * 1000

export interface PoolCeiling {
  trees: number
  bytes: number
  everyMs: number
}

export const TREE_POOL_CEILING: PoolCeiling = { trees: 20, bytes: 16 * 1024 ** 3, everyMs: 60 * 60 * 1000 }

export interface SavedTree {
  patch: string | null
  branch: string | null
}

export interface WorktreeGit {
  linked: () => string[]
  status: (tree: string) => string
  save: (tree: string, into: string) => SavedTree
  remove: (tree: string) => void
  deleteBranch: (branch: string) => void
  removeDirectory: (tree: string) => void
  prune: () => void
  park: (tree: string) => string | null
  take: (parked: string, target: string) => boolean
  forgetDeadMoves: () => void
}

export interface EndedTree {
  cardId: number | null
  path: string
  left: string | null
  parked?: string
  patch?: string
  branch?: string
  branchLeft?: string
  evicted?: string
  holdsWork?: string
}

type TreeOutcome = Omit<EndedTree, 'cardId' | 'path'>

function mainRefOf(tree: string): string {
  const ref = MAIN_REFS.find(candidate => processGit.readOrNull(tree, ['rev-parse', '--verify', '--quiet', candidate]) !== null)
  if (ref === undefined)
    throw new Error(`no ${MAIN_REFS.join(' or ')} to save the branch commits against`)
  return ref
}

function uncommittedWorkOf(tree: string): string {
  if (git(tree, ['status', '--porcelain']).trim() === '')
    return ''
  git(tree, ['add', '-A'])
  const work = git(tree, ['diff', '--cached', '--binary', 'HEAD'])
  if (work === '')
    throw new Error('the tree is dirty but its work came out as an empty patch')
  return work
}

function writtenOrNull(file: string, text: string): string | null {
  if (text === '')
    return null
  writeFileSync(file, text)
  return file
}

function saveTree(tree: string, into: string): SavedTree {
  mkdirSync(into, { recursive: true })
  const head = git(tree, ['rev-parse', '--abbrev-ref', 'HEAD']).trim()
  const commits = git(tree, ['format-patch', '--stdout', '--binary', `${mainRefOf(tree)}..HEAD`])
  return {
    patch: writtenOrNull(path.join(into, TREE_PATCH), `${commits}${uncommittedWorkOf(tree)}`),
    branch: head === DETACHED ? null : head,
  }
}

export function gitWorktrees(repo: string, capacity = FREE_TREE_CAPACITY): WorktreeGit {
  return {
    park: tree => parkedOrNull(repo, tree, capacity),
    take: (parked, target) => {
      mkdirSync(path.dirname(target), { recursive: true })
      return takeParkedTree(git, repo, parked, target)
    },
    forgetDeadMoves: () => forgetDeadMoves(git, repo),
    linked: () => git(repo, ['worktree', 'list', '--porcelain']).split('\n').filter(line => line.startsWith('worktree ')).map(line => line.slice('worktree '.length)).slice(1),
    status: tree => git(tree, ['status', '--porcelain']),
    save: saveTree,
    remove: (tree) => {
      git(repo, ['worktree', 'remove', '--force', tree])
    },
    deleteBranch: (branch) => {
      git(repo, ['branch', '-D', branch])
    },
    removeDirectory: (tree) => {
      rmSync(tree, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
    },
    prune: () => {
      git(repo, ['worktree', 'prune'])
    },
  }
}

function canonical(where: string): string {
  return existsSync(where) ? realpathSync(where) : path.resolve(where)
}

function changesOf(status: string): string[] {
  return status.split('\n').filter(line => line !== '')
}

function savedFields(saved: SavedTree, dropped: boolean): Pick<EndedTree, 'patch' | 'branch'> {
  return {
    ...(saved.patch === null ? {} : { patch: saved.patch }),
    ...(dropped && saved.branch !== null ? { branch: saved.branch } : {}),
  }
}

type PoolMember = 'tree' | 'preflight' | 'store'

interface Pooled {
  member: PoolMember
  path: string
  holder: string
  cardId: number | null
  gitDir: string | null
  bytes: number
  offLimits: boolean
  changedAt: number
}

export interface PoolReads {
  cardEnded: (cardId: number) => boolean
  sessionBeatSince: (session: string, since: string) => boolean
}

export interface PoolPlaces {
  home: string
  busDir: string
  repo: string
  homes: readonly string[]
}

function changedAt(where: string): number {
  return lstatSync(where, { throwIfNoEntry: false })?.mtimeMs ?? 0
}

function lastChangeOf(tree: string, gitDir: string | null): number {
  return Math.max(changedAt(tree), gitDir === null ? 0 : changedAt(path.join(gitDir, 'HEAD')))
}

function workWithoutGit(tree: string): string | null {
  const own = readdirSync(tree).filter(name => name !== INSTALLED)
  return own.length === 0 ? null : `git no longer knows it and it holds ${own.slice(0, LISTED_CHANGES).join(', ')}`
}

function workIn(tree: Pooled): string | null {
  try {
    if (tree.gitDir === null)
      return workWithoutGit(tree.path)
    const changes = changesOf(git(tree.path, ['status', '--porcelain', '--untracked-files=normal']))
    if (changes.length > 0)
      return `${changes.length} uncommitted change(s): ${changes.slice(0, LISTED_CHANGES).join(', ')}`
    const unpushed = Number(git(tree.path, ['rev-list', '--count', 'HEAD', '--not', '--remotes']).trim())
    return unpushed === 0 ? null : `${unpushed} commit(s) on no remote`
  }
  catch (error) {
    return `git cannot say whether it holds work: ${failureOf(error)}`
  }
}

function isParked(tree: string): boolean {
  return path.basename(path.dirname(tree)) === FREE_TREES
}

function pooled(member: PoolMember, where: string, holder: string, cardId: number | null, gitDir: string | null): Pooled {
  return { member, path: where, holder, cardId, gitDir, ...measured(where), changedAt: lastChangeOf(where, gitDir) }
}

export class TreePool {
  private sweptAt: number | null = null

  constructor(private readonly places: PoolPlaces, private readonly git: WorktreeGit, private readonly clock: () => Date, private readonly ceiling: PoolCeiling, private readonly cwds?: () => ProcessCwds) {}

  evicted(reads: PoolReads): EndedTree[] {
    const now = this.clock().getTime()
    if (this.sweptAt !== null && now - this.sweptAt < this.ceiling.everyMs)
      return []
    this.sweptAt = now
    try {
      return this.sweep(reads)
    }
    catch (error) {
      return [{ cardId: null, path: this.places.busDir, left: `the pass over the tree pool failed: ${failureOf(error)}` }]
    }
  }

  private sweep(reads: PoolReads): EndedTree[] {
    const trees = [...this.cardAndReviewTrees(), ...this.preflightTrees()]
    const pool = [...trees, ...this.store()].sort((a, b) => a.changedAt - b.changedAt)
    const { steps, stuck } = this.leftoversRemoved()
    let count = trees.length + stuck.length
    let bytes = [...pool, ...stuck].reduce((sum, each) => sum + each.bytes, 0)
    for (const oldest of pool) {
      const tooHeavy = bytes > this.ceiling.bytes
      if (!tooHeavy && count <= this.ceiling.trees)
        break
      const mayGo = oldest.member === 'store' ? tooHeavy && !this.storeIsLinked(oldest, trees) : this.treeMayGo(oldest, reads)
      if (!mayGo)
        continue
      const work = oldest.member === 'store' ? null : workIn(oldest)
      if (work !== null) {
        if (existsSync(oldest.path))
          steps.push({ cardId: oldest.cardId, path: oldest.path, left: null, holdsWork: work })
        continue
      }
      const own = isParked(oldest.path) ? this.takenOut(oldest) : oldest
      if (own === null)
        continue
      const left = this.removed(own)
      steps.push({ cardId: oldest.cardId, path: left === null ? oldest.path : own.path, left, evicted: `the tree pool is over its ceiling: ${count} trees of ${this.ceiling.trees}, ${gib(bytes)} of ${gib(this.ceiling.bytes)}` })
      if (left !== null)
        continue
      bytes -= oldest.bytes
      count -= oldest.member === 'store' ? 0 : 1
    }
    if (steps.some(step => step.evicted !== undefined))
      removedOrLeft(() => this.git.prune())
    return steps
  }

  private leftoversRemoved(): { steps: EndedTree[], stuck: Pooled[] } {
    const places = [CARD_TREES, CARD_TREES_BEFORE_THE_BUS, REVIEW_TREES, DRY_RUN_TREES].map(kind => path.join(canonical(rootOfKind(kind, this.places)), LEAVING_TREES))
    const leftovers = places.flatMap(place => directoriesIn(place).map(name => path.join(place, name))).map(tree => pooled('tree', tree, tree, null, gitDirOf(tree)))
    const tried = leftovers.filter(tree => !tree.offLimits).map((tree) => {
      if (tree.gitDir !== null)
        forgetDeadMove(tree.gitDir)
      return { tree, left: this.removed(tree) }
    })
    return {
      steps: tried.map(({ tree, left }) => ({ cardId: null, path: tree.path, left, evicted: LEFT_BY_A_DEAD_NODE })),
      stuck: tried.filter(({ left }) => left !== null).map(({ tree }) => tree),
    }
  }

  private takenOut(parked: Pooled): Pooled | null {
    const place = path.join(path.dirname(path.dirname(parked.path)), LEAVING_TREES, `${path.basename(parked.path)}-${randomUUID()}`)
    return this.git.take(parked.path, place) ? { ...parked, path: place, holder: place } : null
  }

  private foldersInTheRoots(): string[] {
    const under = (kind: string): string => canonical(rootOfKind(kind, this.places))
    const foldersOf = (root: string): string[] => directoriesIn(root).filter(name => !NOT_CARD_TREES.includes(name)).map(name => path.join(root, name))
    const cardRoots = [under(CARD_TREES), under(CARD_TREES_BEFORE_THE_BUS)]
    const reviewRoots = [under(REVIEW_TREES), under(DRY_RUN_TREES)]
    const reviewing = reviewRoots.flatMap(foldersOf).filter(folder => existsSync(path.join(folder, '.git')) || existsSync(path.join(folder, INSTALLED)))
    return [...cardRoots, ...cardRoots.map(root => path.join(root, HELD_TREES)), ...[...cardRoots, ...reviewRoots].map(root => path.join(root, FREE_TREES))].flatMap(foldersOf).concat(reviewing)
  }

  private treesBesideTheRoots(): string[] {
    const homes = new Set(this.places.homes.map(canonical))
    return this.git.linked().filter(tree => !isOffLimits(tree) && existsSync(tree)).map(canonical).filter(tree => homes.has(path.dirname(tree)) && PREFIXED_TREE_NAME.test(path.basename(tree)))
  }

  private cardAndReviewTrees(): Pooled[] {
    return [...new Set([...this.foldersInTheRoots(), ...this.treesBesideTheRoots()])].flatMap((tree) => {
      const gitDir = gitDirOf(tree)
      return gitDir !== null && isOffLimits(gitDir) ? [] : [pooled('tree', tree, tree, this.cardIdOf(tree), gitDir)]
    })
  }

  private cardIdOf(tree: string): number | null {
    const name = path.basename(tree)
    const perBus = canonical(rootOfKind(CARD_TREES, this.places))
    const home = path.dirname(tree)
    const id = PREFIXED_TREE_NAME.exec(name)?.[1] ?? (home === perBus || path.dirname(home) === perBus ? BARE_TREE_NAME.exec(name)?.[1] : undefined)
    return id === undefined ? null : Number(id)
  }

  private preflightTrees(): Pooled[] {
    const temp = canonical(tmpdir())
    return directoriesIn(temp).filter(name => name.startsWith(PREFLIGHT_TREES)).flatMap((name) => {
      const holder = path.join(temp, name)
      const tree = path.join(holder, PREFLIGHT_TREE)
      const gitDir = gitDirOf(tree)
      return gitDir === null || !this.isOfThisRepository(gitDir) ? [] : [pooled('preflight', tree, holder, null, gitDir)]
    })
  }

  private store(): Pooled[] {
    const store = rootOfKind(PNPM_STORE, this.places)
    return isOffLimits(store) || !existsSync(store) ? [] : [pooled('store', store, store, null, null)]
  }

  private storeIsLinked(store: Pooled, trees: readonly Pooled[]): boolean {
    return store.offLimits || [this.places.repo, ...trees.map(tree => tree.path)].some((tree) => {
      const installed = path.join(tree, INSTALLED, '.modules.yaml')
      if (!existsSync(installed))
        return false
      const text = readFileSync(installed, 'utf8')
      return text.includes(store.path) || text.includes(canonical(store.path))
    })
  }

  private isOfThisRepository(gitDir: string): boolean {
    const common = processGit.readOrNull(this.places.repo, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
    return common !== null && !isOffLimits(gitDir) && path.dirname(gitDir) === path.join(canonical(common.trim()), 'worktrees')
  }

  private treeMayGo(tree: Pooled, reads: PoolReads): boolean {
    if (tree.offLimits || this.cwds === undefined)
      return false
    if (tree.gitDir !== null && (!this.isOfThisRepository(tree.gitDir) || existsSync(path.join(tree.gitDir, 'locked'))))
      return false
    return this.isOver(tree, reads) && !liveSessionHolds(tree.path, this.cwds)
  }

  private isOver(tree: Pooled, reads: PoolReads): boolean {
    const longestRunAgo = this.clock().getTime() - LONGEST_RUN_MS
    if (tree.member === 'preflight')
      return tree.changedAt < longestRunAgo
    if (this.isReviewTree(tree.path))
      return tree.changedAt < longestRunAgo && !reads.sessionBeatSince(path.basename(tree.path), new Date(longestRunAgo).toISOString())
    return isParked(tree.path) || (tree.cardId !== null && reads.cardEnded(tree.cardId))
  }

  private isReviewTree(tree: string): boolean {
    return [REVIEW_TREES, DRY_RUN_TREES].some(kind => canonical(rootOfKind(kind, this.places)) === path.dirname(tree))
  }

  private removed(tree: Pooled): string | null {
    const gitSaid = tree.gitDir === null ? null : removedOrLeft(() => this.git.remove(tree.path))
    const left = removedOrLeft(() => this.git.removeDirectory(tree.holder))
    return left === null ? null : [gitSaid, left].filter(said => said !== null).join('; ')
  }
}

export class EndedCardTrees {
  private readonly closes: CloseRepository
  private readonly cards: Pick<ClosedCards, 'sessionOf'>
  private readonly homes: Set<string>
  private readonly bareIdHomes: Set<string>

  constructor({ closes, cards }: CloseRepositories, homes: string[], private readonly git: WorktreeGit, private readonly clock: () => Date, bareIdHomes: string[] = [], private readonly cwds?: () => ProcessCwds, private readonly busDir: string | null = null, private readonly pool?: TreePool) {
    this.closes = closes
    this.cards = cards
    this.homes = new Set(homes.map(canonical))
    this.bareIdHomes = new Set(bareIdHomes.map(canonical))
  }

  free(): EndedTree[] {
    this.git.forgetDeadMoves()
    const freed = this.git.linked().filter(tree => !isOffLimits(tree) && existsSync(tree)).flatMap((tree) => {
      const cardId = this.endedOwnerOf(canonical(tree))
      return cardId === null ? [] : [{ cardId, path: tree, ...this.freeTree(tree, cardId) }]
    })
    this.git.prune()
    const overTheCeiling = this.pool?.evicted({
      cardEnded: cardId => this.ended(cardId) && !this.leased(cardId),
      sessionBeatSince: this.closes.sessionBeatSince,
    }) ?? []
    return [...freed.map(tree => this.branchFreed(tree)), ...overTheCeiling]
  }

  private branchFreed(tree: EndedTree): EndedTree {
    if (tree.left !== null || tree.branch === undefined)
      return tree
    try {
      this.git.deleteBranch(tree.branch)
      return tree
    }
    catch (error) {
      return { ...tree, branchLeft: `${BRANCH_LEFT} ${tree.branch}: ${failureOf(error)}` }
    }
  }

  private endedOwnerOf(tree: string): number | null {
    const name = path.basename(tree)
    const home = path.dirname(tree)
    const id = (this.homes.has(home) ? PREFIXED_TREE_NAME.exec(name)?.[1] : undefined) ?? (this.bareIdHomes.has(home) ? BARE_TREE_NAME.exec(name)?.[1] : undefined)
    if (id === undefined)
      return null
    const cardId = Number(id)
    const session = this.cards.sessionOf(cardId)
    if (session === null || canonical(session.worktree) !== tree)
      return null
    return this.ended(cardId) && !this.leased(cardId) ? cardId : null
  }

  private ended(cardId: number): boolean {
    const state = this.closes.cardStateOf(cardId)
    return state === CLOSED_CARD || state === MERGED_CARD || this.droppedAndUnheld(cardId) || this.closes.closedSinceTheLastRevive(cardId)
  }

  private droppedAndUnheld(cardId: number): boolean {
    const session = this.cards.sessionOf(cardId)
    return this.closes.cardStateOf(cardId) === DROPPED_CARD && session !== null && treeMayBeReused(this.closes, cardId, session, this.cwds)
  }

  private leased(cardId: number): boolean {
    return this.closes.treeLeasedAt(cardId, this.clock().toISOString())
  }

  private parked(tree: string, cardId: number, changes: string[]): string | null {
    const session = this.cards.sessionOf(cardId)
    if (changes.length > 0 || session === null || !treeMayBeReused(this.closes, cardId, session, this.cwds))
      return null
    return this.git.park(tree)
  }

  private saved(tree: string, cardId: number): SavedTree {
    if (this.busDir === null)
      throw new Error('no bus directory to save the tree into')
    return this.git.save(tree, path.join(rootOfKind(ENDED_TREE_PATCHES, { home: path.dirname(this.busDir), busDir: this.busDir }), String(cardId)))
  }

  private freeTree(tree: string, cardId: number): TreeOutcome {
    let changes: string[]
    try {
      changes = changesOf(this.git.status(tree))
    }
    catch (error) {
      return { left: failureOf(error) }
    }
    const kept = changes.filter(line => !DELETED_ONLY.test(line))
    const dropped = this.closes.cardStateOf(cardId) === DROPPED_CARD
    if (kept.length === 0 && !dropped)
      return this.parkedOrRemoved(tree, cardId, changes)
    let saved: SavedTree
    try {
      saved = this.saved(tree, cardId)
    }
    catch (error) {
      return { left: `${UNSAVED}: ${failureOf(error)}${kept.length > 0 ? `; ${DIRTY}: ${kept.join(', ')}` : ''}` }
    }
    return { ...this.removed(tree), ...savedFields(saved, dropped) }
  }

  private parkedOrRemoved(tree: string, cardId: number, changes: string[]): TreeOutcome {
    const parked = this.parked(tree, cardId, changes)
    return parked === null ? this.removed(tree) : { left: null, parked }
  }

  private removed(tree: string): TreeOutcome {
    try {
      this.git.remove(tree)
      return { left: null }
    }
    catch (error) {
      return { left: this.removeDirectory(tree, failureOf(error)) }
    }
  }

  private removeDirectory(tree: string, gitSaid: string): string | null {
    try {
      this.git.removeDirectory(tree)
      return null
    }
    catch (error) {
      return `${gitSaid}; ${failureOf(error)}`
    }
  }
}

export function cardTreeSweep(repositories: CloseRepositories, env: NodeJS.ProcessEnv, busPath: string, repo: string, git: WorktreeGit, clock: () => Date, cwds?: () => ProcessCwds, ceiling: PoolCeiling = TREE_POOL_CEILING): EndedCardTrees {
  const roots = repositories.closes.cardTreeRoots(env, busPath, repo)
  const busDir = busDirOf(busPath)
  const pool = new TreePool({ home: path.dirname(busDir), busDir, repo, homes: roots.homes }, git, clock, ceiling, cwds)
  return new EndedCardTrees(repositories, roots.homes, git, clock, [roots.perBus], cwds, busDir, pool)
}

type TreeRecords = Pick<CloseRepository, 'append' | 'treeLeft'>

function treeLeft(closes: TreeRecords, actor: string, ts: string, tree: EndedTree, what: string, detail: string): void {
  closes.append({ ts, type: BOARD_ALARM, actor, cardId: tree.cardId, pr: null, head: null, dedupeKey: `${BOARD_ALARM}:${closes.treeLeft}:${tree.path}${what}:${actor}`, payload: { reason: closes.treeLeft, path: tree.path, detail }, legacy: false })
}

function recordPoolStep(closes: TreeRecords, actor: string, ts: string, tree: EndedTree): void {
  const event = { ts, actor, cardId: tree.cardId, pr: null, head: null, legacy: false }
  const alarm = (reason: string, detail: string): void => {
    closes.append({ ...event, type: BOARD_ALARM, dedupeKey: `${BOARD_ALARM}:${reason}:${tree.path}:${ts.slice(0, 10)}`, payload: { reason, path: tree.path, detail } })
  }
  if (tree.holdsWork !== undefined)
    alarm(TREE_HOLDS_WORK, tree.holdsWork)
  else if (tree.left !== null)
    alarm(closes.treeLeft, tree.left)
  else
    closes.append({ ...event, type: ARTIFACT_REMOVED, dedupeKey: `${ARTIFACT_REMOVED}:${tree.path}:${ts}`, payload: { path: tree.path, by: `${actor}: ${tree.evicted}` } })
}

export function recordEndedTrees(closes: TreeRecords, actor: string, ts: string, trees: EndedTree[]): void {
  for (const tree of trees) {
    if (tree.cardId === null || tree.evicted !== undefined || tree.holdsWork !== undefined) {
      recordPoolStep(closes, actor, ts, tree)
      continue
    }
    if (tree.left !== null) {
      treeLeft(closes, actor, ts, tree, '', tree.left)
      continue
    }
    closes.append({ ts, type: ARTIFACT_REMOVED, actor, cardId: tree.cardId, pr: null, head: null, dedupeKey: `${ARTIFACT_REMOVED}:${tree.cardId}:${tree.path}`, payload: { path: tree.path, by: actor, ...(tree.parked === undefined ? {} : { parked: tree.parked }), ...(tree.patch === undefined ? {} : { patch: tree.patch }) }, legacy: false })
    if (tree.branchLeft !== undefined)
      treeLeft(closes, actor, ts, tree, `:${tree.branch}`, tree.branchLeft)
  }
}
