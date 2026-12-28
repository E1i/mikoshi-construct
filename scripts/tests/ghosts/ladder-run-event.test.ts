import type { LadderBus } from '../../ladder/journal.js'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { runMain } from 'citty'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseCard } from '../../../src/card/grammar.js'
import { createMain } from '../../../src/command-tree.js'
import { LEDGER_FILE } from '../../../src/commands/cost/ledger.js'
import { ladderRunEventOf, RUN_RECORD_CARD_VARIABLE, runRecord } from '../../../src/commands/run-record.js'
import { EVENT_PAYLOADS, LADDER_RUN } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { BUS_DB_VARIABLE, busPathOf } from '../../core/layout/bus-path.js'
import { intakeOpenedBy } from '../../intake/intake-repository.js'
import { busLadderRun as busLadderRunOn } from '../../intake/intake.js'
import { readHandoff } from '../../ladder/handoff.js'
import { ladderBusAt } from '../../ladder/journal.js'
import { ladderRunMark, NO_LADDER_RUN, readLadderOutcome, readLadderStage, runSourceOf } from '../../ladder/ledger.js'
import { treeStageField } from '../../ladder/watch.js'
import { CARD_VARIABLE } from '../../ports/session.js'
import { BOARD_PAGE_BUS } from '../bus/board-on-fake.js'
import { busOnFakeStore, decisionRequestsOnFakeStore } from '../bus/bus-fake.js'
import { BUS_CONTRACT } from '../bus/merge-bench.js'
import { busWithCardStarted } from './card-started-bus.js'

const { openBus } = busOnFakeStore(DatabaseSync, Rejection)
const { inTransaction } = decisionRequestsOnFakeStore(Rejection)
const { ghostLinesText } = BUS_CONTRACT
const busLadderRun = busLadderRunOn(intakeOpenedBy({ ...BUS_CONTRACT, inTransaction }))
const INTAKE_ROOT = path.resolve(import.meta.dirname, '../../cli/intake-root.ts')

const CARD = 1750
const NOW = new Date('2026-11-10T12:00:00.000Z')
const STEP_FOUR = { run: 'wf_1750', at: '2026-11-10T11:59:00.000Z', task: 'ladder-run-event-writer', effort: 'medium', status: 'done', rung: 'medium', attempts: [{ rung: 1, effort: 'low', outcome: 'harness failed', reason: 'red' }, { rung: 2, effort: 'medium', outcome: 'passed', reason: '' }], agents: 3, tokens: 120_000, toolUses: 40, seconds: 600 }

function ladderBusOf(busPath: string): LadderBus {
  return ladderBusAt(busPath, BUS_CONTRACT, ghostLinesText)
}

function aTree(): { tree: string, home: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'ladder-run-event-'))
  return { tree: path.join(root, 'tree'), home: path.join(root, 'home') }
}

function wiredBus(): { tree: string, home: string, busPath: string, env: NodeJS.ProcessEnv } {
  const { tree, home } = aTree()
  const busPath = path.join(path.dirname(tree), 'bus.db')
  openBus(busPath).close()
  return { tree, home, busPath, env: { [BUS_DB_VARIABLE]: busPath, [RUN_RECORD_CARD_VARIABLE]: String(CARD) } }
}

function ladderRuns(busPath: string): { type: string, card_id: number | null, actor: string, ts: string, payload: string, legacy: number }[] {
  const db = openBus(busPath)
  try {
    return db.prepare('SELECT type, card_id, actor, ts, payload, legacy FROM events WHERE type = ? ORDER BY id').all(LADDER_RUN) as { type: string, card_id: number | null, actor: string, ts: string, payload: string, legacy: number }[]
  }
  finally {
    db.close()
  }
}

afterEach(() => {
  vi.unstubAllEnvs()
  process.exitCode = undefined
})

function cardOfLine(id: number) {
  const parsed = parseCard(`#${id} ladder-run-event-writer [implement/construct/M/cheap/owner] · depends — · blocks —`)
  if (parsed.kind === 'refused')
    throw new Error(parsed.reason)
  return parsed.card
}

