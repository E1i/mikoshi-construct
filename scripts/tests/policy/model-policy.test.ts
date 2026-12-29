import type { Subagent, SubagentStrength } from '../../policy/model-policy.js'
import type { ModelPick, Role } from '../../ports/client/contract.js'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MACHINE_DIR_VARIABLE, MACHINE_LIMIT_FILE } from '../../core/quality/machine-sessions.js'
import { askedModelOf, INHERIT, MODEL_POLICY, modelAskOf, modelPickOf, SUBAGENT_MODEL_POLICY } from '../../policy/model-policy.js'
import { ROLE_CONTRACTS } from '../../policy/role-contract.js'
import { codexAdapter } from '../../ports/client/codex/adapter.js'
import { CLIENT_DEFAULT } from '../../ports/client/contract.js'
import { REVIEW_MODEL_VARIABLE, reviewModelOf } from '../../ports/session.js'
import { claudeClient } from '../client/claude-client.js'

const AGENTS = path.resolve(import.meta.dirname, '../../../.claude/agents')
const ROLES = Object.keys(ROLE_CONTRACTS) as Role[]
const SUBAGENTS = Object.keys(SUBAGENT_MODEL_POLICY) as Subagent[]
const NOTHING_PICKED: ModelPick = { model: null, effort: null }
const temporaries: string[] = []

afterEach(() => {
  for (const dir of temporaries.splice(0))
    rmSync(dir, { recursive: true, force: true })
})

function machineWith(limits: object): NodeJS.ProcessEnv {
  const dir = mkdtempSync(path.join(tmpdir(), 'model-policy-'))
  temporaries.push(dir)
  writeFileSync(path.join(dir, MACHINE_LIMIT_FILE), JSON.stringify(limits))
  return { [MACHINE_DIR_VARIABLE]: dir }
}

function picksUnder(env: NodeJS.ProcessEnv, client: Parameters<typeof modelPickOf>[0] = claudeClient): Record<string, ModelPick> {
  return Object.fromEntries(ROLES.map(role => [role, modelPickOf(client, role, reviewModelOf(env))]))
}

function everyRole(model: string | null, review = model): Record<string, ModelPick> {
  return Object.fromEntries(ROLES.map(role => [role, { model: role === 'review' ? review : model, effort: null }]))
}

function frontmatterOf(agent: string): { model: string | null, effort: string | null } {
  const head = readFileSync(path.join(AGENTS, `${agent}.md`), 'utf8').split('---')[1]!
  const valueOf = (key: string): string | null => new RegExp(`^${key}: (.+)$`, 'm').exec(head)?.[1]?.trim() ?? null
  return { model: valueOf('model'), effort: valueOf('effort') }
}

function frontmatterWordOf(strength: SubagentStrength): string | null {
  if (strength === INHERIT)
    return INHERIT
  return (claudeClient.modelFor({ strength, effort: null, configured: null }) as ModelPick).model
}

describe('the model of a role started by a process', () => {
  it('asks for the client default with no effort, for every role', () => {
    expect(MODEL_POLICY).toEqual(Object.fromEntries(ROLES.map(role => [role, { strength: CLIENT_DEFAULT, effort: null }])))
  })

  it.each([
    ['nothing configured', {}, {}, null],
    ['the review variable set', {}, { [REVIEW_MODEL_VARIABLE]: 'sonnet' }, 'sonnet'],
    ['the review model of limit.json', { reviewModel: 'claude-sonnet-5-5' }, {}, 'claude-sonnet-5-5'],
    ['the variable over limit.json', { reviewModel: 'claude-sonnet-5-5' }, { [REVIEW_MODEL_VARIABLE]: 'opus' }, 'opus'],
    ['a review model outside the offers', {}, { [REVIEW_MODEL_VARIABLE]: 'the-review-model' }, 'the-review-model'],
  ])('is what it was with %s', (_label, limits, env, review) => {
    expect(picksUnder({ ...machineWith(limits), ...env })).toEqual(everyRole(null, review))
    expect(picksUnder({ ...machineWith(limits), ...env }, codexAdapter)).toEqual(everyRole(null, review))
  })
})

describe('the model of the client record', () => {
  it('reaches every role, and a review setting stays before it', () => {
    const recorded = { ...claudeClient, recordedModel: 'opus' }
    expect(picksUnder(machineWith({}), recorded)).toEqual(everyRole('opus'))
    expect(picksUnder(machineWith({ reviewModel: 'haiku' }), recorded)).toEqual(everyRole('opus', 'haiku'))
  })

  it('auto and an absent model configure nothing', () => {
    for (const recorded of ['auto', undefined])
      expect(modelAskOf('launch', recorded)).toEqual({ strength: CLIENT_DEFAULT, effort: null, configured: null })
  })

  it('is refused with the reason of the adapter when it is not offered', () => {
    expect(() => modelPickOf({ ...claudeClient, recordedModel: 'no-such-model' }, 'launch')).toThrow('the model no-such-model is not offered')
  })
})

describe('the rows of the subagents', () => {
  it('name exactly the files of .claude/agents', () => {
    expect([...SUBAGENTS].sort()).toEqual(readdirSync(AGENTS).filter(file => file.endsWith('.md')).map(file => path.basename(file, '.md')).sort())
  })

  it.each(SUBAGENTS)('the row of %s repeats the frontmatter of its file', (subagent) => {
    const { strength, effort } = SUBAGENT_MODEL_POLICY[subagent]
    expect({ model: frontmatterWordOf(strength), effort }).toEqual(frontmatterOf(subagent))
  })
})

describe('the words an event carries for the ask', () => {
  it('are client-default with none asked, never a guessed name', () => {
    expect(askedModelOf(NOTHING_PICKED)).toEqual({ asked_model: 'client-default', asked_effort: 'client-default' })
    expect(askedModelOf({})).toEqual({ asked_model: 'client-default', asked_effort: 'client-default' })
  })

  it('are the picked model and effort otherwise', () => {
    expect(askedModelOf({ model: 'opus', effort: 'high' })).toEqual({ asked_model: 'opus', asked_effort: 'high' })
  })
})
