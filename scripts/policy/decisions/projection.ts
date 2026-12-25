import type { DecisionProjections, DecisionRepository } from '../../core/decision-tables.js'
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { decisionsFileOf, PREFIX, projectDecisions } from './decisions.js'
import { decisionRows, expireDecisions, recordDecision, recordedNumbers } from './index.js'
import { archiveOf } from './read.js'
import { ARCHIVE_HEADER, runDecisionsAdd } from './writer.js'

export type DecisionsAdder = (args: string[]) => { code: number, lines: string[] }

export type DecisionsSettler = () => void

export type OnDecisionsOfABus = <Answer>(busPath: string, work: (decisions: DecisionRepository) => Answer) => Answer

function readIfThere(file: string): string {
  return existsSync(file) ? readFileSync(file, 'utf8') : ''
}

function writeIfChanged(file: string, before: string, after: string): void {
  if (after !== before)
    writeFileSync(file, after)
}

export function decisionsSettler(decisions: DecisionRepository, file: string, now: () => Date, projections: DecisionProjections): DecisionsSettler {
  return () => {
    if (!decisions.projectedBefore())
      decisions.startProjecting(now().toISOString())
    decisions.reducePending(projections)
    expireDecisions(decisions, now())
    decisions.reducePending(projections)
    const archive = archiveOf(file)
    const [held, archived] = [readIfThere(file), readIfThere(archive)]
    const projected = projectDecisions(decisionRows(decisions), held, archived, ARCHIVE_HEADER)
    try {
      writeIfChanged(archive, archived, projected.archive)
      writeIfChanged(file, held, projected.file)
    }
    catch (error) {
      console.error(`${PREFIX}${file} not rebuilt: ${error instanceof Error ? error.message : String(error)}; the next tick tries again`)
    }
  }
}

export function decisionsAdder(decisions: DecisionRepository, file: string, now: () => Date): DecisionsAdder {
  return (args) => {
    const lines: string[] = []
    const code = runDecisionsAdd(args, {
      decisions: file,
      now,
      exists: existsSync,
      read: each => readFileSync(each, 'utf8'),
      write: (each, text) => writeFileSync(each, text),
      remove: unlinkSync,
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

export function decisionWritesOfBus(decisions: DecisionRepository, busPath: string, now: () => Date, projections: DecisionProjections): DecisionWritesOfTheBus {
  const file = decisionsFileOf(busPath)
  return { addDecision: decisionsAdder(decisions, file, now), settleDecisions: decisionsSettler(decisions, file, now, projections) }
}

export function projectionText(busPath: string): string {
  const file = decisionsFileOf(busPath)
  return existsSync(file) ? readFileSync(file, 'utf8') : ''
}

export function decisionsAdderOpeningTheBus(busPath: string, now: () => Date, onDecisions: OnDecisionsOfABus): DecisionsAdder {
  return (args) => {
    const file = decisionsFileOf(busPath)
    if (!existsSync(file))
      writeFileSync(file, '')
    return onDecisions(busPath, decisions => decisionsAdder(decisions, file, now)(args))
  }
}
