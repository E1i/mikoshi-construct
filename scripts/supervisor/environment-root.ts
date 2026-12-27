import type { ProcessTable } from '../ports/process-table.js'
import process from 'node:process'
import { machineProcesses } from '../core/machine-sessions.js'
import { OsProcessTable, StoredProcessTable } from '../ports/process-table.js'
import { liveThenStored, snapshotIdentities } from './recorded-worker.js'

export const PROCESS_ENVIRONMENT: NodeJS.ProcessEnv = process.env

export const liveMachineTable = (): ProcessTable => new OsProcessTable()

export const storedMachineTable = (): ProcessTable => new StoredProcessTable(machineProcesses())

export const liveThenStoredMachineTable = (): ProcessTable => liveThenStored(liveMachineTable(), storedMachineTable())

export const storedMachineIdentities = (): ReturnType<typeof snapshotIdentities> => snapshotIdentities(storedMachineTable())
