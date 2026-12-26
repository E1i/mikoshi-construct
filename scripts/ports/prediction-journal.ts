import { appendFileSync, realpathSync } from 'node:fs'

export interface PredictionJournal {
  realFolder: (folder: string) => string
  append: (journalPath: string, line: string) => void
}

function realFolderOnDisk(folder: string): string {
  try {
    return realpathSync(folder)
  }
  catch {
    return folder
  }
}

export const diskPredictionJournal: PredictionJournal = {
  realFolder: realFolderOnDisk,
  append: (journalPath, line) => appendFileSync(journalPath, `${line}\n`),
}
