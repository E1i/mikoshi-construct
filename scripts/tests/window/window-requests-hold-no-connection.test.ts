import type { HoldBus } from '../../core/card/card-hold.js'
import type { CardBusEvent } from '../../core/card/card-reads.js'
import type { BusEventDraft } from '../../core/ports/bus-contract.js'
import type { SessionEndRepository, SessionStartRepository, WindowRequestRepository } from '../../core/repositories/window-request-repository.js'
import type { RequestTools } from '../../window/window-requests.js'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CARD_HELD, CARD_SESSION_ENDED, CARD_STARTED, POLICY_DENIED, REQUEST_DONE, REQUEST_REFUSED, WINDOW_REQUEST } from '../../core/events/events.js'
import { releasingTakeoverOnPush } from '../../window/takeover-push-release.js'
import { STARTER_ACTOR } from '../../window/window-prs.js'
import { requestFromWindow, requestOf, WindowRequestRunner } from '../../window/window-requests.js'
import { SESSION_JOURNAL, startStillOpen, WindowSessionEnds } from '../../window/window-session-end.js'

const WINDOW_DIR = path.join(import.meta.dirname, '../../window')
const FILES_OF_THE_REQUESTS = ['window-requests.ts', 'window-request-tools.ts', 'window-door.ts', 'takeover-push-release.ts', 'window-session-end.ts', 'requests/context.ts']
const CARD = 3160
const SESSION = 'session-of-the-window'
const AT = '2026-12-25T10:00:00.000Z'
const LATER = '2026-12-25T10:30:00.000Z'
const TOOLS = { closeDropped: () => [] } as unknown as RequestTools

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function rowOf(id: number, event: BusEventDraft): CardBusEvent & { payload: string } {
  return { id, ts: event.ts, type: event.type, actor: event.actor, card_id: event.cardId, pr: event.pr, head: event.head, dedupe_key: event.dedupeKey, payload: JSON.stringify(event.payload), legacy: false, data: event.payload } as unknown as CardBusEvent & { payload: string }
}

interface RequestsInMemory {
  repository: WindowRequestRepository
  written: BusEventDraft[]
  transactions: () => number
}

function requestsInMemory(): RequestsInMemory {
  const written: BusEventDraft[] = []
  let transactions = 0
  const rows = (): (CardBusEvent & { payload: string })[] => written.map((event, at) => rowOf(at + 1, event))
  const repository = {
    windowActor: 'window:',
    appendEvent: (event: BusEventDraft) => written.push(event) > 0,
    storedByKey: (key: string) => rows().find(row => row.dedupe_key === key),
    unanswered: (type: string, { prefix, suffix }: { prefix: string, suffix: string }) => rows().filter(row => row.type === type && !rows().some(answer => answer.dedupe_key === `${prefix}${row.id}${suffix}`)),
    holds: () => ({ tasksOfCard: () => [] }) as unknown as HoldBus,
    inTransaction: <T>(work: () => T): T => {
      transactions += 1
      return work()
    },
  } as unknown as WindowRequestRepository
  return { repository, written, transactions: () => transactions }
}

