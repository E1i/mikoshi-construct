/* eslint-disable test/prefer-lowercase-title -- card #3659 asks each title to be the id of its mutation */
import type { CommandReading } from '../../../src/detect/git.js'
import type { RepositoryFiles } from '../../../src/detect/repository-files.js'
import type { GitReadings } from '../../../src/model/discovery.js'
import type { Fact, RepositoryModel } from '../../../src/model/schema.js'
import { expect, it } from 'vitest'
import { evaluateCoverage } from '../../../src/model/coverage.js'
import { discoverMechanics } from '../../../src/model/discovery.js'
import { parseJunitReport } from '../../../src/model/junit-report.js'
import { MODEL_VERSION } from '../../../src/model/schema.js'
import { parseTestReport } from '../../../src/model/test-report.js'
import { failedWitnesses } from '../../../src/model/witness-failures.js'

const ROOT = { given: '/r/shop', real: '/r/shop' }
const REPORT = 'reports/junit.xml'
const LID_TEST = 'tests/lid.test.ts'
const SURFACE_TIME = 1000
const REPORT_TIME = 2000
const BEFORE_THE_EPOCH = -1000
const FAILED_LID = `<testsuite><testcase name="lid" file="${LID_TEST}"><failure/></testcase></testsuite>`
const JUNIT_FACT: Fact = { id: 'lid-tests', kind: 'report-covers', path: REPORT, format: 'junit-xml', surface: [LID_TEST], authoredBy: 'discovery' }

function filesOf(texts: Record<string, string>, times: Record<string, number> = {}): RepositoryFiles {
  const text = (file: string): string | null => texts[file] ?? null
  return {
    root: ROOT,
    exists: file => file in texts,
    text,
    textInsideRoot: text,
    list: () => Object.keys(texts),
    modifiedAt: file => times[file] ?? null,
  }
}

function reading(stdout: string, exit = 0): CommandReading {
  return { command: 'git', exit, effects: [], stdout }
}

function tracking(files: string[], exit = 0): GitReadings {
  return { head: reading('a'.repeat(40)), tracked: reading(files.map(file => `${file}\0`).join(''), exit) }
}

function junitRepository(times: Record<string, number>): RepositoryFiles {
  return filesOf({ [LID_TEST]: 'x\n', [REPORT]: FAILED_LID }, times)
}

it('M35352d50d10e7d96e37bfdf25e3b670e03f883a88473c583698682b3122f91df', () => {
  const reportWithoutTime = junitRepository({ [LID_TEST]: BEFORE_THE_EPOCH })
  expect(evaluateCoverage(JUNIT_FACT, reportWithoutTime, [])).toBe('unevaluable')
})

it('M86664971e4342c9668f9d2ac31f2dd01b315ab91d760a1ece0880c09fec80efb', () => {
  const files = junitRepository({ [LID_TEST]: SURFACE_TIME, [REPORT]: REPORT_TIME })
  expect(evaluateCoverage(JUNIT_FACT, files, [])).toBe('holds')
})

it('Mc307f9000dd421b642f1304c3ff075d19a8575b580badc49bdce417184d56a38', () => {
  const lidManifest = 'packages/lid/package.json'
  const files = filesOf({ 'pnpm-workspace.yaml': 'packages:\n  - packages/*\n', [lidManifest]: '{"name":"lid"}' })
  const contours = discoverMechanics(files, tracking([lidManifest])).contours ?? []
  expect(contours.map(contour => contour.id)).toEqual(['.'])
})

it('M0c6e149d157572b683418bab200fdc33882d12e303cb3ab20cb7ad66b42822d3', () => {
  const { components } = discoverMechanics(filesOf({ 'b.md': '', 'a.md': '' }), tracking(['b.md', 'a.md']))
  expect(components.map(component => component.id)).toEqual(['a.md', 'b.md'])
})

it('M774a69dea4acec84941e1ec91f25943fb3ea69d626624307aca1962e7128ed83', () => {
  const { contours } = discoverMechanics(filesOf({ 'a.md': '' }), tracking(['a.md']))
  expect(contours).toEqual([{ id: '.', name: 'shop', kind: 'package', declaredBy: 'git ls-files -z', entries: [] }])
})

it('Mfbfd733dcc2d39aec7b093b4d1a6e223980f16ca25c836ffcaedac55459ab3f7', () => {
  expect(discoverMechanics(filesOf({}), tracking([], 128)).contours).toEqual([])
})

it('M673eb09a11b9eebe4f9d2a29e571e6a53095c27a33dd0392f7a3c025d76199be', () => {
  expect(parseJunitReport(null)).toEqual({ unreadable: 'the report cannot be read' })
})

it('M35f8402fc18d108252492b5f0f8050de956da0179076a19349f4b321ec277b52', () => {
  expect(parseTestReport('junit-xml', ROOT, FAILED_LID)).toEqual({
    startTime: null,
    files: [{ file: LID_TEST, failed: true, tests: [{ file: LID_TEST, titles: ['lid'], failed: true, ran: true }] }],
  })
})

it('Maff5da56b3f164c44588e8357fd1e0ead85ae7a65a0c86bc3141782603bd5d1c', () => {
  const model: RepositoryModel = { modelVersion: MODEL_VERSION, facts: [JUNIT_FACT], claims: [], hypotheses: [], stages: [], nodes: [], links: [] }
  const failed = failedWitnesses(model, junitRepository({}), { [JUNIT_FACT.id]: 'holds' }, { reports: 'read', constructPaths: [] })
  expect([...failed]).toEqual([JUNIT_FACT.id])
})
