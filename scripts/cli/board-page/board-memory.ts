import type { ProcessTable } from '../../ports/process-table.js'
import type { BoardPageRepository } from './bus-port.js'
import type { ConfigReading, LimitChangesAfter } from './config-tree.js'
import { machineDir } from '../../core/quality/machine-sessions.js'
import { WindowOverhead } from '../../window/board.js'
import { ConfigTreeReader, limitFileSources, measuredNow } from './config-tree.js'

export type OverheadBoard = Pick<BoardPageRepository, 'overhead'>

export class BoardMemory {
  private readonly limits: ConfigTreeReader
  private open: { board: OverheadBoard, overhead: WindowOverhead } | null = null

  constructor(table: Pick<ProcessTable, 'snapshot'>, dir: string = machineDir()) {
    this.limits = new ConfigTreeReader(limitFileSources(dir, measuredNow(dir, table)))
  }

  config(changesAfter?: LimitChangesAfter): ConfigReading {
    return this.limits.read(changesAfter)
  }

  overheadOf(board: OverheadBoard): WindowOverhead {
    if (this.open?.board !== board)
      this.open = { board, overhead: new WindowOverhead(board.overhead()) }
    return this.open.overhead
  }
}
