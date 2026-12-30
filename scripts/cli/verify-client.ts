import type { VerifyClientAsk, VerifyClientPort, VerifyClientResult } from '../../src/commands/verify-client.js'
import type { SessionPolicy } from '../ports/client/contract.js'
import type { ClientDescription } from '../ports/client/described/schema.js'
import type { VerificationParts } from '../ports/client/verification/run.js'
import { CLIENT_DESCRIPTIONS_DIR, modelWithProvider, rowsNotPassed, VERIFICATION_ROWS } from '../../src/client-record.js'
import { measuredOr } from '../ports/client/contract.js'
import { placesIn } from '../ports/client/described/schema.js'
import { describedClientsOf } from '../ports/client/index.js'
import { descriptionHash, thisMachineSystem, verifiedClientsIn, writeVerification } from '../ports/client/verification/record.js'
import { machineVerificationParts, verifyClient } from '../ports/client/verification/run.js'
import { machineDirOf } from '../ports/machine-limit-file.js'
import { sessionFence } from '../ports/shift-settings.js'

type Refused = Extract<VerifyClientResult, { kind: 'refused' }>

function refused(reason: string): Refused {
  return { kind: 'refused', reason }
}

function descriptionNamed(dir: string, id: string): ClientDescription | Refused {
  const described = describedClientsOf(dir)
  const found = described.find(client => client.id === id)
  if (found?.description !== undefined)
    return found.description
  if (found !== undefined && 'kind' in found.client)
    return refused(found.client.reason)
  const known = described.map(client => client.id).join(', ') || 'none'
  return refused(`${id} is no described client: ${CLIENT_DESCRIPTIONS_DIR}/ of this checkout describes ${known}, and a client with an adapter of its own is not verified`)
}

function modelAsked({ start }: ClientDescription, { model, provider }: VerifyClientAsk): string | null | Refused {
  if (provider === null)
    return model
  if (!placesIn(measuredOr(start, [])).includes('provider'))
    return refused('--provider is not carried by this client: its description holds no word with {provider}')
  return model === null ? refused(`the provider ${provider} is named with no model: name one with --model`) : modelWithProvider({ provider, model })
}

export function verifyClientPortOf(policy: SessionPolicy, env: NodeJS.ProcessEnv, parts: VerificationParts = machineVerificationParts()): VerifyClientPort {
  return async (ask) => {
    const description = descriptionNamed(ask.dir, ask.id)
    if ('kind' in description)
      return description
    const model = modelAsked(description, ask)
    if (typeof model === 'object' && model !== null)
      return model
    const machineDir = machineDirOf(env)
    const recorded = verifiedClientsIn(machineDir)
    if (recorded.kind === 'refused')
      return refused(recorded.reason)
    const result = await verifyClient({ description, policy, fenceOf: sessionFence, model, rowLimitMs: ask.rowLimitMs, keep: ask.keep, env }, parts)
    if (result.kind === 'refused')
      return result
    const rows = VERIFICATION_ROWS.map(row => result.rows.find(each => each.row === row)!)
    const file = writeVerification(machineDir, ask.id, { version: result.version, description: descriptionHash(description), system: thisMachineSystem(), at: new Date().toISOString(), rows })
    return { kind: 'judged', id: ask.id, version: result.version, passed: rowsNotPassed(rows).length === 0, rows, file, clientSaid: result.clientSaid, kept: result.kept }
  }
}
