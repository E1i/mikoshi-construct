import type { DatabaseSync } from 'node:sqlite'
import type { Measures, MeasureWindow } from '../conveyor/measures.js'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { parseArgs } from 'node:util'
import * as conveyor from '../conveyor/measures.js'
import { measureLines } from '../conveyor/measures.js'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import { defaultBusPath } from '../core/bus-path.js'

export function measures(db: DatabaseSync, window: MeasureWindow): Measures {
  return conveyor.measures(BUS_CONTRACT, db, window)
}

export const USAGE = 'usage: conveyor:measures --from <ts> --to <ts> [--bus <bus.db>] [--json]'

export function runMeasures(args: readonly string[], busPath: string, write: (line: string) => void): number {
  const { values } = parseArgs({ args: [...args], options: { from: { type: 'string' }, to: { type: 'string' }, json: { type: 'boolean' }, bus: { type: 'string' } } })
  if (values.from === undefined || values.to === undefined) {
    write(USAGE)
    return 2
  }
  const db = BUS_CONTRACT.openReadOnly(values.bus ?? busPath)
  try {
    const taken = measures(db, { from: values.from, to: values.to })
    for (const line of values.json === true ? [JSON.stringify(taken)] : measureLines(taken))
      write(line)
    return 0
  }
  finally {
    db.close()
  }
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === import.meta.filename)
  process.exitCode = runMeasures(process.argv.slice(2), defaultBusPath(), line => process.stdout.write(`${line}\n`))
