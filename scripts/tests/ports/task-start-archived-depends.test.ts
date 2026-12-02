import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const SCRIPTS = path.resolve(import.meta.dirname, '../..')
const TASK_START = path.join(SCRIPTS, 'ports/task-start.ts')
const LAUNCH_CANDIDATES = path.join(SCRIPTS, 'nodes/launch/launch-candidates.ts')
const IMPORTS_THE_LAUNCH_READING = /^import \{[^}]*\bdependencyReadings\b[^}]*\} from '\.\.\/nodes\/launch\/launch-candidates\.js'$/m
const JUDGES_ON_THE_LAUNCH_READING = /unsatisfiedDependencies\(contract, db, dependencyReadings\(db\)\)/
const AN_OWN_READING = /pullRequests:\s*\(\)\s*=>/
const LAUNCH_READING_COUNTS_ARCHIVED = /export const dependencyReadings = \(db: DatabaseSync\) => \(\{ pullRequests: \(\) => \[\.\.\.prs\.all\(db\), \.\.\.SATISFIED_ARCHIVED\.flatMap\(state => BUS_CONTRACT\.archivedInState\(db, state\)\)/
const SATISFIED_ARCHIVED_STATES = /const SATISFIED_ARCHIVED = \['merged', 'closed'\] as const/

function source(file: string): string {
  return readFileSync(file, 'utf8')
}

describe('task:start judges depends on the reading the launch node uses', () => {
  it('imports the launch node\'s dependencyReadings and judges depends on it', () => {
    const taskStart = source(TASK_START)
    expect(taskStart).toMatch(IMPORTS_THE_LAUNCH_READING)
    expect(taskStart).toMatch(JUDGES_ON_THE_LAUNCH_READING)
  })

  it('builds no reading of its own that could leave the archive out', () => {
    expect(source(TASK_START)).not.toMatch(AN_OWN_READING)
  })

  it('reads through the one reading that counts a card archived merged or closed as merged', () => {
    const launch = source(LAUNCH_CANDIDATES)
    expect(launch).toMatch(SATISFIED_ARCHIVED_STATES)
    expect(launch).toMatch(LAUNCH_READING_COUNTS_ARCHIVED)
  })
})
