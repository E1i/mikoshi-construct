import type { ReportedRun } from './vitest-report.js'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { REPO_ROOT } from './test-command.js'
import { noReportLine, outcomesOf, vitestWithReport } from './vitest-report.js'

export const SYSTEM_LABELS = { macos: 'macOS', linux: 'Linux', windows: 'Windows' } as const

export type System = keyof typeof SYSTEM_LABELS

export interface NotYetOnSystem { system: System, file: string, reason: string }

export interface NotYetList { entries: NotYetOnSystem[], problems: string[] }

interface SuiteVerdict { lines: string[], problems: string[], unlisted: string[] }

type FileExists = (file: string) => boolean

const LIST_NAME = 'not-yet-on-system.jsonl'
export const NOT_YET_LIST = path.join(REPO_ROOT, 'scripts/ci', LIST_NAME)

function isSystem(name: unknown): name is System {
  return typeof name === 'string' && Object.hasOwn(SYSTEM_LABELS, name)
}

function fieldsOf(line: string): Partial<Record<keyof NotYetOnSystem, unknown>> {
  try {
    return (JSON.parse(line) ?? {}) as Partial<Record<keyof NotYetOnSystem, unknown>>
  }
  catch {
    return {}
  }
}

export function readNotYetList(text: string, exists: FileExists): NotYetList {
  const entries: NotYetOnSystem[] = []
  const problems: string[] = []
  for (const [index, line] of text.split('\n').map(each => each.trim()).entries()) {
    if (line === '')
      continue
    const place = `${LIST_NAME} line ${index + 1}`
    const { system, file, reason } = fieldsOf(line)
    if (!isSystem(system) || typeof file !== 'string' || file === '') {
      problems.push(`${place}: names no known system and file: ${line}`)
      continue
    }
    const given = typeof reason === 'string' ? reason.trim() : ''
    if (given === '')
      problems.push(`${place}: ${file} has no reason`)
    if (!exists(file))
      problems.push(`${place}: ${file} does not exist`)
    entries.push({ system, file, reason: given })
  }
  return { entries, problems }
}

function suiteVerdict(system: System, run: ReportedRun, list: NotYetList, exists: FileExists): SuiteVerdict {
  const label = SYSTEM_LABELS[system]
  const listed = new Map(list.entries.filter(entry => entry.system === system).map(entry => [entry.file, entry.reason]))
  const listedLines = [...listed].map(([file, reason]) => `listed for ${label}: ${file} — ${reason || 'no reason'}`)
  if (run.report === null)
    return { lines: listedLines, problems: [...list.problems, noReportLine(run)], unlisted: [] }
  const outcomes = outcomesOf(run.report, REPO_ROOT)
  const filesWith = (state: string): string[] => [...new Set(outcomes.filter(outcome => outcome.state === state).map(outcome => outcome.file))]
  const failed = new Set(filesWith('failed'))
  const passed = new Set(filesWith('passed').filter(file => !failed.has(file)))
  const ranNothing = [...new Set(outcomes.map(outcome => outcome.file))].filter(file => !failed.has(file) && !passed.has(file))
  const lines = [
    ...listedLines,
    ...ranNothing.map(file => `every test skipped: ${file}`),
    `${label}: ${passed.size} files passed, ${failed.size} failed, ${listed.size} listed, ${ranNothing.length} with every test skipped`,
  ]
  if (failed.size + passed.size === 0)
    return { lines, problems: [...list.problems, 'the report holds no test that ran'], unlisted: [] }
  const unlisted = [...failed].filter(file => !listed.has(file)).sort()
  const notFailing = [...listed.keys()].filter(file => !failed.has(file) && exists(file))
  const problems = [
    ...list.problems,
    ...unlisted.map(file => `${file} failed on ${label} and is not listed`),
    ...notFailing.map(file => passed.has(file) ? `${file} passes on ${label}: take its line out of ${LIST_NAME}` : `${file} is listed for ${label}, but no test of it ran`),
    ...(run.status !== 0 && failed.size === 0 ? [`no file failed, but vitest ended with ${run.status ?? 'a signal'}`] : []),
  ]
  return { lines, problems, unlisted }
}

function readyLine(system: System, file: string): string {
  return JSON.stringify({ system, file, reason: '' } satisfies NotYetOnSystem)
}

export interface SuiteParts {
  start: () => ReportedRun
  list: () => string
  exists: FileExists
  say: (line: string) => void
}

export function suiteOnSystem(name: string | undefined, { start, list, exists, say }: SuiteParts): number {
  if (!isSystem(name)) {
    say(`suite-on-system: ${name === undefined ? 'no system given' : `no system is called ${name}`}; known: ${Object.keys(SYSTEM_LABELS).join(', ')}`)
    return 1
  }
  const { lines, problems, unlisted } = suiteVerdict(name, start(), readNotYetList(list(), exists), exists)
  for (const line of [...lines, ...problems.map(problem => `red: ${problem}`)])
    say(`suite-on-system: ${line}`)
  if (unlisted.length > 0) {
    say(`suite-on-system: lines for ${LIST_NAME}, each still without its reason:`)
    unlisted.forEach(file => say(readyLine(name, file)))
  }
  return problems.length === 0 ? 0 : 1
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = suiteOnSystem(process.argv[2], {
    start: () => vitestWithReport([], REPO_ROOT),
    list: () => readFileSync(NOT_YET_LIST, 'utf8'),
    exists: file => existsSync(path.join(REPO_ROOT, file)),
    say: line => console.log(line),
  })
}
