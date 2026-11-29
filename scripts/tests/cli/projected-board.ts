import type { BoardData } from '../../cli/board-page.js'
import path from 'node:path'
import vm from 'node:vm'
import { sectionFileOf } from '../../cli/board-page/sections.js'

export type ReadText = (file: string) => string | undefined

export function projectedBoard(dataFile: string, read: ReadText): BoardData {
  const window: { BOARD?: BoardData } = {}
  vm.runInNewContext(read(dataFile) ?? '', { window })
  const board = window.BOARD!
  const slots: Record<string, string> = { ...board.slots }
  for (const name of Object.keys(board.hashes ?? {})) {
    vm.runInNewContext(read(sectionFileOf(path.dirname(dataFile), name)) ?? '', { window: { BOARD_SECTION: (given: string, _hash: string, html: string) => {
      slots[given] = html
    } } })
  }
  return { ...board, slots: slots as unknown as BoardData['slots'] }
}

export function projectedScript(dataFile: string, read: ReadText): string {
  return `window.BOARD = ${JSON.stringify(projectedBoard(dataFile, read))}\n`
}
