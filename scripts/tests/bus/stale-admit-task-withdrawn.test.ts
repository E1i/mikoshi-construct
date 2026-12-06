import type { AdmissionRow } from '../../nodes/launch/stale-admission.js'
import { describe, expect, it } from 'vitest'
import { CARD_ADMITTED } from '../../core/events.js'
import { admissionOfRow, replacingAdmissionAmong } from '../../nodes/launch/stale-admission.js'

const CARD = 2326
const FIRST = `${CARD_ADMITTED}:${CARD}:80b41c376e5b:2026-11-26T14:58:55Z`
const SECOND = `${CARD_ADMITTED}:${CARD}:9e4696a27c74:2026-12-05T09:12:40Z`
const admittedBy = (dedupeKey: string): AdmissionRow => ({ dedupe_key: dedupeKey, data: { lane: 'lane-a' } })

describe('a re-admit withdraws the launch task of the earlier admit generation', () => {
  it('a re-admit withdraws the launch task of the earlier admit generation', () => {
    expect(replacingAdmissionAmong(FIRST, [admittedBy(FIRST), admittedBy(SECOND)])).toBe(SECOND)
  })

  it('a task of a sub-generation of the earlier admission is withdrawn too', () => {
    expect(replacingAdmissionAmong(`${FIRST}:decision-7`, [admittedBy(FIRST), admittedBy(SECOND)])).toBe(SECOND)
  })

  it('the task of the current admission stays', () => {
    expect(replacingAdmissionAmong(SECOND, [admittedBy(FIRST), admittedBy(SECOND)])).toBeNull()
    expect(replacingAdmissionAmong(FIRST, [admittedBy(FIRST)])).toBeNull()
  })

  it('a task of no recorded admission, or with no generation, is not judged by admission', () => {
    expect(replacingAdmissionAmong('decision-9', [admittedBy(FIRST), admittedBy(SECOND)])).toBeNull()
    expect(replacingAdmissionAmong(undefined, [admittedBy(FIRST), admittedBy(SECOND)])).toBeNull()
    expect(replacingAdmissionAmong(FIRST, [])).toBeNull()
  })

  it('an admission named in the payload wins over the dedupe key of its event', () => {
    const named: AdmissionRow = { dedupe_key: `${CARD_ADMITTED}:${CARD}:x`, data: { admission: 'admission-2326-9e4696a27c74' } }
    expect(admissionOfRow(named)).toBe('admission-2326-9e4696a27c74')
    expect(admissionOfRow({ dedupe_key: SECOND, data: { admission: '' } })).toBe(SECOND)
    expect(replacingAdmissionAmong('admission-2326-80b41c376e5b', [{ dedupe_key: 'a', data: { admission: 'admission-2326-80b41c376e5b' } }, named])).toBe('admission-2326-9e4696a27c74')
  })
})
