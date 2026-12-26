import { CREATES_KINDS, parseCreatesEntry } from '../touch-scope.js'

export interface OpenPr {
  number: number
  title: string
  runsAwaitingApproval: boolean
  files: string[]
}

export interface OwnerMergeKind {
  kind: string
  globs: string[]
  title: string | null
  notChecked: boolean
}

function tableRows(text: string, headerStart: string): string[][] {
  const lines = text.split('\n')
  const headerIndex = lines.findIndex(line => line.trim().startsWith(headerStart))
  if (headerIndex === -1)
    return []
  const rows: string[][] = []
  for (let index = headerIndex + 2; index < lines.length; index++) {
    const line = lines[index]!.trim()
    if (!line.startsWith('|'))
      break
    rows.push(line.split('|').slice(1, -1).map(cell => cell.trim()))
  }
  return rows
}

const TITLE_MATCH = /matched by title:\s*«([^»]+)»/
const NOT_CHECKED_MATCH = /not checked by paths/

export function readOwnerMergeKinds(ownerMergesText: string): OwnerMergeKind[] {
  return tableRows(ownerMergesText, '| kind |').map((cells) => {
    const kind = cells[0] ?? ''
    const cell = cells[1] ?? ''
    const titleMatch = TITLE_MATCH.exec(cell)
    if (titleMatch)
      return { kind, globs: [], title: titleMatch[1]!, notChecked: false }
    if (NOT_CHECKED_MATCH.test(cell))
      return { kind, globs: [], title: null, notChecked: true }
    const globs = [...cell.matchAll(/`([^`]+)`/g)].map(match => match[1]!)
    return { kind, globs, title: null, notChecked: false }
  })
}

export const GHOSTS_FILES = 'architecture/ghosts-files.md'
export const GHOSTS_FILE_KINDS = CREATES_KINDS

export type GhostsFileKind = typeof GHOSTS_FILE_KINDS[number]

export interface GhostsFile {
  file: string
  kind: GhostsFileKind
}

function ghostsFileKind(value: string): GhostsFileKind | null {
  return (GHOSTS_FILE_KINDS as readonly string[]).includes(value) ? value as GhostsFileKind : null
}

export function readGhostsFiles(ghostsFilesText: string): GhostsFile[] {
  return tableRows(ghostsFilesText, '| file |').flatMap((cells) => {
    const file = /^`([^`]+)`$/.exec(cells[0] ?? '')?.[1]
    const kind = ghostsFileKind(cells[1] ?? '')
    return file === undefined || kind === null ? [] : [{ file, kind }]
  })
}

export function declaredGhostsFile(createsEntry: string): GhostsFile | null {
  const parsed = parseCreatesEntry(createsEntry)
  return parsed.kind === 'refused' || parsed.fileKind === null ? null : { file: parsed.path, kind: parsed.fileKind }
}
