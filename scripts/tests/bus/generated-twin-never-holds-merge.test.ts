import type { MergeFacts } from '../../policy/policy.js'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { admittedBySource, generatorOf } from '../../core/generated-files.js'
import { mergePolicy } from '../../policy/policy.js'
import { pathsOutside } from '../../policy/touch-scope.js'
import { cardBody } from './github-fake.js'

const UI_VERSION = 'scripts/cli/board-page/ui-version.json'
const BOARD_CARD_TOUCHES = ['scripts/cli/board-page/live-cards.ts', 'scripts/tests/cli/board-ui-v4.test.ts']
const FACTORY_PART = 'contract/factory/files.entries~+7e.jsonl'
const CONCEPT_CARD_TOUCHES = ['scripts/contract/factory/by-concept.ts', 'scripts/contract/update.ts', 'tests/contract/factory-by-concept.test.ts']
const CARD_GRANT_PART = 'contract/factory/ports.modules~c.jsonl'
const CARD_GRANT_LINE = '+{"key":"scripts/ports/card-grants.ts","value":{"types":{"CardGrant":"interface CardGrant { card: number; decision: string; allow: readonly string[]; excludedCommands: readonly string[]; }"}}}'
const NOT_GENERATED = 'scripts/cli/board-page/live-lines.ts'

function outsideAtMerge(touches: readonly string[], changed: readonly string[], regeneratedOnMain: (file: string) => boolean = () => false): string[] {
  return pathsOutside(touches, [], changed).filter(file => !admittedBySource(file, touches, regeneratedOnMain))
}

function facts(overrides: Partial<MergeFacts>): MergeFacts {
  return {
    cardId: 2884,
    description: cardBody(2403),
    headRef: 'feat/factory-concept-generator',
    title: 'factory-concept-generator',
    files: [],
    patched: [],
    ownerMergesText: readFileSync('architecture/owner-merges.md', 'utf8'),
    shardActive: false,
    shardUnder: null,
    windowShard: null,
    decisions: [],
    ...overrides,
  }
}

describe('a generated twin never holds a merge', () => {
  it('replay of #2776 PR #2398 ui-version.json passes the merge', () => {
    expect(generatorOf(UI_VERSION)?.inputs).toEqual(expect.arrayContaining(['scripts/cli/board-page']))
    expect(outsideAtMerge(BOARD_CARD_TOUCHES, [...BOARD_CARD_TOUCHES, UI_VERSION])).toEqual([])
    expect(outsideAtMerge(['src/cli.ts'], ['src/cli.ts', UI_VERSION])).toEqual([UI_VERSION])
    expect(outsideAtMerge(['src/cli.ts'], ['src/cli.ts', UI_VERSION], file => file === UI_VERSION)).toEqual([])
  })

  it('replay of #2885 PR #2407 contract factory part passes the merge', () => {
    expect(generatorOf(FACTORY_PART)?.twin).toBe('contract/factory/')
    expect(outsideAtMerge(CONCEPT_CARD_TOUCHES, [...CONCEPT_CARD_TOUCHES, FACTORY_PART, 'contract/factory.json'])).toEqual([])
    expect(outsideAtMerge(['docs/cli.md'], ['docs/cli.md', FACTORY_PART])).toEqual([FACTORY_PART])
  })

  it('replay of #2884 PR #2403 CardGrant twin text passes the authority guard', () => {
    const patched = [
      { filename: CARD_GRANT_PART, patch: `@@ -0,0 +1 @@\n${CARD_GRANT_LINE}`, additions: 1 },
      { filename: 'contract/factory/laws.json', additions: 415 },
      { filename: 'scripts/contract/factory/by-concept.ts', patch: '@@ -0,0 +1 @@\n+export const CONCEPT_FILE_SUFFIX = \'.json\'', additions: 1 },
    ]
    const verdict = mergePolicy(facts({ files: patched.map(file => file.filename), patched }))
    expect(verdict).not.toMatchObject({ kind: 'denied', rule: 'unsandboxed_command' })
    const sourceAddsACommand = [...patched, { filename: 'scripts/contract/factory/spawner.ts', patch: '@@ -0,0 +1,2 @@\n+import { execFileSync } from \'node:child_process\'\n+execFileSync(\'gh\')', additions: 2 }]
    expect(mergePolicy(facts({ files: sourceAddsACommand.map(file => file.filename), patched: sourceAddsACommand }))).toMatchObject({ kind: 'denied', rule: 'unsandboxed_command' })
  })

  it('a file outside the touches that no generator writes is still refused', () => {
    expect(generatorOf(NOT_GENERATED)).toBeNull()
    expect(outsideAtMerge(BOARD_CARD_TOUCHES, [...BOARD_CARD_TOUCHES, NOT_GENERATED], () => true)).toEqual([NOT_GENERATED])
    expect(admittedBySource('architecture/security-invariants.md', ['scripts/**'], () => true)).toBe(false)
    expect(admittedBySource(UI_VERSION, [UI_VERSION])).toBe(false)
  })
})
