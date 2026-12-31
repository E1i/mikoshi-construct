/* eslint-disable test/prefer-lowercase-title -- card #3647 asks each title to be the id of its mutation */
import type { BusEventDraft } from '../../core/ports/bus-contract.js'
import type { CardEventWrites } from '../../intake/bus-intake.js'
import type { IntakeSlices } from '../../intake/intake-repository.js'
import type { BusEvent } from '../bus/bus-fake.js'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { expect, it, onTestFinished } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED, CARD_PLANNED, CARD_UNPLANNED, PLAN_OPENED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { archivePathOf, BUS_DB_VARIABLE } from '../../core/layout/bus-path.js'
import { MACHINE_DIR_VARIABLE } from '../../core/quality/machine-sessions.js'
import { busCardEvents, intakeAdmissions } from '../../intake/bus-intake.js'
import { repositoryAt } from '../../intake/card-closure.js'
import { intakeRepositoryOf } from '../../intake/intake-repository.js'
import { busOnFakeStore, FakeArchiveStore } from '../bus/bus-fake.js'
import { INTAKE_ON_THE_FAKE } from '../bus/intake-on-fake.js'

const { appendEvent, openBus } = busOnFakeStore(DatabaseSync, Rejection)
const { bus: PORT, repositoryOf } = INTAKE_ON_THE_FAKE
const TSX = import.meta.resolve('tsx')
const INTAKE_ROOT = path.resolve(import.meta.dirname, '../../cli/intake-root.ts')
const RUN_LIMIT_MS = 120_000
const NOW = '2026-12-31T00:00:00.000Z'
const LONG_AFTER = Date.parse(NOW) + 30 * 24 * 60 * 60_000
const CARD = 41
const INTAKE_ACTOR = 'worker:intake:s1'
const RELEASE = 'factory-0.54.0'
const LINE = `#${CARD} open-the-door [implement/ghosts/S/cheap/auto] · depends — · blocks —`
const TEXT = 'Open the door.\n'
const LIST_TOOLS = `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })}\n`

interface Ran {
  status: number | null
  stdout: string
  stderr: string
}

function scratch(): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'intake-3647-')))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  return root
}

function fakeBus(file: string = path.join(scratch(), 'bus.db')): DatabaseSync {
  const db = openBus(file)
  onTestFinished(() => {
    if (db.isOpen)
      db.close()
  })
  return db
}

function record(db: DatabaseSync, type: BusEvent['type'], payload: BusEvent['payload'], actor: string = INTAKE_ACTOR): void {
  appendEvent(db, { ts: NOW, type, actor, cardId: CARD, pr: null, head: null, dedupeKey: `${type}:${actor}`, payload, legacy: false })
}

function admit(db: DatabaseSync, actor: string = INTAKE_ACTOR): void {
  record(db, CARD_ADMITTED, { card: LINE, bodySha: `body of ${actor}`, text: TEXT, textSha: textSha(TEXT) }, actor)
}

function intake(args: readonly string[], input = ''): Ran {
  const root = scratch()
  const [home, machine, repo, bus] = ['home', 'machine', 'repo', 'bus.db'].map(name => path.join(root, name)) as [string, string, string, string]
  for (const dir of [home, machine, repo])
    mkdirSync(dir)
  const db = openBus(bus)
  admit(db)
  db.close()
  const env = { PATH: process.env.PATH, HOME: home, TMPDIR: process.env.TMPDIR, NO_COLOR: '1', [MACHINE_DIR_VARIABLE]: machine, [BUS_DB_VARIABLE]: bus }
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', TSX, INTAKE_ROOT, ...args], { cwd: repo, env, input, encoding: 'utf8' })
  return { status, stdout, stderr }
}

function expectTheServerListsItsTools(): void {
  const { status, stdout, stderr } = intake(['mcp'], LIST_TOOLS)
  expect(status, stderr).toBe(0)
  expect(stdout, stderr).not.toBe('')
  expect(JSON.parse(stdout)).toMatchObject({ id: 1, result: { tools: expect.arrayContaining([expect.objectContaining({ name: expect.any(String) })]) } })
}

function appendedFor(plan: Record<string, string>): BusEventDraft[] {
  const appended: BusEventDraft[] = []
  const writes: CardEventWrites = {
    append: event => appended.push(event) > 0,
    appendCard: () => true,
    hasAnAdmission: () => true,
    inTransaction: work => work(),
    planClosed: () => false,
    plannedRelease: () => null,
    planOpened: () => false,
  }
  busCardEvents(writes)({ type: CARD_ADMITTED, cardId: CARD, ts: NOW, dedupeKey: 'admitted', payload: { card: LINE, plan } })
  return appended
}

function expectTheUnknownPlanIsOpened(): void {
  const appended = appendedFor({ id: RELEASE, title: 'The door', goal: 'It opens', file: 'plans/door.md' })
  expect(appended.map(({ type }) => type)).toEqual([PLAN_OPENED, CARD_PLANNED])
  expect(appended[0]).toMatchObject({ cardId: null, payload: { id: RELEASE, title: 'The door', goal: 'It opens', plan_file: 'plans/door.md' } })
}

