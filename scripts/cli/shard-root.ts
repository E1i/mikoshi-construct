import type { DatabaseSync } from 'node:sqlite'
import type { ShardDeps } from '../policy/shard.js'
import type { BusEvent } from '../ports/bus-shapes.js'
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { appendEvent, defaultBusPath, openBus } from '../core/db.js'
import { unendedWindowShardRows } from '../core/events-query.js'
import { runShard } from '../policy/shard.js'
import { activeWindowShards, decisionsInForceAt } from '../policy/shards.js'
import { processGit } from '../ports/git.js'

function onTheBus<T>(work: (db: DatabaseSync) => T): T {
  const db = openBus(defaultBusPath())
  try {
    return work(db)
  }
  finally {
    db.close()
  }
}

function recordInBus(event: BusEvent): void {
  onTheBus(db => appendEvent(db, event))
}

function realDeps(): ShardDeps {
  return {
    record: recordInBus,
    activeWindows: now => onTheBus(db => activeWindowShards(db, { unendedWindowShardRows }, now)),
    inForce: (decisionId, now) => onTheBus(db => decisionsInForceAt(db, now).some(decision => decision.decisionId === decisionId)),
    now: () => new Date(),
    uuid: randomUUID,
    by: () => {
      try {
        return processGit.read(process.cwd(), ['config', 'user.name'])
      }
      catch {
        return ''
      }
    },
    out: line => console.log(line),
    err: line => console.error(line),
  }
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === import.meta.filename)
  process.exitCode = runShard(process.argv.slice(2), realDeps())
