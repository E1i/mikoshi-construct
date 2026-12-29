import type { AskedModel, ClientAdapter, ConfiguredModel, Effort, ModelAsk, ModelPick, Role, Strength } from '../ports/client/contract.js'
import { DEFAULT_CLIENT_MODEL } from '../../src/client-record.js'
import { CLIENT_DEFAULT } from '../ports/client/contract.js'

export const INHERIT = 'inherit'

export interface ModelNeed<Scale = Strength> {
  strength: Scale
  effort: Effort | null
}

export type Subagent = 'architect' | 'brief' | 'harness' | 'implementer' | 'review' | 'scan'

export type SubagentStrength = Strength | typeof INHERIT

const AS_THE_CLIENT_DOES: ModelNeed = { strength: CLIENT_DEFAULT, effort: null }

export const MODEL_POLICY: Readonly<Record<Role, ModelNeed>> = {
  launch: AS_THE_CLIENT_DOES,
  answer: AS_THE_CLIENT_DOES,
  review: AS_THE_CLIENT_DOES,
  ladder: AS_THE_CLIENT_DOES,
  ghost: AS_THE_CLIENT_DOES,
  window: AS_THE_CLIENT_DOES,
}

export const SUBAGENT_MODEL_POLICY: Readonly<Record<Subagent, ModelNeed<SubagentStrength>>> = {
  architect: { strength: INHERIT, effort: 'xhigh' },
  brief: { strength: 'standard', effort: null },
  harness: { strength: INHERIT, effort: 'low' },
  implementer: { strength: 'standard', effort: 'low' },
  review: AS_THE_CLIENT_DOES,
  scan: AS_THE_CLIENT_DOES,
}

export type AskedClient = Pick<ClientAdapter, 'modelFor' | 'recordedModel'>

function configuredModel(recorded: ClientAdapter['recordedModel'], reviewSetting: string | undefined): ConfiguredModel | null {
  if (reviewSetting !== undefined)
    return { name: reviewSetting, from: 'review-setting' }
  return recorded === undefined || recorded === DEFAULT_CLIENT_MODEL ? null : { name: recorded, from: 'client-record' }
}

export function modelAskOf(role: Role, recorded: ClientAdapter['recordedModel'], reviewSetting?: string): ModelAsk {
  return { ...MODEL_POLICY[role], configured: configuredModel(recorded, role === 'review' ? reviewSetting : undefined) }
}

export function modelPickOf(client: AskedClient, role: Role, reviewSetting?: string): ModelPick {
  const pick = client.modelFor(modelAskOf(role, client.recordedModel, reviewSetting))
  if ('kind' in pick)
    throw new Error(pick.reason)
  return pick
}

export function askedModelOf({ model, effort }: { model?: string | null, effort?: Effort | null }): AskedModel {
  return { asked_model: model ?? CLIENT_DEFAULT, asked_effort: effort ?? CLIENT_DEFAULT }
}
