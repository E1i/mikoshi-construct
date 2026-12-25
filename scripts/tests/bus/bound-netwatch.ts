import type { DatabaseSync } from 'node:sqlite'
import type { PullRequestObservationPort, PullRequestObservationRepository } from '../../core/repositories/pull-request-observation-repository.js'
import type { BeatRecorder, BeatWrites } from '../../core/repositories/session-beat-repository.js'
import { pullRequestObservationRepositoryOf } from '../../core/repositories/pull-request-observation-repository.js'
import { beatRecorderOf } from '../../core/repositories/session-beat-repository.js'

export function watchedOn(bus: PullRequestObservationPort & { heartbeats: BeatWrites }, db: DatabaseSync): [PullRequestObservationRepository, BeatRecorder] {
  return [pullRequestObservationRepositoryOf(db, bus), beatRecorderOf(db, bus.heartbeats)]
}
