import type { DiscoveryMarker } from '../../manifest.js'
import type { CarriersReading } from '../attach/record.js'
import type { DoctorClient } from './client.js'
import type { HarnessReading, NoHarnessReading } from './harness.js'
import type { ClaimNotCarried } from './not-carried.js'
import type { ClaimPlacement, HypothesisReading } from './projection.js'
import type { MarkerReading } from './provenance.js'
import type { CheckVerdict } from './verdict.js'
import type { VersionGap } from './version-gap.js'

export interface DoctorResult {
  ok: boolean
  missingFiles: string[]
  movedFiles: string[]
  modifiedFiles: string[]
  unreadableFiles: string[]
  missingDiscovery: DiscoveryMarker[]
  provenance: MarkerReading[]
  harness: HarnessReading
  harnessProblems: string[]
  uncollectedTests: string[]
  warnings: string[]
  checks: CheckVerdict[]
  hypotheses: HypothesisReading[]
  youAreHere: ClaimPlacement
  notCarried: ClaimNotCarried[]
  versionGap: VersionGap
  unknownClients: string[]
  client: DoctorClient
}

export interface AttachedReport {
  state: 'attached'
  client: DoctorClient
  harness: HarnessReading | NoHarnessReading
  attachedVersion: string | null
  installedVersion: string
  carriers: CarriersReading
}