function windowStart(card: number | null = CARD): CardBusEvent {
  return rowOf(7, { ts: AT, type: CARD_STARTED, actor: STARTER_ACTOR, cardId: card, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${CARD}`, payload: { session: SESSION }, legacy: false })
}

describe('the requests of a window are given a repository', () => {
  it('no file of the window requests imports node:sqlite', () => {
    expect(FILES_OF_THE_REQUESTS.filter(file => /['"](?:node:)?sqlite['"]|\bDatabaseSync\b/.test(readFileSync(path.join(WINDOW_DIR, file), 'utf8')))).toEqual([])
  })

  it('a hold is requested through a repository that has no database behind it', () => {
    const { repository, written, transactions } = requestsInMemory()
    const request = requestFromWindow(repository, AT, SESSION, requestOf(['hold', '--card', String(CARD), '--reason', 'the owner waits'])!)
    const outcomes = new WindowRequestRunner(repository, () => new Date(LATER), TOOLS, 'owner', () => null, 'repository', () => ({ status: 404, body: null }) as never).run()

    expect(outcomes).toEqual([{ kind: 'done', request, detail: `${CARD_HELD} #${CARD}: the owner waits` }])
    expect(written.map(({ type, actor, cardId, dedupeKey }) => ({ type, actor, cardId, dedupeKey: type === WINDOW_REQUEST ? null : dedupeKey }))).toEqual([
      { type: WINDOW_REQUEST, actor: `window:${SESSION}`, cardId: CARD, dedupeKey: null },
      { type: CARD_HELD, actor: 'policy', cardId: CARD, dedupeKey: `${CARD_HELD}:request-${request}` },
      { type: REQUEST_DONE, actor: 'policy', cardId: CARD, dedupeKey: `${WINDOW_REQUEST}:${request}:answered` },
    ])
    expect(transactions()).toBe(2)
  })

  it('a request of an unknown kind is refused in memory, once', () => {
    const { repository, written } = requestsInMemory()
    requestFromWindow(repository, AT, SESSION, { kind: 'nothing.known' })
    const requests = new WindowRequestRunner(repository, () => new Date(LATER), TOOLS, 'owner', () => null, 'repository', () => ({ status: 404, body: null }) as never)

    expect(requests.run()).toMatchObject([{ kind: 'refused' }])
    expect(requests.run()).toEqual([])
    expect(written.map(event => event.type)).toEqual([WINDOW_REQUEST, REQUEST_REFUSED])
    expect(written.map(event => event.type)).not.toContain(POLICY_DENIED)
  })

  it('a window start is open in memory until its end or a pull request of the card is recorded', () => {
    const reads = (ended: boolean, pulls: number): SessionStartRepository => ({
      byId: () => windowStart(),
      events: ({ since, types }) => ended && since === 7 && types?.includes(CARD_SESSION_ENDED) === true ? [windowStart()] : [],
      pullRequestsOf: card => Array.from({ length: card === CARD ? pulls : 0 }).fill({ pr: 1 }) as never,
    })

    expect(startStillOpen(reads(false, 0), CARD, 7)).toBe(true)
    expect(startStillOpen(reads(true, 0), CARD, 7)).toBe(false)
    expect(startStillOpen(reads(false, 1), CARD, 7)).toBe(false)
  })

  it('the end of a window session is recorded through a repository in memory', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'window-ends-in-memory-'))
    roots.push(root)
    mkdirSync(path.join(root, path.dirname(SESSION_JOURNAL)))
    writeFileSync(path.join(root, SESSION_JOURNAL), `${JSON.stringify({ session: SESSION, kind: 'session-end', at: LATER })}\n`)
    const recorded: BusEventDraft[] = []
    const asked: string[] = []
    const repository = (states: Map<number, string>): SessionEndRepository => ({
      cardStates: () => states,
      lastStarts: () => [windowStart()],
      lastEnds: () => [],
      beatsMentioning: (session) => {
        asked.push(session)
        return []
      },
      append: event => recorded.push(event) > 0,
    })

    expect(new WindowSessionEnds(repository(new Map([[CARD, 'merged']])), root, () => Date.parse(LATER)).step()).toEqual([])
    expect(recorded).toEqual([])
    expect(new WindowSessionEnds(repository(new Map()), root, () => Date.parse(LATER)).step()).toEqual([`${CARD_SESSION_ENDED} #${CARD}: its window session ${SESSION} ended at ${LATER}`])
    expect(recorded).toMatchObject([{ type: CARD_SESSION_ENDED, cardId: CARD, dedupeKey: `${CARD_SESSION_ENDED}:${CARD_STARTED}:${CARD}` }])
    expect(asked).toEqual([SESSION])
  })

  it('the push fold hands what it is given to the fold under it and to its two readers', () => {
    const connection = { name: 'the connection of the reducer' }
    const given: unknown[] = []
    const folds = releasingTakeoverOnPush<typeof connection>({ seen: on => void given.push(on), other: () => {} }, ['seen'], (on) => {
      given.push(on)
      return { where: () => ({ slice: () => [] }) }
    }, (on) => {
      given.push(on)
      return {} as HoldBus
    })
    folds.seen!(connection, { id: 1, ts: AT, type: 'seen', card_id: null, pr: null, head: null, dedupe_key: 'seen', payload: '{}' })

    expect(given).toEqual([connection, connection, connection])
    expect(Object.keys(folds)).toEqual(['seen', 'other'])
  })
})
