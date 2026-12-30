import type { ClientAdapter, Refusal } from '../contract.js'
import type { VerifiedHere } from './adapter.js'
import type { ClientDescription } from './schema.js'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { CLIENT_DESCRIPTIONS_DIR, RESERVED_CLIENT_IDS } from '../../../../src/client-record.js'
import { checkoutRootOf } from '../../../core/layout/bus-path.js'
import { describedAdapter } from './adapter.js'
import { parsedDescription } from './schema.js'

export const BUILT_IN_DESCRIPTIONS: readonly ClientDescription[] = []

export interface DescribedClient {
  id: string
  client: ClientAdapter | Refusal
  description?: ClientDescription
}

export interface DescriptionSources {
  builtIn?: readonly ClientDescription[]
  verified?: VerifiedHere
}

const DESCRIPTION_FILE = '.json'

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
    if (RESERVED_CLIENT_IDS.includes(id))
      return refusedFile(file, `id is ${id}, which names a branch of the machine file`)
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

function clientDescribedBy(description: ClientDescription, verified: VerifiedHere | undefined): DescribedClient {
  return { id: description.id, client: describedAdapter(description, verified), description }
}

export function describedClientsIn(place: string, adapterIds: readonly string[], { builtIn = BUILT_IN_DESCRIPTIONS, verified }: DescriptionSources = {}): DescribedClient[] {
  const taken = [...adapterIds, ...builtIn.map(({ id }) => id)]
  const folder = path.join(checkoutRootOf(place), CLIENT_DESCRIPTIONS_DIR)
  const files = descriptionFilesIn(folder)
  const own = 'kind' in files
    ? []
    : files.map((file) => {
        const id = file.slice(0, -DESCRIPTION_FILE.length)
        const description = descriptionIn(folder, id, taken)
        return 'kind' in description ? { id, client: description } : clientDescribedBy(description, verified)
      })
  return [
    ...builtIn.map(description => clientDescribedBy(description, verified)),
    ...own,
    ...('kind' in files ? [{ id: CLIENT_DESCRIPTIONS_DIR, client: files }] : []),
  ]
}
