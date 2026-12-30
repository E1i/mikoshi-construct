import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clientConfigIn } from '../scripts/window/loop.js'
import { CLIENTS_FILE_NAME } from '../src/client-record.js'
import { clientOfTheMachine } from '../src/commands/doctor/client.js'
import { LIMIT_DIR_VARIABLE, LIMIT_FILE } from '../src/commands/limit.js'

let person = ''

beforeEach(() => {
  person = mkdtempSync(path.join(tmpdir(), 'a-person-'))
  const machine = path.join(person, '.construct', 'machine')
  mkdirSync(machine, { recursive: true })
  writeFileSync(path.join(machine, CLIENTS_FILE_NAME), '{ malformed')
  vi.stubEnv('HOME', person)
})

afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(person, { recursive: true, force: true })
})

it('a test that sets no machine folder reads none of the person: neither a session nor doctor', () => {
  expect(clientConfigIn(person, 'launch')).toEqual({ id: null, model: 'auto' })
  expect(clientOfTheMachine(person, { env: process.env, home: person }).client).toMatchObject({ kind: 'read', from: 'default' })
})

it('each test file has a machine folder of its own, which holds the limits of the suite and no client', () => {
  const folder = process.env[LIMIT_DIR_VARIABLE] ?? ''
  expect(path.basename(folder)).toMatch(/^machine-of-a-test-file-/)
  expect(readdirSync(folder)).toEqual([LIMIT_FILE])
  expect(existsSync(path.join(folder, CLIENTS_FILE_NAME))).toBe(false)
})
