import { describe, expect, it } from 'vitest'
import { latestObservationDecides, pullRequestHold } from '../../nodes/launch/holders.js'

const CARD_TOUCHES = ['scripts/a.ts', 'scripts/b.ts']
const DIFF = ['scripts/b.ts']
const TASK = { touches: CARD_TOUCHES, body: 'Do the thing.' }

function observation(paths: readonly string[], truncated = false): Record<string, unknown> {
  return { base: 'main', head: 'd'.repeat(40), paths, pathsTruncated: truncated }
}

function heldAfter(observations: readonly Record<string, unknown>[]): string[] | null {
  return pullRequestHold(TASK, true, observations.reduce<string[] | null>(latestObservationDecides, null)).task?.touches ?? null
}

describe('an open pull request holds the files its latest observation names', () => {
  it('a card with an open pull request and a live session holds only the files of its diff', () => {
    const hold = pullRequestHold(TASK, true, latestObservationDecides(null, observation(DIFF)))

    expect(hold.task?.touches).toEqual(DIFF)
    expect(hold.pullRequestOnly).toBe(true)
  })

  it('a truncated observation after a full one holds the card touches, not the earlier diff', () => {
    expect(heldAfter([observation(DIFF), observation(DIFF, true)])).toEqual(CARD_TOUCHES)
    expect(pullRequestHold(TASK, true, latestObservationDecides(DIFF, observation(DIFF, true))).pullRequestOnly).toBe(false)
  })

  it('an observation with no paths after a full one holds the card touches', () => {
    expect(heldAfter([observation(DIFF), observation([])])).toEqual(CARD_TOUCHES)
  })

  it('a later full observation replaces the earlier diff', () => {
    expect(heldAfter([observation(['scripts/a.ts']), observation(DIFF)])).toEqual(DIFF)
  })

  it('a card with no observation recorded or no open pull request holds its card touches', () => {
    expect(heldAfter([])).toEqual(CARD_TOUCHES)
    expect(pullRequestHold(TASK, false, DIFF)).toEqual({ task: TASK, pullRequestOnly: false })
  })
})