function slicesWithBothAt(id: number): IntakeSlices {
  const slices: IntakeSlices = {
    where: () => slices,
    slice: type => [{ id, ts: NOW, card: CARD, pr: null, fields: type === CARD_PLANNED ? { release: RELEASE } : {} }],
  }
  return slices
}

it('Mb37a26bd30549631b2bfe9f9232223f4724d247c6b3ab7a2feef2aa8f474edbe', { timeout: RUN_LIMIT_MS }, () => {
  const { status, stdout, stderr } = intake(['--help'])
  expect(status, stderr).toBe(0)
  expect(stdout).toContain('--autoConfirm')
})

it('M31e563ffea7f8a28d041e551a3a4f6d1f286f304f7905e827d3a0cabf26793bc', { timeout: RUN_LIMIT_MS }, expectTheServerListsItsTools)

it('M66ec07dd5193f9b8a58563af72969472a7d82c2086d2f9b1397f127cd74e01b5', { timeout: RUN_LIMIT_MS }, () => {
  expect(intake(['--export', `#${CARD}`, '--plain'])).toEqual({ status: 0, stdout: TEXT, stderr: '' })
})

it('M766b2aee07cd25b1e59f4a2ad0c7611d5bd342dffff7d8be288ca3d3141ce78e', { timeout: RUN_LIMIT_MS }, expectTheServerListsItsTools)

it('Ma87de25696951d00f6d3b23fbe5eff46f58ca1cf4e12bfb53eaad2548a374113', { timeout: RUN_LIMIT_MS }, expectTheServerListsItsTools)

it('M0f9ca9addebcc32353ea13025fb0cb883ead9edc7c2637239a5b901e6be4af16', { timeout: RUN_LIMIT_MS }, expectTheServerListsItsTools)

it('Md048837feb38db90c678e580dfe1756f8f27606fefb087a6b0602d3fbf3b4cac', () => {
  const slices = [{ bodySha: 'no card' }, { card: LINE }, { card: LINE, bodySha: 'whole' }].map((fields, at) => ({ id: at + 1, ts: NOW, card: CARD, pr: null, fields }))
  expect(intakeAdmissions({ admissionsBy: () => slices }).map(({ event, bodySha }) => [event, bodySha])).toEqual([[3, 'whole']])
})

it('Md0884426980efe65a32940bfd0494220fa8d9be7895f36f5978d27e7124c6d5e', expectTheUnknownPlanIsOpened)

it('Ma7cc3577d5cf21be5c330a86b7cbfd65b51ab1f264104df69128f9d5893350eb', expectTheUnknownPlanIsOpened)

it('Mfc4fdbf6a0ab89786e5309a1cbd4964aa7755ea40e8338f99bc54a6b367283cc', () => {
  const root = scratch()
  execFileSync('git', ['-C', root, 'init', '-q'])
  writeFileSync(path.join(root, 'a.ts'), 'export const a = 1\n')
  expect(repositoryAt(root).files()).toEqual(['a.ts'])
})

it('M6648a50eb0c34a24918311d9dff35361963c4ac8772859898d663660801dd6fa', () => {
  const db = fakeBus()
  admit(db)
  new FakeArchiveStore(DatabaseSync).archiveClosedCards(db, archivePathOf(db.location()!), () => [{ card: CARD, state: 'merged', prs: [], openPr: false, openWait: false }], LONG_AFTER)
  const archives: DatabaseSync[] = []
  const repository = intakeRepositoryOf(db, {
    ...PORT,
    openReadOnly: (file) => {
      const archive = PORT.openReadOnly(file)
      archives.push(archive)
      return archive
    },
  })
  expect(repository.archivedCards()).toEqual([CARD])
  const leftOpen = archives.map(archive => archive.isOpen)
  for (const archive of archives.filter(({ isOpen }) => isOpen))
    archive.close()
  expect(leftOpen).toEqual([false])
})

it('M3b5e1c0ada6b34f6dda9b5584b92df6e980501c45746cfb84d40e824519161a1', () => {
  const db = fakeBus()
  record(db, CARD_PLANNED, { release: RELEASE, card: CARD })
  expect(db.prepare('SELECT id FROM events').all()).toEqual([{ id: 1 }])
  expect(repositoryOf(db).plannedRelease(CARD)).toBe(RELEASE)
})

it('M440c76df77f1f94e50594e1da16809ce697c3d4e0aa8e6f3cb2924fa8672efd8', () => {
  const db = fakeBus()
  record(db, CARD_PLANNED, { release: RELEASE, card: CARD })
  record(db, CARD_UNPLANNED, { card: CARD })
  expect(repositoryOf(db).plannedRelease(CARD)).toBeNull()
})

it('M624dd8ae4621f84f9605e0928b88b18eca2c7aad9e3edbdc5b91306c5f9652e2', () => {
  const repository = intakeRepositoryOf(fakeBus(), { ...PORT, slicesOf: () => slicesWithBothAt(5) })
  expect(repository.plannedRelease(CARD)).toBeNull()
})

it('Mb06b2fd08ad45fa59a7ff76d21233d0f428d1261090956fdd719aaa4149b7b59', () => {
  const db = fakeBus()
  admit(db)
  admit(db, 'policy')
  expect(repositoryOf(db).admissionsBy('worker:intake:').map(({ fields }) => fields.bodySha)).toEqual([`body of ${INTAKE_ACTOR}`])
})
