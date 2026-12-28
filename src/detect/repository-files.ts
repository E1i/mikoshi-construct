import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import path from 'node:path'

export interface RootSpellings {
  given: string
  real: string
}

export interface RepositoryFiles {
  root: RootSpellings
  exists: (file: string) => boolean
  text: (file: string) => string | null
  textInsideRoot: (file: string) => string | null
  list: () => string[]
  modifiedAt: (file: string) => number | null
}

const NEVER_LISTED_DIRECTORIES = new Set(['.git', 'node_modules'])

function orNull<T>(reading: () => T): T | null {
  try {
    return reading()
  }
  catch {
    return null
  }
}

function filesUnder(root: string, directory = ''): string[] {
  return readdirSync(path.join(root, directory), { withFileTypes: true }).flatMap((entry) => {
    const relative = directory === '' ? entry.name : `${directory}/${entry.name}`
    if (entry.isDirectory())
      return NEVER_LISTED_DIRECTORIES.has(entry.name) ? [] : filesUnder(root, relative)
    return entry.isFile() ? [relative] : []
  })
}

function isRegularFileInside(realRoot: string, absolute: string): boolean {
  return lstatSync(absolute).isFile() && realpathSync(absolute).startsWith(`${realRoot}${path.sep}`)
}

export function repositoryFilesAt(root: string): RepositoryFiles {
  const absoluteOf = (file: string): string => path.join(root, file)
  const real = orNull(() => realpathSync(root)) ?? root
  return {
    root: { given: root, real },
    exists: file => existsSync(absoluteOf(file)),
    text: file => orNull(() => readFileSync(absoluteOf(file), 'utf8')),
    textInsideRoot: file => orNull(() => isRegularFileInside(real, absoluteOf(file)) ? readFileSync(absoluteOf(file), 'utf8') : null),
    list: () => filesUnder(root),
    modifiedAt: file => orNull(() => statSync(absoluteOf(file)).mtimeMs),
  }
}
