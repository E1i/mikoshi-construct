import type { ReportedRun } from '../../ci/vitest-report.js'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { NOT_YET_LIST, readNotYetList, suiteOnSystem } from '../../ci/suite-on-system.js'
import { REPO_ROOT } from '../../ci/test-command.js'

const A = 'tests/a.test.ts'
const B = 'tests/b.test.ts'
const GONE = 'tests/gone.test.ts'
const REASON = 'starts sh'

function runOf(files: Record<string, string[]>): ReportedRun {
  const testResults = Object.entries(files).map(([file, states]) => ({
    name: path.join(REPO_ROOT, file),
    status: states.includes('failed') ? 'failed' : 'passed',
    assertionResults: states.map(status => ({ ancestorTitles: [], title: 'holds', status, failureMessages: [] })),
  }))
  return { status: testResults.some(({ status }) => status === 'failed') ? 1 : 0, report: { testResults }, error: null }
}

function line(file: string, system = 'windows', reason = REASON): string {
  return JSON.stringify({ system, file, reason })
}

function judged(run: ReportedRun, list: readonly string[]): { code: number, said: string[] } {
  const said: string[] = []
  const code = suiteOnSystem('windows', {
    start: () => run,
    list: () => list.map(each => `${each}\n`).join(''),
    exists: file => file !== GONE,
    say: text => said.push(text.replace('suite-on-system: ', '')),
  })
  return { code, said }
}

const LISTED_B = `listed for Windows: ${B} — ${REASON}`
const A_UNLISTED = [
  `red: ${A} failed on Windows and is not listed`,
  'lines for not-yet-on-system.jsonl, each still without its reason:',
  `{"system":"windows","file":"${A}","reason":""}`,
]

const RED: Record<string, { run: ReportedRun, list: string[], said: string[] }> = {
  'a failed file that is not listed': {
    run: runOf({ [A]: ['passed', 'failed'], [B]: ['passed'] }),
    list: [],
    said: ['Windows: 1 files passed, 1 failed, 0 listed, 0 with every test skipped', ...A_UNLISTED],
  },
  'a failed file that is listed for another system only': {
    run: runOf({ [A]: ['failed'] }),
    list: [line(A, 'linux')],
    said: ['Windows: 0 files passed, 1 failed, 0 listed, 0 with every test skipped', ...A_UNLISTED],
  },
  'a listed file that passes': {
    run: runOf({ [A]: ['passed'], [B]: ['passed', 'skipped'] }),
    list: [line(B)],
    said: [LISTED_B, 'Windows: 2 files passed, 0 failed, 1 listed, 0 with every test skipped', `red: ${B} passes on Windows: take its line out of not-yet-on-system.jsonl`],
  },
  'a listed file whose tests were all skipped': {
    run: runOf({ [A]: ['passed'], [B]: ['skipped'] }),
    list: [line(B)],
    said: [LISTED_B, `every test skipped: ${B}`, 'Windows: 1 files passed, 0 failed, 1 listed, 1 with every test skipped', `red: ${B} is listed for Windows, but no test of it ran`],
  },
  'a listed file that does not exist': {
    run: runOf({ [A]: ['passed'] }),
    list: [line(GONE)],
    said: [`listed for Windows: ${GONE} — ${REASON}`, 'Windows: 1 files passed, 0 failed, 1 listed, 0 with every test skipped', `red: not-yet-on-system.jsonl line 1: ${GONE} does not exist`],
  },
  'a line with an empty reason': {
    run: runOf({ [A]: ['passed'], [B]: ['failed'] }),
    list: [line(B, 'windows', ' ')],
    said: [`listed for Windows: ${B} — no reason`, 'Windows: 1 files passed, 1 failed, 1 listed, 0 with every test skipped', `red: not-yet-on-system.jsonl line 1: ${B} has no reason`],
  },
  'a run with no report': {
    run: { status: 1, report: null, error: 'spawnSync node ENOENT' },
    list: [line(B)],
    said: [LISTED_B, 'red: vitest wrote no report: spawnSync node ENOENT'],
  },
  'a run with no test in its report': {
    run: runOf({}),
    list: [],
    said: ['Windows: 0 files passed, 0 failed, 0 listed, 0 with every test skipped', 'red: the report holds no test that ran'],
  },
  'a run that skipped every test': {
    run: runOf({ [A]: ['skipped'] }),
    list: [],
    said: [`every test skipped: ${A}`, 'Windows: 0 files passed, 0 failed, 0 listed, 1 with every test skipped', 'red: the report holds no test that ran'],
  },
  'a run that ended red with no failed file': {
    run: { ...runOf({ [A]: ['passed'] }), status: 1 },
    list: [],
    said: ['Windows: 1 files passed, 0 failed, 0 listed, 0 with every test skipped', 'red: no file failed, but vitest ended with 1'],
  },
}

describe('the suite on a system', () => {
  it('is green when the failed files are the listed ones, and names them', () => {
    const run = runOf({ [A]: ['passed'], [B]: ['failed', 'passed'] })
    expect(judged(run, [line(B), line(A, 'linux')])).toEqual({ code: 0, said: [LISTED_B, 'Windows: 1 files passed, 1 failed, 1 listed, 0 with every test skipped'] })
  })

  it('is green with an empty list when every file passed', () => {
    expect(judged(runOf({ [A]: ['passed'] }), [])).toEqual({ code: 0, said: ['Windows: 1 files passed, 0 failed, 0 listed, 0 with every test skipped'] })
  })

  it.each(Object.entries(RED))('%s is red and named', (_, { run, list, said }) => {
    expect(judged(run, list)).toEqual({ code: 1, said })
  })

  it.each([['win32', 'no system is called win32'], [undefined, 'no system given']])('the system %s is refused, and no suite is started', (name, refusal) => {
    const said: string[] = []
    const start = (): never => {
      throw new Error('the suite was started')
    }
    expect(suiteOnSystem(name, { start, list: () => '', exists: () => true, say: text => said.push(text) })).toBe(1)
    expect(said).toEqual([`suite-on-system: ${refusal}; known: macos, linux, windows`])
  })
})

describe('the list of the files not yet on a system', () => {
  it('a line with no reason field, an unknown system, no file or no JSON is a problem with its number', () => {
    const unread = [line(A, 'beos'), JSON.stringify({ system: 'linux', reason: REASON }), 'null', '{"system":']
    const { entries, problems } = readNotYetList([JSON.stringify({ system: 'linux', file: A }), ...unread].join('\n'), () => true)
    expect(entries).toEqual([{ system: 'linux', file: A, reason: '' }])
    expect(problems).toEqual([`not-yet-on-system.jsonl line 1: ${A} has no reason`, ...unread.map((text, index) => `not-yet-on-system.jsonl line ${index + 2}: names no known system and file: ${text}`)])
  })

  it('every line of the list of this repository has a reason and a real file', () => {
    expect(readNotYetList(readFileSync(NOT_YET_LIST, 'utf8'), file => existsSync(path.join(REPO_ROOT, file))).problems).toEqual([])
  })
})
