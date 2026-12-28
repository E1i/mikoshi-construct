import type { StartRecord, Task, TasksFile } from '../core/session/tasks.js'
import type { ProcessSnapshot } from '../ports/process-table.js'
import type { SessionMarker } from '../ports/session-liveness.js'
import type { LadderBus } from './journal.js'
import type { LadderRuns } from './ledger.js'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { parseEverySeconds, sleep } from '../core/session/cadence.js'
import { readTasksFile, startedTree } from '../core/session/tasks.js'
import { OsProcessTable } from '../ports/process-table.js'
import { journalText } from './journal.js'
import { readLadderStage, runSourceOf } from './ledger.js'
import { ghostRowSessionId } from './status.js'
import { processField } from './watch-process.js'
import { lastToolName, reportAgeField } from './watch-report.js'

const PREFIX = '[ghosts:watch] '

function print(line: string): void {
  console.log(`${PREFIX}${line}`)
}

function printError(message: string): void {
  for (const line of message.split('\n'))
    console.error(`${PREFIX}${line}`)
}

interface Args {
  tasksFile: string
  everySeconds: number | undefined
}

function parseArgs(argv: string[]): Args {
  let tasksFile: string | undefined
  let everyRaw: string | undefined

  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index]
    const value = argv[index + 1]
    if (flag !== '--tasks' && flag !== '--every')
      throw new Error(`unknown argument '${flag}': usage --tasks <file> [--every <seconds>]`)
    if (value === undefined || value.startsWith('--'))
      throw new Error(`${flag} needs a value, got ${value === undefined ? 'nothing' : `the flag '${value}'`}`)
    if (flag === '--tasks')
      tasksFile = value
    else
      everyRaw = value
  }

  if (tasksFile === undefined)
    throw new Error('--tasks is required: usage --tasks <file> [--every <seconds>]')

  return { tasksFile, everySeconds: everyRaw === undefined ? undefined : parseEverySeconds(everyRaw) }
}

function stageField(worktree: string, card: number, runs: LadderRuns): string {
  const stage = readLadderStage(runSourceOf(worktree, card, runs))
  if (stage === null)
    return 'stage no ledger lines'
  return stage.kind === 'writing' ? 'ledger: writing' : `stage ${stage.status} ${stage.run}`
}

export function treeStageField(task: Task, journalText: string, cardStarts: readonly StartRecord[], runs: LadderRuns): string {
  const tree = startedTree(journalText, task.card, cardStarts)
  return tree === undefined ? `stage no task:start line for card #${task.card.id}` : stageField(tree.worktree, task.card.id, runs)
}

function taskLine(client: SessionMarker, task: Task, out: string, journalText: string, cardStarts: readonly StartRecord[], statusText: string | undefined, processes: ProcessSnapshot, runs: LadderRuns): string {
  const reportPath = path.join(out, `ghost-${task.id}.jsonl`)
  const reportField = reportAgeField(reportPath)
  const tool = lastToolName(reportPath)
  const toolField = `tool ${tool ?? 'none'}`

  const ledgerField = treeStageField(task, journalText, cardStarts, runs)
  const sessionId = statusText === undefined ? undefined : ghostRowSessionId(statusText, task.id)

  return `ghost-${task.id} | ${reportField} | ${toolField} | ${ledgerField} | ${processField(client, sessionId, processes)}`
}

function drawFrame(client: SessionMarker, tasksData: TasksFile, bus: LadderBus): void {
  const at = new Date().toISOString()
  const statusText = existsSync(tasksData.status) ? readFileSync(tasksData.status, 'utf8') : undefined
  const journalPath = path.join(tasksData.out, 'ghosts.jsonl')
  const journal = journalText(journalPath, bus.journal)
  const cardStarts = bus.journal.cardStarts()
  const processes = new OsProcessTable().snapshot()
  const lines = tasksData.tasks.map(task => taskLine(client, task, tasksData.out, journal, cardStarts, statusText, processes, bus.runs))
  print(`frame ${at}`)
  for (const line of lines)
    print(line)
}

async function watch(argv: string[], client: SessionMarker, bus: LadderBus): Promise<void> {
  const args = parseArgs(argv)
  const tasksData = readTasksFile(args.tasksFile)

  if (args.everySeconds === undefined) {
    drawFrame(client, tasksData, bus)
    return
  }

  for (;;) {
    drawFrame(client, tasksData, bus)
    await sleep(args.everySeconds * 1000)
  }
}

export async function runWatch(argv: string[], client: SessionMarker, bus: LadderBus): Promise<void> {
  try {
    await watch(argv, client, bus)
  }
  catch (error) {
    printError(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
