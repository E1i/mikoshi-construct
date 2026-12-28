import { describe, expect, it } from 'vitest'
import { observedDiff, pullRequestHold } from '../../nodes/launch/holders.js'

const CARD_TOUCHES = ['scripts/a.ts', 'scripts/b.ts']
const DIFF = ['scripts/b.ts']
const TASK = { touches: CARD_TOUCHES, body: 'Do the thing.' }
const LIVE = false
const SESSIONLESS = true

function observation(paths: readonly string[], truncated = false): Record<string, unknown> {
  return { base: 'main', head: 'd'.repeat(40), paths, pathsTruncated: truncated }
}

function latestDiff(observations: readonly Record<string, unknown>[]): string[] | null {
  return observations.reduce<string[] | null>((_, each) => observedDiff(each), null)
}

function heldAfter(observations: readonly Record<string, unknown>[]): string[] | null {
  return pullRequestHold(TASK, true, latestDiff(observations), LIVE).task?.touches ?? null
}

describe('an open pull request holds the files its latest observation names', () => {
  it('a card with an open pull request and a live session holds only the files of its diff', () => {
    expect(pullRequestHold(TASK, true, latestDiff([observation(DIFF)]), LIVE).task?.touches).toEqual(DIFF)
  })

  it('a truncated observation after a full one holds the card touches, not the earlier diff', () => {
    expect(heldAfter([observation(DIFF), observation(DIFF, true)])).toEqual(CARD_TOUCHES)
  })

  it('an observation with no paths after a full one holds the card touches', () => {
    expect(heldAfter([observation(DIFF), observation([])])).toEqual(CARD_TOUCHES)
  })

  it('a later full observation replaces the earlier diff', () => {
    expect(heldAfter([observation(['scripts/a.ts']), observation(DIFF)])).toEqual(DIFF)
  })

  it('a card with no observation recorded or no open pull request holds its card touches', () => {
    expect(heldAfter([])).toEqual(CARD_TOUCHES)
    expect(pullRequestHold(TASK, false, DIFF, LIVE).task).toEqual(TASK)
  })
})

describe('a card with an open pull request holds its lane only while a session is live on it', () => {
  it('a live session on a card with an open pull request and a diff holds its lane', () => {
    expect(pullRequestHold(TASK, true, DIFF, LIVE).holdsLane).toBe(true)
  })

  it('a sessionless card with an open pull request and a diff leaves its lane', () => {
    expect(pullRequestHold(TASK, true, DIFF, SESSIONLESS).holdsLane).toBe(false)
  })

  it('a sessionless card whose open pull request has no usable diff still holds its lane', () => {
    expect(pullRequestHold(TASK, true, null, SESSIONLESS).holdsLane).toBe(true)
    expect(pullRequestHold(TASK, false, DIFF, SESSIONLESS).holdsLane).toBe(true)
  })
})
