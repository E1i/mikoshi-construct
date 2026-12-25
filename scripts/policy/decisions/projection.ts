import type { DatabaseSync } from 'node:sqlite'
import type { DecisionEventReads, DecisionProjections } from './index.js'
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { decisionsFileOf, PREFIX, projectDecisions } from './decisions.js'
import { busProjectsDecisions, decisionRows, expireDecisions, recordDecision, recordedNumbers, startProjectingDecisions } from './index.js'
import { archiveOf } from './read.js'
import { ARCHIVE_HEADER, runDecisionsAdd } from './writer.js'

export type DecisionsAdder = (args: string[]) => { code: number, lines: string[] }

export type DecisionsSettler = () => void

function readIfThere(file: string): string {
  return existsSync(file) ? readFileSync(file, 'utf8') : ''
}

function writeIfChanged(file: string, before: string, after: string): void {
  if (after !== before)
    writeFileSync(file, after)
}

export function decisionsSettler(db: DatabaseSync, decisions: string, now: () => Date, projections: DecisionProjections, reads: DecisionEventReads): DecisionsSettler {
  return () => {
    if (!busProjectsDecisions(db, reads))
      startProjectingDecisions(db, now(), reads)
    reads.reducePending(db, projections)
    expireDecisions(db, now(), reads)
    reads.reducePending(db, projections)
    const archive = archiveOf(decisions)
    const [file, archived] = [readIfThere(decisions), readIfThere(archive)]
    const projected = projectDecisions(decisionRows(db, reads), file, archived, ARCHIVE_HEADER)
    try {
      writeIfChanged(archive, archived, projected.archive)
      writeIfChanged(decisions, file, projected.file)
    }
    catch (error) {
      console.error(`${PREFIX}${decisions} not rebuilt: ${error instanceof Error ? error.message : String(error)}; the next tick tries again`)
    }
  }
}

export function decisionsAdder(db: DatabaseSync, decisions: string, now: () => Date, reads: DecisionEventReads): DecisionsAdder {
  return (args) => {
    const lines: string[] = []
    const code = runDecisionsAdd(args, {
      decisions,
      now,
      exists: existsSync,
      read: file => readFileSync(file, 'utf8'),
      write: (file, text) => writeFileSync(file, text),
      remove: unlinkSync,
      record: decision => recordDecision(db, decision, reads),
      held: () => recordedNumbers(db, reads),
      settled: () => false,
      out: line => lines.push(line),
      err: line => lines.push(line),
    })
    return { code, lines }
  }
}

export function decisionsSettlerOfBus(db: DatabaseSync, busPath: string, now: () => Date, projections: DecisionProjections, reads: DecisionEventReads): DecisionsSettler {
  return decisionsSettler(db, decisionsFileOf(busPath), now, projections, reads)
}

export function decisionsAdderOfBus(db: DatabaseSync, busPath: string, now: () => Date, reads: DecisionEventReads): DecisionsAdder {
  return decisionsAdder(db, decisionsFileOf(busPath), now, reads)
}

export interface DecisionWritesOfTheBus {
  addDecision: DecisionsAdder
  settleDecisions: DecisionsSettler
}

export function decisionWritesOfBus(db: DatabaseSync, busPath: string, now: () => Date, projections: DecisionProjections, reads: DecisionEventReads): DecisionWritesOfTheBus {
  return { addDecision: decisionsAdderOfBus(db, busPath, now, reads), settleDecisions: decisionsSettlerOfBus(db, busPath, now, projections, reads) }
}

export function projectionText(busPath: string): string {
  const file = decisionsFileOf(busPath)
  return existsSync(file) ? readFileSync(file, 'utf8') : ''
}

export function decisionsAdderOpeningTheBus(busPath: string, now: () => Date, reads: DecisionEventReads): DecisionsAdder {
  return (args) => {
    const file = decisionsFileOf(busPath)
    if (!existsSync(file))
      writeFileSync(file, '')
    const db = reads.openBus(busPath)
    try {
      return decisionsAdder(db, file, now, reads)(args)
    }
    finally {
      db.close()
    }
  }
}
