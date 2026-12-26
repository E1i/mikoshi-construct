import type { ModeParts } from '../../supervisor/start-process.js'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { ghostProtocolWord } from '../../core/owner-commands.js'
import { decisionRepositoryOf } from '../../core/repositories/decision-repository.js'
import { Rejection } from '../../core/stored-event.js'
import { sayToOwnerChannel } from '../../owner/channel.js'
import { decisionsAdderOpeningTheBus } from '../../policy/decisions/projection.js'
import { DECISIONS_SCOPE } from '../../policy/shards.js'
import { decisionsDisk } from '../../ports/decisions-disk.js'
import { busDecisionsText, runMode, startCommandOf } from '../../supervisor/start-process.js'
import { busOnFakeStore, decisionEventReadsOnFakeStore, shardReadsOnFakeStore } from '../bus/bus-fake.js'
import { activeDecisionsShard, activeWindowShards } from '../bus/rules-on.js'

const { appendEvent, openBus } = busOnFakeStore(DatabaseSync, Rejection)
const RULE_READS = shardReadsOnFakeStore(Rejection)
const DECISION_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)

const NOW = new Date('2026-11-03T12:00:00.000Z')
const HOURS = 8

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function bench(): { parts: ModeParts, onBus: <T>(read: (db: DatabaseSync) => T) => T } {
  const root = mkdtempSync(path.join(tmpdir(), 'shardscope-'))
  roots.push(root)
  const busDb = path.join(root, 'bus', 'bus.db')
  mkdirSync(path.dirname(busDb), { recursive: true })
  const onBus = <T>(read: (db: DatabaseSync) => T): T => {
    const db = openBus(busDb)
    try {
      return read(db)
    }
    finally {
      db.close()
    }
  }
  const channel = path.join(root, 'answers')
  sayToOwnerChannel(channel, ghostProtocolWord(HOURS), NOW)
  return {
    onBus,
    parts: {
      busDir: path.join(root, 'bus', 'workers'),
      channel,
      now: () => NOW,
      uuid: () => 'shard-1',
      record: event => onBus(db => appendEvent(db, event)),
      activeWindows: now => onBus(db => activeWindowShards(db, RULE_READS, now)),
      addDecision: decisionsAdderOpeningTheBus(decisionsDisk, busDb, () => NOW, (_busPath, work) => onBus(db => work(decisionRepositoryOf(db, DECISION_READS)))),
      decisionsText: busDecisionsText(busDb),
    },
  }
}

describe('shardscope: the ghost-protocol shard lets the window answer card questions', () => {
  it(`ghost-protocol issues a ${DECISIONS_SCOPE} shard, which the regex witness selects as ghost-protocol issues a mergedecisions shard`, () => {
    const { parts, onBus } = bench()
    const parsed = startCommandOf(['--mode', 'ghost-protocol', '--hours', String(HOURS)])
    if (parsed === null || parsed.kind === 'start')
      throw new Error('ghost-protocol is not a mode command')

    const result = runMode(parsed, parts)

    expect(result.exitCode, result.stderr.join('\n')).toBe(0)
    expect(onBus(db => activeWindowShards(db, RULE_READS, NOW)).map(shard => shard.scope)).toEqual([DECISIONS_SCOPE])
    expect(onBus(db => activeDecisionsShard(db, RULE_READS, NOW))?.id).toBe('shard-1')
    expect(result.stdout.join('\n')).toContain(`scope ${DECISIONS_SCOPE}`)
  })
})
