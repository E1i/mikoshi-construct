import type { DeliveredAsk, DeliveredFacts } from '../../window/delivered-close.js'
import { describe, expect, it } from 'vitest'
import { DELIVERED_KIND, deliveredClose, MERGED_PR_STATE } from '../../window/delivered-close.js'
import { BusFake } from './bus-fake.js'

const ASK: DeliveredAsk = { request: 41, cardId: 2084, pr: 1953, reason: 'every item is on main', actor: 'worker:window:s936', ts: '2026-12-01T10:00:00.000Z' }

const DELIVERABLE: DeliveredFacts = { cardState: 'stopped', held: true, ended: false, hasBody: true, prState: MERGED_PR_STATE, unreadPull: null, openPr: null, liveSession: null, blocks: [2090, 2091] }

const CASES: Record<string, { facts: Partial<DeliveredFacts>, refused: RegExp | null }> = {
  'a merged PR closes the card': { facts: {}, refused: null },
  'an unmerged PR': { facts: { prState: 'open' }, refused: /PR #1953 is open, not merged/ },
  'a PR the bus never saw': { facts: { prState: null }, refused: /PR #1953 is not recorded by the bus/ },
  'the card has its own open PR': { facts: { openPr: 2200 }, refused: /has its own open PR #2200/ },
  'a live session of the card': { facts: { liveSession: 'task launch:2084 is leased' }, refused: /has a live session \(task launch:2084 is leased\)/ },
  'a card with no body': { facts: { hasBody: false }, refused: /has no admitted body; a card with no body ends with drop/ },
  'an ended card': { facts: { ended: true, cardState: 'merged' }, refused: /is merged; there is nothing to close/ },
  'a card the bus does not hold': { facts: { held: false }, refused: /the bus holds no card #2084/ },
}

describe('a window request closes a card with a body as delivered by a merged PR', () => {
  for (const [name, { facts, refused }] of Object.entries(CASES)) {
    it(`${refused === null ? 'closes' : 'refuses'}: ${name}`, () => {
      const verdict = deliveredClose(ASK, { ...DELIVERABLE, ...facts })
      if (refused !== null) {
        expect(verdict).toEqual({ done: false, why: expect.stringMatching(refused) })
        expect(verdict.why.startsWith(`${DELIVERED_KIND} #2084 refused: `)).toBe(true)
        return
      }
      expect(verdict.done).toBe(true)
      expect(verdict.why).toContain('as delivered by merged PR #1953')
      expect(verdict.why).toContain('frees #2090, #2091')
    })
  }

  it('the events it returns are accepted by the bus once, and card.closed names the PR', () => {
    const verdict = deliveredClose(ASK, DELIVERABLE)
    if (!verdict.done)
      throw new Error(verdict.why)
    const bus = new BusFake()
    expect(verdict.events.map(event => bus.append(event))).toEqual([true, true])
    const again = deliveredClose({ ...ASK, request: ASK.request + 1, ts: '2026-12-01T11:00:00.000Z' }, DELIVERABLE)
    if (!again.done)
      throw new Error(again.why)
    expect(again.events.map(event => bus.append(event))).toEqual([false, false])
    const [verified, closed] = bus.ofCard(2084)
    expect(verified).toMatchObject({ type: 'card.verified', pr: 1953, data: { pr: 1953, sharedBy: `${DELIVERED_KIND} request 41`, detail: ASK.reason } })
    expect(closed).toMatchObject({ type: 'card.closed', pr: 1953 })
    expect(bus.ofCard(2084)).toHaveLength(2)
  })

  it('a card that blocks nothing says so', () => {
    expect(deliveredClose(ASK, { ...DELIVERABLE, blocks: [] }).why).toContain('it blocks no card')
  })
})
