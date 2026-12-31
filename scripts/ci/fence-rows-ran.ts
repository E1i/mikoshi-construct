import type { Capability } from './sandbox-failing.js'
import type { ReportedRun } from './vitest-report.js'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { CAPABILITIES, declaredCapabilities } from './sandbox-failing.js'
import { REPO_ROOT } from './test-command.js'
import { noReportLine, outcomesOf, vitestWithReport } from './vitest-report.js'

export const LIVE_FENCE_FILES = ['scripts/tests/ports/fence/fence-live.test.ts', 'scripts/tests/ports/fence/unconfined-client-live.test.ts'] as const

const PASSED = 'passed'

function isCapability(name: string): name is Capability {
  return (CAPABILITIES as readonly string[]).includes(name)
}

function notPassed(states: readonly string[]): string[] {
  const others = states.filter(state => state !== PASSED)
  return [...new Set(others)].map(state => `${others.filter(other => other === state).length} ${state}`)
}

function fenceProblems(run: ReportedRun, capability: Capability): string[] {
  if (run.report === null)
    return [noReportLine(run)]
  const outcomes = outcomesOf(run.report, REPO_ROOT)
  const problems = LIVE_FENCE_FILES.flatMap((file) => {
    const own = outcomes.filter(outcome => outcome.file === file)
    if (own.length === 0)
      return [`${file}: not in the report`]
    const live = own.some(outcome => outcome.state === PASSED && declaredCapabilities(outcome.name).includes(capability))
    return [
      ...notPassed(own.map(outcome => outcome.state)).map(count => `${file}: ${count}`),
      ...(live ? [] : [`${file}: no passed test is marked [needs ${capability}], so the fence itself was not proven here`]),
    ]
  })
  return problems.length === 0 && run.status !== 0 ? [`every row passed, but vitest ended with ${run.status ?? 'a signal'}`] : problems
}

export function fenceRowsRan(name: string | undefined, start: (files: readonly string[]) => ReportedRun, say: (line: string) => void): number {
  if (name === undefined || !isCapability(name)) {
    say(`fence-rows-ran: ${name === undefined ? 'no capability given' : `no capability is called ${name}`}; known: ${CAPABILITIES.join(', ')}`)
    return 1
  }
  const problems = fenceProblems(start(LIVE_FENCE_FILES), name)
  const lines = problems.length === 0 ? [`the live rows of [needs ${name}] passed in ${LIVE_FENCE_FILES.join(' and ')}`] : problems
  lines.forEach(line => say(`fence-rows-ran: ${line}`))
  return problems.length === 0 ? 0 : 1
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = fenceRowsRan(process.argv[2], files => vitestWithReport(files, REPO_ROOT), line => console.log(line))
