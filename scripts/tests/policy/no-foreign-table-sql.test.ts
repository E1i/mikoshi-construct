import type { Linter } from 'eslint'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { ESLint } from 'eslint'
import { describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const CONFIG_URL = pathToFileURL(path.join(REPO_ROOT, 'eslint.config.mjs')).href
const { FOREIGN_TABLE_SQL_POLICY, JOURNAL_HISTORY_REPLAYS, TABLE_NAME_CONSTANTS, TABLE_NAME_PARAMETERS } = await import(CONFIG_URL) as {
  FOREIGN_TABLE_SQL_POLICY: Linter.Config[]
  JOURNAL_HISTORY_REPLAYS: Record<string, string>
  TABLE_NAME_CONSTANTS: Record<string, string>
  TABLE_NAME_PARAMETERS: Record<string, string>
}

const RULE = 'tables/no-foreign-table-sql'
const FOREIGN_CARDS = /^SQL names cards, /
const UNRESOLVED = /^SQL names its table by /
const NAME_SPAN = `\${name}`
const SCHEMA_SPAN = `\${schema}`
const EXCEPTED = Object.keys(JOURNAL_HISTORY_REPLAYS)
const TABLE_OWNERS = JSON.parse(readFileSync(path.join(REPO_ROOT, 'scripts/quality/table-owners.json'), 'utf8')) as Record<string, string>
const DECLARED_MODULES = readdirSync(path.join(REPO_ROOT, 'declarations/modules')).map(file => path.basename(file, '.json'))
const MODULE_FILES = JSON.parse(readFileSync(path.join(REPO_ROOT, 'contract/module-files.json'), 'utf8')) as Record<string, string[]>

const A_FILE_WITH_NO_MODULE = 'scripts/core/foreign-sql-probe.ts'
const A_FILE_OF_PR_RECORD = 'scripts/nodes/review/pr-rerun.ts'
const A_TEST_FILE = 'scripts/tests/core/foreign-sql-probe.test.ts'
const AN_EXCEPTED_FILE = 'scripts/core/session/report.ts'
const THE_REPORT_REPLAY = 'scripts/core/session/report.ts'
const WHOLE_LIST_MS = 300_000

const eslint = new ESLint({ cwd: REPO_ROOT })

async function foreignTableMessages(source: string, file: string): Promise<string[]> {
  const [result] = await eslint.lintText(source, { filePath: path.join(REPO_ROOT, file) })
  return result!.messages.filter(message => message.ruleId === RULE || message.fatal === true).map(message => message.message)
}

function exported(sql: string): string {
  return `export const READING = ${sql}\n`
}

async function ruleWithoutExceptions(): Promise<ESLint> {
  const config = await eslint.calculateConfigForFile(path.join(REPO_ROOT, AN_EXCEPTED_FILE)) as { languageOptions: { parser: Linter.Parser } }
  return new ESLint({
    cwd: REPO_ROOT,
    overrideConfigFile: true,
    overrideConfig: [
      { files: ['**/*.{ts,mts,cts,js,mjs,cjs}'], languageOptions: { parser: config.languageOptions.parser, sourceType: 'module' }, linterOptions: { reportUnusedDisableDirectives: 'off' } },
      ...FOREIGN_TABLE_SQL_POLICY.map(block => ({ ...block, ignores: (block.ignores ?? []).filter(ignored => !EXCEPTED.includes(ignored)) })),
    ],
  })
}

describe('a SQL literal reaches a bus table only from the module that owns it', () => {
  it('a SQL literal naming a table of another owner is refused outside the excepted files', async () => {
    expect(MODULE_FILES.pr).toContain(A_FILE_OF_PR_RECORD)
    expect(EXCEPTED).not.toContain(A_FILE_OF_PR_RECORD)
    expect(await foreignTableMessages(exported('\'SELECT card FROM cards WHERE card = ?\''), A_FILE_OF_PR_RECORD)).toHaveLength(1)
    expect(await foreignTableMessages(exported('`SELECT pr FROM prs JOIN events ON events.id = prs.event`'), A_FILE_OF_PR_RECORD)).toHaveLength(1)
    expect(await foreignTableMessages(exported('\'DELETE FROM owner_waits WHERE card = ?\''), A_FILE_OF_PR_RECORD)).toHaveLength(1)
    expect(await foreignTableMessages(exported('\'INSERT INTO main.check_tests (test) VALUES (?)\''), A_FILE_OF_PR_RECORD)).toHaveLength(1)
    expect(await foreignTableMessages(exported('\'UPDATE cards SET size = ? WHERE card = ?\''), A_FILE_OF_PR_RECORD)).toHaveLength(1)
    expect(await foreignTableMessages(exported('\'SELECT card FROM cards\''), A_FILE_WITH_NO_MODULE)).toHaveLength(1)
  })

  it('a constant in a template span counts as the table it names, whatever the constant is called', async () => {
    for (const [constant, table] of Object.entries(TABLE_NAME_CONSTANTS)) {
      const source = `const ${constant} = '${table}'\nexport const READING = \`SELECT * FROM \${${constant}} WHERE id = ?\`\n`
      expect(await foreignTableMessages(source, A_FILE_WITH_NO_MODULE), constant).toHaveLength(1)
    }
    expect(await foreignTableMessages(`const where = 'cards'\nexport const READING = \`SELECT * FROM \${where}\`\n`, A_FILE_WITH_NO_MODULE)).toEqual([expect.stringMatching(FOREIGN_CARDS)])
    expect(await foreignTableMessages(`const where = 'cards' as const\nexport const READING = \`SELECT * FROM \${where}\`\n`, A_FILE_WITH_NO_MODULE)).toEqual([expect.stringMatching(FOREIGN_CARDS)])
  })

  it('a table name behind an import alias is judged by the name the import gives', async () => {
    const aliased = (imported: string, local: string): string => `import { ${imported} as ${local} } from './names.js'\n\nexport const READING = \`SELECT * FROM \${${local}} WHERE id = ?\`\n`
    expect(await foreignTableMessages(aliased('CARDS', 'rows'), A_FILE_OF_PR_RECORD)).toEqual([expect.stringMatching(FOREIGN_CARDS)])
    expect(await foreignTableMessages(aliased('DECISIONS', 'CARDS'), A_FILE_OF_PR_RECORD)).toEqual([expect.stringMatching(/^SQL names decisions, /)])
    expect(await foreignTableMessages(aliased('SOMETHING_ELSE', 'CARDS'), A_FILE_OF_PR_RECORD)).toEqual([expect.stringMatching(UNRESOLVED)])
  })

  it('a table name the rule cannot resolve is refused, and prose with a span after from is not', async () => {
    const reading = (text: string): string => `export const reading = (name: string, schema: string): string => \`${text}\`.concat(name, schema)\n`
    for (const sql of [
      `SELECT * FROM ${NAME_SPAN}`,
      `SELECT * FROM prs JOIN ${NAME_SPAN} ON true`,
      `INSERT INTO ${NAME_SPAN} (id) VALUES (?)`,
      `UPDATE ${NAME_SPAN} SET id = ?`,
      `DELETE FROM ${NAME_SPAN}`,
      `SELECT * FROM main.${NAME_SPAN}`,
      `SELECT * FROM ${SCHEMA_SPAN}.${NAME_SPAN}`,
      `SELECT * FROM "${NAME_SPAN}"`,
      `SELECT * FROM main."${NAME_SPAN}"`,
      `SELECT * FROM\n  ${NAME_SPAN}`,
    ])
      expect(await foreignTableMessages(reading(sql), A_FILE_OF_PR_RECORD), sql).toEqual([expect.stringMatching(UNRESOLVED)])
    for (const text of [
      `read from ${NAME_SPAN}`,
      `SELECT * FROM prs${NAME_SPAN}`,
      `SELECT * FROM prs ${NAME_SPAN}`,
      `SELECT * FROM prs WHERE id = ${NAME_SPAN}`,
      `SELECT * FROM ${SCHEMA_SPAN}.sqlite_master`,
    ])
      expect(await foreignTableMessages(reading(text), A_FILE_OF_PR_RECORD), text).toEqual([])
    expect(await foreignTableMessages(`const CARDS = ['cards'].join('')\nexport const READING = \`SELECT * FROM \${CARDS}\`\n`, A_FILE_OF_PR_RECORD)).toEqual([expect.stringMatching(UNRESOLVED)])
    expect(await foreignTableMessages(`let name = 'prs'\nname += 's'\nexport const READING = \`SELECT * FROM \${name}\`\n`, A_FILE_OF_PR_RECORD)).toEqual([expect.stringMatching(UNRESOLVED)])
  })

  it('only the reducer and the archive take a table name as a parameter, each still does, and a resolved foreign table is refused there too', async () => {
    expect(Object.keys(TABLE_NAME_PARAMETERS)).toEqual(['scripts/core/archive.ts', 'scripts/core/reducer.ts'])
    expect(FOREIGN_TABLE_SQL_POLICY.flatMap(block => block.ignores ?? []).filter(ignored => ignored in TABLE_NAME_PARAMETERS)).toEqual([])
    for (const [file, reason] of Object.entries(TABLE_NAME_PARAMETERS)) {
      expect(reason.trim(), file).not.toBe('')
      const source = readFileSync(path.join(REPO_ROOT, file), 'utf8')
      expect(await foreignTableMessages(source, file), file).toEqual([])
      expect(await foreignTableMessages(source, A_FILE_WITH_NO_MODULE), file).toContainEqual(expect.stringMatching(UNRESOLVED))
      expect(await foreignTableMessages(`import { CHECK_TESTS } from './names.js'\n\nconst tests = 'check_tests'\nexport const READING = \`SELECT * FROM \${tests} JOIN \${CHECK_TESTS}\`\n`, file), file).toEqual([expect.stringMatching(/^SQL names check_tests, /)])
    }
  })

  it('the owner\'s own tables, schema DDL, tests and the excepted files pass', async () => {
    expect(await foreignTableMessages(exported('\'SELECT pr FROM prs JOIN mains ON mains.sha = prs.base\''), A_FILE_OF_PR_RECORD)).toEqual([])
    expect(await foreignTableMessages(exported('\'CREATE TABLE IF NOT EXISTS cards (card TEXT PRIMARY KEY)\''), A_FILE_OF_PR_RECORD)).toEqual([])
    expect(await foreignTableMessages(exported('\'ALTER TABLE cards ADD COLUMN size TEXT\''), A_FILE_OF_PR_RECORD)).toEqual([])
    expect(await foreignTableMessages(exported('\'SELECT card FROM cards\''), A_TEST_FILE)).toEqual([])
    expect(await foreignTableMessages(exported('\'SELECT card FROM cards\''), AN_EXCEPTED_FILE)).toEqual([])
  })

  it('every excepted file still names a table of another owner', async () => {
    expect(EXCEPTED).toEqual([...new Set(EXCEPTED)].sort())
    expect(EXCEPTED.filter(file => !existsSync(path.join(REPO_ROOT, file)))).toEqual([])
    const results = await (await ruleWithoutExceptions()).lintFiles(EXCEPTED)
    const clean = results
      .filter(result => !result.messages.some(message => message.ruleId === RULE))
      .map(result => path.relative(REPO_ROOT, result.filePath))
    expect(results).toHaveLength(EXCEPTED.length)
    expect(clean).toEqual([])
  }, WHOLE_LIST_MS)

  it('the report replay stays excepted by name, with its reason: it inserts into events of openBus(\':memory:\'), a throwaway replay copy and never the bus file (write-scan separate store report-replay)', () => {
    expect(JOURNAL_HISTORY_REPLAYS[THE_REPORT_REPLAY]).toContain('report-replay')
  })

  it('every table has an owner among the declared modules, and every table-name constant names a table of the map', () => {
    expect(Object.values(TABLE_OWNERS).filter(owner => !DECLARED_MODULES.includes(owner))).toEqual([])
    expect(Object.values(TABLE_NAME_CONSTANTS).filter(table => !(table in TABLE_OWNERS))).toEqual([])
  })
})
