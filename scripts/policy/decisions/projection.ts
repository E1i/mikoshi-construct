import type { DecisionJournal, DecisionProjections } from '../../core/decision-tables.js'
import type { DecisionsDisk } from '../../ports/decisions-disk.js'
import { decisionsFileOf, PREFIX, projectDecisions } from './decisions.js'
import { decisionRows, expireDecisions, recordDecision, recordedNumbers } from './index.js'
import { archiveOf } from './read.js'
import { ARCHIVE_HEADER, runDecisionsAdd } from './writer.js'

export type DecisionsAdder = (args: string[]) => { code: number, lines: string[] }

export type DecisionsSettler = () => void

export type OnDecisionsOfABus = <Answer>(busPath: string, work: (decisions: DecisionJournal) => Answer) => Answer

function readIfThere(disk: DecisionsDisk, file: string): string {
  return disk.exists(file) ? disk.read(file) : ''
}

function writeIfChanged(disk: DecisionsDisk, file: string, before: string, after: string): void {
  if (after !== before)
    disk.write(file, after)
}

export function decisionsSettler(decisions: DecisionJournal, disk: DecisionsDisk, file: string, now: () => Date, projections: DecisionProjections): DecisionsSettler {
  return () => {
    if (!decisions.projectedBefore())
      decisions.startProjecting(now().toISOString())
    decisions.reducePending(projections)
    expireDecisions(decisions, now())
    decisions.reducePending(projections)
    const archive = archiveOf(file)
    const [held, archived] = [readIfThere(disk, file), readIfThere(disk, archive)]
    const projected = projectDecisions(decisionRows(decisions), held, archived, ARCHIVE_HEADER)
    try {
      writeIfChanged(disk, archive, archived, projected.archive)
      writeIfChanged(disk, file, held, projected.file)
    }
    catch (error) {
      console.error(`${PREFIX}${file} not rebuilt: ${error instanceof Error ? error.message : String(error)}; the next tick tries again`)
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
      settled: () => false,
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
