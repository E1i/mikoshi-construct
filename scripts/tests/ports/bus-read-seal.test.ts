import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import ts from 'typescript'
import { afterAll, describe, expect, it } from 'vitest'
import { CONCEPTS, isOwnedBy, readsOnlyTablesItsModuleOwns } from '../../contract/factory/concepts.js'
import { findSites, overlapsSection } from '../../contract/factory/overlaps.js'
import { overlapNumbers, ratchetBreaks, readRatchet } from '../../contract/ratchet.js'
import { BUS_TABLES } from '../../core/bus-read/index.js'

const REPO_ROOT = path.join(import.meta.dirname, '..', '..', '..')
const FOLDER = 'scripts/core/bus-read/'
const PORT = `${FOLDER}index.ts`
const READ_FILE_IN_THE_FOLDER = `${FOLDER}planted.ts`
const PORT_BEFORE_THE_FOLDER = 'scripts/ports/bus-read.ts'
const LINES_A_FILE_HOLDS = 800
const MODULE_FILES = 'contract/module-files.json'
const NODE = 'scripts/nodes/planted.ts'
const BOARD = 'src/commands/board/planted.ts'
const KEY = 'overlaps:bus-read'
const SCAN_TIMEOUT = 180_000
const BUS_READ = [CONCEPTS.find(concept => concept.id === 'bus-read')!]
const EDGE_MODULES = [
  'scripts/policy/',
  'scripts/nodes/',
  'scripts/window/',
  'scripts/supervisor/',
  'scripts/intake/',
  'scripts/ports/worktree-home.ts',
]

type SitesPerFile = Record<string, number>

const PLANTED: readonly (readonly [string, string])[] = [
  ['a select over events', 'export const sql = \'SELECT id FROM events WHERE type = ?\''],
  ['a join over a projection', 'export const sql = `SELECT c.card_id FROM x JOIN cards c ON c.card_id = x.id`'],
  ['a count over tasks', 'export const sql = "SELECT count(*) AS n FROM tasks"'],
  ['a quoted table', 'export const sql = \'SELECT * FROM "owner_waits"\''],
]

const NOT_A_READ: readonly (readonly [string, string])[] = [
  ['a write that selects', 'export const sql = \'INSERT INTO cards (card_id) SELECT card_id FROM events\''],
  ['a table outside the bus', 'export const sql = \'SELECT name FROM sqlite_master\''],
  ['prose in lower case', 'export const line = \'read from events\''],
]

const roots: string[] = []

afterAll(() => {
  roots.forEach(root => rmSync(root, { recursive: true, force: true }))
})

