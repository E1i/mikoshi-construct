import type { SeedEvent } from '../../../tests/board/bus-fixture.js'
import type { LawCell, LawId, SiteBeyondNodes } from '../../nodes/laws.js'
import type { GitHub } from '../../ports/github.js'
import type { CardActivity } from '../../window/watch.js'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { witnessFieldsLine, witnessText } from '../../../src/card/witness-fields.js'
import { ABANDONED_TITLE } from '../../../src/ci-state.js'
import { readAttachRecord } from '../../../src/commands/attach/record.js'
import { untransferred, WITNESS_TRANSFER_IS_NO_DOWNGRADE, witnessTransferIsNoDowngrade } from '../../../src/commands/intake/admit-witnesses.js'
import { runAdmit } from '../../../src/commands/intake/admit.js'
import { waitRecordText } from '../../../src/commands/intake/index.js'
import { writeBus } from '../../../tests/board/bus-fixture.js'
import { lawsSection } from '../../contract/factory/laws.js'
import { lawGapNumbers, readRatchet } from '../../contract/ratchet.js'
import { CARD_OBSTACLES, CARD_STARTED, CARD_WAITING, SESSION_HEARTBEAT, WINDOW_HEARTBEAT } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { FACTORY_WORKERS } from '../../core/layout/factory-paths.js'
import { mergedCards, all as pullRequests } from '../../core/pr/pr-readings.js'
import { TICK_MS } from '../../core/session/cadence.js'
import { ABANDONED_READ_AS_RERUN, gapRows, INFRASTRUCTURE_RETRIED, INTAKE_WAIT_RECORD, INTAKE_WITNESS_TRANSFER, LAW_CELLS, LAW_NODES, LAW_SITES, lawIds, LIVENESS_FROM_TWO_SIGNALS, PULSE_BESIDE_CARD_SILENCE, REVIEW_LIVE_ON_ONE_STALE_SIGNAL, SITES_BEYOND_NODES, sourceOf, WINDOW_BESIDE_SESSIONS, WINDOW_WOKEN_BY_THE_WAIT_AND_ITS_LIFTER } from '../../nodes/laws.js'
import { CI_RERUN_ACTION } from '../../nodes/update/update-action.js'
import { InMemoryDecisions } from '../../policy/decisions/decisions.js'
import { NetWatch } from '../../ports/netwatch.js'
import { InMemoryProcessTable } from '../../ports/process-table.js'
import { requiredCheckOf } from '../../ports/snapshot.js'
import { RUN_SCRIPT } from '../../supervisor/bg.js'
import { recordProcessHeartbeatOn } from '../../supervisor/heartbeat.js'
import { NO_PROGRESS_LINES, StalledSessions } from '../../supervisor/stalled-sessions.js'
import { BUS_ALIVE_MS, STALL_MS, stalledOf } from '../../window/watch.js'
import { printBoardOnTheFake } from '../bus/board-on-fake.js'
import { watchedOn } from '../bus/bound-netwatch.js'
import { busOnFakeStore, keyOf, netWatchBusOnFakeStore, registerFakeQueueFunctions } from '../bus/bus-fake.js'
import { Clock, FakeGitHub, sha } from '../bus/github-fake.js'
import { projectionsOnTheFake, stalledRoundsOnTheFake } from '../bus/merge-bench.js'
import { updateCandidatesOf } from '../bus/update-detection.js'
import { reachesSite } from './law-reach.js'

