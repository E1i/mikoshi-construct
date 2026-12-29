import type { ClientProcessNames, ProcessTable } from '../ports/process-table.js'
import type { TickParts } from './run-process.js'
import { machineProcesses } from '../core/quality/machine-sessions.js'
import { OsProcessTable, StoredProcessTable } from '../ports/process-table.js'
import { liveThenStored, snapshotIdentities } from './recorded-worker.js'

export const liveMachineTable = (): ProcessTable => new OsProcessTable()

export const storedMachineTable = (): ProcessTable => new StoredProcessTable(machineProcesses())

export const liveThenStoredMachineTable = (): ProcessTable => liveThenStored(liveMachineTable(), storedMachineTable())

export const tickTables = (client: { processes: ClientProcessNames }): Pick<TickParts, 'table' | 'sampledTable'> => ({ table: new OsProcessTable(client.processes), sampledTable: storedMachineTable() })

export const storedMachineIdentities = (): ReturnType<typeof snapshotIdentities> => snapshotIdentities(storedMachineTable())
