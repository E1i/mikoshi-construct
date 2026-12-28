import { DatabaseSync } from 'node:sqlite'

export const openReadOnlyBus = (busPath: string): DatabaseSync => new DatabaseSync(busPath, { readOnly: true })

export type BusDb = ReturnType<typeof openReadOnlyBus>
