import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { MACHINE_DIR_VARIABLE, MACHINE_LIMIT_FILE } from '../../core/quality/machine-sessions.js'
import { REVIEW_MODEL_VARIABLE, reviewModelOf } from '../../ports/session.js'

function machineWith(limits: object): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'review-model-'))
  writeFileSync(path.join(dir, MACHINE_LIMIT_FILE), JSON.stringify(limits))
  return dir
}

describe('the review model of limit.json', () => {
  it('is read from limit.json in the machine directory when CONSTRUCT_REVIEW_MODEL is not set', () => {
    const dir = machineWith({ sessions: 3, reviewModel: 'claude-sonnet-5-5' })
    expect(reviewModelOf({ [MACHINE_DIR_VARIABLE]: dir })).toBe('claude-sonnet-5-5')
    expect(reviewModelOf({ [MACHINE_DIR_VARIABLE]: dir, [REVIEW_MODEL_VARIABLE]: '' })).toBe('claude-sonnet-5-5')
  })

  it('lets CONSTRUCT_REVIEW_MODEL override limit.json only when set', () => {
    const dir = machineWith({ reviewModel: 'claude-sonnet-5-5' })
    expect(reviewModelOf({ [MACHINE_DIR_VARIABLE]: dir, [REVIEW_MODEL_VARIABLE]: 'claude-opus-5-5' })).toBe('claude-opus-5-5')
    expect(reviewModelOf({ [REVIEW_MODEL_VARIABLE]: 'claude-opus-5-5' }, () => 'claude-haiku-5-5')).toBe('claude-opus-5-5')
    expect(reviewModelOf({}, () => 'claude-haiku-5-5')).toBe('claude-haiku-5-5')
  })

  it('a missing file, a missing key or a value that is not a model name reads as no model', () => {
    expect(reviewModelOf({ [MACHINE_DIR_VARIABLE]: machineWith({ sessions: 2 }) })).toBeUndefined()
    expect(reviewModelOf({ [MACHINE_DIR_VARIABLE]: machineWith({ reviewModel: 7 }) })).toBeUndefined()
    expect(reviewModelOf({ [MACHINE_DIR_VARIABLE]: machineWith({ reviewModel: ' ' }) })).toBeUndefined()
    expect(reviewModelOf({ [MACHINE_DIR_VARIABLE]: mkdtempSync(path.join(tmpdir(), 'review-model-absent-')) })).toBeUndefined()
  })
})