describe('the run record of the /implement ladder', () => {
  it('the run command records one ladder.run event and writes no runs.jsonl line', () => {
    const { tree, home, busPath, env } = wiredBus()
    const result = runRecord(JSON.stringify(STEP_FOUR), { dir: tree, env, home, now: () => NOW }, busLadderRun)

    expect(result).toEqual({ kind: 'recorded', adapter: 'bus', target: busPath, fresh: true })
    const rows = ladderRuns(busPath)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ type: LADDER_RUN, card_id: CARD, actor: 'worker:ladder:wf_1750', ts: NOW.toISOString(), legacy: 0 })
    expect(JSON.parse(rows[0]!.payload)).toEqual(STEP_FOUR)
    expect(existsSync(path.join(tree, LEDGER_FILE))).toBe(false)
  })

  it('the supervisor reads the ladder outcome of a run from its ladder.run event', () => {
    const { tree, home, busPath, env } = wiredBus()
    const source = runSourceOf(tree, CARD, ladderBusOf(busPath).runs, env, home)
    expect(source).toMatchObject({ kind: 'bus', busPath, card: CARD, runsPath: path.join(tree, LEDGER_FILE) })

    runRecord(JSON.stringify({ ...STEP_FOUR, run: 'wf_before', status: 'failed', cause: 'task' }), { dir: tree, env, home, now: () => NOW }, busLadderRun)
    const mark = ladderRunMark(source)
    expect(readLadderOutcome(source, mark)).toEqual({ status: NO_LADDER_RUN, run: null, iterations: null, actual: null })

    runRecord(JSON.stringify({ ...STEP_FOUR, run: 'wf_other' }), { dir: tree, env: { ...env, [RUN_RECORD_CARD_VARIABLE]: '9' }, home, now: () => NOW }, busLadderRun)
    runRecord(JSON.stringify(STEP_FOUR), { dir: tree, env, home, now: () => NOW }, busLadderRun)

    expect(readLadderOutcome(source, mark)).toEqual({ status: 'done', run: 'wf_1750', iterations: 2, actual: { tokens: 120_000, minutes: 10 } })
    expect(readLadderStage(source)).toEqual({ kind: 'entry', status: 'done', run: 'wf_1750' })
    expect(existsSync(path.join(tree, LEDGER_FILE))).toBe(false)
  })

  it('with no bus wired the run command appends one runs.jsonl line with the step 4 fields and writes no event', () => {
    const { tree, home } = aTree()
    const env: NodeJS.ProcessEnv = { [RUN_RECORD_CARD_VARIABLE]: String(CARD) }
    const result = runRecord(JSON.stringify(STEP_FOUR), { dir: tree, env, home, now: () => NOW }, busLadderRun)

    const file = path.join(tree, LEDGER_FILE)
    expect(result).toEqual({ kind: 'recorded', adapter: 'file', target: file, fresh: true })
    const lines = readFileSync(file, 'utf8').split('\n').filter(line => line !== '')
    expect(lines.map(line => JSON.parse(line) as unknown)).toEqual([STEP_FOUR])
    expect(existsSync(busPathOf(env, home, tree))).toBe(false)
    expect(runSourceOf(tree, CARD, ladderBusOf(busPathOf(env, home, tree)).runs, env, home)).toEqual({ kind: 'file', runsPath: file })
  })

  it('takes the card from the same variable a card session carries, and the fields the ladder.run event declares', () => {
    expect(RUN_RECORD_CARD_VARIABLE).toBe(CARD_VARIABLE)
    expect([...EVENT_PAYLOADS[LADDER_RUN]].sort()).toEqual(Object.keys({ ...STEP_FOUR, cause: 0, tokensSource: 0, agreedSha256: 0, argsSha256: 0, sketch: 0 }).sort())
  })

  it('records the same run once, and takes the card from the task when the session names none', () => {
    const { tree, home, busPath } = wiredBus()
    const env = { [BUS_DB_VARIABLE]: busPath }
    const record = JSON.stringify({ ...STEP_FOUR, task: '#1751 ladder-run-step-four' })
    expect(runRecord(record, { dir: tree, env, home, now: () => NOW }, busLadderRun)).toMatchObject({ fresh: true })
    expect(runRecord(record, { dir: tree, env, home, now: () => NOW }, busLadderRun)).toMatchObject({ fresh: false })
    expect(ladderRuns(busPath).map(row => row.card_id)).toEqual([1751])
  })

  it('with a bus wired, reads a run the tree\'s file holds when the bus holds none for the card after the mark', () => {
    const { tree, home, busPath, env } = wiredBus()
    const source = runSourceOf(tree, CARD, ladderBusOf(busPath).runs, env, home)
    const mark = ladderRunMark(source)
    const file = path.join(tree, LEDGER_FILE)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, `${JSON.stringify({ ...STEP_FOUR, run: 'wf_file', status: 'base-moved' })}\n`)

    expect(readLadderOutcome(source, mark)).toMatchObject({ status: 'base-moved', run: 'wf_file' })
    expect(readLadderStage(source)).toEqual({ kind: 'entry', status: 'base-moved', run: 'wf_file' })
  })

  it('with a bus wired and no factory port the published command writes nothing and names the bus', () => {
    const { tree, home, busPath, env } = wiredBus()
    expect(runRecord(JSON.stringify(STEP_FOUR), { dir: tree, env, home, now: () => NOW })).toEqual({ kind: 'needsBus', busPath })
    expect(ladderRuns(busPath)).toEqual([])
    expect(existsSync(path.join(tree, LEDGER_FILE))).toBe(false)
  })

  it('the factory bin construct-intake run-record appends one ladder.run event on a wired bus', async () => {
    const { tree, busPath } = wiredBus()
    vi.stubEnv(BUS_DB_VARIABLE, busPath)
    vi.stubEnv(RUN_RECORD_CARD_VARIABLE, String(CARD))
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    await runMain(createMain(() => BOARD_PAGE_BUS.board, { ladderRun: busLadderRun }), { rawArgs: ['run-record', JSON.stringify(STEP_FOUR), '--dir', tree, '--plain'] })
    vi.restoreAllMocks()
    const root = readFileSync(INTAKE_ROOT, 'utf8')
    expect(root).toContain('export const busLadderRun = run.busLadderRun(intakeOpenedBy(BUS_CONTRACT))')
    expect(root).toContain(`const RUN_RECORD_SUBCOMMAND = 'run-record'`)
    expect(root).toContain('if (argv[0] === RUN_RECORD_SUBCOMMAND) {\n    await runRunRecord(argv)')
    expect(root).toContain('await runMain(createMain(() => BOARD_BUS, { ladderRun: busLadderRun }), { rawArgs: [...argv] })')

    expect(process.exitCode).toBe(0)
    const rows = ladderRuns(busPath)
    expect(rows.map(row => row.card_id)).toEqual([CARD])
    expect(JSON.parse(rows[0]!.payload)).toEqual(STEP_FOUR)
    expect(existsSync(path.join(tree, LEDGER_FILE))).toBe(false)
  })

  it('names the run in the actor with every colon and blank replaced, so the actor keeps one prefix', () => {
    const event = ladderRunEventOf({ ...STEP_FOUR, run: 'wf:17 50\tb' }, { env: {}, now: () => NOW })
    expect(event.actor).toBe('worker:ladder:wf-17-50-b')
  })

  it('leaves the card empty for a task that leads with card zero and no card in the session', () => {
    for (const task of ['#0 a task', '0 a task'])
      expect(ladderRunEventOf({ ...STEP_FOUR, task }, { env: {}, now: () => NOW }).cardId).toBeNull()
    expect(ladderRunEventOf({ ...STEP_FOUR, task: '#17 a task' }, { env: {}, now: () => NOW }).cardId).toBe(17)
  })

  it('watch shows the stage of the run the bus holds for the card of the task', () => {
    const { tree, home, busPath, env } = wiredBus()
    vi.stubEnv(BUS_DB_VARIABLE, busPath)
    runRecord(JSON.stringify({ ...STEP_FOUR, run: 'wf_other', status: 'failed' }), { dir: tree, env: { ...env, [RUN_RECORD_CARD_VARIABLE]: '9' }, home, now: () => NOW }, busLadderRun)
    runRecord(JSON.stringify(STEP_FOUR), { dir: tree, env, home, now: () => NOW }, busLadderRun)
    const journal = `${JSON.stringify({ event: 'path', task: String(CARD), worktree: tree, branch: 'feat/ladder-run-event-writer' })}\n`

    const task = { id: 'g1', brief: 'brief.md', card: cardOfLine(CARD) }
    expect(treeStageField(task, journal, [], ladderBusOf(busPath).runs)).toBe('stage done wf_1750')
    expect(treeStageField(task, '', [], ladderBusOf(busPath).runs)).toBe(`stage no task:start line for card #${CARD}`)
    expect(treeStageField(task, '', [{ event: 'path', task: String(CARD), worktree: tree, branch: 'feat/ladder-run-event-writer' }], ladderBusOf(busPath).runs)).toBe('stage done wf_1750')
  })

  it('handoff reads the ledger stage of an attempt from the run the bus holds for its card', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'ladder-run-handoff-'))
    const tree = path.join(dir, 'mc-1750')
    const bus = busWithCardStarted([{ cardId: CARD, ts: '2026-11-10T10:00:00.000Z', payload: { worktree: tree, branch: 'feat/ladder-run-event-writer' } }], BUS_CONTRACT)
    try {
      const env = { [BUS_DB_VARIABLE]: bus.file, [RUN_RECORD_CARD_VARIABLE]: String(CARD) }
      runRecord(JSON.stringify({ ...STEP_FOUR, run: 'wf_other', status: 'failed' }), { dir: tree, env: { ...env, [RUN_RECORD_CARD_VARIABLE]: '9' }, home: dir, now: () => NOW }, busLadderRun)
      runRecord(JSON.stringify(STEP_FOUR), { dir: tree, env, home: dir, now: () => NOW }, busLadderRun)
      vi.stubEnv(BUS_DB_VARIABLE, bus.file)
      writeFileSync(path.join(dir, 'ghosts.jsonl'), '')

      const attempt = readHandoff(dir, ladderBusOf(bus.file)).attempts.find(candidate => candidate.id === String(CARD))
      expect(attempt!.ledger).toEqual({ kind: 'entry', status: 'done', run: 'wf_1750' })
    }
    finally {
      bus.remove()
    }
  })
})
