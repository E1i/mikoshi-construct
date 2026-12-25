import type { EvidenceDeps } from '../release/evidence.js'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import process from 'node:process'
import { CLOSE_BUS } from '../core/bus-adapter.js'
import { busHistory } from '../core/bus-history.js'
import { defaultBusPath } from '../core/bus-path.js'
import { closeBusFileOf } from '../core/repositories/close-repository.js'
import { intakeBusFileOf } from '../core/repositories/intake-repository.js'
import { evidenceBusFileOf } from '../core/repositories/release-evidence-repository.js'
import { busIntakeAdmissions } from '../intake/bus-intake.js'
import { INTAKE_BUS } from '../intake/intake-ports.js'
import { cardVerifiedClosings } from '../nodes/close/task-close.js'
import { busMerges } from '../nodes/close/task-merged.js'
import { processGit } from '../ports/git.js'
import { greenWitnesses, mergesLinkedOnlyThroughThePr, runEvidence } from '../release/evidence.js'

function realDeps(): EvidenceDeps {
  const bus = defaultBusPath()
  const evidence = evidenceBusFileOf(CLOSE_BUS, bus)
  return {
    bus,
    history: () => busHistory(bus),
    busMerges: () => [...busMerges(CLOSE_BUS, bus), ...mergesLinkedOnlyThroughThePr(evidence)].sort((left, right) => left.event - right.event),
    verified: () => cardVerifiedClosings(closeBusFileOf(CLOSE_BUS, bus)),
    witnessed: () => greenWitnesses(evidence),
    admissions: () => busIntakeAdmissions(intakeBusFileOf(INTAKE_BUS, bus)),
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
