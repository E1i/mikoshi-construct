import type { ModelPicture, StateSource } from '../model/graph.js'
import type { Ui, Writer } from '../ui/console.js'
import path from 'node:path'
import { repositoryFilesAt } from '../detect/repository-files.js'
import { PICTURE_PROSE, pictureOfModel } from '../model/graph.js'
import { deriveModelState } from '../model/state.js'
import { readModel } from '../model/write.js'

export function modelPicture(dir: string, states: StateSource = deriveModelState): ModelPicture {
  const root = path.resolve(dir)
  const repository = repositoryFilesAt(root)
  return pictureOfModel(readModel(repository), repository, states)
}

export const GRAPH_EXIT = {
  drawn: 0,
  nothingDrawn: 0,
} as const

export function printGraph(ui: Ui, picture: ModelPicture, write: Writer): number {
  if (picture.at === 'drawn') {
    write(picture.mermaid)
    return GRAPH_EXIT.drawn
  }
  ui.line(ui.lore.graphNothingDrawn(PICTURE_PROSE[picture.at]))
  return GRAPH_EXIT.nothingDrawn
}
