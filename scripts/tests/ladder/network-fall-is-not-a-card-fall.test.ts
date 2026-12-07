import { describe, expect, it } from 'vitest'
import { fallOfLadderStop } from '../../ladder/supervise.js'

const UNREACHABLE_FETCH = [
  '{"type":"result","result":"git fetch origin main failed"}',
  'fatal: unable to access \'https://github.com/owner/repo.git/\': Could not resolve host: github.com',
].join('\n')

const HUNG_UP_PUSH = 'error: RPC failed; curl 56 Recv failure\nfatal: the remote end hung up unexpectedly'

const PLAIN_REPORT = '{"type":"result","result":"tests stayed red after two rounds"}'

describe('a ladder stop caused by the network is not a card fall', () => {
  it('a stop on an unreachable GitHub records no card fall', () => {
    expect(fallOfLadderStop('stopped', UNREACHABLE_FETCH)).toBeNull()
    expect(fallOfLadderStop('stopped', HUNG_UP_PUSH)).toBeNull()
    expect(fallOfLadderStop('stopped', PLAIN_REPORT)).toBe('ladder-not-done')
  })

  it('a stop with no report text still falls', () => {
    expect(fallOfLadderStop('no ladder run', '')).toBe('ladder-not-done')
  })

  it('done and base moved never fall, whatever the report says', () => {
    expect(fallOfLadderStop('done', PLAIN_REPORT)).toBeNull()
    expect(fallOfLadderStop('base moved', PLAIN_REPORT)).toBeNull()
  })
})
