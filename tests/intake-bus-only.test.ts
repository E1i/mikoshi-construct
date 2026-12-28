import type { CommandDef } from 'citty'
import type { LimitEvent } from '../scripts/window/requests/limit.js'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { runMain } from 'citty'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CARD_ADMITTED, CARD_MOVED, MACHINE_LIMIT_CHANGED } from '../scripts/core/events/events.js'
import { Rejection } from '../scripts/core/events/stored-event.js'
import { MACHINE_DIR_VARIABLE, MACHINE_LIMIT_FILE, machineDir } from '../scripts/core/quality/machine-sessions.js'
import * as intake from '../scripts/intake/bus-intake.js'
import { launchWaitsOf } from '../scripts/nodes/launch/lane-assign.js'
import { BOARD_PAGE_BUS } from '../scripts/tests/bus/board-on-fake.js'
import { busOnFakeStore, intakeOnFakeStore, intakePortsOnFakeStore } from '../scripts/tests/bus/bus-fake.js'
import { BusDecisions } from '../scripts/tests/bus/decisions-on.js'
import { BUS_CONTRACT, projectionsOnTheFake as busProjections, cardBusOnTheFake, LAUNCH_BUS } from '../scripts/tests/bus/merge-bench.js'
import { claudeClient } from '../scripts/tests/client/claude-client.js'
import { limitEventKey, limitPortOf } from '../scripts/window/requests/limit.js'
import { tabWindowOf } from '../scripts/window/tab.js'
import { windowSessionOf } from '../scripts/window/window-heartbeat.js'
import { createMain } from '../src/command-tree.js'
import { runAdmit } from '../src/commands/intake/admit.js'
import { printExport, runExport } from '../src/commands/intake/export.js'
import { INTAKE_EXIT, runIntake } from '../src/commands/intake/index.js'
import { runMove } from '../src/commands/intake/move.js'
import { parkingTree } from '../src/commands/intake/parking-tree.js'
import { createUi } from '../src/ui/console.js'
import { resolveTheme } from '../src/ui/theme.js'

const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const INTAKE = intakeOnFakeStore(Rejection, { intake, contract: BUS_CONTRACT, cardsOf: cardBusOnTheFake })
const busIntakePorts = intakePortsOnFakeStore(INTAKE, { decisionsOf: db => new BusDecisions(db), waitsOf: db => launchWaitsOf(LAUNCH_BUS.launches(db), Date.now) })
const INTAKE_ROOT = path.resolve(import.meta.dirname, '../scripts/cli/intake-root.ts')
const LIMIT_ACTOR = 'worker:intake:limit'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

interface World { root: string, parking: string, repo: string, db: DatabaseSync }

function world(): World {
  const root = mkdtempSync(path.join(tmpdir(), 'intake-bus-only-'))
  roots.push(root)
  const repo = path.join(root, 'repo')
  mkdirSync(path.join(repo, 'src', 'board'), { recursive: true })
  writeFileSync(path.join(repo, 'src', 'board', 'run.ts'), '')
  mkdirSync(path.join(root, 'handoff'), { recursive: true })
  const db = openBus(path.join(root, 'handoff', 'bus.db'))
  return { root, parking: path.join(root, 'parking'), repo, db }
}

function draftOf(w: World, cards: Record<string, unknown>[]): string {
  const draft = path.join(w.root, 'draft.json')
  writeFileSync(draft, JSON.stringify({ choices: [], choicesChecked: 'the drafted paths were read', cards }))
  return draft
}

function sliced(name: string, depends: string[] = []): Record<string, unknown> {
  return { name, kind: 'implement', milestone: 'runner', size: 'S', contour: 'cheap', decision: 'auto', who: 'shift', touches: ['src/board/run.ts'], depends, task: `Do the ${name} thing.`, witnesses: ['`pnpm run quality` is green'] }
}

