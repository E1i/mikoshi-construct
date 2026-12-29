import type { CardStarter, LaunchParts, LaunchTechnicalReason } from '../../nodes/launch/launch-executor.js'
import type { MergePartition } from '../../nodes/merge/merge-candidates.js'
import type { Refusal } from '../../ports/client/contract.js'
import type { IsolationReader } from '../../ports/isolation.js'
import type { FakeWaitLiftProduct } from './bus-fake.js'
import type { MergeBench } from './merge-bench.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { HOLD_RECHECK_MS } from '../../core/card/card-hold.js'
import { BOARD_ALARM, BOARD_ALARM_CLEARED, CARD_ADMITTED, CARD_STARTED, CARD_STOPPED, MERGE_DONE, POLICY_DENIED, REVIEW_RECORDED, SCOPE_WIDENED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { mergedCards, all as pullRequests } from '../../core/pr/pr-readings.js'
import { cardBodyReadsOf } from '../../core/repositories/card-body-repository.js'
import { cardContract } from '../../intake/card-contract.js'
import { HELD_TREE_CHANGED, LAUNCH_REFUSAL_LIFTS_ITSELF, LaunchExecutor } from '../../nodes/launch/launch-executor.js'
import { SANDBOX_UNMET } from '../../nodes/launch/sandbox-contract.js'
import { MERGE_REFUSAL_LIFTS, READY_UNMERGED, READY_UNMERGED_AFTER_MS } from '../../nodes/merge/merge-candidates.js'
import { HEAD_OUTSIDE_TOUCHES } from '../../nodes/merge/merge-executor.js'
import { CLIENT_REFUSED, ClientPort } from '../../ports/client/index.js'
import { DISK_FLOOR_BYTES } from '../../ports/disk.js'
import { AlarmClears, LAUNCH_REFUSAL_ALARMS, OUTSIDE_TOUCHES_CAUSE, READY_UNMERGED_ALARM } from '../../supervisor/alarm-clears.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { WAIT_LIFT_ACTOR } from '../../supervisor/wait-lifts.js'
import { claudeClient } from '../client/claude-client.js'
import { busOnFakeStore, waitLiftPartsOnFakeStore } from './bus-fake.js'
import { sha } from './github-fake.js'
import { cardBusOnTheFake, cardTransitionsOnTheFake, eventsOf, LAUNCH_BUS, liveBench, projectionsOnTheFake } from './merge-bench.js'
import { mergeSkipsOf, raiseReadyUnmergedOf } from './merge-detection.js'

const { appendEvent, leaseNext, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const CARD = 1495
const PR = CARD - 100
const OTHER_CARD = CARD + 1
const HEAD = sha('a')
const TOUCHED = 'scripts/a.ts'
const OUTSIDE = ['scripts/z.ts', 'package.json']
const SWEEP: FakeWaitLiftProduct = { cardsOf: cardBusOnTheFake, holdsOf: cardBusOnTheFake, mergedCards, decisionsAt: () => [], pathsOutsideTheBody: () => [], launchGenerationOf: () => null }

const benches: MergeBench[] = []
let sequence = 0

afterEach(() => {
  for (const made of benches.splice(0))
    made.close()
})

function put(made: MergeBench, type: string, payload: Record<string, unknown>, on: { card?: number, pr?: number, head?: string } = {}): void {
  sequence += 1
  appendEvent(made.db, { ts: made.clock.now().toISOString(), type, actor: 'worker:fixture:1', cardId: on.card ?? CARD, pr: on.pr ?? null, head: on.head ?? null, dedupeKey: `${type}:fixture:${sequence}`, payload, legacy: false })
  reduce(made.db, 'pending', projectionsOnTheFake())
}

function admit(made: MergeBench, touches: readonly string[], card = CARD): void {
  const generation = `body-${sequence + 1}`
  const text = `card: #${card} refused [implement/netwatch/S/cheap/auto] · depends — · blocks —\nbranch: feat/refused-${card}\ntouches: ${touches.join(', ')}\ncontinue: stop\nwho: shift\n\nDo it, ${generation}.\n`
  put(made, CARD_ADMITTED, { card: `#${card}`, lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: generation, text, textSha: textSha(text), bodySha: generation }, { card })
}

function room(files: readonly string[]): MergeBench {
  const made = liveBench()
  benches.push(made)
  admit(made, [TOUCHED])
  made.gitHub.open({ number: PR, review: 'success', files: [...files] })
  made.tick()
  return made
}

function refusedOutside(): MergeBench {
  const made = room([TOUCHED, ...OUTSIDE])
  refuseTheMerge(made)
  return made
}

function refuseTheMerge(made: MergeBench): void {
  expect(made.merge(made.lease()!)).toMatchObject({ kind: 'denied', denial: { reason: HEAD_OUTSIDE_TOUCHES }, next: 'queued' })
}

function recheck(made: MergeBench): void {
  made.clock.advance(HOLD_RECHECK_MS)
  made.tick()
}

function skipsOf(made: MergeBench): MergePartition {
  return mergeSkipsOf(made.db, made.clock.now().toISOString())
}

interface Alarm {
  card_id: number
  pr: number | null
  head: string | null
  dedupe_key: string
  payload: Record<string, unknown>
}

function alarmsOf(made: MergeBench): Alarm[] {
  return made.db.prepare('SELECT card_id, pr, head, dedupe_key, payload FROM events WHERE type = ? ORDER BY id').all(BOARD_ALARM).map(row => ({ ...row, payload: JSON.parse(String(row.payload)) as unknown }) as Alarm)
}

function raised(made: MergeBench): Alarm[] {
  const logged: string[] = []
  raiseReadyUnmergedOf(made.db, made.clock.now().toISOString(), { actor: 'worker:merge:node-1', append: event => appendEvent(made.db, event as Parameters<typeof appendEvent>[1]), log: line => logged.push(line) })
  expect(logged).toEqual([])
  return alarmsOf(made)
}

function swept(made: MergeBench): string[] {
  const { waits } = waitLiftPartsOnFakeStore(Rejection, made.db, made.clock.now, SWEEP)
  return new AlarmClears(waits, WAIT_LIFT_ACTOR).step(made.clock.now().toISOString())
}

function refusingStarter(reason: LaunchTechnicalReason, paths?: string[]): CardStarter {
  return { start: () => ({ kind: 'refused', denial: { kind: 'technical', reason, detail: `the start of ${CARD} is refused`, ...(paths === undefined ? {} : { paths }) } }), stop: () => {} }
}

function refusedLaunch(reason: LaunchTechnicalReason, paths?: string[], parts: Partial<LaunchParts> = {}): MergeBench {
  const made = liveBench()
  benches.push(made)
  admit(made, [TOUCHED])
  made.tick()
  const executor = new LaunchExecutor({
    launches: LAUNCH_BUS.launches(made.db),
    env: {},
    cards: cardTransitionsOnTheFake(),
    silentMs: SILENT_MS,
    starter: refusingStarter(reason, paths),
    clock: made.clock.now,
    disk: () => ({ bavail: 1, bsize: DISK_FLOOR_BYTES }),
    isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }),
    ...parts,
  })
  const lease = leaseNext(made.db, pullRequests(made.db), made.clock.now().toISOString(), 'launch', 'worker:launch:worker-1')
  expect(executor.launch(lease!)).toMatchObject({ kind: 'denied', denial: { reason } })
  return made
}

