import type { CheckoutRecord, MachineClients } from '../../src/client-record.js'
import type { Refusal } from './client/contract.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { CLIENTS_FILE_NAME, machineClientsIn, machineFileRefused, ownEntry } from '../../src/client-record.js'
import { checkoutKeyOf } from '../core/layout/bus-path.js'

export { CLIENTS_FILE_NAME } from '../../src/client-record.js'

function textOf(file: string): string | null {
  try {
    return readFileSync(file, 'utf8')
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      return null
    throw error
  }
}

function machineClients(machineDir: string): MachineClients | null | Refusal {
  const file = path.join(machineDir, CLIENTS_FILE_NAME)
  try {
    const text = textOf(file)
    return text === null ? null : machineClientsIn(text)
  }
  catch (error) {
    return { kind: 'refused', reason: machineFileRefused(file, error) }
  }
}

function isRefusal(clients: MachineClients | Refusal): clients is Refusal {
  return 'kind' in clients && clients.kind === 'refused'
}

export function machineClientHome(machineDir: string, client: string): string | null | Refusal {
  const clients = machineClients(machineDir)
  return clients === null || isRefusal(clients) ? clients : ownEntry(clients.homes, client)?.home ?? null
}

export function machineCheckoutRecord(machineDir: string, root: string): CheckoutRecord | undefined {
  const clients = machineClients(machineDir)
  if (clients === null)
    return undefined
  if (isRefusal(clients))
    throw new Error(clients.reason)
  return ownEntry(clients.checkouts, checkoutKeyOf(root))
}
