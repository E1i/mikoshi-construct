import type { WaitGround } from '../../core/ports/bus-contract.js'
import type { OwnerWaitClass, RecordedEvent, RecordedWait } from './owner-waits-replay.js'
import { describe, expect, it } from 'vitest'
import { riskOf } from '../../../src/card/risk.js'
import { WEIGHTS_PATH } from '../../ci/weights-law.js'
import { windowDecisionOf as decisionUnder, ownersAuthorityUnder, RECOMPUTED_TABLE_DECIDED_BY_THE_WINDOW, unpatchedFileOf, WIDEN_DECIDED_BY_THE_WINDOW } from '../../core/ports/bus-contract.js'
import { namedPathsIn } from '../../intake/card-closure.js'
import { CLIENT_DIR, SANDBOX_UNMET, sessionSandbox } from '../../nodes/launch/sandbox-contract.js'
import { opensAWaitForTheOwner, opensOwnerWait, recordedWaits, replayOwnerWaits } from './owner-waits-replay.js'

const ownersAuthorityOver = ownersAuthorityUnder(file => riskOf(file).level)

function windowDecisionOf(ground: WaitGround): string | null {
  return decisionUnder(ground, ownersAuthorityOver)
}

const DECISION_CLASSES: readonly OwnerWaitClass[] = ['design', 'owner-boundary', 'round-limit']
const DECISION_WAITS_AFTER_2879 = 19
const SHARD_RENEWALS = 4
const STILL_THE_OWNERS: readonly string[] = ['Q1091', 'Q1092', 'Q1104', 'W17029404', 'Q1135', 'Q1139', 'W17049025', 'Q1152', 'Q1166', 'Q1168', 'Q1174', 'Q1188', 'Q1191']
const DENIED_WRITE = /may not write (?<file>\S+) \(Edit refused/
const REDACTED_CLIENT_DIR = '<client-dir>/'

function textOf(wait: RecordedWait): string {
  return String(wait.event.payload.text ?? '')
}

const BUS_WIDEN = /^card #\d+ asks to widen its touches: /
const ANSWER_OUTSIDE = /left changes to (?<paths>.+?), outside the touches and creates the card was admitted with/

function widenOf(wait: RecordedWait): string[] | null {
  const text = textOf(wait)
  if (wait.event.payload.need === 'command' && BUS_WIDEN.test(text))
    return namedPathsIn(text)
  const outside = ANSWER_OUTSIDE.exec(text)?.groups?.paths
  return outside === undefined ? null : namedPathsIn(outside)
}

function namesOnlyPathsOutsideTheOwnersAuthority(wait: RecordedWait): boolean {
  const widen = widenOf(wait)
  return widen !== null && !widen.some(ownersAuthorityOver)
}

function leftToTheWindow(wait: RecordedWait, decision: string): RecordedEvent {
  return { ...wait.event, payload: { ...wait.event.payload, decision } }
}

function launchRefusal(wait: RecordedWait): RecordedEvent | null {
  const file = DENIED_WRITE.exec(textOf(wait))?.groups?.file?.replace(REDACTED_CLIENT_DIR, `${CLIENT_DIR}/`)
  if (file === undefined)
    return null
  const verdict = sessionSandbox(wait.event.cardId!, { touches: [file], creates: [], closure: null })
  return verdict.kind !== 'refused' ? null : { ...wait.event, type: 'card.stopped', pr: null, dedupeKey: `card.stopped:${SANDBOX_UNMET}:${wait.wait}`, payload: { reason: 'fault', detail: `${SANDBOX_UNMET}: ${verdict.reason}` } }
}

function groundOf(wait: RecordedWait): WaitGround | null {
  const widen = wait.class === 'touches' ? widenOf(wait) : null
  if (widen !== null)
    return { kind: 'widen', paths: widen }
  const unpatched = wait.class === 'sandbox' ? unpatchedFileOf('unsandboxed_command', textOf(wait)) : null
  return unpatched === WEIGHTS_PATH ? { kind: 'recomputed-table', file: unpatched } : null
}

function throughTodaysRule(wait: RecordedWait): readonly RecordedEvent[] {
  const refused = wait.class === 'sandbox' ? launchRefusal(wait) : null
  if (refused !== null)
    return [refused]
  const ground = groundOf(wait)
  const decision = ground === null ? null : windowDecisionOf(ground)
  return decision === null ? [wait.event] : [leftToTheWindow(wait, decision)]
}

describe('the owner waits since 2026-12-05 17:00Z, replayed through the one rule that leaves to the window what is not the owner\'s authority', () => {
  const waits = recordedWaits()
  const replay = replayOwnerWaits(waits, throughTodaysRule, opensAWaitForTheOwner)
  const stillOpen = new Set(replay.stillOpen)

  it('opens no owner wait for a touches widen that names no R1 path and not the security invariants', () => {
    const open = waits.filter(wait => wait.class === 'touches' && stillOpen.has(wait.wait))
    expect(open.filter(namesOnlyPathsOutsideTheOwnersAuthority).map(wait => wait.wait)).toEqual([])
    expect(open.map(wait => wait.wait)).toEqual(STILL_THE_OWNERS)
  })

  it('opens no owner wait for the sandbox', () => {
    expect(replay.classes.sandbox).toEqual({ recorded: 4, open: 0 })
  })

  it('keeps the shard renewals as the owner\'s authority', () => {
    expect(replay.classes['shard-renewal']).toEqual({ recorded: SHARD_RENEWALS, open: SHARD_RENEWALS })
  })

  it('keeps the decision waits at or below the 19 measured after #2879', () => {
    const decisions = DECISION_CLASSES.reduce((sum, name) => sum + replay.classes[name].open, 0)
    expect(decisions).toBeLessThanOrEqual(DECISION_WAITS_AFTER_2879)
  })
})

describe('a wait opened with a decision named', () => {
  it('is a wait for the window: it opens a wait, and none for the owner', () => {
    const opened = { type: 'owner.wait.opened', data: { decision: WIDEN_DECIDED_BY_THE_WINDOW } }
    expect([opensOwnerWait(opened), opensAWaitForTheOwner(opened)]).toEqual([true, false])
    expect(opensAWaitForTheOwner({ type: 'owner.wait.opened', data: { decision: '' } })).toBe(true)
    expect(opensAWaitForTheOwner({ type: 'card.waiting', data: null })).toBe(true)
  })
})

describe('the one rule over a wait\'s ground', () => {
  it('leaves a widen outside R1 and the security invariants to the window under D-441', () => {
    expect(windowDecisionOf({ kind: 'widen', paths: ['scripts/supervisor/composition.ts', 'scripts/core/layout/factory-paths.ts'] })).toBe(WIDEN_DECIDED_BY_THE_WINDOW)
  })

  it('keeps a widen to the security invariants or to an R1 path the owner\'s', () => {
    expect(windowDecisionOf({ kind: 'widen', paths: ['scripts/core/queue.ts', 'architecture/security-invariants.md'] })).toBeNull()
    expect(windowDecisionOf({ kind: 'widen', paths: ['scripts/nodes/merge/merge-executor.ts'] })).toBeNull()
  })

  it('leaves the table the bus recomputes to the window under D-600', () => {
    expect(windowDecisionOf({ kind: 'recomputed-table', file: WEIGHTS_PATH })).toBe(RECOMPUTED_TABLE_DECIDED_BY_THE_WINDOW)
  })

  it('reads the unpatched file only off an unsandboxed-command denial', () => {
    const detail = `GitHub gives no patch for ${WEIGHTS_PATH}, so whether it adds a command outside the sandbox is unknown, and it stays the owner's`
    expect(unpatchedFileOf('unsandboxed_command', detail)).toBe(WEIGHTS_PATH)
    expect(unpatchedFileOf('ratchet_grows', detail)).toBeNull()
    expect(unpatchedFileOf('unsandboxed_command', 'the diff of x.ts adds spawn')).toBeNull()
  })
})
