import { describe, expect, it } from 'vitest'
import { ladderStopIsCardFall } from '../../ladder/ladder-fall.js'

const UNREACHABLE_FETCH = 'fatal: unable to access \'https://github.com/owner/repo.git/\': Could not resolve host: github.com'

const HUNG_UP_PUSH = 'error: RPC failed; curl 56 Recv failure\nfatal: the remote end hung up unexpectedly'

const PLAIN_RESULT = 'tests stayed red after two rounds'

describe('a ladder stop caused by the network is not a card fall', () => {
  it('a stop on an unreachable GitHub records no card fall', () => {
    expect(ladderStopIsCardFall('stopped', { result: UNREACHABLE_FETCH, stderr: '' })).toBe(false)
    expect(ladderStopIsCardFall('stopped', { result: '', stderr: HUNG_UP_PUSH })).toBe(false)
    expect(ladderStopIsCardFall('stopped', { result: PLAIN_RESULT, stderr: '' })).toBe(true)
  })

  it('a stop with no report text still falls', () => {
    expect(ladderStopIsCardFall('no ladder run', { result: '', stderr: '' })).toBe(true)
  })

  it('done and base moved never fall, whatever the report says', () => {
    expect(ladderStopIsCardFall('done', { result: PLAIN_RESULT, stderr: '' })).toBe(false)
    expect(ladderStopIsCardFall('base moved', { result: PLAIN_RESULT, stderr: '' })).toBe(false)
  })
})
