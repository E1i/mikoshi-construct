import type { CostBus } from '../src/commands/cost/bus.js'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

function readsNoBus(): never {
  throw new Error('this test reads no bus')
}

export const UNREAD_BUS: CostBus = { readOnly: readsNoBus, busReads: readsNoBus, cardReads: readsNoBus }

export function isolatedCostRoots(): { bus: CostBus, projectsDir: string, shiftRoot: string, busPath: string } {
  const home = mkdtempSync(path.join(tmpdir(), 'construct-cost-roots-'))
  return { bus: UNREAD_BUS, projectsDir: path.join(home, 'projects'), shiftRoot: path.join(home, 'shift'), busPath: path.join(home, 'bus.db') }
}
