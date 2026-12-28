import type { Linter } from 'eslint'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const CONFIG_URL = pathToFileURL(path.join(REPO_ROOT, 'eslint.config.mjs')).href
const { FOREIGN_TABLE_SQL_POLICY, JOURNAL_HISTORY_REPLAYS } = await import(CONFIG_URL) as {
  FOREIGN_TABLE_SQL_POLICY: Linter.Config[]
  JOURNAL_HISTORY_REPLAYS: Record<string, string>
}
const MODULE_FILES = JSON.parse(readFileSync(path.join(REPO_ROOT, 'contract/module-files.json'), 'utf8')) as Record<string, string[]>

const RULE = 'tables/no-foreign-table-sql'
const THE_RATCHET = 'scripts/quality/foreign-table-sql-excepted.json'
const THE_REPORT_REPLAY = 'scripts/core/session/report.ts'
const TEST_TREES = ['scripts/tests/**', 'tests/**']
const SOURCE = /^(?:scripts|src)\/.+\.[cm]?[jt]s$/
const TEST_ROOT = 'scripts/tests/'
const ERROR_LEVELS: readonly unknown[] = ['error', 2]
const WHOLE_TREE_MS = 600_000

const SOURCES = Object.values(MODULE_FILES).flat().filter(file => SOURCE.test(file) && !file.startsWith(TEST_ROOT)).sort()

async function ruleOnly(): Promise<ESLint> {
  const config = await new ESLint({ cwd: REPO_ROOT }).calculateConfigForFile(path.join(REPO_ROOT, THE_REPORT_REPLAY)) as { languageOptions: { parser: Linter.Parser } }
  return new ESLint({
    cwd: REPO_ROOT,
    overrideConfigFile: true,
    overrideConfig: [
      { files: ['**/*.{ts,mts,cts,js,mjs,cjs}'], languageOptions: { parser: config.languageOptions.parser, sourceType: 'module' }, linterOptions: { reportUnusedDisableDirectives: 'off' } },
      ...FOREIGN_TABLE_SQL_POLICY,
    ],
  })
}

function isError(setting: unknown): boolean {
  return ERROR_LEVELS.includes(Array.isArray(setting) ? setting[0] : setting)
}

describe('no-foreign-table-sql is closed: an unconditional error with only the named journal-history replays excepted', () => {
  it('the ratchet list is gone and the rule ignores only the test trees and the named replays', () => {
    expect(existsSync(path.join(REPO_ROOT, THE_RATCHET))).toBe(false)
    expect(Object.values(MODULE_FILES).flat()).not.toContain(THE_RATCHET)
    expect(Object.keys(JOURNAL_HISTORY_REPLAYS)).toEqual([THE_REPORT_REPLAY])
    expect(Object.values(JOURNAL_HISTORY_REPLAYS).filter(reason => reason.trim() === '')).toEqual([])
    expect(FOREIGN_TABLE_SQL_POLICY.flatMap(block => block.ignores ?? [])).toEqual([...TEST_TREES, ...Object.keys(JOURNAL_HISTORY_REPLAYS)])
    expect(FOREIGN_TABLE_SQL_POLICY.map(block => block.rules?.[RULE])).toEqual(['error'])
  })

  it('no source file is excepted from the rule but the named journal-history replays, and none names a table of another owner', async () => {
    const eslint = await ruleOnly()
    const excepted: string[] = []
    for (const file of SOURCES) {
      const config = await eslint.calculateConfigForFile(path.join(REPO_ROOT, file)) as Linter.Config | undefined
      if (!isError(config?.rules?.[RULE]))
        excepted.push(file)
    }
    expect(SOURCES.length).toBeGreaterThan(0)
    expect(excepted).toEqual(Object.keys(JOURNAL_HISTORY_REPLAYS))
    const results = await eslint.lintFiles(SOURCES.filter(file => !excepted.includes(file)))
    const foreign = results.flatMap(result => result.messages.filter(message => message.ruleId === RULE).map(message => `${path.relative(REPO_ROOT, result.filePath)}:${message.line} ${message.message}`))
    expect(foreign).toEqual([])
  }, WHOLE_TREE_MS)
})
