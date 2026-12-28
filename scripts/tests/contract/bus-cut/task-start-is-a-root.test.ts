import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')

const MODULES_FILE = 'scripts/contract/factory/modules.ts'
const PORTS_DECLARATION = 'declarations/modules/ports.json'
const TASK_START_FILE = 'scripts/ladder/task-start.ts'
const OLD_TASK_START_FILE = 'scripts/ports/task-start.ts'
const IMPORTING_FOLDERS = ['scripts', 'src', 'tests']
const SOURCE_FILE = /\.(?:ts|mts|js|mjs)$/
const RELATIVE_SPECIFIER = /\b(?:from|import)\s*(?:\(\s*)?['"](\.[^'"]+)['"]/g
const JS_SUFFIX = /\.js$/
const RATCHET_FILE = 'contract/ratchet.json'
const MOVED_TYPES = ['TaskStartDeps', 'TaskStartContract', 'TaskStartFlags']
const PORTS_TO_PROJECT = 'boundary:ports->project'
const PORTS_TO_BUS = 'boundary:ports->bus'

function statementOf(text: string, opening: RegExp): string {
  const found = opening.exec(text)
  if (found === null)
    return ''
  const rest = text.slice(found.index)
  const firstLine = rest.slice(0, rest.indexOf('\n'))
  return firstLine.trimEnd().endsWith(']') ? firstLine : rest.slice(0, rest.indexOf('\n]'))
}

function declares(text: string, name: string): boolean {
  return new RegExp(`^export (?:type|interface) ${name}\\b`, 'm').test(text)
}

function ratchetRow(key: string): number {
  const ratchet = JSON.parse(readFileSync(path.join(REPO_ROOT, RATCHET_FILE), 'utf8')) as Record<string, number>
  return ratchet[key] ?? 0
}

function sourceFilesIn(folder: string): string[] {
  return readdirSync(path.join(REPO_ROOT, folder), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && SOURCE_FILE.test(entry.name))
    .map(entry => path.relative(REPO_ROOT, path.join(entry.parentPath, entry.name)))
}

function importedFilesOf(file: string, source: string): string[] {
  return [...source.matchAll(RELATIVE_SPECIFIER)].map(match => path.join(path.dirname(file), match[1]!).replace(JS_SUFFIX, '.ts'))
}

describe('ladder/task-start.ts is a composition root, out of the ports contract, and declares none of the task start types', () => {
  const modules = readFileSync(path.join(REPO_ROOT, MODULES_FILE), 'utf8')
  const taskStart = readFileSync(path.join(REPO_ROOT, TASK_START_FILE), 'utf8')

  it('the start of a task stands in the folder of the ladder, and nothing imports its old path', () => {
    expect(existsSync(path.join(REPO_ROOT, TASK_START_FILE))).toBe(true)
    expect(existsSync(path.join(REPO_ROOT, OLD_TASK_START_FILE))).toBe(false)
    const imports = IMPORTING_FOLDERS.flatMap(sourceFilesIn).map(file => ({ file, imported: importedFilesOf(file, readFileSync(path.join(REPO_ROOT, file), 'utf8')) }))
    expect(imports.filter(({ imported }) => imported.includes(TASK_START_FILE)).map(({ file }) => file)).toContain('scripts/cli/task-start.ts')
    expect(imports.filter(({ imported }) => imported.includes(OLD_TASK_START_FILE)).map(({ file }) => file)).toEqual([])
  })

  it('the COMPOSITION_ROOTS array names ladder/task-start.ts as a full path', () => {
    const roots = statementOf(modules, /export const COMPOSITION_ROOTS\b/)
    expect(roots, 'COMPOSITION_ROOTS is in modules.ts').not.toBe('')
    expect(roots).toContain(`factory('ladder/task-start.ts')`)
  })

  it('the contract of the ports declaration no longer names task-start.ts', () => {
    const { contract } = JSON.parse(readFileSync(path.join(REPO_ROOT, PORTS_DECLARATION), 'utf8')) as { contract?: string[] }
    expect(contract, `${PORTS_DECLARATION} declares a contract`).toBeDefined()
    expect(contract!.filter(file => file.endsWith('task-start.ts'))).toEqual([])
  })

  it('ladder/task-start.ts declares none of the task start types', () => {
    expect(MOVED_TYPES.filter(name => declares(taskStart, name))).toEqual([])
  })
})

describe('the ports boundary rows fall once task-start is a root', () => {
  it(`${PORTS_TO_PROJECT} is at most 1 once task-start is a root`, () => {
    expect(ratchetRow(PORTS_TO_PROJECT)).toBeLessThanOrEqual(1)
  })

  it(`${PORTS_TO_BUS} is at most 3 once task-start is a root`, () => {
    expect(ratchetRow(PORTS_TO_BUS)).toBeLessThanOrEqual(3)
  })
})
