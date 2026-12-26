import { readFileSync } from 'node:fs'
import process from 'node:process'
import { repositoryFilesAt } from '../../src/detect/repository-files.js'
import { pictureOfModel } from '../../src/model/graph.js'
import { readModel } from '../../src/model/write.js'
import { PICTURE_DOC, PICTURE_DOC_PATH, REPO_ROOT, staleProblems } from './render.js'

const repository = repositoryFilesAt(REPO_ROOT)
const problems = staleProblems(readFileSync(PICTURE_DOC_PATH, 'utf8'), pictureOfModel(readModel(repository), repository), PICTURE_DOC)

if (problems.length > 0) {
  console.error(problems.join('\n'))
  process.exit(1)
}
