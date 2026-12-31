import type { Programs } from '../ports/child-process.js'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { processPrograms } from '../ports/child-process.js'

export interface VitestAssertion { ancestorTitles: string[], title: string, status: string, failureMessages: string[] }
export interface VitestFile { name: string, status: string, message?: string, assertionResults: VitestAssertion[] }
export interface VitestReport { testResults: VitestFile[] }

export interface TestOutcome { file: string, name: string, state: string, messages: string[] }

export const NAME_SEPARATOR = ' > '

export function testKey(file: string, name: string): string {
  return `${file}${NAME_SEPARATOR}${name}`
}

export interface ReportedRun { status: number | null, report: VitestReport | null, error: string | null }

function readReport(file: string): VitestReport | null {
  try {
    const report = JSON.parse(readFileSync(file, 'utf8')) as Partial<VitestReport> | null
    return Array.isArray(report?.testResults) ? report as VitestReport : null
  }
  catch {
    return null
  }
}

export function vitestWithReport(files: readonly string[], root: string, programs: Programs = processPrograms): ReportedRun {
  const dir = mkdtempSync(path.join(tmpdir(), 'vitest-report-'))
  const written = path.join(dir, 'report.json')
  try {
    const { exitCode, startError, runError } = programs.runInTerminal(process.execPath, [path.join(root, 'node_modules/vitest/vitest.mjs'), 'run', ...files, '--reporter=default', '--reporter=json', `--outputFile.json=${written}`], { cwd: root, input: 'dropped' })
    return { status: exitCode, report: readReport(written), error: (startError ?? runError)?.message ?? null }
  }
  finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export function noReportLine({ error }: ReportedRun): string {
  return `vitest wrote no report${error === null ? '' : `: ${error}`}`
}

export function repositoryFile(root: string, file: string, paths: Pick<typeof path, 'relative' | 'sep'> = path): string {
  return paths.relative(root, file).split(paths.sep).join('/')
}

export function outcomesOf(report: VitestReport, root: string): TestOutcome[] {
  return report.testResults.flatMap((result) => {
    const file = repositoryFile(root, result.name)
    const tests = result.assertionResults.map(test => ({ file, name: [...test.ancestorTitles, test.title].join(NAME_SEPARATOR), state: test.status, messages: test.failureMessages }))
    return result.status === 'failed' && result.assertionResults.every(test => test.status !== 'failed')
      ? [...tests, { file, name: '', state: 'failed', messages: [result.message ?? ''] }]
      : tests
  })
}