function intakeThroughBus(w: World, cards: Record<string, unknown>[]): number[] {
  const ports = busIntakePorts(w.db)
  const result = runIntake({ draft: draftOf(w, cards), taken: '-', readStdin: () => '1', parking: w.parking, parkingRoot: w.parking, dir: w.repo, dryRun: false, autoConfirm: true, events: ports.cardEvents, cardStates: () => new Map() })
  expect(result.status).toBe('written')
  return result.status === 'written' ? result.cards.map(card => card.id) : []
}

function parkedMarkdown(parking: string): string[] {
  return parkingTree(parking).flatMap(dir => readdirSync(dir).filter(name => name.endsWith('.md')).map(name => path.join(dir, name)))
}

function admittedTexts(w: World, cardId: number): string[] {
  return (w.db.prepare(`SELECT json_extract(payload, '$.text') AS text FROM events WHERE type = ? AND card_id = ? ORDER BY id`).all(CARD_ADMITTED, cardId) as { text: string }[]).map(row => row.text)
}

function rootSource(): string {
  return readFileSync(INTAKE_ROOT, 'utf8')
}

async function runLimitOn(db: DatabaseSync, rawArgs: string[], env: NodeJS.ProcessEnv): Promise<void> {
  const record = (event: LimitEvent): void => {
    appendEvent(db, { ts: event.ts, type: event.type, actor: LIMIT_ACTOR, cardId: null, pr: null, head: null, dedupeKey: limitEventKey(event), payload: event.payload, legacy: false })
  }
  const inSession = windowSessionOf(claudeClient, env) !== null || tabWindowOf(claudeClient, env) !== null
  const machineLimit = limitPortOf({ dir: machineDir(env), inSession, now: () => new Date(), record })
  await runMain(createMain(() => BOARD_PAGE_BUS.board, { machineLimit }), { rawArgs })
}

async function exportThroughEntry(w: World, card: string): Promise<{ exit: typeof process.exitCode, output: string }> {
  const written: string[] = []
  const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
    written.push(String(chunk))
    return true
  })
  const previousExit = process.exitCode
  try {
    expect(rootSource()).toContain(`const exportAt = argv.indexOf(EXPORT_FLAG)`)
    expect(rootSource()).toContain(`process.exitCode = printExport(ui, runExport({ card: argv[exportAt + 1] ?? '', admissions: busCardAdmissions(intake) }), text => process.stdout.write(text))`)
    process.exitCode = printExport(createUi(resolveTheme({ plain: true })), runExport({ card, admissions: INTAKE.busCardAdmissions(w.db) }), text => process.stdout.write(text))
    return { exit: process.exitCode, output: written.join('') }
  }
  finally {
    write.mockRestore()
    process.exitCode = previousExit
  }
}

