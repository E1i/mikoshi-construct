import type { PredictionJournal } from '../../ports/prediction-journal.js'
import type { ChangedFile, Prediction } from './rules.js'
import process from 'node:process'
import { getChangedFiles, gitTopLevel, resolveRevision } from '../../ports/diff.js'
import { journalFolderOf, refuseJournalInside } from './journal.js'
import { classify } from './rules.js'

export interface PredictRequest {
  task: string
  base: string
  head: string
  journal: string
  repo: string
  journalPort: PredictionJournal
}

export interface PredictionLine extends Prediction {
  task: string
  base: string
  head: string
}

export interface Predicted {
  line: PredictionLine
  files: ChangedFile[]
}

export function predict(request: PredictRequest): Predicted {
  const { task, journal, repo, journalPort } = request
  const repositories = [repo, process.cwd()].map(gitTopLevel).filter(top => top !== null)
  refuseJournalInside(
    { written: journal, realFolder: journalPort.realFolder(journalFolderOf(journal)) },
    repositories.map(top => ({ written: top, realFolder: journalPort.realFolder(top) })),
  )
  const base = resolveRevision(repo, request.base)
  const head = resolveRevision(repo, request.head)
  const files = getChangedFiles(repo, base, head)
  const prediction = classify(files)
  const line: PredictionLine = { task, base, head, verdict: prediction.verdict, rule: prediction.rule, why: prediction.why }
  journalPort.append(journal, JSON.stringify(line))
  return { line, files }
}
