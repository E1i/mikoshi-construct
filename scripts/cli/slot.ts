import type { DatabaseSync } from 'node:sqlite'
import type { BusCardTransitions, BusHeavyRun } from '../core/bus-contract.js'
import type { Programs } from '../ports/child-process.js'
import type { SlotBus } from '../supervisor/scheduler.js'
import { constants } from 'node:os'
import process from 'node:process'
import { processPrograms } from '../ports/child-process.js'
import { cardIdOf } from '../ports/identifier-shapes.js'
import { killedAgainLine, launchLine, repairedRun } from '../ports/tree-publish.js'
import { PREFIX, SlotScheduler, slotsOf } from '../supervisor/scheduler.js'

export const CARD_FLAG = '--card'
const SEPARATOR = '--'
const SIGNALLED = 128

export type SlotCall
  = | { kind: 'run', run: BusHeavyRun, cardId: number, command: string[] }
    | { kind: 'refused', reason: string }

export interface SlotForm {
  heavyRuns: readonly BusHeavyRun[]
  usage: string
}

export function slotCall(argv: string[], { heavyRuns, usage }: SlotForm): SlotCall {
  const [named, ...rest] = argv
  const run = heavyRuns.find(kind => kind === named)
  if (run === undefined)
    return { kind: 'refused', reason: `the kind is one of ${heavyRuns.join(' | ')}: ${usage}` }
  const separator = rest.indexOf(SEPARATOR)
  const options = separator === -1 ? rest.slice(0, 2) : rest.slice(0, separator)
  const command = separator === -1 ? rest.slice(2) : rest.slice(separator + 1)
  const cardId = options.length === 2 && options[0] === CARD_FLAG ? cardIdOf(options[1]) : null
  if (cardId === null)
    return { kind: 'refused', reason: `a heavy run is accounted to a card: ${usage}` }
  if (command.length === 0)
    return { kind: 'refused', reason: `no command to run: ${usage}` }
  return { kind: 'run', run, cardId, command }
}

export async function spawnInherited(command: string[], programs: Programs = processPrograms): Promise<number> {
  const [file, ...args] = command
  const { end, killedAgain } = await repairedRun(launchLine(command), process.cwd(), async () => {
    const { exitCode, signal, startError } = await programs.start(file!, args, { input: 'terminal', output: 'terminal', errors: 'terminal' }).ended
    if (startError === null)
      return { status: exitCode, signal }
    console.error(`${PREFIX}${file} did not start: ${startError.message}`)
    return { status: 1, signal: null }
  })
  if (killedAgain !== null)
    console.error(`${PREFIX}${killedAgainLine(killedAgain).trim()}`)
  return end.status ?? SIGNALLED + (end.signal === null ? 0 : constants.signals[end.signal as NodeJS.Signals])
}

export interface SlotRunBus extends SlotBus {
  openBus: (busPath: string) => DatabaseSync
}

export interface SlotRun {
  form: SlotForm
  bus: SlotRunBus
  busPath: string
  session: string
  env: NodeJS.ProcessEnv
  clock: () => Date
  pause: (ms: number) => Promise<unknown>
  spawn: (command: string[]) => Promise<number>
  cards: BusCardTransitions
}

export async function runSlot(argv: string[], run: SlotRun): Promise<number> {
  const call = slotCall(argv, run.form)
  if (call.kind === 'refused') {
    console.error(`${PREFIX}${call.reason}`)
    return 1
  }
  const db = run.bus.openBus(run.busPath)
  try {
    const scheduler = new SlotScheduler({ bus: run.bus, db, cards: run.cards, clock: run.clock, session: run.session, slots: slotsOf(call.run, run.env), pause: run.pause, announce: line => console.error(line) })
    return await scheduler.run({ kind: call.run, cardId: call.cardId, command: async () => run.spawn(call.command) })
  }
  finally {
    db.close()
  }
}
