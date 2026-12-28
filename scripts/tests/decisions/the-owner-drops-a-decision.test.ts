import type { OwnerDecision } from '../../core/repositories/decision-repository.js'
import type { Invoker } from '../../owner/channel.js'
import type { RequestTools } from '../../window/window-requests.js'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { decisionsDropAskOf, decisionsDropCommand } from '../../core/command-registry/owner-commands.js'
import { Rejection } from '../../core/events/stored-event.js'
import { OWNER_ITSELF, OWNER_WORD_NOT_FOUND, sayToOwnerChannel, USED_WORD } from '../../owner/channel.js'
import { dropBeforeTheBus } from '../../owner/drop-door.js'
import { requestDropFromOwnerShell } from '../../policy/decisions-drop.js'
import * as requestsOverARepository from '../../window/window-requests.js'
import { BusFakeStore, decisionEventReadsOnFakeStore, windowRequestBusOnFakeStore } from '../bus/bus-fake.js'
import { decisionsAdder, decisionsSettler, recordDecision } from '../bus/decisions-on.js'
import { BUS_CONTRACT, cardBusOnTheFake, LAUNCH_BUS, projectionsOnTheFake } from '../bus/merge-bench.js'
import { requestRepositoryOn, WindowRequests } from '../bus/window-requests-on.js'

const PORT = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)
const REQUEST_BUS = windowRequestBusOnFakeStore(Rejection, { contract: BUS_CONTRACT, cardBusOf: cardBusOnTheFake, launch: LAUNCH_BUS })
const NOW = new Date('2026-12-27T10:00:00Z')
const HEAD = 'a'.repeat(40)
const USAGE = 'usage: the decisions to drop'
const [CARD, SHARD_CARD, PR] = [3401, 3402, 2901]
const cleanups: (() => void)[] = []

afterEach(() => {
  for (const cleanup of cleanups.splice(0))
    cleanup()
})

interface Bench {
  store: BusFakeStore
  db: DatabaseSync
  file: string
  channel: string
  port: typeof PORT
}

function bench(): Bench {
  const root = mkdtempSync(path.join(tmpdir(), 'owner-drops-'))
  const store = new BusFakeStore(new DatabaseSync(path.join(root, 'bus.db')), Rejection)
  cleanups.push(() => {
    store.db.close()
    rmSync(root, { recursive: true, force: true })
  })
  const file = path.join(root, 'owner-decisions.md')
  writeFileSync(file, '# Owner decisions\n')
  return { store, db: store.db, file, channel: path.join(root, 'answers'), port: { ...PORT, reducePending: () => void store.reduce('pending', projectionsOnTheFake()) } }
}

function record(at: Bench, decisionId: number, text: string, rest: Partial<OwnerDecision> = {}): void {
  recordDecision(at.db, { ts: NOW.toISOString(), decisionId, text, cards: [], ...rest }, PORT)
  at.store.reduce('pending', projectionsOnTheFake())
}

function appended(at: Bench, type: string, actor: string, of: { card?: number, pr?: number, head?: string }, payload: Record<string, unknown> = {}): void {
  at.store.append({ ts: NOW.toISOString(), type, actor, cardId: of.card ?? null, pr: of.pr ?? null, head: of.head ?? null, dedupeKey: `${type}:${actor}:${JSON.stringify([of, payload])}`, payload, legacy: false })
  at.store.reduce('pending', projectionsOnTheFake())
}

interface Said {
  code: number
  out: string
  err: string
}

function drop(at: Bench, args: readonly string[], invoker: Invoker = OWNER_ITSELF): Said {
  const [out, err]: [string[], string[]] = [[], []]
  const code = dropBeforeTheBus(args, USAGE, invoker, line => out.push(line), line => err.push(line))
    ?? requestDropFromOwnerShell(args, USAGE, text => sayToOwnerChannel(at.channel, text, NOW), requestRepositoryOn(at.db, REQUEST_BUS), NOW, line => out.push(line), line => err.push(line), requestsOverARepository.runRequest)
  return { code, out: out.join('\n'), err: err.join('\n') }
}

function refuse(): never {
  throw new Error('the drop asks for no tool')
}

function tick(at: Bench): string[] {
  const tools: RequestTools = {
    treeOf: refuse,
    exists: refuse,
    cutTree: refuse,
    dryRunOf: refuse,
    addDecision: refuse,
    causeHolds: refuse,
    closePr: refuse,
    closeDropped: () => [],
    settleDecisions: decisionsSettler(at.db, at.file, () => NOW, projectionsOnTheFake(), at.port),
  }
  return new WindowRequests(at.db, () => NOW, tools, REQUEST_BUS, at.channel).run().map(({ kind, detail }) => `${kind}: ${detail}`)
}

