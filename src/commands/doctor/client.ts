import type { CheckoutRecord, ClientInForce } from '../../client-record.js'
import type { Ui } from '../../ui/console.js'
import type { LimitPlace } from '../limit.js'
import { clientHere } from '../client.js'

export type DoctorClient
  = | { kind: 'read', name: string, from: ClientInForce['idFrom'], model: string, modelFrom: ClientInForce['modelFrom'], file: string }
    | { kind: 'refused', reason: string }

export interface ClientOfTheMachine {
  client: DoctorClient
  machine: CheckoutRecord | undefined
}

export function clientOfTheMachine(root: string, place: LimitPlace): ClientOfTheMachine {
  try {
    const { file, client: { id, idFrom, model, modelFrom }, sources } = clientHere(root, place, root)
    return { client: { kind: 'read', name: id, from: idFrom, model, modelFrom, file }, machine: sources.machine }
  }
  catch (error) {
    return { client: { kind: 'refused', reason: error instanceof Error ? error.message : String(error) }, machine: undefined }
  }
}

export function printDoctorClient(ui: Ui, client: DoctorClient): void {
  if (client.kind === 'refused')
    ui.glitch(ui.lore.doctorClientRefused(client.reason))
  else
    ui.line(ui.theme.dim(`  ${ui.lore.doctorClient(client.name, client.from)}`))
}