describe('a merge refusal that does not lift itself wakes the window', () => {
  it('a merge refused with outside_touches raises one alarm at once that names the paths, while its task waits in the queue', () => {
    const made = refusedOutside()
    expect(made.db.prepare('SELECT state FROM tasks WHERE queue = ? AND pr = ?').get('merge', PR)).toMatchObject({ state: 'queued' })

    const [denied] = eventsOf(made.db, POLICY_DENIED)
    expect(denied).toMatchObject({ reason: HEAD_OUTSIDE_TOUCHES, paths: OUTSIDE })
    expect(skipsOf(made)).toMatchObject({ candidates: [], skips: [{ pr: PR, cardId: CARD, head: HEAD, reason: HEAD_OUTSIDE_TOUCHES, detail: denied!.detail }] })
    const alarms = raised(made)
    expect(alarms).toEqual([{
      card_id: CARD,
      pr: PR,
      head: HEAD,
      dedupe_key: expect.stringMatching(new RegExp(`^${BOARD_ALARM}:${READY_UNMERGED}:${PR}:${HEAD}:${HEAD_OUTSIDE_TOUCHES}:admission-\\d+:package\\.json:scripts/z\\.ts$`)),
      payload: { reason: READY_UNMERGED, cause: HEAD_OUTSIDE_TOUCHES, detail: denied!.detail, paths: ['package.json', 'scripts/z.ts'] },
    }])
    for (const path of OUTSIDE)
      expect(alarms[0]!.payload.detail).toContain(path)
  })

  it('the recheck of the same refusal adds no second alarm, and another set of paths on the same head raises its own', () => {
    const made = refusedOutside()
    const first = raised(made)
    expect(first).toHaveLength(1)

    recheck(made)
    refuseTheMerge(made)
    expect(eventsOf(made.db, POLICY_DENIED)).toHaveLength(2)
    expect(raised(made)).toEqual(first)

    put(made, SCOPE_WIDENED, { paths: ['package.json'], admission: cardContract(cardBodyReadsOf(made.db), cardBusOnTheFake(made.db), CARD)!.admissionEventId, detail: 'in the concept of the card' }, { pr: PR })
    recheck(made)
    refuseTheMerge(made)
    const both = raised(made)
    expect(both).toHaveLength(2)
    expect(both[1]).toMatchObject({ head: HEAD, payload: { cause: HEAD_OUTSIDE_TOUCHES, paths: ['scripts/z.ts'] } })
  })

  it('a refusal that lifts itself raises no alarm before the ready_unmerged limit', () => {
    const made = room([TOUCHED])
    const passedAt = made.clock.now().getTime()
    put(made, REVIEW_RECORDED, { head: HEAD, verdict: 'pass', findings: [] }, { pr: PR, head: HEAD })
    const liftThemselves = Object.entries(MERGE_REFUSAL_LIFTS).filter(([, lift]) => lift === 'itself').map(([reason]) => reason)
    expect(Object.keys(MERGE_REFUSAL_LIFTS).filter(reason => !liftThemselves.includes(reason))).toEqual([HEAD_OUTSIDE_TOUCHES, 'wrong_base'])
    for (const reason of [...liftThemselves, 'constructor']) {
      put(made, POLICY_DENIED, { command: 'merge', reason, detail: reason }, { pr: PR, head: HEAD })
      expect(skipsOf(made).skips.filter(skip => skip.refusal !== undefined), reason).toEqual([])
      expect(raised(made), reason).toEqual([])
    }

    made.clock.advance(passedAt + READY_UNMERGED_AFTER_MS - made.clock.now().getTime())
    expect(raised(made)).toEqual([])
    made.clock.advance(1)
    expect(raised(made)).toMatchObject([{ dedupe_key: `${BOARD_ALARM}:${READY_UNMERGED}:${PR}:${HEAD}:needs_update`, payload: { reason: READY_UNMERGED } }])
  })

  it('an amend of the card clears the alarm of its refusal and the pull request is a candidate again', () => {
    const made = refusedOutside()
    const [alarm] = raised(made)
    expect(swept(made)).toEqual([])

    admit(made, [TOUCHED, ...OUTSIDE])

    expect(swept(made)).toEqual([expect.stringMatching(new RegExp(`cleared: card #${CARD} was admitted again$`))])
    expect(swept(made)).toEqual([])
    expect(eventsOf(made.db, BOARD_ALARM_CLEARED)).toEqual([{ reason: READY_UNMERGED, alarm: alarm!.dedupe_key }])
    expect(skipsOf(made)).toMatchObject({ candidates: [{ pr: PR, cardId: CARD }], skips: [] })
    expect(raised(made)).toEqual([alarm])
    recheck(made)
    expect(made.merge(made.lease()!)).toMatchObject({ kind: 'merged' })
    expect(raised(made)).toEqual([alarm])
  })

  it('an amend that covers no refused path wakes the window again once the merge is refused again', () => {
    const made = refusedOutside()
    raised(made)
    admit(made, [TOUCHED, 'scripts/other.ts'])
    expect(swept(made)).toHaveLength(1)
    expect(raised(made)).toHaveLength(1)

    recheck(made)
    refuseTheMerge(made)
    const again = raised(made)
    expect(again).toHaveLength(2)
    expect(again[1]!.payload.paths).toEqual(again[0]!.payload.paths)
    expect(swept(made)).toEqual([])
  })

  it('a merge refused with wrong_base raises one alarm that an amend does not clear', () => {
    const made = room([TOUCHED])
    const lease = made.lease()!
    made.gitHub.open({ number: PR, review: 'success', files: [TOUCHED], base: 'develop' })
    expect(made.merge(lease)).toMatchObject({ kind: 'denied', denial: { reason: 'wrong_base' } })

    const alarms = raised(made)
    expect(alarms).toMatchObject([{ dedupe_key: `${BOARD_ALARM}:${READY_UNMERGED}:${PR}:${HEAD}:wrong_base`, payload: { cause: 'wrong_base', detail: `#${PR} targets develop, not main`, paths: [] } }])
    admit(made, [TOUCHED, 'scripts/other.ts'])
    expect(swept(made)).toEqual([])
  })

  it('a pull request that is closed, merged or merged on its head raises no alarm for its standing refusal', () => {
    const endings: [string, string, (made: MergeBench) => void][] = [
      ['closed', 'closed', made => made.gitHub.close(PR, false)],
      ['merged', 'merged', made => made.gitHub.close(PR, true)],
      ['merged on its head', 'open', made => put(made, MERGE_DONE, { sha: sha('c') }, { pr: PR, head: HEAD })],
    ]
    for (const [ending, state, end] of endings) {
      const made = refusedOutside()
      expect(skipsOf(made).skips, ending).toHaveLength(1)
      end(made)
      recheck(made)
      expect(pullRequests(made.db), ending).toMatchObject([{ pr: PR, head: HEAD, state }])
      expect(skipsOf(made).skips, ending).toEqual([])
      expect(raised(made), ending).toEqual([])
    }
  })

  it('the admission of another card neither ends the refusal of this card nor clears its alarm', () => {
    const made = refusedOutside()
    const before = skipsOf(made).skips
    expect(before).toHaveLength(1)

    admit(made, [TOUCHED, ...OUTSIDE], OTHER_CARD)
    expect(skipsOf(made).skips).toEqual(before)
    const alarms = raised(made)
    expect(alarms).toHaveLength(1)

    admit(made, ['scripts/other.ts'], OTHER_CARD)
    expect(swept(made)).toEqual([])
    expect(raised(made)).toEqual(alarms)
  })

  it('only the latest merge refusal of the current head counts, with or without a review pass', () => {
    const made = liveBench()
    benches.push(made)
    admit(made, [TOUCHED])
    made.gitHub.open({ number: PR, files: [TOUCHED] })
    made.tick()
    const denied = (command: string, reason: string, head = HEAD): void => put(made, POLICY_DENIED, { command, reason, detail: `${command} ${reason}`, paths: ['b.ts'] }, { pr: PR, head })

    denied('answer', HEAD_OUTSIDE_TOUCHES)
    denied('merge', HEAD_OUTSIDE_TOUCHES, sha('b'))
    expect(skipsOf(made).skips).toEqual([])
    denied('merge', HEAD_OUTSIDE_TOUCHES)
    denied('answer', 'needs_update')
    expect(skipsOf(made).skips).toMatchObject([{ pr: PR, detail: `merge ${HEAD_OUTSIDE_TOUCHES}`, refusal: { lift: 'amend', paths: ['b.ts'] } }])
    denied('merge', 'needs_update')
    expect(skipsOf(made).skips).toEqual([])
  })
})