function treeWith(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-read-seal-'))
  roots.push(root)
  mkdirSync(path.join(root, 'src'))
  mkdirSync(path.join(root, 'scripts'))
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

function interpolated(expression: string): string {
  return `\${${expression}}`
}

function sitesPerFile(root: string): SitesPerFile {
  return overlapsSection(findSites(root, BUS_READ), BUS_READ)['bus-read']!
}

describe('the seal of the bus read', () => {
  it('sql on a bus table outside the port is red', () => {
    for (const [label, line] of PLANTED) {
      const root = treeWith({ [NODE]: line, [BOARD]: line, [PORT]: line, 'scripts/tests/planted.test.ts': line })
      expect(sitesPerFile(root), label).toEqual({ [NODE]: 1, [BOARD]: 1 })
    }
    for (const [label, line] of NOT_A_READ)
      expect(sitesPerFile(treeWith({ [NODE]: line })), label).toEqual({})
  })

  it('the port is the owner the concept names, and its tables are the tables of the bus section', () => {
    const { bus } = JSON.parse(readFileSync(path.join(REPO_ROOT, 'contract', 'factory.json'), 'utf8')) as { bus: { tables: Record<string, string[]> } }

    expect(isOwnedBy(BUS_READ[0]!, PORT)).toBe(true)
    expect([...BUS_TABLES]).toEqual(Object.keys(bus.tables).sort())
  })

  it('the bus-read folder is sealed', () => {
    expect(BUS_READ[0]!.owner).toBe(FOLDER)
    expect(existsSync(path.join(REPO_ROOT, PORT_BEFORE_THE_FOLDER))).toBe(false)
    const { bus } = JSON.parse(readFileSync(path.join(REPO_ROOT, MODULE_FILES), 'utf8')) as { bus: string[] }
    const folderFiles = bus.filter(file => file.startsWith(FOLDER))
    expect(folderFiles).toContain(PORT)
    const filesOverTheLimit = folderFiles.filter(file => readFileSync(path.join(REPO_ROOT, file), 'utf8').split('\n').length > LINES_A_FILE_HOLDS)
    expect(filesOverTheLimit).toEqual([])
    for (const [label, line] of PLANTED) {
      const root = treeWith({ [READ_FILE_IN_THE_FOLDER]: line, [PORT_BEFORE_THE_FOLDER]: line })
      expect(sitesPerFile(root), label).toEqual({ [PORT_BEFORE_THE_FOLDER]: 1 })
    }
  })

  it('an owner reading only its own tables is not a site, a read of a foreign table is', () => {
    const PLAN_OWNER = 'scripts/window/plan-folds.ts'
    const own: readonly (readonly [string, string])[] = [
      ['its own table', 'export const sql = \'SELECT id FROM plans\''],
      ['a join of its own tables', 'export const sql = \'SELECT * FROM plans JOIN plan_items ON plan_items.plan = plans.id\''],
      ['its own table beside a table-valued function nested three deep', 'export const sql = \'SELECT j.value FROM plans, json_each(coalesce(plans.items, ?, f(g(?)))) AS j\''],
      ['its own tables joined, then comma-joined to another of its own', 'export const sql = \'SELECT * FROM plans JOIN plan_items ON plan_items.plan = plans.id, card_releases WHERE 1\''],
      ['its own table beside a table-valued function', 'export const sql = \'SELECT named.value FROM plans, json_each(coalesce(plans.items, ?)) AS named\''],
      ['its own table by a named constant', `const TABLE = 'card_releases'\nexport const sql = \`SELECT * FROM plans JOIN ${interpolated('TABLE')} ON 1\``],
    ]
    const foreign: readonly (readonly [string, string])[] = [
      ['a foreign table', 'export const sql = \'SELECT id FROM events\''],
      ['its own table joined to a foreign one', 'export const sql = \'SELECT * FROM plans JOIN cards ON cards.card_id = plans.card\''],
      ['its own table joined to one it cannot name', `export const sql = \`SELECT * FROM plans JOIN ${interpolated('tableOf()')} ON 1\``],
      ['its own table comma-joined to a foreign one', 'export const sql = \'SELECT * FROM plans, cards WHERE cards.card_id = plans.card\''],
      ['its own table comma-joined to a foreign one by an alias', 'export const sql = \'SELECT * FROM plans AS p, cards AS c WHERE c.card_id = p.card\''],
      ['its own tables joined, then comma-joined to a foreign one', 'export const sql = \'SELECT * FROM plans JOIN plan_items ON plan_items.plan = plans.id, cards WHERE cards.card_id = plans.card\''],
      ['its own tables joined by USING, then comma-joined to a foreign one', 'export const sql = \'SELECT * FROM plans JOIN plan_items USING (id), cards\''],
      ['its own tables comma-joined, then joined to a foreign one', 'export const sql = \'SELECT * FROM plans, plan_items JOIN cards ON 1\''],
      ['its own table comma-joined to a subquery', 'export const sql = \'SELECT * FROM plans, (SELECT card_id FROM card_releases) AS r\''],
    ]
    for (const [label, line] of own)
      expect(sitesPerFile(treeWith({ [PLAN_OWNER]: line })), label).toEqual({})
    for (const [label, line] of foreign)
      expect(sitesPerFile(treeWith({ [PLAN_OWNER]: line })), label).toEqual({ [PLAN_OWNER]: 1 })
  })

  it('an owner reading its own table through an aliased imported constant is exempt', () => {
    const PLAN_OWNER = 'scripts/window/plan-folds.ts'
    const text = `import { RELEASES as TABLE } from './plan-table.js'\nexport const sql = \`SELECT * FROM plans JOIN ${interpolated('TABLE')} ON 1\``
    const root = treeWith({ 'scripts/window/plan-table.ts': 'export const RELEASES = \'card_releases\'', [PLAN_OWNER]: text })
    const source = ts.createSourceFile(path.join(root, PLAN_OWNER), text, ts.ScriptTarget.Latest, true)
    const sql = source.statements.filter(ts.isVariableStatement).flatMap(statement => [...statement.declarationList.declarations])[0]!.initializer!

    expect(readsOnlyTablesItsModuleOwns(sql, PLAN_OWNER)).toBe(true)
  })

  it('the edge modules read only through bus-read', { timeout: SCAN_TIMEOUT }, () => {
    const sites = sitesPerFile(REPO_ROOT)
    const edgeSites = Object.keys(sites).filter(file => EDGE_MODULES.some(edge => file.startsWith(edge)))

    expect(edgeSites).toEqual([])
  })

  it('events-query reads only through bus-read', { timeout: SCAN_TIMEOUT }, () => {
    const EVENTS_QUERY = 'scripts/core/events-query.ts'
    const readsOfTheBusOwnTables = 'export const sql = \'SELECT e.id FROM events e JOIN tasks t ON t.id = e.id\''
    const readOfAForeignTable = 'export const sql = \'SELECT id FROM plans\''

    expect(readFileSync(path.join(REPO_ROOT, EVENTS_QUERY), 'utf8')).toMatch(/\bFROM events\b/)
    expect(sitesPerFile(REPO_ROOT)[EVENTS_QUERY]).toBeUndefined()
    expect(sitesPerFile(treeWith({ [EVENTS_QUERY]: readsOfTheBusOwnTables }))).toEqual({})
    expect(sitesPerFile(treeWith({ [EVENTS_QUERY]: readOfAForeignTable }))).toEqual({ [EVENTS_QUERY]: 1 })
  })

  it('the lease reads only through bus-read', { timeout: SCAN_TIMEOUT }, () => {
    const LEASE = 'scripts/core/lease.ts'
    const readsOfTheBusOwnTables = 'export const sql = \'SELECT tasks.task_key FROM tasks JOIN events AS leased ON leased.card_id = tasks.card_id\''
    const readOfAForeignTable = 'export const sql = \'SELECT tasks.task_key FROM tasks JOIN plans ON plans.card = tasks.card_id\''
    const leaseText = readFileSync(path.join(REPO_ROOT, LEASE), 'utf8')

    expect(leaseText).toMatch(/\bFROM tasks\b/)
    expect(leaseText).toMatch(/\bFROM events\b/)
    expect(sitesPerFile(REPO_ROOT)[LEASE]).toBeUndefined()
    expect(sitesPerFile(treeWith({ [LEASE]: readsOfTheBusOwnTables }))).toEqual({})
    expect(sitesPerFile(treeWith({ [LEASE]: readOfAForeignTable }))).toEqual({ [LEASE]: 1 })
  })

  it('the queue reads only through bus-read', { timeout: SCAN_TIMEOUT }, () => {
    const QUEUE = 'scripts/core/queue.ts'
    const ANSWER_CANDIDATES = 'scripts/nodes/answer/answer-candidates.ts'
    const PR_READINGS = 'scripts/core/pr-readings.ts'
    const SITES_LEFT_TO_THE_ANSWER_READ = 1
    const readsOfTheBusOwnTables = 'export const sql = \'SELECT tasks.task_key FROM tasks JOIN events ON events.card_id = tasks.card_id\''
    const readOfAForeignTable = 'export const sql = \'SELECT tasks.task_key FROM tasks JOIN plans ON plans.card = tasks.card_id\''
    const fragmentOfAJoin = `export const joinOf = (prOf: string) => \`LEFT JOIN prs ON prs.pr = ${interpolated('prOf')}\``
    const joinOntoASourceFromTheCaller = `export const sqlOf = (stops: string) => \`SELECT stop.card_id FROM ${interpolated('stops')} LEFT JOIN prs ON prs.pr = stop.pr\``
    const { [PR_READINGS]: answerRead = 0, ...elsewhere } = sitesPerFile(REPO_ROOT)

    expect(elsewhere).toEqual({})
    expect(answerRead).toBeLessThanOrEqual(SITES_LEFT_TO_THE_ANSWER_READ)
    expect(readRatchet(REPO_ROOT)[KEY]).toBe(answerRead)
    expect(sitesPerFile(treeWith({ [QUEUE]: readsOfTheBusOwnTables }))).toEqual({})
    expect(sitesPerFile(treeWith({ [QUEUE]: readOfAForeignTable }))).toEqual({ [QUEUE]: 1 })
    expect(sitesPerFile(treeWith({ [QUEUE]: fragmentOfAJoin, [ANSWER_CANDIDATES]: fragmentOfAJoin, [PORT]: fragmentOfAJoin }))).toEqual({ [QUEUE]: 1, [ANSWER_CANDIDATES]: 1 })
    expect(sitesPerFile(treeWith({ [PR_READINGS]: joinOntoASourceFromTheCaller }))).toEqual({ [PR_READINGS]: 1 })
  })

  it('the bus-read concept in the ratchet only falls', { timeout: SCAN_TIMEOUT }, () => {
    const recorded = readRatchet(REPO_ROOT)
    const now = overlapNumbers({ 'bus-read': sitesPerFile(REPO_ROOT) })
    const held = recorded[KEY]

    expect(held).toBeGreaterThan(0)
    expect(now[KEY]).toBe(held)
    expect(ratchetBreaks({ [KEY]: held! }, { [KEY]: held! + 1 })).toEqual([expect.stringContaining(`${KEY} grew from ${held} to ${held! + 1}`)])
    expect(ratchetBreaks({ [KEY]: held! }, { [KEY]: held! - 1 })).toEqual([expect.stringContaining(`${KEY} went down from ${held}`)])
  })
})
