import type { ModeParts } from '../../supervisor/start-process.js'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { ghostProtocolWord } from '../../core/command-registry/owner-commands.js'
import { Rejection } from '../../core/events/stored-event.js'
import { decisionRepositoryOf } from '../../core/repositories/decision-repository.js'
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

function ghostProtocol(parts: ModeParts) {
  const parsed = startCommandOf(['--mode', 'ghost-protocol', '--hours', String(HOURS)])
  if (parsed === null || parsed.kind === 'start')
    throw new Error('ghost-protocol is not a mode command')
  return runMode(parsed, parts)
}

function decided(parts: ModeParts, ...queues: string[]): void {
  for (const queue of queues)
    expect(parts.addDecision(['--standing', `[owner] allow-live ${queue}`]).code).toBe(0)
}

describe('shardscope:the ghost-protocol shard lets the window answer card questions', () => {
  it(`ghost-protocol issues a ${DECISIONS_SCOPE} shard, which the regex witness selects as ghost-protocol issues a mergedecisions shard`, () => {
    const { parts, onBus } = bench()

    const result = ghostProtocol(parts)

    expect(result.exitCode, result.stderr.join('\n')).toBe(0)
    expect(onBus(db => activeWindowShards(db, RULE_READS, NOW)).map(shard => shard.scope)).toEqual([DECISIONS_SCOPE])
    expect(onBus(db => activeDecisionsShard(db, RULE_READS, NOW))?.id).toBe('shard-1')
    expect(result.stdout.join('\n')).toContain(`scope ${DECISIONS_SCOPE}`)
  })

  it('ghost-protocol under an allow-live decision already in force writes no decision and prints one already-in-force line and no refused line', () => {
    const { parts } = bench()
    decided(parts, 'merge', 'launch', 'update')
    const before = parts.decisionsText()

    const result = ghostProtocol(parts)

    const printed = [...result.stdout, ...result.stderr]
    expect(result.exitCode, result.stderr.join('\n')).toBe(0)
    expect(parts.decisionsText()).toBe(before)
    expect(printed.filter(line => line.includes('already in force'))).toEqual([expect.stringMatching(/allow-live already in force: D-1, D-3$/)])
    expect(printed.filter(line => line.includes('refused'))).toEqual([])
  })

  it('ghost-protocol with only one queue already live reuses its decision and writes the other', () => {
    const { parts } = bench()
    decided(parts, 'merge')

    const result = ghostProtocol(parts)

    expect(result.exitCode, result.stderr.join('\n')).toBe(0)
    expect(result.stdout.filter(line => line.includes('already in force'))).toEqual([expect.stringMatching(/: D-1$/)])
    expect(parts.decisionsText().match(/allow-live merge/g)).toHaveLength(1)
    expect(parts.decisionsText()).toMatch(/D-2 .*allow-live update · until /)
  })

  it('ghost-protocol with no allow-live decision in force prints no already-in-force line', () => {
    const { parts } = bench()

    const result = ghostProtocol(parts)

    expect(result.stdout.join('\n')).not.toContain('already in force')
    expect(parts.decisionsText()).toMatch(/allow-live merge · until /)
  })
})
