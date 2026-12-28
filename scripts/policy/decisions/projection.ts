import type { DecisionJournal, DecisionProjections } from '../../core/decisions/decision-tables.js'
import type { DecisionsDisk } from '../../ports/decisions-disk.js'
import { decisionsFileOf, PREFIX, projectDecisions } from './decisions.js'
import { decisionRows, expireDecisions, recordDecision, recordedNumbers } from './index.js'
import { runDecisionsAdd } from './writer.js'

export type DecisionsAdder = (args: string[]) => { code: number, lines: string[] }

export type DecisionsSettler = () => void

export type OnDecisionsOfABus = <Answer>(busPath: string, work: (decisions: DecisionJournal) => Answer) => Answer

type Log = (line: string) => void

const toStderr: Log = line => console.error(line)

function readIfThere(disk: DecisionsDisk, file: string): string {
  return disk.exists(file) ? disk.read(file) : ''
}

function onceUntilTheyChange(log: Log): (lines: readonly string[]) => void {
  let said = ''
  return (lines) => {
    const now = lines.join('\n')
    if (now !== said)
      lines.forEach(line => log(line))
    said = now
  }
}

export function decisionsSettler(decisions: DecisionJournal, disk: DecisionsDisk, file: string, now: () => Date, projections: DecisionProjections, log: Log = toStderr): DecisionsSettler {
  const sayRefusals = onceUntilTheyChange(log)
  return () => {
    if (!decisions.projectedBefore())
      decisions.startProjecting(now().toISOString())
    decisions.reducePending(projections)
    expireDecisions(decisions, now())
    decisions.reducePending(projections)
    const held = readIfThere(disk, file)
    const projected = projectDecisions(decisionRows(decisions), held)
    sayRefusals(projected.refusals.length === 0 ? [] : [...projected.refusals, `${PREFIX}${file} is kept as it was: its rebuild from the bus has ${projected.refusals.length} refusals`])
    try {
      if (projected.file !== held)
        disk.write(file, projected.file)
    }
    catch (error) {
      log(`${PREFIX}${file} not rebuilt: ${error instanceof Error ? error.message : String(error)}; the next tick tries again`)
    }
  }
}

export function decisionsAdder(decisions: DecisionJournal, disk: DecisionsDisk, file: string, now: () => Date): DecisionsAdder {
  return (args) => {
    const lines: string[] = []
    const code = runDecisionsAdd(args, {
      ...disk,
      decisions: file,
      now,
      record: decision => recordDecision(decisions, decision),
      held: () => recordedNumbers(decisions),
      openReleases: () => decisions.openReleases(),
      out: line => lines.push(line),
      err: line => lines.push(line),
    })
    return { code, lines }
  }
}

export interface DecisionWritesOfTheBus {
  addDecision: DecisionsAdder
  settleDecisions: DecisionsSettler
}

export function decisionWritesOfBus(decisions: DecisionJournal, disk: DecisionsDisk, busPath: string, now: () => Date, projections: DecisionProjections): DecisionWritesOfTheBus {
  const file = decisionsFileOf(busPath)
  return { addDecision: decisionsAdder(decisions, disk, file, now), settleDecisions: decisionsSettler(decisions, disk, file, now, projections) }
}

export function projectionText(disk: DecisionsDisk, busPath: string): string {
  return readIfThere(disk, decisionsFileOf(busPath))
}

export function decisionsAdderOpeningTheBus(disk: DecisionsDisk, busPath: string, now: () => Date, onDecisions: OnDecisionsOfABus): DecisionsAdder {
  return (args) => {
    const file = decisionsFileOf(busPath)
    if (!disk.exists(file))
      disk.write(file, '')
    return onDecisions(busPath, decisions => decisionsAdder(decisions, disk, file, now)(args))
  }
}
