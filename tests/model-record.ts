import type { Mechanics, RepositoryModel } from '../src/model/schema.js'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { repositoryFilesAt } from '../src/detect/repository-files.js'
import { discoverMechanics, readGit } from '../src/model/discovery.js'
import { MODEL_FILE } from '../src/model/schema.js'
import { modelRecordText, readModel } from '../src/model/write.js'

export function putModel(dir: string, model: RepositoryModel): void {
  writeFileSync(path.join(dir, MODEL_FILE), modelRecordText(model))
}

export function mechanicsAt(dir: string): Mechanics {
  return discoverMechanics(repositoryFilesAt(dir), readGit(dir))
}

export function modelAt(dir: string): RepositoryModel | null {
  return readModel(repositoryFilesAt(dir))
}
