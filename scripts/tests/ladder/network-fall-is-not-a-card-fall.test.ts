import { describe, expect, it } from 'vitest'
import { ladderStopIsCardFall } from '../../ladder/ladder-fall.js'

const UNREACHABLE_FETCH = [
  '{"type":"result","result":"git fetch origin main failed"}',
  'fatal: unable to access \'https://github.com/owner/repo.git/\': Could not resolve host: github.com',
].join('\n')

const HUNG_UP_PUSH = 'error: RPC failed; curl 56 Recv failure\nfatal: the remote end hung up unexpectedly'

const PLAIN_REPORT = '{"type":"result","result":"tests stayed red after two rounds"}'

describe('a ladder stop caused by the network is not a card fall', () => {
  it('a stop on an unreachable GitHub records no card fall', () => {
    expect(ladderStopIsCardFall('stopped', UNREACHABLE_FETCH)).toBe(false)
    expect(ladderStopIsCardFall('stopped', HUNG_UP_PUSH)).toBe(false)
    expect(ladderStopIsCardFall('stopped', PLAIN_REPORT)).toBe(true)
  })

  it('a stop with no report text still falls', () => {
    expect(ladderStopIsCardFall('no ladder run', '')).toBe(true)
  })

  it('done and base moved never fall, whatever the report says', () => {
    expect(ladderStopIsCardFall('done', PLAIN_REPORT)).toBe(false)
    expect(ladderStopIsCardFall('base moved', PLAIN_REPORT)).toBe(false)
  })
})
