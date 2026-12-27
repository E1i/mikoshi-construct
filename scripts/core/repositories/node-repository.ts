import type { DatabaseSync } from 'node:sqlite'
import type { NodeRepository } from '../node.js'
import { recordBusVersion } from '../bus-version.js'
import { appendEvent, inTransaction } from '../db.js'
import { delayTask, drainOpen, expireLeases, failTask, leasedBy, refusedForAHeldQueue, renewLease, slotsHeldInHandover, workerRetiring } from '../lease.js'
import { aliveBy, cursorAt, eventsIn, leaseHandedOver, matchingEvents, moveCursor, openCursor, recordChildEnded, recordChildStarted, recordWorkerIdentity, releaseUnstarted, stillStands } from '../node.js'
import { queueTaskWithin } from '../queue.js'
import { lastEventId } from '../watermark.js'

export type { NodeRepository } from '../node.js'

export function nodeRepositoryOf(db: DatabaseSync): NodeRepository {
  return {
    busVersion: () => recordBusVersion(db),
    append: event => appendEvent(db, event),
    inTransaction: work => inTransaction(db, work),
    lastEventId: () => lastEventId(db),
    matchingEvents: (pattern, after, through) => matchingEvents(db, pattern, after, through),
    openCursor: kind => openCursor(db, kind),
    cursorAt: kind => cursorAt(db, kind),
    moveCursor: (kind, eventId) => moveCursor(db, kind, eventId),
    stillStands: (task, actor, through) => stillStands(db, task, actor, through),
    queueTask: (ts, task) => queueTaskWithin(db, ts, task),
    recordStart: (ts, identity) => recordWorkerIdentity(db, ts, identity),
    beat: (supply, ts, process, capacity) => void supply.recordProcessHeartbeat(db, ts, process, capacity),
    refusedForAHeldQueue: (ts, kind, starter, identityOf) => refusedForAHeldQueue(db, ts, kind, starter, identityOf),
    refusedCard: (supply, lease, understands) => supply.refuses(db, lease, understands),
    isRetiring: actor => workerRetiring(db, actor),
    releaseUnstarted: (ts, actor) => void releaseUnstarted(db, eventsIn(db), ts, actor),
    leasedBy: actor => leasedBy(db, actor),
    slotsHeldInHandover: (kind, slots, starter, identityOf) => slotsHeldInHandover(db, kind, slots, starter, identityOf),
    expireLeases: (supply, ts, silentMs) => void expireLeases(db, supply.cards, ts, silentMs),
    drainOpen: (ts, kind, codeSha) => drainOpen(db, ts, kind, codeSha),
    leaseNext: (supply, ts, kind, actor, order) => leaseHandedOver(db, supply.pullRequests(db), eventsIn(db), ts, kind, actor, order, aliveBy(supply.identityOf)),
    renew: (ts, lease) => renewLease(db, ts, lease),
    wait: (supply, ts, lease, wait) => void delayTask(db, supply.cards, ts, lease, wait),
    withdraw: (supply, ts, lease, reason, silentMs, context) => void failTask(db, supply.cards, ts, lease, { reason, withdraw: true }, silentMs, context),
    recordChildStarted: (ts, actor, child) => recordChildStarted(db, ts, actor, child),
    recordChildEnded: (ts, actor, ended) => recordChildEnded(db, ts, actor, ended),
  }
}
