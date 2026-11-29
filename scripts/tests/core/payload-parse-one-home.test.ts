import { describe, expect, it } from 'vitest'
import { ARRAYS_TOO, objectOrEmpty, payloadOf, Rejection } from '../../core/stored.js'
import { payloadOf as watchPayloadOf } from '../../window/watch.js'

const ARRAY_PAYLOAD = '[1]'

function stored(payload: string): Parameters<typeof payloadOf>[0] {
  return { id: 1, ts: '2026-11-30T00:00:00Z', type: 'card.started', card_id: null, pr: null, head: null, dedupe_key: 'k', payload }
}

describe('one JSON-object payload parser for scripts and src', () => {
  it('a stored payload of [1] is not an object', () => {
    expect(objectOrEmpty(ARRAY_PAYLOAD)).toEqual({})
    expect(() => payloadOf(stored(ARRAY_PAYLOAD))).toThrow(Rejection)
  })

  it('an object payload comes back as parsed', () => {
    expect(objectOrEmpty('{"a":1}')).toEqual({ a: 1 })
    expect(payloadOf(stored('{"a":1}'))).toEqual({ a: 1 })
  })

  it('null, a scalar and unparsable text read as empty', () => {
    for (const text of ['null', '3', '"x"', 'not json', ''])
      expect(objectOrEmpty(text)).toEqual({})
  })

  it('watch keeps accepting a stored array payload', () => {
    expect(watchPayloadOf(ARRAY_PAYLOAD)).toEqual([1])
    expect(objectOrEmpty(ARRAY_PAYLOAD, ARRAYS_TOO)).toEqual([1])
    expect(watchPayloadOf('null')).toEqual({})
  })
})
