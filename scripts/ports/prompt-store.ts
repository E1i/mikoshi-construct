import type { RoleStamp, SessionStamp } from './client/contract.js'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

export const PROMPTS_DIR = 'prompts'

export interface SessionInput<Stamp extends RoleStamp = SessionStamp> {
  prompt: string
  stamp: Stamp
}

export interface AnswerInput extends SessionInput<RoleStamp> {
  cardBody: string | null
}

type StoredPrompt = { prompt_sha: string, prompt_path: string } | { prompt_sha: string, prompt_unstored: string }

export type StoredInput<Stamp extends RoleStamp = SessionStamp> = Stamp | (Stamp & StoredPrompt) | Record<string, never>

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

export function promptsDirOf(busPath: string): string {
  return path.join(path.dirname(busPath), PROMPTS_DIR)
}

export function storedInput<Stamp extends RoleStamp>(prompts: string | undefined, input: SessionInput<Stamp> | undefined): StoredInput<Stamp> {
  if (input === undefined)
    return {}
  return prompts === undefined ? { ...input.stamp } : { ...storedPrompt(prompts, input), ...input.stamp }
}

function storedPrompt(prompts: string, input: Pick<SessionInput, 'prompt'>): StoredPrompt {
  const sha = sha256(input.prompt)
  const file = path.join(prompts, `${sha}.md`)
  try {
    mkdirSync(prompts, { recursive: true })
    writeFileSync(file, input.prompt)
    return { prompt_sha: sha, prompt_path: file }
  }
  catch (error) {
    return { prompt_sha: sha, prompt_unstored: error instanceof Error ? error.message : String(error) }
  }
}
