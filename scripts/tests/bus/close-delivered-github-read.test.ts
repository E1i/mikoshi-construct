import type { DeliveredAsk, DeliveredFacts, PullAnswer, PullReading } from '../../window/delivered-close.js'
import { describe, expect, it } from 'vitest'
import { DELIVERED_KIND, deliveredClose, pullReadingOf } from '../../window/delivered-close.js'
import { BusFake } from './bus-fake.js'

interface FakePull {
  state: string
  number: number
  merged?: boolean
}

const ASK: DeliveredAsk = { request: 16538186, cardId: 2084, pr: 1953, reason: 'every item is on main', actor: 'worker:window:s936', ts: '2026-12-02T06:10:10.000Z' }
const CARD_FACTS: Omit<DeliveredFacts, 'prState' | 'unreadPull'> = { cardState: 'stopped', held: true, ended: false, hasBody: true, openPr: null, liveSession: null, blocks: [], unwitnessed: null }
const FAILED_GH = 'gh api repos/{owner}/{repo}/pulls/1953: error connecting to api.github.com'
const NOT_RECORDED = 'not recorded by the bus'

function isFakePull(body: unknown): body is FakePull {
  const pull = body as Partial<FakePull> | null
  return typeof pull?.state === 'string' && typeof pull.number === 'number'
}

function readingOf(read: () => PullAnswer): PullReading<{ merged: boolean }> {
  return pullReadingOf(read, isFakePull, pull => ({ merged: pull.merged === true }))
}

function closeOnGitHub(read: () => PullAnswer): ReturnType<typeof deliveredClose> {
  const reading = readingOf(read)
  return deliveredClose(ASK, { ...CARD_FACTS, prState: reading.kind === 'answered' ? reading.state : null, unreadPull: reading.kind === 'unread' ? reading.unread : null })
}

const answering = (status: number, body: unknown) => (): PullAnswer => ({ status, body })

describe('close-delivered names the GitHub read when it did not answer 200', () => {
  it('a failed GitHub read is named in the close-delivered refusal', () => {
    const verdict = closeOnGitHub(answering(599, { message: FAILED_GH }))
    expect(verdict.done).toBe(false)
    expect(verdict.why).toBe(`${DELIVERED_KIND} #2084 refused: the bus has no record of PR #1953 and its GitHub read answered 599: ${FAILED_GH}, so it cannot tell whether that PR merged; ask again once GitHub answers`)
    expect(verdict.why).not.toContain(NOT_RECORDED)
  })

  it('a PR GitHub holds merged closes the card', () => {
    const verdict = closeOnGitHub(answering(200, { state: 'closed', number: 1953, merged: true }))
    if (!verdict.done)
      throw new Error(verdict.why)
    const bus = new BusFake()
    expect(verdict.events.map(event => bus.append(event))).toEqual([true, true])
    expect(bus.ofCard(2084).map(event => event.type)).toEqual(['card.verified', 'card.closed'])
  })

  const REFUSALS: Record<string, { read: () => PullAnswer, why: string }> = {
    'a budget refusal names its status and message': { read: answering(429, { message: 'API rate limit exceeded' }), why: 'its GitHub read answered 429: API rate limit exceeded,' },
    'a status with no message says so': { read: answering(502, null), why: 'its GitHub read answered 502: no message,' },
    'a 200 that is no pull request is not a merge': { read: answering(200, { message: 'ok' }), why: 'its GitHub read answered 200: the body is not a pull request,' },
    'a read that throws names the throw': { read: () => { throw new Error('spawn gh ENOENT') }, why: 'its GitHub read threw: spawn gh ENOENT,' },
    'a PR GitHub does not know stays not recorded': { read: answering(404, { message: 'Not Found' }), why: `PR #1953 is ${NOT_RECORDED}, not merged` },
    'a PR GitHub holds closed unmerged is closed': { read: answering(200, { state: 'closed', number: 1953, merged: false }), why: 'PR #1953 is closed, not merged' },
    'a PR GitHub holds open is open': { read: answering(200, { state: 'open', number: 1953 }), why: 'PR #1953 is open, not merged' },
  }

  for (const [name, { read, why }] of Object.entries(REFUSALS)) {
    it(name, () => {
      const verdict = closeOnGitHub(read)
      expect(verdict.done).toBe(false)
      expect(verdict.why).toContain(why)
    })
  }
})