describe('intake and slicing write only into the bus', () => {
  it('after admit no parking md is written', () => {
    const w = world()
    const [first, second] = intakeThroughBus(w, [sliced('board-run'), sliced('board-tail')])
    expect(parkedMarkdown(w.parking)).toEqual([])
    expect(admittedTexts(w, first!)).toHaveLength(1)

    const ports = busIntakePorts(w.db)
    const admitted = runAdmit({ file: path.join(w.parking, `${second}.md`), dir: w.repo, dryRun: false, autoConfirm: true, parkingRoot: w.parking, events: ports.cardEvents, cardStates: () => new Map(), admissions: ports.cardAdmissions })
    expect(admitted.status).toMatch(/^(?:admitted|alreadyAdmitted)$/)
    expect(runMove({ move: `#${first}`, to: 'lane-01', draft: undefined, taken: undefined, admit: undefined, parking: w.parking, events: ports.cardEvents, admissions: ports.cardAdmissions })).toMatchObject({ status: 'moved', event: CARD_MOVED })
    reduce(w.db, 'pending', busProjections())
    expect(parkedMarkdown(w.parking)).toEqual([])
    expect(admittedTexts(w, first!).at(-1)).toBe(admittedTexts(w, first!)[0])
    w.db.close()
  })

  it('a hand-written card admitted through the bus with a correction leaves its file as the person wrote it', () => {
    const w = world()
    mkdirSync(w.parking, { recursive: true })
    const file = path.join(w.parking, '80.md')
    const written = 'card: #80 hand-card [implement/runner/S/cheap/owner] · depends — · blocks —\nbranch: feat/card-80\ntouches: scripts/board/run.ts\ncontinue: stop\nwho: shift\n\nDo the thing.\n'
    writeFileSync(file, written)
    const ports = busIntakePorts(w.db)
    const result = runAdmit({ file, dir: w.repo, dryRun: false, autoConfirm: true, parkingRoot: w.parking, events: ports.cardEvents, cardStates: () => new Map(), admissions: ports.cardAdmissions })
    expect(result).toMatchObject({ status: 'admitted', card: { corrections: [expect.anything()] } })
    expect(readFileSync(file, 'utf8')).toBe(written)
    expect(admittedTexts(w, 80).at(-1)).not.toBe(written)
    w.db.close()
  })

  it('the export of an admitted card gives the same text', async () => {
    const w = world()
    const [id] = intakeThroughBus(w, [sliced('board-run')])
    const [text] = admittedTexts(w, id!)
    expect(runExport({ card: `#${id}`, admissions: busIntakePorts(w.db).cardAdmissions })).toEqual({ status: 'exported', text })
    reduce(w.db, 'pending', busProjections())
    const { exit, output } = await exportThroughEntry(w, `#${id}`)
    expect(exit).not.toBe(INTAKE_EXIT.refused)
    expect(output).toBe(text)
    w.db.close()
  })

  it('the export refuses a card the bus never admitted and a value that is no card number, writing nothing to stdout', async () => {
    const w = world()
    const admissions = busIntakePorts(w.db).cardAdmissions
    expect(runExport({ card: '#77', admissions })).toMatchObject({ status: 'refused', refusal: 'notAdmitted' })
    expect(runExport({ card: 'lane-01', admissions })).toMatchObject({ status: 'refused', refusal: 'notACard' })
    expect(await exportThroughEntry(w, '#77')).toEqual({ exit: INTAKE_EXIT.refused, output: expect.not.stringContaining('card:') })
    w.db.close()
  })
})

describe('construct intake reads the bus its caller wires in and no journal file', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  function journalOnlyMerges(w: World, task: string): void {
    const lines = [{ event: 'path', task, path: 'cheap', pr: 7, verification: 'run' }, { event: 'merge', task, by: 'E1i', commit: 'c0ffee', ts: '2026-10-05T00:00:00.000Z' }]
    writeFileSync(path.join(w.root, 'handoff', 'ghosts.jsonl'), lines.map(line => `${JSON.stringify(line)}\n`).join(''))
    vi.stubEnv('HOME', w.root)
  }

  function dependsLine(w: World, cards: ReadonlyMap<string, string>): string {
    const result = runIntake({ draft: draftOf(w, [sliced('board-run', ['#77'])]), taken: '-', readStdin: () => '1', parking: w.parking, parkingRoot: w.parking, dir: w.repo, dryRun: true, autoConfirm: true, cardStates: () => cards })
    return result.status === 'dryRun' ? result.cards[0]!.line : result.status
  }

  function admitted(w: World, cards: ReadonlyMap<string, string>): string {
    mkdirSync(w.parking, { recursive: true })
    const file = path.join(w.parking, '80.md')
    writeFileSync(file, 'card: #80 hand-card [implement/runner/S/cheap/owner] · depends #77 · blocks —\nbranch: feat/card-80\ntouches: src/board/run.ts\ncontinue: stop\nwho: shift\n\nDo the thing.\n')
    const result = runAdmit({ file, dir: w.repo, dryRun: true, autoConfirm: true, parkingRoot: w.parking, cardStates: () => cards, admissions: () => null })
    return 'card' in result ? result.card.line : result.status
  }

  it('construct intake has no journal option and reads closed and merged cards from the bus alone', () => {
    const intake = (createMain(() => BOARD_PAGE_BUS.board).subCommands as Record<string, CommandDef>).intake!
    expect(Object.keys(intake.args as Record<string, unknown>)).not.toContain('journal')

    const w = world()
    journalOnlyMerges(w, '77')
    expect(dependsLine(w, new Map())).toBe('refused')
    expect(dependsLine(w, new Map([['77', 'running']]))).toContain('· depends #77 ·')
    expect(dependsLine(w, new Map([['77', 'merged']]))).toContain('· depends — ·')
    expect(dependsLine(w, new Map([['77', 'closed']]))).toContain('· depends — ·')
    expect(admitted(w, new Map([['77', 'running']]))).toContain('· depends #77 ·')
    expect(admitted(w, new Map([['77', 'merged']]))).toContain('· depends — ·')
    w.db.close()
  })
})

