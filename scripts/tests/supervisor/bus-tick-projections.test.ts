import type { Poll } from '../../ports/netwatch.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { PR_OBSERVED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { REQUIRED_CHECK } from '../../ports/gh.js'
import { NetWatch } from '../../ports/netwatch.js'
import { RUN_SCRIPT } from '../../supervisor/bg.js'
import { recordProcessHeartbeatOn } from '../../supervisor/heartbeat.js'
import { watchedOn } from '../bus/bound-netwatch.js'
import { busTickOver } from '../bus/bound-run.js'
import { busOnFakeStore, netWatchBusOnFakeStore } from '../bus/bus-fake.js'
import { Clock, FakeGitHub } from '../bus/github-fake.js'
import { projectionsOnTheFake } from '../bus/merge-bench.js'
import { RUN_BUS_ON_THE_FAKE } from '../bus/run-on-fake.js'

const { appendEvent, openBus } = busOnFakeStore(DatabaseSync, Rejection)
const NETWATCH_BUS = { ...netWatchBusOnFakeStore(DatabaseSync, Rejection), recordProcessBeat: recordProcessHeartbeatOn }
const PR_FOLDS = projectionsOnTheFake().folds.slice(0, 1)

const PR = 52
const HEAD = 'b'.repeat(40)

class NetWatchThatTicks extends NetWatch {
  override poll(): Poll {
    return { kind: 'ticked', reason: 'interval', calls: 0, remaining: null, written: 0, unsettled: [] }
  }
}

const buses: DatabaseSync[] = []

afterEach(() => {
  for (const bus of buses.splice(0))
    bus.close()
})

function prObservedBy(db: DatabaseSync, clock: Clock): () => void {
  return () => {
    appendEvent(db, { ts: clock.now().toISOString(), type: PR_OBSERVED, actor: 'netwatch', cardId: null, pr: PR, head: HEAD, dedupeKey: `${PR_OBSERVED}:${PR}:${HEAD}`, payload: { base: 'main', head: HEAD, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false }, legacy: false })
  }
}

describe('the bus tick folds with the projection list it was given', () => {
  it('an event the window requests append between the two reduces is folded by the second reduce with the given list', () => {
    const db = openBus(':memory:')
    buses.push(db)
    const clock = new Clock()
    const tick = busTickOver(RUN_BUS_ON_THE_FAKE, db, { folds: PR_FOLDS, incremental: [] }, new NetWatchThatTicks(NETWATCH_BUS, ...watchedOn(NETWATCH_BUS, db), new FakeGitHub().client, clock.now, RUN_SCRIPT, () => REQUIRED_CHECK), clock.now, prObservedBy(db, clock))
    expect(tick.run()?.reduced).toEqual({ applied: 1, rejected: 0 })
    expect(db.prepare('SELECT pr, head FROM prs').all().map(row => ({ ...row }))).toEqual([{ pr: PR, head: HEAD }])
  })
})
