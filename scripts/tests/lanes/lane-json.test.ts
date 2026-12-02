import { describe, expect, it } from 'vitest'
import { laneJsonProblems, UNKNOWN } from '../../intake/lane-json.js'

const VALID = { purpose: 'bus cards', touches: ['scripts/bus/**'], createdBy: 'owner', createdAt: '2026-10-11T12:00:00.000Z', status: 'open' }

describe('lane.json', () => {
  it('a lane.json with exactly the five fields has no problems', () => {
    expect(laneJsonProblems(VALID)).toEqual([])
    expect(laneJsonProblems({ ...VALID, touches: UNKNOWN })).toEqual([])
  })

  it('a field outside the contract, a missing field and a wrong type are each named', () => {
    const { status: _status, ...withoutStatus } = VALID
    expect(laneJsonProblems({ ...withoutStatus, purpose: '', touches: 'scripts/**', contour: 'cheap' })).toEqual([
      'contour is not a lane.json field',
      'status is missing',
      'purpose is not a non-empty string',
      `touches is neither '${UNKNOWN}' nor a list of non-empty strings`,
    ])
    expect(laneJsonProblems([])).toEqual(['lane.json is not an object'])
  })
})
