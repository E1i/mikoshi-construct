import type { MutationIdentity } from './mutation-record.js'
import { messageOf } from '../layout/errors.js'
import { mutationIdOf } from './mutation-record.js'

export interface PackEdit extends MutationIdentity {
  id: string
}

export type ReadEdit = { edit: PackEdit } | { refused: string }
export type EditOf = (id: string) => ReadEdit | null

export const NOT_ITS_ID = 'the fields of its entry in the edits file do not hash to its id'
export const ENTRY_OF_ANOTHER_SHAPE = 'its entry in the edits file is of another shape'
export const EDITS_ARE_NO_LIST = 'the edits file of its pack is not a list'

const TEST_ENDING = /\.test\.ts$/
const EDITS_ENDING = '.json'

export function editsFileOf(testFile: string): string {
  return testFile.replace(TEST_ENDING, EDITS_ENDING)
}

export function packEditsText(edits: readonly PackEdit[]): string {
  return `${JSON.stringify(edits.map(({ id, file, operator, source, replacement }) => ({ id, file, operator, source, replacement })), null, 2)}\n`
}

export function startsOf(text: string, wanted: string): number[] {
  const starts: number[] = []
  for (let at = text.indexOf(wanted); at !== -1; at = text.indexOf(wanted, at + 1))
    starts.push(at)
  return starts
}

export function editedTexts({ source, replacement }: Pick<PackEdit, 'source' | 'replacement'>, text: string): string[] {
  return startsOf(text, source).map(at => text.slice(0, at) + replacement + text.slice(at + source.length))
}

function isPackEdit(entry: object): entry is PackEdit {
  const { file, operator, source, replacement } = entry as Record<string, unknown>
  return [file, operator, source].every(value => typeof value === 'string' && value !== '') && typeof replacement === 'string'
}

function readEntry(entry: object, id: string): ReadEdit {
  if (!isPackEdit(entry))
    return { refused: ENTRY_OF_ANOTHER_SHAPE }
  return mutationIdOf(entry) === id ? { edit: entry } : { refused: NOT_ITS_ID }
}

function entriesIn(text: string): { entries: readonly unknown[] } | { refused: string } {
  try {
    const value = JSON.parse(text) as unknown
    return Array.isArray(value) ? { entries: value } : { refused: EDITS_ARE_NO_LIST }
  }
  catch (error) {
    return { refused: `the edits file of its pack is not JSON: ${messageOf(error)}` }
  }
}

export function packEditsIn(text: string | null): EditOf {
  if (text === null)
    return () => null
  const list = entriesIn(text)
  if ('refused' in list)
    return () => list
  const read = new Map<string, ReadEdit>()
  for (const entry of list.entries) {
    if (entry === null || typeof entry !== 'object' || !('id' in entry) || typeof entry.id !== 'string')
      continue
    const earlier = read.get(entry.id)
    if (earlier === undefined || 'edit' in earlier)
      read.set(entry.id, readEntry(entry, entry.id))
  }
  return id => read.get(id) ?? null
}
