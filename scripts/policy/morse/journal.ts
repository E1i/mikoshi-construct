import path from 'node:path'
import { MorseRefusal } from './rules.js'

export interface PlacedFolder {
  written: string
  realFolder: string
}

export function journalFolderOf(journalPath: string): string {
  return path.dirname(path.resolve(journalPath))
}

export function refuseJournalInside(journal: PlacedFolder, repositories: PlacedFolder[]): void {
  for (const repository of repositories) {
    const relative = path.relative(repository.realFolder, journal.realFolder)
    const outside = relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)
    if (!outside)
      throw new MorseRefusal(`the journal ${journal.written} is inside the repository ${repository.written}`)
  }
}
