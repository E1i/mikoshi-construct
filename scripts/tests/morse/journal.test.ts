import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { journalFolderOf, refuseJournalInside } from '../../policy/morse/journal.js'
import { predict } from '../../policy/morse/predict.js'
import { MorseRefusal } from '../../policy/morse/rules.js'
import { diskPredictionJournal } from '../../ports/prediction-journal.js'

const REPO_ROOT = path.join(import.meta.dirname, '..', '..', '..')

let world: string
let repository: string

beforeEach(() => {
  world = mkdtempSync(path.join(tmpdir(), 'morse-journal-'))
  repository = path.join(world, 'repo')
  mkdirSync(path.join(repository, 'docs'), { recursive: true })
})

afterEach(() => rmSync(world, { recursive: true, force: true }))

function refuse(journal: string): void {
  const placed = (written: string, folder: string): { written: string, realFolder: string } => ({ written, realFolder: diskPredictionJournal.realFolder(folder) })
  refuseJournalInside(placed(journal, journalFolderOf(journal)), [placed(repository, repository)])
}

describe('the refusal of a journal inside a repository', () => {
  it('a journal that a link leads into the repository is refused', () => {
    const link = path.join(world, 'link')
    symlinkSync(path.join(repository, 'docs'), link)
    const journal = path.join(link, 'morse.jsonl')
    expect(() => refuse(journal)).toThrow(new MorseRefusal(`the journal ${journal} is inside the repository ${repository}`))
  })

  it('a journal in the root of the repository is refused', () => {
    expect(() => refuse(path.join(repository, 'morse.jsonl'))).toThrow(MorseRefusal)
  })

  it('a journal beside the repository is accepted, also when its folder only starts like the repository', () => {
    mkdirSync(path.join(world, 'repo-journal'))
    expect(() => refuse(path.join(world, 'morse.jsonl'))).not.toThrow()
    expect(() => refuse(path.join(world, 'repo-journal', 'morse.jsonl'))).not.toThrow()
  })
})

describe('the disk of the journal', () => {
  it('a folder behind a link is given by its real path', () => {
    const link = path.join(world, 'link')
    symlinkSync(repository, link)
    expect(diskPredictionJournal.realFolder(link)).toBe(realpathSync(repository))
  })

  it('a folder that does not exist keeps its written path', () => {
    const missing = path.join(world, 'missing')
    expect(diskPredictionJournal.realFolder(missing)).toBe(missing)
  })

  it('each prediction is one more line at the end', () => {
    const journal = path.join(world, 'morse.jsonl')
    diskPredictionJournal.append(journal, '{"task":"1"}')
    diskPredictionJournal.append(journal, '{"task":"2"}')
    expect(readFileSync(journal, 'utf8')).toBe('{"task":"1"}\n{"task":"2"}\n')
  })
})

describe('the journal port in a prediction', () => {
  it('the refusal follows the real paths the port gives and nothing is appended', () => {
    const appended: string[] = []
    const journal = path.join(world, 'morse.jsonl')
    const leadsInside = { realFolder: () => '/one/folder', append: (_: string, line: string) => void appended.push(line) }
    expect(() => predict({ task: 't', base: 'HEAD', head: 'HEAD', journal, repo: REPO_ROOT, journalPort: leadsInside })).toThrow(`the journal ${journal} is inside the repository`)
    expect(appended).toEqual([])
  })
})
