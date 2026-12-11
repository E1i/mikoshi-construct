import type { RecordedEvent, RecordedWait } from './owner-waits-replay.js'
import { describe, expect, it } from 'vitest'
import { CLIENT_DENIED_WRITES, CLIENT_DIR, SANDBOX_UNMET, sessionSandbox } from '../../nodes/launch/sandbox-contract.js'
import { recordedWaits, replayOwnerWaits } from './owner-waits-replay.js'

const REDACTED_CLIENT_DIR = '<client-dir>/'
const MERGE_POLICY_ACTOR = 'policy'
const DENIED_WRITE = /may not write (?<file>\S+) \(Edit refused/

function textOf(wait: RecordedWait): string {
  return String(wait.event.payload.text ?? '')
}

function deniedWriteOf(wait: RecordedWait): string | null {
  const file = DENIED_WRITE.exec(textOf(wait))?.groups?.file
  return file === undefined ? null : file.replace(REDACTED_CLIENT_DIR, `${CLIENT_DIR}/`)
}

const SETTINGS = CLIENT_DENIED_WRITES[0]!

function launchRefusal(wait: RecordedWait, file: string): RecordedEvent | null {
  const verdict = sessionSandbox(wait.event.cardId!, { touches: [file], creates: [], closure: null })
  if (verdict.kind !== 'refused')
    return null
  return { ...wait.event, type: 'card.stopped', pr: null, dedupeKey: `card.stopped:${SANDBOX_UNMET}:${wait.wait}`, payload: { reason: 'fault', detail: `${SANDBOX_UNMET}: ${verdict.reason}`, paths: verdict.paths } }
}

function throughTheSandboxContract(wait: RecordedWait): readonly RecordedEvent[] {
  if (wait.class !== 'sandbox')
    return [wait.event]
  const denied = deniedWriteOf(wait)
  const refusal = denied === null ? null : launchRefusal(wait, denied)
  return refusal === null ? [wait.event] : [refusal]
}

describe('the owner waits since 2026-12-05 17:00Z, replayed through the sandbox the launch derives from the card contract', () => {
  const waits = recordedWaits()
  const sandbox = waits.filter(wait => wait.class === 'sandbox')

  it('holds the four sandbox waits the evidence names, all mechanical', () => {
    expect(waits).toHaveLength(120)
    expect(sandbox.map(wait => wait.wait)).toEqual(['Q1077', 'Q1083', 'Q1103', 'Q1118'])
    expect(sandbox.every(wait => wait.mechanical)).toBe(true)
  })

  it('opens every one of them on today\'s route', () => {
    expect(replayOwnerWaits(waits).classes.sandbox).toEqual({ recorded: 4, open: 4 })
  })

  it('refuses at launch, with its reason, the write the client denies, and leaves the merge-time waits the launch never sees', () => {
    const replay = replayOwnerWaits(waits, throughTheSandboxContract)
    expect(replay.classes.sandbox).toEqual({ recorded: 4, open: 3 })
    const q1083 = sandbox.find(wait => wait.wait === 'Q1083')!
    expect(deniedWriteOf(q1083)).toBe(SETTINGS)
    expect(throughTheSandboxContract(q1083)).toMatchObject([{ type: 'card.stopped', cardId: 2740, payload: { paths: [SETTINGS] } }])
    const mergeTime = sandbox.filter(wait => wait.event.actor === MERGE_POLICY_ACTOR).map(wait => wait.wait)
    expect(mergeTime).toEqual(['Q1077', 'Q1103', 'Q1118'])
    expect(replay.stillOpen.filter(wait => sandbox.some(each => each.wait === wait))).toEqual(mergeTime)
    for (const name of ['touches', 'dead-end-route', 'shard-renewal', 'owner-boundary', 'design', 'round-limit'] as const)
      expect(replay.classes[name], name).toEqual(replayOwnerWaits(waits).classes[name])
  })
})
