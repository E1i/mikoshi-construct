import type { ClientAdapter, Refusal } from '../contract.js'
import type { VerifiedHere } from './adapter.js'
import type { ClientDescription } from './schema.js'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { CLIENT_DESCRIPTIONS_DIR } from '../../../../src/client-record.js'
import { repositoryRoot } from '../../../core/layout/bus-path.js'
import { describedAdapter } from './adapter.js'
import { parsedDescription } from './schema.js'

export const BUILT_IN_DESCRIPTIONS: readonly ClientDescription[] = []

export interface DescribedClient {
  id: string
  client: ClientAdapter | Refusal
}

export interface DescriptionSources {
  builtIn?: readonly ClientDescription[]
  verified?: VerifiedHere
}

const DESCRIPTION_FILE = '.json'
const GIT_ENTRY = '.git'
const GITDIR_POINTER = /^gitdir:(.+)$/m

function mainCheckoutOf(place: string): string {
  const root = repositoryRoot(place)
  if (root === null)
    return place
  const entry = path.join(root, GIT_ENTRY)
  if (!statSync(entry).isFile())
    return root
  const gitDir = path.resolve(root, GITDIR_POINTER.exec(readFileSync(entry, 'utf8'))?.[1]?.trim() ?? GIT_ENTRY)
  try {
    const common = path.resolve(gitDir, readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim())
    return path.basename(common) === GIT_ENTRY ? path.dirname(common) : root
  }
  catch {
    return root
  }
}

function because(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function refusedFile(file: string, why: string): Refusal {
  return { kind: 'refused', reason: `the client description ${file} is refused: ${why}` }
}

function descriptionIn(folder: string, id: string, taken: readonly string[]): ClientDescription | Refusal {
  const file = path.join(CLIENT_DESCRIPTIONS_DIR, `${id}${DESCRIPTION_FILE}`)
  try {
    const description = parsedDescription(JSON.parse(readFileSync(path.join(folder, `${id}${DESCRIPTION_FILE}`), 'utf8')))
    if ('kind' in description)
      return refusedFile(file, description.reason)
    if (description.id !== id)
      return refusedFile(file, `id is ${description.id}, and the file is named by the id of its client`)
    return taken.includes(id) ? refusedFile(file, `id is ${id}, which a client of the package already has`) : description
  }
  catch (error) {
    return refusedFile(file, because(error))
  }
}

function descriptionFilesIn(folder: string): string[] | Refusal {
  try {
    return readdirSync(folder).filter(file => file.endsWith(DESCRIPTION_FILE)).sort()
  }
  catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? [] : refusedFile(CLIENT_DESCRIPTIONS_DIR, because(error))
  }
}

export function describedClientsIn(place: string, adapterIds: readonly string[], { builtIn = BUILT_IN_DESCRIPTIONS, verified }: DescriptionSources = {}): DescribedClient[] {
  const taken = [...adapterIds, ...builtIn.map(({ id }) => id)]
  const folder = path.join(mainCheckoutOf(place), CLIENT_DESCRIPTIONS_DIR)
  const files = descriptionFilesIn(folder)
  const own = 'kind' in files
    ? []
    : files.map((file) => {
        const id = file.slice(0, -DESCRIPTION_FILE.length)
        const description = descriptionIn(folder, id, taken)
        return { id, client: 'kind' in description ? description : describedAdapter(description, verified) }
      })
  return [
    ...builtIn.map(description => ({ id: description.id, client: describedAdapter(description, verified) })),
    ...own,
    ...('kind' in files ? [{ id: CLIENT_DESCRIPTIONS_DIR, client: files }] : []),
  ]
}
