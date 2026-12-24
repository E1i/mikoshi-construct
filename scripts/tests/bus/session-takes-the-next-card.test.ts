import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { carryTranscript, transcriptFile } from '../../ports/client/claude/transcript.js'

const ENDED_TREE = '/trees/mc-2701'
const NEXT_TREE = '/trees/mc-2702'
const SESSION = '0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b'

describe('the claude adapter carries an ended session into the next card\'s tree', () => {
  const homes: string[] = []
  afterEach(() => {
    for (const home of homes.splice(0))
      rmSync(home, { recursive: true, force: true })
  })

  function clientHome(): { env: NodeJS.ProcessEnv, at: (tree: string) => string } {
    const dir = mkdtempSync(path.join(tmpdir(), 'carry-'))
    homes.push(dir)
    return { env: { CLAUDE_CONFIG_DIR: dir }, at: tree => transcriptFile(dir, tree, SESSION)! }
  }

  function written(file: string, text: string): void {
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, text)
  }

  it('copies the session\'s transcript into the project of the next tree, where a resume run in that tree finds it', () => {
    const { env, at } = clientHome()
    written(at(ENDED_TREE), '{"type":"user"}\n')
    expect(carryTranscript(env, SESSION, ENDED_TREE, NEXT_TREE)).toBe(true)
    expect(readFileSync(at(NEXT_TREE), 'utf8')).toBe('{"type":"user"}\n')
    expect(readFileSync(at(ENDED_TREE), 'utf8')).toBe('{"type":"user"}\n')
  })

  it('carries nothing when the ended tree holds no transcript', () => {
    const { env, at } = clientHome()
    expect(carryTranscript(env, SESSION, ENDED_TREE, NEXT_TREE)).toBe(false)
    expect(existsSync(at(NEXT_TREE))).toBe(false)
  })

  it('never overwrites a transcript the next tree holds already', () => {
    const { env, at } = clientHome()
    written(at(ENDED_TREE), 'ended\n')
    written(at(NEXT_TREE), 'kept\n')
    expect(carryTranscript(env, SESSION, ENDED_TREE, NEXT_TREE)).toBe(false)
    expect(readFileSync(at(NEXT_TREE), 'utf8')).toBe('kept\n')
  })

  it('carries nothing into the same tree, and refuses a session id that is not a plain id', () => {
    const { env, at } = clientHome()
    written(at(ENDED_TREE), 'ended\n')
    expect(carryTranscript(env, SESSION, ENDED_TREE, ENDED_TREE)).toBe(false)
    expect(carryTranscript(env, '../escape', ENDED_TREE, NEXT_TREE)).toBe(false)
  })
})
