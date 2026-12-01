import type { DraftCard } from '../../../src/commands/intake/draft.js'
import type { RepositoryFacts } from '../../../src/commands/intake/facts.js'
import { describe, expect, it } from 'vitest'
import { witnessText } from '../../../src/card/witness-fields.js'
import { selectsNothingReasons } from '../../../src/commands/intake/check.js'

const FILE = 'tests/board/run.test.ts'
const ABSENT = 'tests/board/absent.test.ts'
const ON_THE_BASE = `import { describe, it } from 'vitest'\n\ndescribe('board run', () => {\n  it('prints the run', () => {})\n})\n`

const repository: RepositoryFacts & { read: (relative: string) => string | null } = {
  exists: relative => relative === FILE,
  pathsNamed: () => [],
  commandResolves: () => true,
  testsCovering: () => [],
  read: relative => relative === FILE ? ON_THE_BASE : null,
}

function card(creates: string[] = []): DraftCard {
  return { name: 'new-test', kind: 'implement', milestone: 'construct', size: 'S', touches: [FILE], depends: [], blocks: [], creates, task: 'Add a test.', witnesses: [], unclear: [] }
}

function witness(file: string, test: string, base: 'fail' | 'pass'): string {
  return witnessText({ id: 'W1', run: `pnpm exec vitest run ${file}`, test, head: 'pass', base, proves: 'the new test' })
}

const CASES: Record<string, { file: string, test: string, base: 'fail' | 'pass', creates?: string[], refused: boolean }> = {
  'a new test the base lacks, red on the base': { file: FILE, test: 'board run > counts the cards', base: 'fail', refused: false },
  'a test the base holds': { file: FILE, test: 'board run > prints the run', base: 'fail', refused: false },
  'a file path as the test name': { file: FILE, test: FILE, base: 'fail', refused: true },
  'a bare file name as the test name': { file: FILE, test: 'run.test.ts', base: 'fail', refused: true },
  'a test the base lacks, green on the base': { file: FILE, test: 'board run > counts the cards', base: 'pass', refused: true },
  'a file neither on the base nor in creates': { file: ABSENT, test: 'counts the cards', base: 'fail', refused: true },
  'a file the card creates': { file: ABSENT, test: 'counts the cards', base: 'fail', creates: [ABSENT], refused: false },
}

describe('intake accepts a new test in an existing file', () => {
  it('judges each witness filter against the base by the law of a red-on-the-base witness', () => {
    const judged = Object.fromEntries(Object.entries(CASES).map(([name, { file, test, base, creates }]) =>
      [name, selectsNothingReasons(card(creates), witness(file, test, base), repository).length > 0]))
    expect(judged).toEqual(Object.fromEntries(Object.entries(CASES).map(([name, { refused }]) => [name, refused])))
  })
})
