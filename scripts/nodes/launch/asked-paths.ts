import { existsSync } from 'node:fs'
import path from 'node:path'

export const NOT_A_REPOSITORY_PATH = 'not a repository path, dropped from the widen'

export interface AskedPaths { widen: string[], dropped: string[] }

function isRepositoryPath(worktree: string, file: string): boolean {
  const root = path.resolve(worktree)
  const resolved = path.resolve(root, file)
  return resolved.startsWith(`${root}${path.sep}`) && path.relative(root, resolved) === file.replace(/\/$/, '') && existsSync(resolved)
}

export function splitByRepository(worktree: string, asked: readonly string[]): AskedPaths {
  return { widen: asked.filter(file => isRepositoryPath(worktree, file)), dropped: asked.filter(file => !isRepositoryPath(worktree, file)) }
}
