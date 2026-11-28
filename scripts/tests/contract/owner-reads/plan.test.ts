import type { Linter } from 'eslint'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../..')
const CONFIG_URL = pathToFileURL(path.join(REPO_ROOT, 'eslint.config.mjs')).href
const { FOREIGN_TABLE_SQL_POLICY, JOURNAL_HISTORY_REPLAYS } = await import(CONFIG_URL) as { FOREIGN_TABLE_SQL_POLICY: Linter.Config[], JOURNAL_HISTORY_REPLAYS: Record<string, string> }
const MODULE_FILES = JSON.parse(readFileSync(path.join(REPO_ROOT, 'contract/module-files.json'), 'utf8')) as Record<string, string[]>
const EXCEPTED = Object.keys(JOURNAL_HISTORY_REPLAYS)

const RULE = 'tables/no-foreign-table-sql'
const NAMED_TABLE = /^SQL names (\w+),/
const LINT_MS = 120_000

const CARD_CHAIN = 'scripts/cli/card-chain.ts'
const RELATIVE_IMPORT = /from '(\.[^']+)'/g
const PLAN_DOMAIN_FILES = [CARD_CHAIN, 'scripts/window/plan-folds.ts']

describe('the plan domain reads the tables of other owners only through their contracts', () => {
  async function ruleWithoutExceptions(): Promise<ESLint> {
    const eslint = new ESLint({ cwd: REPO_ROOT })
    const config = await eslint.calculateConfigForFile(path.join(REPO_ROOT, PLAN_DOMAIN_FILES[0]!)) as { languageOptions: { parser: Linter.Parser } }
    return new ESLint({
      cwd: REPO_ROOT,
      overrideConfigFile: true,
      overrideConfig: [
        { files: ['**/*.{ts,mts,cts,js,mjs,cjs}'], languageOptions: { parser: config.languageOptions.parser, sourceType: 'module' }, linterOptions: { reportUnusedDisableDirectives: 'off' } },
        ...FOREIGN_TABLE_SQL_POLICY.map(block => ({ ...block, ignores: (block.ignores ?? []).filter(ignored => !EXCEPTED.includes(ignored)) })),
      ],
    })
  }

  async function foreignTablesOf(files: readonly string[]): Promise<Record<string, string[]>> {
    const results = await (await ruleWithoutExceptions()).lintFiles([...files])
    return Object.fromEntries(results.map(result => [
      path.relative(REPO_ROOT, result.filePath),
      [...new Set(result.messages.filter(message => message.ruleId === RULE).map(message => NAMED_TABLE.exec(message.message)?.[1] ?? message.message))].sort(),
    ]))
  }

  describe('the plan domain names no table of another owner', () => {
    it('card-chain and plan-folds are files of plan and have left the excepted list', () => {
      expect(MODULE_FILES.plan).toEqual(expect.arrayContaining(PLAN_DOMAIN_FILES))
      expect(EXCEPTED.filter(file => PLAN_DOMAIN_FILES.includes(file))).toEqual([])
    })

    it('the rule without exceptions finds no foreign table in card-chain or plan-folds', async () => {
      expect(await foreignTablesOf(PLAN_DOMAIN_FILES)).toEqual(Object.fromEntries(PLAN_DOMAIN_FILES.map(file => [file, []])))
    }, LINT_MS)

    it('card-chain takes the pull requests of the card from its caller and imports no file of pr-record', () => {
      const source = readFileSync(path.join(REPO_ROOT, CARD_CHAIN), 'utf8')
      const imported = [...source.matchAll(RELATIVE_IMPORT)].map(([, specifier]) => path.posix.join(path.posix.dirname(CARD_CHAIN), specifier!).replace(/\.js$/, '.ts'))
      expect(imported.length).toBeGreaterThan(0)
      expect(imported.filter(file => MODULE_FILES['pr-record']!.includes(file))).toEqual([])
    })
  })
})
