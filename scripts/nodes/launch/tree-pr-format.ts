import type { UnselectedWitness } from '../../ports/witnesses.js'
import { VERIFICATION_WORDS } from '../../core/quality/verification.js'
import { MATRIX_COUNT_LINE } from '../../policy/policy.js'
import { unselectedWitnessesLine } from '../../ports/witnesses.js'

export interface UnselectedGap {
  reason: 'witness-unselected'
  lacks: string
  task: string
  paths: string[]
}

export function matrixCountLineOf(report: string | null): string | undefined {
  return report === null ? undefined : MATRIX_COUNT_LINE.exec(report)?.[0]
}

export interface ReportClosing {
  report: string
  verification: string
}

const REPORT_PATH_LINE = /^Report:\s*(\S+)\s*$/m
const VERIFICATION_LINE = /^verification:\s*(\S+)\s*$/m

export function reportClosingOf(report: string | null): ReportClosing | null {
  const written = report === null ? undefined : REPORT_PATH_LINE.exec(report)?.[1]
  const verification = report === null ? undefined : VERIFICATION_LINE.exec(report)?.[1]
  if (written === undefined || verification === undefined || !(VERIFICATION_WORDS as readonly string[]).includes(verification))
    return null
  return { report: written, verification }
}

export function unselectedGap(unselected: readonly UnselectedWitness[]): UnselectedGap {
  const line = unselectedWitnessesLine(unselected)
  return { reason: 'witness-unselected', lacks: `witnesses that select a test in the head tree (${line})`, task: `write each witness test under the card's witness file and its title verbatim, so its -t selects it: ${line}; change neither the card's witnesses nor its body`, paths: unselected.map(witness => witness.file) }
}
