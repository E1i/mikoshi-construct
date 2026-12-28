import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterAll, describe, expect, it } from 'vitest'
import { unresolvedCommandWord as byTheCommands } from '../../../src/commands/command-on-path.js'
import { unresolvedCommandWord as byThePort } from '../../ports/command-on-path.js'

const EXECUTABLE = 0o755
const READABLE = 0o644
const bin = mkdtempSync(path.join(tmpdir(), 'command-on-path-'))
writeFileSync(path.join(bin, 'runs'), '')
chmodSync(path.join(bin, 'runs'), EXECUTABLE)
writeFileSync(path.join(bin, 'reads'), '')
chmodSync(path.join(bin, 'reads'), READABLE)
mkdirSync(path.join(bin, 'folder'))

afterAll(() => rmSync(bin, { recursive: true, force: true }))

describe.each([['the port', byThePort], ['the commands', byTheCommands]])('%s look a command word up on the search path', (_, unresolved) => {
  it.each([
    ['an executable file resolves', 'CI=1 runs --fast', null],
    ['a file without the executable bit does not', 'reads', 'reads'],
    ['a directory does not', 'folder', 'folder'],
    ['an absent word does not', 'absent', 'absent'],
    ['a shell word is never looked up', 'cd somewhere', null],
  ])('%s', (_name, command, missing) => {
    expect(unresolved(command, bin)).toBe(missing)
  })

  it('a relative directory of the search path is not read', () => {
    expect(unresolved('runs', path.relative(process.cwd(), bin))).toBe('runs')
  })
})