const { appendEvent, leaseQueued, openBus, queueTask, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const NETWATCH_BUS = { ...netWatchBusOnFakeStore(DatabaseSync, Rejection, pullRequests), recordProcessBeat: recordProcessHeartbeatOn }

const UNREAD_TREES = new InMemoryProcessTable({ cwds: { kind: 'unreadable', why: 'this test reads no card tree' } })

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const NOW = new Date('2026-11-09T15:40:00.000Z')
const MINUTE = 60_000
const STALE_WINDOW_BEAT = '2026-11-07T14:39:00.000Z'
const LIVE_HEADER = 'id="bus-live">bus live<'
const SILENT_SESSION_MINUTES = 120
const BEYOND: readonly SiteBeyondNodes[] = ['netwatch', 'window', 'intake', 'supervisor']
const roots: string[] = []
const LAW_REGISTRY_TELLS_THE_TRUTH = 1814
const CARDS_JUDGED_CLOSED: readonly number[] = [1672, 1754, 1764, 1767, 1777, 1789, 1792, 1794, LAW_REGISTRY_TELLS_THE_TRUTH]

beforeEach(() => {
  vi.stubEnv('BUS_RERUN', '')
})

afterEach(() => {
  vi.unstubAllEnvs()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

interface Witness {
  law: LawId
  run: (site: SiteBeyondNodes) => void
}

function ago(milliseconds: number): string {
  return new Date(NOW.getTime() - milliseconds).toISOString()
}

function boardReadsLive(events: SeedEvent[]): boolean {
  const root = mkdtempSync(path.join(tmpdir(), 'law-sites-'))
  roots.push(root)
  const busPath = writeBus(path.join(root, 'bus.db'), { events })
  const db = new DatabaseSync(busPath)
  try {
    db.exec('ALTER TABLE card_bodies ADD COLUMN admission_event_id INTEGER; ALTER TABLE card_bodies ADD COLUMN text_sha TEXT NOT NULL DEFAULT \'\'')
  }
  finally {
    db.close()
  }
  let html = ''
  printBoardOnTheFake(busPath, NOW, (text) => {
    html += text
  }, path.join(root, 'miko.md'), 'html')
  return html.includes(LIVE_HEADER)
}

function windowBesideSessions(): void {
  const staleWindow: SeedEvent = { ts: STALE_WINDOW_BEAT, type: WINDOW_HEARTBEAT, card: null, payload: JSON.stringify({ session: 'window' }) }
  const session = (beat: string): SeedEvent[] => [
    staleWindow,
    { ts: ago(7 * MINUTE), type: CARD_STARTED, card: 45, payload: JSON.stringify({ session: 's-45' }) },
    { ts: beat, type: SESSION_HEARTBEAT, card: 45, payload: JSON.stringify({ session: 's-45', step: 'launch' }) },
  ]
  if (!boardReadsLive(session(ago(MINUTE))))
    throw new Error('a stale window beat beside a card session beating a minute ago reads the factory down')
  if (boardReadsLive(session(ago(SILENT_SESSION_MINUTES * MINUTE))))
    throw new Error('a stale window beat beside a silent card session reads the factory live')
}

function pulseBesideCardSilence(): void {
  const silent: CardActivity = { cardId: 45, lastEventId: 7, lastType: CARD_STARTED, lastTs: ago(STALL_MS + MINUTE) }
  const speaking: CardActivity = { ...silent, cardId: 46, lastTs: ago(MINUTE) }
  const now = NOW.getTime()
  if (stalledOf([silent, speaking], ago(MINUTE), now).map(card => card.cardId).join() !== '45')
    throw new Error('a fresh netwatch pulse beside a silent card does not read that card stalled')
  if (stalledOf([silent], ago(BUS_ALIVE_MS + MINUTE), now).length !== 0)
    throw new Error('a silent card reads stalled while the netwatch pulse is stale too')
  if (stalledOf([silent], undefined, now).length !== 0)
    throw new Error('a silent card reads stalled with no netwatch pulse at all')
}

function abandonedReadAsRerun(): void {
  const root = mkdtempSync(path.join(tmpdir(), 'law-sites-z2-'))
  roots.push(root)
  const db = openBus(path.join(root, 'bus.db'))
  try {
    const gitHub = new FakeGitHub()
    const clock = new Clock()
    const abandonedHead = sha('a')
    const client: GitHub = (endpoint) => {
      const annotations = /check-runs\/(\d+)\/annotations$/.exec(endpoint)
      if (annotations !== null)
        return { status: 200, headers: {}, body: [{ title: annotations[1] === '1' ? ABANDONED_TITLE : 'CI / required is red' }] }
      const response = gitHub.client(endpoint)
      const head = /\/commits\/([0-9a-f]{40})\/check-runs/.exec(endpoint)?.[1]
      if (head === undefined)
        return response
      const id = head === abandonedHead ? 1 : 2
      const body = response.body as { check_runs: { name: string, conclusion: string | null }[] }
      return { ...response, body: { check_runs: body.check_runs.map(check => check.name === 'required' && check.conclusion === 'failure' ? { ...check, id, output: { annotations_count: 1, annotations_url: `https://api.github.com/repos/{owner}/{repo}/check-runs/${id}/annotations` } } : check) } }
    }
    registerFakeQueueFunctions(Rejection, db, mergedCards)
    const netWatch = new NetWatch(NETWATCH_BUS, ...watchedOn(NETWATCH_BUS, db), client, clock.now, RUN_SCRIPT, () => requiredCheckOf(readAttachRecord))
    const tick = (): void => {
      netWatch.poll()
      reduce(db, 'pending', projectionsOnTheFake())
    }
    tick()
    clock.advance(TICK_MS)
    gitHub.open({ number: 1493, head: abandonedHead, required: 'failure', failed: [] })
    gitHub.open({ number: 1494, head: sha('b'), required: 'failure', failed: [] })
    tick()
    const rerunDueOn = (pr: number, head: string): boolean => updateCandidatesOf(db, clock.now().toISOString()).some(task => task.pr === pr && task.head === head && task.action === CI_RERUN_ACTION)
    if (!rerunDueOn(1493, abandonedHead))
      throw new Error('netwatch read a required red only from abandoned jobs as a defect, not a rerun due')
    if (rerunDueOn(1494, sha('b')))
      throw new Error('netwatch read a required red with no abandoned annotation as a rerun due')
  }
  finally {
    db.close()
  }
}

function reviewLiveOnOneStaleSignal(): void {
  const root = mkdtempSync(path.join(tmpdir(), 'law-sites-z7-'))
  roots.push(root)
  const db = openBus(path.join(root, 'bus.db'))
  try {
    const leasedAt = NOW.getTime()
    const minuteAt = (minutes: number): string => new Date(leasedAt + minutes * MINUTE).toISOString()
    const review = { queue: 'review', cardId: 1787, pr: 1527, head: 'c'.repeat(40) } as const
    queueTask(db, minuteAt(0), review)
    const lease = leaseQueued(db, minuteAt(0), keyOf(review), 'worker:review:worker-1')!
    const line = NO_PROGRESS_LINES.review / MINUTE
    for (let minute = 1; minute <= line + 1; minute++)
      appendEvent(db, { ts: minuteAt(minute), type: SESSION_HEARTBEAT, actor: 'worker:review:worker-1', cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${SESSION_HEARTBEAT}:${lease.taskKey}:${lease.leaseGen}:${minute}`, payload: { task_key: lease.taskKey, lease_gen: lease.leaseGen, session: 'review-under-watch', context: 62659 }, legacy: false })
    const stopped: string[] = []
    new StalledSessions(() => new Date(leasedAt + (line + 1.5) * MINUTE), { rounds: stalledRoundsOnTheFake(db), trees: UNREAD_TREES, lifeOf: () => 'live', stop: session => stopped.push(session), spendOf: () => null, pulseOf: () => null }).step()
    if (stopped.length > 0)
      throw new Error('a live review session whose only stale signal is the context reading was sent SIGTERM')
    if ((db.prepare('SELECT state FROM tasks WHERE task_key = ?').get(lease.taskKey) as { state: string }).state !== 'leased')
      throw new Error('a live review session whose only stale signal is the context reading lost its lease')
  }
  finally {
    db.close()
  }
}

function intakeWitnessTransfer(): void {
  const moved = { id: 'W1', run: 'pnpm exec vitest run tests/slice.test.ts', test: 'moved', head: 'pass', base: 'fail', proves: 'a law' } as const
  const previous = `card: #1651 slice-one [implement/black-ice/S/cheap/owner] · depends — · blocks —\n\n${witnessFieldsLine([moved])}\n`
  const standing = new InMemoryDecisions([{ decisionId: 447, words: `Постоянно: ${WITNESS_TRANSFER_IS_NO_DOWNGRADE} — не понижение, решает окно.`, cards: [], written: true }])
  if (!witnessTransferIsNoDowngrade(standing) || witnessTransferIsNoDowngrade(new InMemoryDecisions([])))
    throw new Error('intake does not read the standing decision that a witness moved to another card is no downgrade')
  if (untransferred([witnessText(moved)], previous, [moved]).length !== 0)
    throw new Error('a witness another admitted card holds still waits for the owner')
  if (untransferred([witnessText(moved)], previous, []).length !== 1)
    throw new Error('a witness no card holds any more no longer waits for the owner')
  const admissions = [amendWithoutItsWitness(standing, true), amendWithoutItsWitness(new InMemoryDecisions([]), true), amendWithoutItsWitness(standing, false)]
  if (admissions.join() !== 'dryRun,ownerWait,ownerWait')
    throw new Error(`an amend whose witness moved to another card is admitted only under the standing decision and only while that card holds it: ${admissions.join()}`)
}

function amendWithoutItsWitness(decisions: InMemoryDecisions, heldByAnother: boolean): string {
  const root = mkdtempSync(path.join(tmpdir(), 'law-sites-z3-'))
  roots.push(root)
  const repo = path.join(root, 'repo')
  for (const file of ['src/a.ts', 'tests/slice.test.ts']) {
    mkdirSync(path.join(repo, path.dirname(file)), { recursive: true })
    writeFileSync(path.join(repo, file), '')
  }
  const field = (id: string, test: string) => ({ id, run: 'pnpm exec vitest run tests/slice.test.ts', test, head: 'pass', base: 'fail', proves: 'a law' }) as const
  const textOf = (card: number, name: string, ...tests: string[]): string => `card: #${card} ${name} [implement/black-ice/S/cheap/owner] · depends — · blocks —\nbranch: feat/${name}\ntouches: src/a.ts, tests/slice.test.ts\ncontinue: stop\nwho: shift\n\nDo ${name}.\n\n${witnessFieldsLine(tests.map((test, at) => field(`W${test === 'staying' ? 9 : at + 1}`, test)))}\n`
  const texts = new Map([[1651, textOf(1651, 'slice-one', 'moved', 'staying')], [1652, textOf(1652, 'slice-two', heldByAnother ? 'moved' : 'another')]])
  return runAdmit({
    file: path.join(root, 'parking', '1651.md'),
    body: textOf(1651, 'slice-one', 'staying'),
    dir: repo,
    dryRun: true,
    autoConfirm: true,
    parkingRoot: path.join(root, 'parking'),
    cardStates: () => new Map([['1651', 'queued'], ['1652', 'queued']]),
    admissions: (id) => {
      const text = texts.get(id)
      return text === undefined ? null : { card: text.split('\n')[0]!.slice('card: '.length), bodySha: 'recorded', ts: NOW.toISOString(), confirmation: 'none', source: 'admit', text }
    },
    decisions,
  }, () => NOW).status
}

function intakeWaitRecord(): void {
  const root = mkdtempSync(path.join(tmpdir(), 'law-sites-z4-'))
  roots.push(root)
  mkdirSync(path.join(root, 'repo', 'src'), { recursive: true })
  writeFileSync(path.join(root, 'repo', 'src', 'a.ts'), '')
  const events: { type: string, ts: string, payload: Record<string, unknown> }[] = []
  const body = 'card: #84 window-card [implement/black-ice/S/cheap/owner] · depends — · blocks —\nbranch: feat/window-card\ntouches: src/a.ts\ncontinue: stop\nwho: window\n\nAsk the window.\n'
  runAdmit({ file: path.join(root, 'parking', '84.md'), body, dir: path.join(root, 'repo'), dryRun: false, autoConfirm: true, parkingRoot: path.join(root, 'parking'), events: event => events.push(event) }, () => NOW)
  const waits = events.filter(event => event.type === CARD_WAITING)
  if (waits.length !== 1 || waits[0]!.payload.code !== 'stopped')
    throw new Error(`a card intake gives to the window leaves no wait record: ${JSON.stringify(waits)}`)
  const deadline = new Date(NOW.getTime() + CARD_OBSTACLES.stopped.deadlineMinutes * MINUTE).toISOString()
  if (!String(waits[0]!.payload.detail).endsWith(`, the window lifts it by ${deadline}`) || !waitRecordText({ kind: 'stopped', lifter: 'window', detail: 'x', since: '', deadline }).endsWith(deadline))
    throw new Error(`the wait record of a window card names no lifter and deadline: ${String(waits[0]!.payload.detail)}`)
}

const WITNESSES: Readonly<Record<string, Witness>> = {
  [ABANDONED_READ_AS_RERUN]: { law: 'Z2', run: abandonedReadAsRerun },
  [INTAKE_WITNESS_TRANSFER]: { law: 'Z3', run: intakeWitnessTransfer },
  [INTAKE_WAIT_RECORD]: { law: 'Z4', run: intakeWaitRecord },
  [WINDOW_BESIDE_SESSIONS]: { law: 'Z7', run: windowBesideSessions },
  [PULSE_BESIDE_CARD_SILENCE]: { law: 'Z7', run: pulseBesideCardSilence },
  [REVIEW_LIVE_ON_ONE_STALE_SIGNAL]: { law: 'Z7', run: reviewLiveOnOneStaleSignal },
}

const RUN_BY_THE_NODE_SUITE: Readonly<Record<string, LawId>> = { [INFRASTRUCTURE_RETRIED]: 'Z2', [LIVENESS_FROM_TWO_SIGNALS]: 'Z7', [WINDOW_WOKEN_BY_THE_WAIT_AND_ITS_LIFTER]: 'Z4' }

function runHere(witness: string): boolean {
  return Object.hasOwn(WITNESSES, witness)
}

function cellFault(law: LawId, site: SiteBeyondNodes, cell: LawCell | undefined): string | null {
  if (cell === undefined)
    return `${law} × ${site}: no cell`
  if (['witness', 'notApplicable', 'gap'].filter(kind => kind in cell).length !== 1)
    return `${law} × ${site}: a cell is exactly one of witness, notApplicable or gap`
  if ('witness' in cell)
    return (WITNESSES[cell.witness]?.law ?? RUN_BY_THE_NODE_SUITE[cell.witness]) === law ? null : `${law} × ${site}: witness ${cell.witness} is not a witness of ${law} this suite runs`
  if ('notApplicable' in cell)
    return cell.notApplicable.trim() === '' ? `${law} × ${site}: not applicable without its reason` : null
  return cell.gap.length > 0 && cell.gap.every(card => Number.isInteger(card) && card > 0) ? null : `${law} × ${site}: a gap names the card that closes it`
}

function closedGapFaults(cells: typeof LAW_CELLS, closed: readonly number[]): string[] {
  return gapRows(cells).flatMap(({ law, node, cards }) => cards.filter(card => closed.includes(card)).map(card => `${law} × ${node} → #${card}`))
}

function siteFaults(site: SiteBeyondNodes, cells: typeof LAW_CELLS = LAW_CELLS): string[] {
  return lawIds().flatMap((law) => {
    const fault = cellFault(law, site, cells[law][site])
    return fault === null ? [] : [fault]
  })
}

describe('law sites beyond the bus nodes', () => {
  it('every law site has its source file, and the 8 bus nodes stay as they were', () => {
    expect(LAW_SITES).toEqual([...LAW_NODES, ...BEYOND])
    expect(Object.keys(SITES_BEYOND_NODES)).toEqual([...BEYOND])
    expect(LAW_NODES).toHaveLength(8)
    expect(LAW_SITES.filter(site => !existsSync(path.join(REPO_ROOT, sourceOf(site))))).toEqual([])
    expect(sourceOf('netwatch')).toBe('scripts/ports/netwatch.ts')
    expect(sourceOf('window')).toBe('scripts/window/watch.ts')
    expect(LAW_NODES.map(sourceOf)).toEqual(LAW_NODES.map(node => FACTORY_WORKERS[node]))
  })

  it('liveness is witnessed on the window, and on netwatch by the node suite, beside a pulse witness that calls the window', () => {
    const cell = LAW_CELLS.Z7.window

    expect('witness' in cell).toBe(true)
    const witness = WITNESSES[(cell as { witness: string }).witness]
    expect(witness?.law).toBe('Z7')
    witness!.run('window')
    expect(LAW_CELLS.Z7.netwatch).toEqual({ witness: LIVENESS_FROM_TWO_SIGNALS })
    pulseBesideCardSilence()
  })

  it('intake is a law site with a cell for every law', () => {
    expect(sourceOf('intake')).toBe('src/commands/intake/admit.ts')
    expect(siteFaults('intake')).toEqual([])
    expect(LAW_CELLS.Z3.intake).toEqual({ witness: INTAKE_WITNESS_TRANSFER })
    expect(LAW_CELLS.Z4.intake).toEqual({ witness: INTAKE_WAIT_RECORD })
    expect(readRatchet(REPO_ROOT)['law-gaps:Z3:intake']).toBeUndefined()
    expect(readRatchet(REPO_ROOT)['law-gaps:Z4:intake']).toBeUndefined()
    expect(Object.keys(lawsSection().laws.Z3.cells)).toContain('intake')

    const missing = { ...LAW_CELLS, Z5: Object.fromEntries(Object.entries(LAW_CELLS.Z5).filter(([site]) => site !== 'intake')) } as unknown as typeof LAW_CELLS
    const unreasoned = { ...LAW_CELLS, Z1: { ...LAW_CELLS.Z1, intake: { notApplicable: ' ' } } }
    const unwitnessed = { ...LAW_CELLS, Z7: { ...LAW_CELLS.Z7, intake: { witness: 'Z7-unwritten' } } }

    expect(siteFaults('intake', missing)).toEqual(['Z5 × intake: no cell'])
    expect(siteFaults('intake', unreasoned)).toEqual(['Z1 × intake: not applicable without its reason'])
    expect(siteFaults('intake', unwitnessed)).toEqual([expect.stringContaining('Z7 × intake: witness Z7-unwritten')])
  })

  it('supervisor is a law site and Z7 x supervisor names the card that ends the single-signal stall kill', async () => {
    expect(sourceOf('supervisor')).toBe('scripts/supervisor/stalled-sessions.ts')
    expect(siteFaults('supervisor')).toEqual([])
    expect(LAW_CELLS.Z7.supervisor).toEqual({ witness: REVIEW_LIVE_ON_ONE_STALE_SIGNAL })
    expect(await reachesSite('supervisor', reviewLiveOnOneStaleSignal)).toBe(true)
    expect(await reachesSite('review', reviewLiveOnOneStaleSignal)).toBe(false)
    expect(LAW_CELLS.Z7.review).toEqual({ witness: LIVENESS_FROM_TWO_SIGNALS })
    expect(LAW_CELLS.Z2.supervisor).toEqual({ witness: INFRASTRUCTURE_RETRIED })
    expect(readRatchet(REPO_ROOT)['law-gaps:Z2:supervisor']).toBeUndefined()
    expect(readRatchet(REPO_ROOT)['law-gaps:Z7:supervisor']).toBeUndefined()
    expect(Object.keys(lawsSection().laws.Z7.cells)).toContain('supervisor')
  })

  it('a witness run reaches a site only when it calls a function of the site module', async () => {
    expect(await reachesSite('netwatch', abandonedReadAsRerun)).toBe(true)
    expect(await reachesSite('netwatch', () => TICK_MS)).toBe(false)
    expect(await reachesSite('netwatch', () => stalledOf([], undefined, NOW.getTime()))).toBe(false)
    expect(await reachesSite('window', () => stalledOf([], undefined, NOW.getTime()))).toBe(true)
  })

  it('a law cell is green only when its witness calls the code of its own site', async () => {
    const witnessCells = lawIds().flatMap(law => BEYOND.flatMap((site) => {
      const cell = LAW_CELLS[law][site]
      return 'witness' in cell ? [{ law, site, witness: cell.witness }] : []
    }))
    const unreached: string[] = []
    for (const { law, site, witness } of witnessCells.filter(cell => runHere(cell.witness))) {
      if (!await reachesSite(site, () => WITNESSES[witness]!.run(site)))
        unreached.push(`${law} × ${site}`)
    }

    expect(witnessCells.map(({ law, site }) => `${law} × ${site}`)).toEqual(['Z2 × netwatch', 'Z2 × window', 'Z2 × supervisor', 'Z3 × intake', 'Z4 × window', 'Z4 × intake', 'Z7 × netwatch', 'Z7 × window', 'Z7 × supervisor'])
    expect(witnessCells.filter(cell => !runHere(cell.witness)).map(({ law, site, witness }) => `${law} × ${site}: ${witness}`)).toEqual([`Z2 × window: ${INFRASTRUCTURE_RETRIED}`, `Z2 × supervisor: ${INFRASTRUCTURE_RETRIED}`, `Z4 × window: ${WINDOW_WOKEN_BY_THE_WAIT_AND_ITS_LIFTER}`, `Z7 × netwatch: ${LIVENESS_FROM_TWO_SIGNALS}`])
    expect(unreached).toEqual([])
    expect(await reachesSite('netwatch', () => WITNESSES[PULSE_BESIDE_CARD_SILENCE]!.run('netwatch'))).toBe(false)
    expect(lawIds().flatMap(law => LAW_SITES.filter(site => 'witness' in LAW_CELLS[law][site]).map(site => `${law} × ${site}`))).toEqual(['Z1 × answer', 'Z1 × launch', 'Z1 × review', 'Z1 × witness', 'Z2 × answer', 'Z2 × launch', 'Z2 × review', 'Z2 × update', 'Z2 × witness', 'Z2 × netwatch', 'Z2 × window', 'Z2 × supervisor', 'Z3 × answer', 'Z3 × close', 'Z3 × launch', 'Z3 × merge', 'Z3 × restart', 'Z3 × review', 'Z3 × update', 'Z3 × witness', 'Z3 × intake', 'Z4 × answer', 'Z4 × close', 'Z4 × launch', 'Z4 × merge', 'Z4 × restart', 'Z4 × review', 'Z4 × update', 'Z4 × witness', 'Z4 × window', 'Z4 × intake', 'Z5 × answer', 'Z5 × close', 'Z5 × launch', 'Z5 × merge', 'Z5 × restart', 'Z5 × review', 'Z5 × update', 'Z5 × witness', 'Z6 × answer', 'Z6 × close', 'Z6 × launch', 'Z6 × merge', 'Z6 × restart', 'Z6 × review', 'Z6 × update', 'Z6 × witness', 'Z7 × answer', 'Z7 × launch', 'Z7 × review', 'Z7 × witness', 'Z7 × netwatch', 'Z7 × window', 'Z7 × supervisor', 'Z8 × answer', 'Z8 × launch', 'Z9 × answer', 'Z9 × launch', 'Z10 × launch'])
  })

  it('every law cell holds a witness that calls its node or a gap on an open card', async () => {
    expect(closedGapFaults(LAW_CELLS, CARDS_JUDGED_CLOSED)).toEqual([])
    expect(CARDS_JUDGED_CLOSED, 'the card that moves the cells off merged cards counts as merged, so no cell may wait on it').toContain(LAW_REGISTRY_TELLS_THE_TRUTH)
    expect(closedGapFaults(LAW_CELLS, [LAW_REGISTRY_TELLS_THE_TRUTH])).toEqual([])
    expect(lawIds().flatMap(law => LAW_SITES.flatMap((site) => {
      const cell = LAW_CELLS[law][site]
      return 'gap' in cell || 'witness' in cell || 'notApplicable' in cell ? [] : [`${law} × ${site}`]
    }))).toEqual([])
    for (const law of lawIds()) {
      for (const site of BEYOND) {
        const cell = LAW_CELLS[law][site]
        if ('witness' in cell && runHere(cell.witness))
          expect(await reachesSite(site, () => WITNESSES[cell.witness]!.run(site)), `${law} × ${site}`).toBe(true)
      }
    }
    expect(closedGapFaults({ ...LAW_CELLS, Z1: { ...LAW_CELLS.Z1, close: { gap: [1777] } } }, CARDS_JUDGED_CLOSED)).toEqual(['Z1 × close → #1777'])
    expect(closedGapFaults({ ...LAW_CELLS, Z3: { ...LAW_CELLS.Z3, intake: { gap: [1792] } } }, CARDS_JUDGED_CLOSED)).toEqual(['Z3 × intake → #1792'])
    expect(closedGapFaults({ ...LAW_CELLS, Z5: { ...LAW_CELLS.Z5, launch: { gap: [1767] } } }, CARDS_JUDGED_CLOSED)).toEqual(['Z5 × launch → #1767'])
  })

  it('every cell of a site beyond the nodes is a witness, a reasoned not applicable or a gap the ratchet records', () => {
    const recorded = readRatchet(REPO_ROOT)

    for (const site of BEYOND)
      expect(siteFaults(site), site).toEqual([])
    for (const key of Object.keys(lawGapNumbers()))
      expect(recorded[key], key).toBe(1)
  })

  describe('each witness cell beyond the nodes runs', () => {
    for (const law of lawIds()) {
      for (const site of BEYOND) {
        const cell = LAW_CELLS[law][site]
        if ('witness' in cell && runHere(cell.witness)) {
          it(`${law} × ${site}`, async () => {
            expect(await reachesSite(site, () => WITNESSES[cell.witness]!.run(site)), `${cell.witness} does not call ${sourceOf(site)}`).toBe(true)
          })
        }
      }
    }
  })
})
