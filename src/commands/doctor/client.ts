import type { CheckoutRecord, ClientInForce } from '../../client-record.js'
import type { Ui } from '../../ui/console.js'
import type { LimitPlace } from '../limit.js'
import { ClientFileRefused, clientHere } from '../client.js'

export type DoctorClient
  = | { kind: 'read', name: string, from: ClientInForce['idFrom'], model: string, modelFrom: ClientInForce['modelFrom'], file: string }
    | { kind: 'refused', file: string, why: string }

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
    if (error instanceof ClientFileRefused)
      return { client: { kind: 'refused', file: error.file, why: error.why }, machine: undefined }
    throw error
  }
}

export function printDoctorClient(ui: Ui, client: DoctorClient): void {
  if (client.kind === 'refused')
    ui.glitch(ui.lore.doctorClientRefused(client.file, client.why))
  else
    ui.line(ui.theme.dim(`  ${ui.lore.doctorClient(client.name, client.from)}`))
}
