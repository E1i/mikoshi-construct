import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CLIENTS_FILE_NAME, machineClientHome } from '../../ports/machine-client-file.js'

const CLIENT = 'some-client'

let dir = ''

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'machine-client-file-'))
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

function homeWith(text: string): ReturnType<typeof machineClientHome> {
  writeFileSync(path.join(dir, CLIENTS_FILE_NAME), text)
  return machineClientHome(dir, CLIENT)
}

describe('the home folder of a client on this machine', () => {
  it('is the absolute folder the entry of the client names', () => {
    expect(homeWith(JSON.stringify({ [CLIENT]: { home: '/machine/client-home' }, other: { home: '/x' } }))).toBe('/machine/client-home')
  })

  it('is null without the file and without an entry of the client', () => {
    expect(machineClientHome(dir, CLIENT)).toBeNull()
    expect(homeWith('{"other":{"home":"/x"}}')).toBeNull()
  })

  it('is null for an entry that stands without a home', () => {
    expect(homeWith(`{"${CLIENT}":{}}`)).toBeNull()
  })

  it.each([
    ['no JSON', '{'],
    ['a list', '[]'],
    ['null', 'null'],
    ['an entry that is no object', `{"${CLIENT}":"/x"}`],
    ['a field nobody knows', `{"${CLIENT}":{"home":"/x","token":"t"}}`],
    ['a malformed entry of another client', '{"other":{"home":7}}'],
    ['a home that is no text', `{"${CLIENT}":{"home":7}}`],
    ['a home that is not absolute', `{"${CLIENT}":{"home":"~/client-home"}}`],
  ])('%s is a refusal that names the file', (_what, text) => {
    expect(homeWith(text)).toEqual({ kind: 'refused', reason: expect.stringContaining(path.join(dir, CLIENTS_FILE_NAME)) as string })
  })

  it('a file that is there and cannot be read is a refusal and not an absent file', () => {
    mkdirSync(path.join(dir, CLIENTS_FILE_NAME))
    expect(machineClientHome(dir, CLIENT)).toEqual({ kind: 'refused', reason: expect.stringContaining(CLIENTS_FILE_NAME) as string })
  })
})
