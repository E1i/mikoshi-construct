import type { DatabaseSync } from 'node:sqlite'
import type { ShardDeps, ShardRequest } from '../policy/shard.js'
import type { BusEvent } from '../ports/bus-shapes.js'
import { randomUUID } from 'node:crypto'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { appendEvent, defaultBusPath, openBus } from '../core/db.js'
import { unendedWindowShardRows } from '../core/events-query.js'
import { runShard, STOP_FLAG } from '../policy/shard.js'
import { activeWindowShards, decisionsInForceAt } from '../policy/shards.js'
import { processGit } from '../ports/git.js'

const VALUED_FLAGS = ['--by', '--card', '--pr', '--under', '--hours', '--scope']
const WINDOW_FLAG = '--window'

export function shardRequestOf(argv: readonly string[]): ShardRequest {
  const ats = VALUED_FLAGS.map(flag => argv.indexOf(flag))
  const [by, card, pr, under, hours, scope] = ats.map(at => at === -1 ? undefined : argv[at + 1])
  const named = ats.filter(at => at !== -1)
  const taken = named.flatMap(at => [at, at + 1])
  const rest = argv.filter((_, index) => !taken.includes(index))
  return {
    by,
    card,
    pr,
    under,
    hours,
    scope,
    window: rest.includes(WINDOW_FLAG),
    stop: rest.includes(STOP_FLAG),
    positional: rest.filter(arg => arg !== WINDOW_FLAG && arg !== STOP_FLAG),
    valueMissing: named.some(at => argv[at + 1] === undefined || argv[at + 1]!.startsWith('-')),
  }
}

export function runShardCli(argv: readonly string[], deps: ShardDeps): number {
  return runShard(shardRequestOf(argv), deps)
}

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
  process.exitCode = runShardCli(process.argv.slice(2), realDeps())