describe('a launch refusal that does not lift itself wakes the window', () => {
  const SKILL = '.claude/skills/intake/SKILL.md'

  it('a launch refused with sandbox_unmet stops the card and raises one alarm that names the paths', () => {
    const made = refusedLaunch(SANDBOX_UNMET, [SKILL])
    const { task_key: taskKey } = made.db.prepare('SELECT task_key FROM tasks WHERE queue = ? AND card_id = ?').get('launch', CARD) as { task_key: string }

    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([{ reason: 'fault', detail: `${SANDBOX_UNMET}: the start of ${CARD} is refused`, paths: [SKILL] }])
    expect(alarmsOf(made)).toEqual([{ card_id: CARD, pr: null, head: null, dedupe_key: `${BOARD_ALARM}:${SANDBOX_UNMET}:${taskKey}`, payload: { task_key: taskKey, reason: SANDBOX_UNMET, detail: `the start of ${CARD} is refused`, paths: [SKILL] } }])
  })

  it('a launch refused for its client stops the card with its reason', () => {
    const unknown = new ClientPort(claudeClient, () => ({ id: 'no-such-client', model: 'auto' })).clientForRoleIn('/a-repository', 'launch') as Refusal
    const start = vi.fn<CardStarter['start']>()
    const isolation = vi.fn<IsolationReader>()
    const made = refusedLaunch(CLIENT_REFUSED, undefined, { starter: { start, stop: () => {} }, isolation, clientRefusal: () => unknown.reason })
    const detail = `card #${CARD} is not started: ${unknown.reason}`

    expect(unknown.reason).toContain('no client adapter for id "no-such-client"')
    expect(start).not.toHaveBeenCalled()
    expect(isolation).not.toHaveBeenCalled()
    expect(eventsOf(made.db, POLICY_DENIED)).toEqual([{ command: 'launch', kind: 'technical', reason: CLIENT_REFUSED, detail }])
    expect(eventsOf(made.db, CARD_STOPPED)).toEqual([{ reason: 'fault', detail: `${CLIENT_REFUSED}: ${detail}`, paths: [] }])
    expect(alarmsOf(made)).toMatchObject([{ card_id: CARD, payload: { reason: CLIENT_REFUSED, detail } }])
    expect(eventsOf(made.db, CARD_STARTED)).toEqual([])
  })

  it('every launch reason that lifts itself stops no card and raises no alarm', () => {
    const standing = Object.entries(LAUNCH_REFUSAL_LIFTS_ITSELF).filter(([, itself]) => !itself).map(([reason]) => reason)
    expect(standing).toEqual([HELD_TREE_CHANGED, SANDBOX_UNMET, CLIENT_REFUSED])
    for (const reason of Object.keys(LAUNCH_REFUSAL_LIFTS_ITSELF) as LaunchTechnicalReason[]) {
      const made = refusedLaunch(reason)
      expect([eventsOf(made.db, CARD_STOPPED).length, alarmsOf(made).length], reason).toEqual(standing.includes(reason) ? [1, 1] : [0, 0])
    }
  })

  it('an amend or a start of the card clears the alarm of each launch refusal', () => {
    for (const reason of [HELD_TREE_CHANGED, SANDBOX_UNMET, CLIENT_REFUSED] as const) {
      const amended = refusedLaunch(reason, [SKILL])
      admit(amended, [TOUCHED], OTHER_CARD)
      expect(swept(amended), reason).toEqual([])
      admit(amended, [TOUCHED])
      expect(swept(amended), reason).toEqual([expect.stringMatching(/was admitted again$/)])

      const started = refusedLaunch(reason, [SKILL])
      put(started, CARD_STARTED, { session: 's-1', worktree: '/trees/1', branch: `feat/refused-${CARD}`, base: HEAD })
      expect(swept(started), reason).toEqual([expect.stringMatching(new RegExp(`card #${CARD} started$`))])
    }
  })

  it('the reasons the sweep clears are the ones the two nodes write', () => {
    expect([READY_UNMERGED_ALARM, OUTSIDE_TOUCHES_CAUSE, LAUNCH_REFUSAL_ALARMS]).toEqual([READY_UNMERGED, HEAD_OUTSIDE_TOUCHES, [HELD_TREE_CHANGED, SANDBOX_UNMET, CLIENT_REFUSED]])
  })
})
