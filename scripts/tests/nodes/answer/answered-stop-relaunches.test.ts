import type { StopWait } from '../../../nodes/answer/answered-stop-route.js'
import { describe, expect, it } from 'vitest'
import { answeredByTheOwner, answeredStopRoute } from '../../../nodes/answer/answered-stop-route.js'

const OPEN_PR = 2154
const ANSWERED: StopWait = { closed: true, byTheOwner: true }
const OPEN: StopWait = { closed: false, byTheOwner: false }
const CLOSED_BY_THE_BUS: StopWait = { closed: true, byTheOwner: false }

describe('the route of a stopped card after the owner answers', () => {
  it('after the owner answers a stop with no PR the next tick queues a launch', () => {
    expect(answeredStopRoute({ openPr: null, waits: [ANSWERED] })).toBe('launch')
    expect(answeredStopRoute({ openPr: OPEN_PR, waits: [ANSWERED] })).toBe('answer')
    expect(answeredStopRoute({ openPr: null, waits: [OPEN] })).toBeNull()
    expect(answeredStopRoute({ openPr: null, waits: [] })).toBeNull()
  })

  it('a wait still open beside an answered one keeps the card where it is', () => {
    expect(answeredStopRoute({ openPr: null, waits: [ANSWERED, OPEN] })).toBeNull()
  })

  it('waits the bus closed without the owner are no answer', () => {
    expect(answeredByTheOwner([CLOSED_BY_THE_BUS])).toBe(false)
    expect(answeredByTheOwner([CLOSED_BY_THE_BUS, ANSWERED])).toBe(true)
  })
})
