import { readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'

export const MACHINE_DIR_NAME_VARIABLE = 'CONSTRUCT_MACHINE_DIR'
export const LIMIT_FILE_NAME = 'limit.json'

export function machineDirOf(env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string {
  return env[MACHINE_DIR_NAME_VARIABLE] ?? path.join(home, '.construct', 'machine')
}

export function isModelName(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && value.trim() === value
}

export function limitFileOf(dir: string): Record<string, unknown> {
  try {
    const stored: unknown = JSON.parse(readFileSync(path.join(dir, LIMIT_FILE_NAME), 'utf8'))
    return typeof stored === 'object' && stored !== null && !Array.isArray(stored) ? stored as Record<string, unknown> : {}
  }
  catch {
    return {}
  }
}

export function storedReviewModel(dir: string): string | null {
  const model = limitFileOf(dir).reviewModel
  return isModelName(model) ? model : null
}
