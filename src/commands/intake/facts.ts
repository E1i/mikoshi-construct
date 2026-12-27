import type { Dirent } from 'node:fs'
import type { OwnerPaths } from '../../card/owner-paths.js'
import { accessSync, constants, existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { OWNER_MERGES } from '../../../scripts/policy/touch-scope.js'
import { unresolvedCommandWord } from '../../card/command-word.js'
import { TestCoverage } from '../../card/covering-tests.js'
import { ownerPathsOf } from '../../card/owner-paths.js'

const SKIPPED_DIRECTORIES = new Set(['.git', 'node_modules'])
const CURRENT_DIRECTORY_PREFIX = './'

export interface RepositoryFacts {
  exists: (relative: string) => boolean
  pathsNamed: (segment: string) => string[]
  commandResolves: (word: string) => boolean
  testsCovering: (touches: readonly string[]) => string[]
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile()
  }
  catch {
    return false
  }
}

function isExecutableFile(file: string): boolean {
  try {
    accessSync(file, constants.X_OK)
    return statSync(file).isFile()
  }
  catch {
    return false
  }
}

function entriesOf(directory: string): Dirent[] {
  try {
    return readdirSync(directory, { withFileTypes: true })
  }
  catch {
    return []
  }
}

export function ownerPathsIn(directory: string): OwnerPaths | undefined {
  const file = path.join(directory, OWNER_MERGES)
  return existsSync(file) ? ownerPathsOf(readFileSync(file, 'utf8')) : undefined
}

export class DirectoryFacts implements RepositoryFacts {
  private walked: string[] | undefined
  private readonly coverage = new TestCoverage(() => this.walkedFiles(), relative => this.read(relative))

  constructor(private readonly root: string, private readonly searchPath: string) {}

  exists(relative: string): boolean {
    return existsSync(path.join(this.root, relative))
  }

  pathsNamed(segment: string): string[] {
    this.walked ??= this.walk('')
    return this.walked.filter(relative => path.posix.basename(relative) === segment).sort()
  }

  filesUnder(directory: string): string[] {
    this.walked ??= this.walk('')
    return this.walked.filter(relative => relative.startsWith(`${directory}/`)).sort()
  }

  testsCovering(touches: readonly string[]): string[] {
    return this.coverage.of(touches)
  }

  read(relative: string): string | null {
    try {
      return readFileSync(path.join(this.root, relative), 'utf8')
    }
    catch {
      return null
    }
  }

  commandResolves(word: string): boolean {
    if (!word.includes('/'))
      return unresolvedCommandWord(word, this.searchPath) === null
    if (path.isAbsolute(word))
      return isExecutableFile(word)
    const relative = word.startsWith(CURRENT_DIRECTORY_PREFIX) ? word.slice(CURRENT_DIRECTORY_PREFIX.length) : word
    const file = path.resolve(this.root, relative)
    const inside = path.relative(this.root, file)
    return inside !== '' && !inside.startsWith('..') && isFile(file)
  }

  private walkedFiles(): string[] {
    this.walked ??= this.walk('')
    return this.walked
  }

  private walk(relative: string): string[] {
    return entriesOf(path.join(this.root, relative))
      .filter(entry => !SKIPPED_DIRECTORIES.has(entry.name))
      .flatMap((entry) => {
        const child = relative === '' ? entry.name : `${relative}/${entry.name}`
        return entry.isDirectory() ? [child, ...this.walk(child)] : [child]
      })
  }
}
