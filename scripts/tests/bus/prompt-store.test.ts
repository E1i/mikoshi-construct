import type { RoleStamp } from '../../ports/client/contract.js'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PROMPTS_DIR, promptsDirOf, sha256, storedInput } from '../../ports/prompt-store.js'

const roots: string[] = []
const STAMP: RoleStamp = { role: 'launch', role_version: 7, instruction_sha: 'c'.repeat(64) }
const UNREAD_STAMP: RoleStamp = { role: 'review', role_version: 3, instruction_unread: 'the file is missing' }

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function tempRoot(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-prompts-'))
  roots.push(root)
  return root
}

describe('the prompt store', () => {
  it('stores a prompt under its sha256 and names the sha and the path', () => {
    const prompts = path.join(tempRoot(), PROMPTS_DIR)
    const stored = storedInput(prompts, { prompt: 'a prompt', stamp: STAMP })

    expect(stored).toMatchObject({ prompt_sha: sha256('a prompt'), prompt_path: path.join(prompts, `${sha256('a prompt')}.md`) })
    expect(readFileSync(path.join(prompts, `${sha256('a prompt')}.md`), 'utf8')).toBe('a prompt')
  })

  it('the role, its version and the hash of its instruction are stored with or without a prompt folder', () => {
    const prompts = path.join(tempRoot(), PROMPTS_DIR)
    const sha = sha256('a prompt')
    for (const stamp of [STAMP, UNREAD_STAMP]) {
      expect(storedInput(prompts, { prompt: 'a prompt', stamp })).toEqual({ prompt_sha: sha, prompt_path: path.join(prompts, `${sha}.md`), ...stamp })
      expect(storedInput(undefined, { prompt: 'a prompt', stamp })).toEqual(stamp)
    }
  })

  it('records nothing without an input', () => {
    expect(storedInput(tempRoot(), undefined)).toEqual({})
    expect(storedInput(undefined, undefined)).toEqual({})
  })

  it('a prompt that cannot be written keeps its sha and its stamp and names why it was not stored', () => {
    const blocker = path.join(tempRoot(), 'a-file')
    writeFileSync(blocker, '')
    const stored = storedInput(path.join(blocker, PROMPTS_DIR), { prompt: 'a prompt', stamp: STAMP })

    expect(stored).toEqual({ prompt_sha: sha256('a prompt'), prompt_unstored: expect.any(String) as unknown, ...STAMP })
  })

  it('the prompts directory sits beside the bus database', () => {
    expect(promptsDirOf('/home/.construct/bus.db')).toBe(path.join('/home/.construct', PROMPTS_DIR))
  })
})