function numbersIn(at: Bench): number[] {
  return at.db.prepare('SELECT decision_id FROM decisions ORDER BY decision_id').all().map(row => Number(row.decision_id))
}

function endsOf(at: Bench): unknown[] {
  return at.store.events({ types: ['decision.expired'] }).map(({ actor, data }) => ({ actor, ...data }))
}

function eventCount(at: Bench): number {
  return at.store.events({}).length
}

function ask(at: Bench, payload: Record<string, unknown>): void {
  requestsOverARepository.requestFromWindow(requestRepositoryOn(at.db, REQUEST_BUS), NOW.toISOString(), 'window-1', { kind: 'decisions:drop', ...payload })
}

describe('the owner drops a decision from the terminal', () => {
  it('a general decision the owner drops is gone and does not come back after a rebuild', () => {
    const at = bench()
    record(at, 41, 'keep the lock.', { standing: true })
    record(at, 42, 'keep the key.', { standing: true })
    const said = drop(at, ['D-42', '--reason', 'the key is "gone"'])
    expect(said).toMatchObject({ code: 0, err: '' })
    expect(said.out).toContain('D-42: keep the key.')
    expect(said.out).toContain('bus:run deletes these decisions on its next tick')
    expect(numbersIn(at)).toEqual([41, 42])

    expect(tick(at)).toEqual([expect.stringMatching(/^done: D-42 dropped; owner word .* used$/)])
    expect(endsOf(at)).toEqual([{ actor: 'owner', decision_id: 42, reason: 'dropped', owner_reason: 'the key is "gone"' }])
    expect(numbersIn(at)).toEqual([41])
    expect(readFileSync(at.file, 'utf8')).not.toContain('D-42')

    at.store.reduce('rebuild', projectionsOnTheFake())
    expect(numbersIn(at)).toEqual([41])
    expect(decisionsAdder(at.db, at.file, () => NOW, at.port)(['--standing', '[owner] a new key.']).lines.join('\n')).toContain('- D-43 ')
  })

  it('a decision bound to a card is dropped, and without a reason the event carries none', () => {
    const at = bench()
    appended(at, 'card.admitted', 'netwatch', { card: CARD })
    record(at, 7, 'do it this way.', { cards: [CARD] })
    expect(drop(at, ['D-7']).code).toBe(0)
    tick(at)
    expect(endsOf(at)).toEqual([{ actor: 'owner', decision_id: 7, reason: 'dropped' }])
    expect(numbersIn(at)).toEqual([])
  })

  it('from an agent session or a window the drop is refused and nothing is written', () => {
    const at = bench()
    record(at, 7, 'keep the lock.', { standing: true })
    const before = eventCount(at)
    const sessions: Invoker[] = [{ ...OWNER_ITSELF, session: 's-1' }, { ...OWNER_ITSELF, window: 'WINDOW' }, { ...OWNER_ITSELF, card: '3223' }]
    for (const invoker of sessions) {
      const said = drop(at, ['D-7', '--yes'], invoker)
      expect(said.code).toBe(1)
      expect(said.err).toContain('carries no owner identity')
    }
    expect(eventCount(at)).toBe(before)
    expect(existsSync(at.channel)).toBe(false)

    ask(at, { decisions: [7], yes: true })
    expect(tick(at)).toEqual([expect.stringContaining(`refused: ${OWNER_WORD_NOT_FOUND}`)])
    expect(numbersIn(at)).toEqual([7])
  })

  it('the word answers only the request it names, and once', () => {
    const at = bench()
    record(at, 7, 'keep the lock.', { standing: true })
    record(at, 8, 'keep the key.', { standing: true })
    sayToOwnerChannel(at.channel, decisionsDropCommand({ decisions: [7], reason: null, yes: false }), NOW)
    ask(at, { decisions: [8] })
    ask(at, { decisions: [7], yes: true })
    ask(at, { decisions: [7] })
    ask(at, { decisions: [7] })
    expect(tick(at).map(line => line.split(':')[0])).toEqual(['refused', 'refused', 'done', 'refused'])
    expect(numbersIn(at)).toEqual([8])
    expect(readdirSync(at.channel).filter(name => name.endsWith(USED_WORD))).toHaveLength(1)
  })

  it('allow-live launch stays in force without --yes and the refusal names the launch queue', () => {
    const at = bench()
    record(at, 276, 'allow-live launch', { standing: true })
    const before = eventCount(at)
    const refused = drop(at, ['D-276'])
    expect(refused.code).toBe(1)
    expect(refused.err).toContain('D-276 is in use and stays in force; without it the launch queue no longer runs live')
    expect(refused.err).toContain('pnpm decisions:drop D-276 --yes')
    expect(eventCount(at)).toBe(before)
    expect(existsSync(at.channel)).toBe(false)

    const said = drop(at, ['D-276', '--yes'])
    expect(said.code).toBe(0)
    expect(said.out).toContain('the launch queue no longer runs live')
    tick(at)
    expect(numbersIn(at)).toEqual([])
  })

  it('of two decisions that hold one queue live the first is dropped and the last stays', () => {
    const at = bench()
    record(at, 276, 'allow-live launch', { standing: true })
    record(at, 277, 'allow-live launch', { standing: true })
    const said = drop(at, ['D-276', 'D-277'])
    expect(said.code).toBe(0)
    expect(said.err).toContain('D-277 is in use')
    tick(at)
    expect(numbersIn(at)).toEqual([277])
  })

  it('a decision that comes into use between the shell and the tick stays in force', () => {
    const at = bench()
    record(at, 276, 'allow-live launch', { standing: true })
    record(at, 277, 'allow-live launch', { standing: true })
    expect([drop(at, ['D-276']).code, drop(at, ['D-277']).code]).toEqual([0, 0])
    const [first, second] = tick(at)
    expect(first).toMatch(/^done: D-276 dropped/)
    expect(second).toMatch(/^refused: D-277 is in use and stays in force, without it the launch queue no longer runs live/)
    expect(numbersIn(at)).toEqual([277])
  })

  it('a shard issued under a decision, a merge past the round limit and the merge of owner pull requests are each named', () => {
    const at = bench()
    appended(at, 'card.admitted', 'netwatch', { card: SHARD_CARD })
    appended(at, 'pr.observed', 'netwatch', { card: CARD, pr: PR, head: HEAD }, { base: 'main', head: HEAD, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false })
    appended(at, 'shard.issued', 'owner', { card: SHARD_CARD }, { id: 'shard-card', under: 11 })
    appended(at, 'shard.issued', 'owner', { pr: PR }, { id: 'shard-pr', under: 12 })
    record(at, 11, 'the shard of the card.', { standing: true })
    record(at, 12, 'the shard of the pull request.', { standing: true })
    record(at, 13, `allow-merge PR #${PR} at ${HEAD}`, { standing: true })
    record(at, 77, 'the bus merges an owner pull request.', { standing: true })
    const said = drop(at, ['D-11', 'D-12', 'D-13', 'D-77'])
    expect(said).toMatchObject({ code: 1, out: '' })
    expect(said.err).toContain(`D-11 is in use and stays in force; without it the unspent shard of card #${SHARD_CARD} no longer covers it;`)
    expect(said.err).toContain(`D-12 is in use and stays in force; without it the unspent shard of PR #${PR} no longer covers it;`)
    expect(said.err).toContain(`D-13 is in use and stays in force; without it PR #${PR} at ${HEAD} no longer merges past the review round limit;`)
    expect(said.err).toContain('D-77 is in use and stays in force; without it the bus no longer merges an owner pull request without a shard;')
  })

  it('one wrong number of three is named and the other two decisions are dropped', () => {
    const at = bench()
    record(at, 1, 'first.', { standing: true })
    record(at, 2, 'second.', { standing: true })
    const said = drop(at, ['D-1', 'D-9', 'D-2'])
    expect(said.code).toBe(0)
    expect(said.err).toContain('D-9 is not in force')
    expect(said.out).toContain('D-1: first.')
    expect(said.out).toContain('D-2: second.')
    tick(at)
    expect(numbersIn(at)).toEqual([])
    expect(endsOf(at)).toHaveLength(2)
  })

  it.each([['dropped', 'netwatch'], ['until', 'owner'], ['cards', 'owner']])('the fold refuses the reason %s written by %s', (reason, actor) => {
    const at = bench()
    record(at, 7, 'keep the lock.', { standing: true })
    appended(at, 'decision.expired', actor, {}, { decision_id: 7, reason })
    expect(numbersIn(at)).toEqual([7])
  })

  it.each([[[]], [['7']], [['D-0']], [['D-7', '--reason']], [['D-7', '--reason', ' ']], [['D-7', '--force']]])('the arguments %j are answered with the usage', (args) => {
    expect(decisionsDropAskOf(args)).toBeNull()
    expect(drop(bench(), args)).toMatchObject({ code: 2, err: expect.stringContaining(USAGE) })
  })
})
