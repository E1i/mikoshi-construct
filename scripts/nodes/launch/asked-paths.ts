import { existsSync, realpathSync } from 'node:fs'
import path from 'node:path'

export const NOT_A_REPOSITORY_PATH = 'not a repository path, dropped from the widen'

export interface AskedPaths { widen: string[], dropped: string[] }

function isUnder(root: string, file: string): boolean {
  return file.startsWith(`${root}${path.sep}`)
}

function onDisk(file: string): string {
  return existsSync(file) ? realpathSync(file) : path.join(onDisk(path.dirname(file)), path.basename(file))
}

export function inRepositorySpelling(worktree: string, file: string): string {
  const root = path.resolve(worktree)
  const asked = path.resolve(root, file)
  const named = [[root, asked], [onDisk(root), asked], [onDisk(root), onDisk(asked)]].find(([tree, each]) => isUnder(tree!, each!))
  if (named === undefined)
    return path.normalize(file)
  return `${path.relative(named[0]!, named[1]!)}${file.endsWith('/') ? '/' : ''}`
}

function isRepositoryPath(worktree: string, file: string): boolean {
  const root = path.resolve(worktree)
  const resolved = path.resolve(root, file)
  return isUnder(root, resolved) && existsSync(resolved)
}

export function splitByRepository(worktree: string, asked: readonly string[]): AskedPaths {
  return { widen: asked.filter(file => isRepositoryPath(worktree, file)), dropped: asked.filter(file => !isRepositoryPath(worktree, file)) }
}
