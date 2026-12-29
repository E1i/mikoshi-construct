import type { Effort, ModelAsk, ModelOffer, Refusal, Strength } from '../../ports/client/contract.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { codexAdapter } from '../../ports/client/codex/adapter.js'
import { CLIENT_DEFAULT } from '../../ports/client/contract.js'
import { REVIEW_MODEL_VARIABLE } from '../../ports/session.js'
import { claudeClient } from './claude-client.js'

const claudeAdapter = claudeClient

const NOT_OFFERED = 'gpt-6-astra'
const BLANK = ' '
const OUTSIDE_THE_OFFERS = 'the-review-model'
const NOTHING_ASKED: ModelAsk = { strength: CLIENT_DEFAULT, effort: null, configured: null }

afterEach(() => {
  vi.unstubAllEnvs()
})

function offers(): ModelOffer[] {
  const listed = claudeAdapter.models()
  expect(listed).not.toBeNull()
  return listed!
}

function offeredIds(): string[] {
  return offers().map(offer => offer.id)
}

function recorded(name: string): ModelAsk {
  return { ...NOTHING_ASKED, configured: { name, from: 'client-record' } }
}

describe('models', () => {
  it('offers every model name the repository sets today, with one offer per id', () => {
    const ids = offeredIds()
    expect(ids).toEqual(expect.arrayContaining(['sonnet', 'claude-sonnet-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5']))
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('says null for a context window the client does not report, and recommends no role', () => {
    for (const offer of offers())
      expect(offer).toMatchObject({ contextWindow: null, recommendedFor: [] })
  })

  it('offers every effort the client takes', () => {
    for (const offer of offers())
      expect(offer.efforts).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
  })
})

describe('modelFor with nothing asked', () => {
  it('gives an empty pick and reads no setting of its own', () => {
    vi.stubEnv(REVIEW_MODEL_VARIABLE, 'sonnet')
    for (const adapter of [claudeAdapter, codexAdapter])
      expect(adapter.modelFor(NOTHING_ASKED), adapter.id).toEqual({ model: null, effort: null })
  })
})

describe('modelFor with an asked strength or effort', () => {
  it('turns each strength into an offered model', () => {
    for (const [strength, model] of [['light', 'haiku'], ['standard', 'sonnet'], ['strong', 'opus']] as const) {
      expect(claudeAdapter.modelFor({ ...NOTHING_ASKED, strength })).toEqual({ model, effort: null })
      expect(offeredIds()).toContain(model)
    }
  })

  it('a configured model stands before the model of the strength', () => {
    expect(claudeAdapter.modelFor({ ...recorded('opus'), strength: 'light' })).toEqual({ model: 'opus', effort: null })
    expect(codexAdapter.modelFor({ ...recorded('some-model'), strength: 'light' })).toEqual({ model: 'some-model', effort: null })
  })

  it('an asked strength the adapter cannot carry is refused', () => {
    expect(codexAdapter.modelFor({ ...NOTHING_ASKED, strength: 'strong' })).toEqual({ kind: 'refused', reason: expect.stringContaining('the strength strong is not carried') })
    expect(claudeAdapter.modelFor({ ...NOTHING_ASKED, strength: 'enormous' as Strength })).toEqual({ kind: 'refused', reason: expect.stringContaining('the strength enormous is not carried') })
  })

  it('an asked effort the adapter cannot carry is refused', () => {
    expect(codexAdapter.modelFor({ ...NOTHING_ASKED, effort: 'high' })).toEqual({ kind: 'refused', reason: expect.stringContaining('the effort high is not carried') })
    expect(codexAdapter.modelFor({ ...recorded('some-model'), effort: 'high' })).toMatchObject({ kind: 'refused' })
    expect(claudeAdapter.modelFor({ ...NOTHING_ASKED, effort: 'boundless' as Effort })).toEqual({ kind: 'refused', reason: expect.stringContaining('the effort boundless is not carried') })
  })

  it('an effort the client takes stays in the pick', () => {
    for (const effort of offers()[0]!.efforts)
      expect(claudeAdapter.modelFor({ ...NOTHING_ASKED, effort })).toEqual({ model: null, effort })
  })
})

describe('modelFor with a configured model', () => {
  it('returns each offer as the record names it', () => {
    for (const id of offeredIds())
      expect(claudeAdapter.modelFor(recorded(id))).toEqual({ model: id, effort: null })
  })

  it('passes a review setting outside the offers', () => {
    expect(claudeAdapter.modelFor({ ...NOTHING_ASKED, configured: { name: OUTSIDE_THE_OFFERS, from: 'review-setting' } })).toEqual({ model: OUTSIDE_THE_OFFERS, effort: null })
  })

  it.each([NOT_OFFERED, 'Sonnet', '', BLANK])('refuses %j of the record, naming it and every offer, and picks nothing', (wanted) => {
    const refusal = claudeAdapter.modelFor(recorded(wanted)) as Refusal
    expect(refusal.kind).toBe('refused')
    expect(refusal).not.toHaveProperty('model')
    expect(refusal.reason).toContain(`the model ${wanted} `)
    for (const id of offeredIds())
      expect(refusal.reason).toContain(id)
  })
})
