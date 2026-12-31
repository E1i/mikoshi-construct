import type { ReportedRun, VitestFile } from '../../ci/vitest-report.js'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { describe, expect, it } from 'vitest'
import { fenceRowsRan, LIVE_FENCE_FILES } from '../../ci/fence-rows-ran.js'
import { CAPABILITIES } from '../../ci/sandbox-failing.js'
import { REPO_ROOT } from '../../ci/test-command.js'
import { repositoryFile, vitestWithReport } from '../../ci/vitest-report.js'
import { InMemoryPrograms } from '../../ports/child-process.js'

const [FENCE, CLIENT] = LIVE_FENCE_FILES
const LIVE = 'a write outside is refused [needs sandbox-exec]'
const REFUSAL = 'the starter refuses and starts no client'
const REPORT_FLAG = '--outputFile.json='

type Row = [title: string, status: string]

function fileOf(file: string, ...rows: Row[]): VitestFile {
  return {
    name: path.join(REPO_ROOT, file),
    status: rows.some(([, status]) => status === 'failed') ? 'failed' : 'passed',
    assertionResults: rows.map(([title, status]) => ({ ancestorTitles: ['live'], title, status, failureMessages: [] })),
  }
}

function runOf(...testResults: VitestFile[]): ReportedRun {
  return { status: testResults.some(({ status }) => status === 'failed') ? 1 : 0, report: { testResults }, error: null }
}

function judged(run: ReportedRun): { code: number, said: string[] } {
  const said: string[] = []
  const code = fenceRowsRan('sandbox-exec', () => run, line => said.push(line.replace('fence-rows-ran: ', '')))
  return { code, said }
}

const GREEN_FENCE = fileOf(FENCE, [LIVE, 'passed'])
const GREEN_CLIENT = fileOf(CLIENT, [LIVE, 'passed'])
const NOT_PROVEN = `${FENCE}: no passed test is marked [needs sandbox-exec], so the fence itself was not proven here`

const RED: Record<string, { run: ReportedRun, said: string[] }> = {
  'a file that fell back to its refusal row': { run: runOf(fileOf(FENCE, [REFUSAL, 'passed']), GREEN_CLIENT), said: [NOT_PROVEN] },
  'a live row of another capability': { run: runOf(fileOf(FENCE, ['a row [needs net-listen]', 'passed']), GREEN_CLIENT), said: [NOT_PROVEN] },
  'a failed row beside a passed one': { run: runOf(fileOf(FENCE, [LIVE, 'passed'], [LIVE, 'failed']), GREEN_CLIENT), said: [`${FENCE}: 1 failed`] },
  'skipped rows beside a passed one': { run: runOf(fileOf(FENCE, [LIVE, 'passed'], [LIVE, 'skipped'], [REFUSAL, 'skipped']), GREEN_CLIENT), said: [`${FENCE}: 2 skipped`] },
  'a todo row beside a passed one': { run: runOf(fileOf(FENCE, [LIVE, 'passed'], [LIVE, 'todo']), GREEN_CLIENT), said: [`${FENCE}: 1 todo`] },
  'a file whose live rows were all skipped': { run: runOf(fileOf(FENCE, [LIVE, 'skipped']), GREEN_CLIENT), said: [`${FENCE}: 1 skipped`, NOT_PROVEN] },
  'a file that did not load': { run: runOf({ ...fileOf(FENCE), status: 'failed', message: 'no module' }, GREEN_CLIENT), said: [`${FENCE}: 1 failed`, NOT_PROVEN] },
  'the first file missing from the report': { run: runOf(GREEN_CLIENT), said: [`${FENCE}: not in the report`] },
  'the second file missing from the report': { run: runOf(GREEN_FENCE), said: [`${CLIENT}: not in the report`] },
  'a missing report': { run: { status: 1, report: null, error: null }, said: ['vitest wrote no report'] },
  'a vitest that did not start': { run: { status: null, report: null, error: 'spawnSync node ENOENT' }, said: ['vitest wrote no report: spawnSync node ENOENT'] },
  'a run that ended red over green rows': { run: { ...runOf(GREEN_FENCE, GREEN_CLIENT), status: 1 }, said: ['every row passed, but vitest ended with 1'] },
  'a run ended by a signal over green rows': { run: { ...runOf(GREEN_FENCE, GREEN_CLIENT), status: null }, said: ['every row passed, but vitest ended with a signal'] },
}

describe('the live rows of the fence ran', () => {
  it('passed rows of the capability in both files are green', () => {
    const run = runOf(fileOf(FENCE, [LIVE, 'passed'], [REFUSAL, 'passed']), GREEN_CLIENT)
    expect(judged(run)).toEqual({ code: 0, said: [`the live rows of [needs sandbox-exec] passed in ${FENCE} and ${CLIENT}`] })
  })

  it.each(Object.entries(RED))('%s is red and named', (_, { run, said }) => {
    expect(judged(run)).toEqual({ code: 1, said })
  })

  it.each([['bubblewrap', 'no capability is called bubblewrap'], [undefined, 'no capability given']])('the capability %s is refused, and no vitest is started', (name, refusal) => {
    const said: string[] = []
    const start = (): never => {
      throw new Error('vitest was started')
    }
    expect(fenceRowsRan(name, start, line => said.push(line))).toBe(1)
    expect(said).toEqual([`fence-rows-ran: ${refusal}; known: ${CAPABILITIES.join(', ')}`])
  })
})

describe('vitest with a report', () => {
  function writing(text: string): InMemoryPrograms {
    return new InMemoryPrograms(({ args }) => {
      writeFileSync(args.find(arg => arg.startsWith(REPORT_FLAG))!.slice(REPORT_FLAG.length), text)
      return { exitCode: 1 }
    })
  }

  it('is started once through the port with the files, and its report is read', () => {
    const programs = writing('{"testResults":[]}')
    expect(vitestWithReport(['a.test.ts'], REPO_ROOT, programs)).toEqual({ status: 1, report: { testResults: [] }, error: null })
    expect(programs.calls).toEqual([{
      form: 'runInTerminal',
      program: process.execPath,
      args: [path.join(REPO_ROOT, 'node_modules/vitest/vitest.mjs'), 'run', 'a.test.ts', '--reporter=default', '--reporter=json', expect.stringMatching(/^--outputFile\.json=.+report\.json$/)],
      options: { cwd: REPO_ROOT, input: 'dropped' },
    }])
  })

  it('has no report when none was written, when it was cut short and when it holds no results', () => {
    const runs = [new InMemoryPrograms(), writing('{"testRes'), writing('{}'), writing('null')]
    expect(runs.map(programs => vitestWithReport([], REPO_ROOT, programs).report)).toEqual([null, null, null, null])
  })

  it('gives the error of a vitest that did not start', () => {
    const programs = new InMemoryPrograms(() => ({ startError: { code: 'ENOENT', message: 'no node' } }))
    expect(vitestWithReport([], REPO_ROOT, programs)).toEqual({ status: null, report: null, error: 'no node' })
  })

  it('a file of the repository has forward slashes on Windows too', () => {
    expect(repositoryFile('D:\\a\\repo', 'D:/a/repo/scripts/tests/a.test.ts', path.win32)).toBe('scripts/tests/a.test.ts')
    expect(repositoryFile('/a/repo', '/a/repo/scripts/tests/a.test.ts', path.posix)).toBe('scripts/tests/a.test.ts')
  })
})