describe('construct-intake limit', () => {
  it('writes the four limits into limit.json and logs each change on the bus as the owner', async () => {
    expect(rootSource()).toContain(`const LIMIT_SUBCOMMAND = 'limit'`)
    expect(rootSource()).toContain(`const LIMIT_ACTOR = \`\${INTAKE_ACTOR_PREFIX}\${LIMIT_SUBCOMMAND}\``)
    expect(rootSource()).toContain('actor: LIMIT_ACTOR, cardId: null, pr: null, head: null, dedupeKey: limitEventKey(event), payload: event.payload, legacy: false')
    expect(rootSource()).toContain('limitPortOf({ dir: machineDir(env), inSession, now: () => new Date(), record: limitEventOn(intake) })')
    const w = world()
    const machine = path.join(w.root, 'machine')
    vi.stubEnv(MACHINE_DIR_VARIABLE, machine)
    const previousExit = process.exitCode
    try {
      await runLimitOn(w.db, ['limit', '--plain', '--sessions', '3', '--workers', '2', '--load-per-core', '1.5', '--review-model', 'claude-sonnet-5-5'], { [MACHINE_DIR_VARIABLE]: machine })
      expect(process.exitCode ?? 0).toBe(0)
    }
    finally {
      process.exitCode = previousExit
      vi.unstubAllEnvs()
    }
    expect(JSON.parse(readFileSync(path.join(machine, MACHINE_LIMIT_FILE), 'utf8'))).toEqual({ sessions: 3, workers: 2, loadPerCore: 1.5, reviewModel: 'claude-sonnet-5-5' })
    const logged = (w.db.prepare('SELECT actor, payload FROM events WHERE type = ? ORDER BY id').all(MACHINE_LIMIT_CHANGED) as { actor: string, payload: string }[]).map(row => ({ actor: row.actor, ...JSON.parse(row.payload) as Record<string, unknown> }))
    expect(logged).toEqual([
      { actor: 'worker:intake:limit', who: 'owner', key: 'sessions', was: null, became: 3 },
      { actor: 'worker:intake:limit', who: 'owner', key: 'workers', was: null, became: 2 },
      { actor: 'worker:intake:limit', who: 'owner', key: 'loadPerCore', was: null, became: 1.5 },
      { actor: 'worker:intake:limit', who: 'owner', key: 'reviewModel', was: null, became: 'claude-sonnet-5-5' },
    ])
    w.db.close()
  })

  it('with --quiet on and an invalid --sessions writes nothing and logs nothing', async () => {
    const w = world()
    const machine = path.join(w.root, 'machine')
    const previousExit = process.exitCode
    try {
      await runLimitOn(w.db, ['limit', '--plain', '--quiet', 'on', '--sessions', 'abc'], { [MACHINE_DIR_VARIABLE]: machine })
      expect(process.exitCode).toBe(2)
    }
    finally {
      process.exitCode = previousExit
    }
    expect(existsSync(path.join(machine, MACHINE_LIMIT_FILE))).toBe(false)
    expect(w.db.prepare('SELECT COUNT(*) AS n FROM events WHERE type = ?').get(MACHINE_LIMIT_CHANGED)).toEqual({ n: 0 })
    w.db.close()
  })
})
