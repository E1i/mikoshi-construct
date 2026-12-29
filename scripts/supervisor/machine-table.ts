import type { ClientAdapter, Refusal, Role } from '../ports/client/contract.js'
import type { RecordedClient } from '../ports/client/index.js'
import type { ClientProcessNames, ProcessTable } from '../ports/process-table.js'
import type { TickParts } from './run-process.js'
import process from 'node:process'
import { machineProcesses } from '../core/quality/machine-sessions.js'
import { mainCheckoutOf } from '../nodes/launch/lane-assign.js'
import { recordedClient } from '../ports/client/index.js'
import { OsProcessTable, StoredProcessTable } from '../ports/process-table.js'
import { clientPortOf } from '../window/loop.js'
import { liveThenStored, snapshotIdentities } from './recorded-worker.js'

export const liveMachineTable = (): ProcessTable => new OsProcessTable()

export const storedMachineTable = (): ProcessTable => new StoredProcessTable(machineProcesses())

export const liveThenStoredMachineTable = (): ProcessTable => liveThenStored(liveMachineTable(), storedMachineTable())

export const tickTables = (client: { processes: ClientProcessNames }): Pick<TickParts, 'table' | 'sampledTable'> => ({ table: new OsProcessTable(client.processes), sampledTable: storedMachineTable() })

export const storedMachineIdentities = (): ReturnType<typeof snapshotIdentities> => snapshotIdentities(storedMachineTable())

export function recordedAdapterOf(defaultClient: ClientAdapter, role: Role): ClientAdapter | Refusal {
  const choice = clientPortOf(defaultClient).clientForRoleIn(mainCheckoutOf(process.cwd()), role)
  return 'kind' in choice ? choice : choice.adapter
}

export function recordedWindowAdapterOf(defaultClient: ClientAdapter): ClientAdapter | Refusal {
  return clientPortOf(defaultClient).windowAdapterIn(mainCheckoutOf(process.cwd()))
}

export function recordedClientOf(defaultClient: ClientAdapter, role: Role): RecordedClient {
  return recordedClient(() => recordedAdapterOf(defaultClient, role))
}

export function recordedProcessesOf(defaultClient: ClientAdapter): ClientProcessNames {
  const checkout = mainCheckoutOf(process.cwd())
  return {
    get processNames() {
      return clientPortOf(defaultClient).processNamesIn(checkout)
    },
  }
}
