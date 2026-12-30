import type { Refusal } from './client/contract.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'

export const CLIENTS_FILE_NAME = 'clients.json'

function fieldsOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function textOf(file: string): string | null {
  try {
    return readFileSync(file, 'utf8')
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      return null
    throw error
  }
}

function homeIn(text: string, client: string): string | null {
  const clients = fieldsOf(JSON.parse(text))
  if (clients === null)
    throw new Error('it holds no object keyed by client')
  if (!Object.hasOwn(clients, client))
    return null
  const home = fieldsOf(clients[client])?.home
  if (typeof home !== 'string' || !path.isAbsolute(home))
    throw new Error(`its entry ${client} names no absolute home folder`)
  return home
}

export function machineClientHome(machineDir: string, client: string): string | null | Refusal {
  const file = path.join(machineDir, CLIENTS_FILE_NAME)
  try {
    const text = textOf(file)
    return text === null ? null : homeIn(text, client)
  }
  catch (error) {
    return { kind: 'refused', reason: `the machine file ${file} is refused: ${error instanceof Error ? error.message : String(error)}` }
  }
}
