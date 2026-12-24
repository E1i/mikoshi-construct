import type { BusMerge } from '../nodes/close/task-merged.js'
import type { EvidenceBus, EvidenceDeps, GreenWitness } from '../release/evidence.js'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import process from 'node:process'
import { BUS_CONTRACT, CLOSE_BUS } from '../core/bus-adapter.js'
import { busHistory } from '../core/bus-history.js'
import { defaultBusPath } from '../core/bus-path.js'
import { events } from '../core/events-query.js'
import { closeBusFileOf } from '../core/repositories/close-repository.js'
import { busIntakeAdmissions } from '../intake/bus-intake.js'
import { cardVerifiedClosings } from '../nodes/close/task-close.js'
import { busMerges } from '../nodes/close/task-merged.js'
import { processGit } from '../ports/git.js'
import * as evidence from '../release/evidence.js'
import { runEvidence } from '../release/evidence.js'

const EVIDENCE_BUS: EvidenceBus = { openReadOnly: BUS_CONTRACT.openReadOnly, events }

export function greenWitnesses(busPath: string): GreenWitness[] {
  return evidence.greenWitnesses(EVIDENCE_BUS, busPath)
}

export function mergesLinkedOnlyThroughThePr(busPath: string): BusMerge[] {
  return evidence.mergesLinkedOnlyThroughThePr(EVIDENCE_BUS, busPath)
}

function realDeps(): EvidenceDeps {
  const bus = defaultBusPath()
  return {
    bus,
    history: () => busHistory(bus),
    busMerges: () => [...busMerges(CLOSE_BUS, bus), ...mergesLinkedOnlyThroughThePr(bus)].sort((left, right) => left.event - right.event),
    verified: () => cardVerifiedClosings(closeBusFileOf(CLOSE_BUS, bus)),
    witnessed: () => greenWitnesses(bus),
    admissions: () => busIntakeAdmissions(BUS_CONTRACT, bus),
    read: file => existsSync(file) ? readFileSync(file, 'utf8') : null,
    commits: (from, to) => new Set(processGit.read(process.cwd(), ['rev-list', `${from}..${to}`]).split('\n').filter(sha => sha !== '')),
  }
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === import.meta.filename) {
  const result = runEvidence(process.argv.slice(2), realDeps())
  for (const line of result.stdout)
    console.log(line)
  for (const line of result.stderr)
    console.error(line)
  if (result.exitCode === 0)
    process.exitCode = 0
  else
    process.exitCode = 1
}
