import type { RuleEvent, WitnessRecordRules } from '../../core/decisions/rule-reads.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CARD_ADMITTED, WITNESS_RECORDED } from '../../core/events/events.js'

const MERGE_POLICY = '../../policy/policy.js'
const POLICY_DIR = path.join(import.meta.dirname, '../../policy')
const POLICY = 'policy.ts'
const WITNESS_DENIAL = 'witness-denial.ts'
const LINES_AT_MOST = 700
const CARD = 3179
const PR = 2651
const HEAD = 'a'.repeat(40)
const BASE = 'b'.repeat(40)
const OTHER_BASE = 'c'.repeat(40)
const BODY = 'body-1'
const COMMAND = 'pnpm exec vitest run a.test.ts'
const CARD_TEXT = `Do it.\n\nWitnesses:\n- \`${COMMAND}\` exits 0; red on main\n`

function sourceOf(file: string): string {
  return readFileSync(path.join(POLICY_DIR, file), 'utf8')
}

function linesOf(file: string): number {
  return sourceOf(file).trimEnd().split('\n').length
}

async function witnessRules(): Promise<typeof import('../../policy/witness-denial.js')> {
  return import('../../policy/witness-denial.js')
}

async function witnessRulesWhereTheMergePolicyCannotLoad(): Promise<typeof import('../../policy/witness-denial.js')> {
  vi.resetModules()
  vi.doMock(MERGE_POLICY, () => {
    throw new Error('the judgement of the witnesses loads the merge policy')
  })
  return witnessRules()
}

afterEach(() => {
  vi.doUnmock(MERGE_POLICY)
  vi.resetModules()
})

function rulesInMemory(verdict: string | null, { text = CARD_TEXT, mergeRecord = null }: { text?: string, mergeRecord?: Record<string, unknown> | null } = {}): WitnessRecordRules {
  const event = (id: number, type: string, head: string | null, data: Record<string, unknown>): RuleEvent => ({ id, ts: null, type, card_id: CARD, head, data })
  const journal = [
    event(1, CARD_ADMITTED, null, { bodySha: BODY, text }),
    ...(verdict === null ? [] : [event(2, WITNESS_RECORDED, HEAD, { verdict, base: BASE, cardBody: BODY, detail: 'the run' })]),
  ]
  return {
    ofCard: (cardId, { types, head }) => journal.filter(row => row.card_id === cardId && types.includes(row.type) && (head === undefined || row.head === head)),
    mergeRecordOf: pr => pr === PR ? mergeRecord : null,
  }
}

describe('the policy of a merge is split by duty', () => {
  it('the merge policy and the part split from it have at most 700 lines each', () => {
    expect([POLICY, WITNESS_DENIAL].filter(file => linesOf(file) > LINES_AT_MOST)).toEqual([])
  })

  it('the merge policy re-exports nothing and does not reach the witnesses', () => {
    expect(sourceOf(POLICY)).not.toMatch(/^export (?:type )?[{*]/m)
    expect(sourceOf(POLICY)).not.toContain('./witness-denial.js')
  })

  it('a witness with no green record denies without the merge policy', async () => {
    const { GREEN, RED, UNCHECKED, witnessDenial } = await witnessRulesWhereTheMergePolicyCannotLoad()
    const detailUnder = (verdict: string | null): string | undefined => witnessDenial(rulesInMemory(verdict), CARD, HEAD, BASE)?.detail
    expect(detailUnder(null)).toContain(`no ${WITNESS_RECORDED} for card #${CARD} at head ${HEAD} on the base ${BASE} under card body ${BODY}`)
    expect(detailUnder(RED)).toContain('is red: the run')
    expect(detailUnder('a word no node writes')).toContain('is red: the run')
    expect(detailUnder(UNCHECKED)).toContain('could not check, so nothing passed: the run')
    expect(witnessDenial(rulesInMemory(GREEN), CARD, HEAD, BASE)).toBeNull()
    expect(witnessDenial(rulesInMemory(GREEN), CARD, HEAD, OTHER_BASE)?.base).toBe(OTHER_BASE)
  })

  it('a card with no witness is not denied, and a missing head or base is named', async () => {
    const { GREEN, witnessDenial } = await witnessRules()
    expect(witnessDenial(rulesInMemory(null, { text: 'Do it.' }), CARD, HEAD, BASE)).toBeNull()
    expect(witnessDenial(rulesInMemory(GREEN), CARD, null, BASE)?.detail).toContain('names no head')
    expect(witnessDenial(rulesInMemory(GREEN), CARD, HEAD, null)?.detail).toContain('names no base')
  })

  it('a close judges the witnesses on the base its merge was recorded with', async () => {
    const { closeWitnessDenial, GREEN } = await witnessRules()
    const closedAfter = (mergeRecord: Record<string, unknown> | null): ReturnType<typeof closeWitnessDenial> => closeWitnessDenial(rulesInMemory(GREEN, { mergeRecord }), CARD, PR, HEAD)
    expect(closedAfter(null)).toBeNull()
    expect(closedAfter({ witnessBase: BASE })).toBeNull()
    expect(closedAfter({ witnessBase: OTHER_BASE })?.base).toBe(OTHER_BASE)
    expect(closedAfter({})).toBeNull()
  })

  it('the runs of a card are the commands of its witnesses', async () => {
    const { cardWitnessRunsOf } = await witnessRules()
    expect(cardWitnessRunsOf(rulesInMemory(null), CARD)).toEqual([COMMAND])
    expect(cardWitnessRunsOf(rulesInMemory(null), CARD + 1)).toEqual([])
  })
})
