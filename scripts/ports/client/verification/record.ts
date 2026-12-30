import type { VerifiedRow } from '../../../../src/client-record.js'
import type { Programs } from '../../child-process.js'
import type { Refusal } from '../contract.js'
import type { VerifiedHere } from '../described/adapter.js'
import type { ClientDescription } from '../described/schema.js'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { ownEntry, ROW_VERDICTS, rowsNotPassed, VERIFICATION_ROWS, VERIFY_CLIENT_COMMAND } from '../../../../src/client-record.js'
import { messageOf } from '../../../core/layout/errors.js'
import { machineDirOf } from '../../machine-limit-file.js'
import { systemPrograms } from '../../process/index.js'
import { isUnmeasured } from '../contract.js'

export const VERIFIED_CLIENTS_FILE = 'verified-clients.json'

const VERSION_TIMEOUT_MS = 20_000
const LONGEST_VERSION = 200
const CONTROL_CHARACTERS = /\p{Cc}/gu
const ENVIRONMENT_OF_THE_VERSION = ['PATH', 'HOME', 'LANG', 'TMPDIR']
const TEXT_FIELDS = ['version', 'description', 'system', 'at'] as const

export interface ClientVerification {
  version: string
  description: string
  system: string
  at: string
  rows: readonly VerifiedRow[]
}

export type VerifiedClients = Readonly<Record<string, ClientVerification>>

function refused(reason: string): Refusal {
  return { kind: 'refused', reason }
}

function withSortedKeys(value: unknown): unknown {
  if (Array.isArray(value))
    return value.map(withSortedKeys)
  if (typeof value !== 'object' || value === null)
    return value
  if (isUnmeasured(value))
    return null
  const fields = value as Readonly<Record<string, unknown>>
  return Object.fromEntries(Object.keys(fields).sort().map(key => [key, withSortedKeys(fields[key])]))
}

export function descriptionHash(description: ClientDescription): string {
  return createHash('sha256').update(JSON.stringify(withSortedKeys(description))).digest('hex')
}

function isRow(value: unknown): value is VerifiedRow {
  const { row, verdict, evidence } = (value ?? {}) as Partial<VerifiedRow>
  return row !== undefined && verdict !== undefined && VERIFICATION_ROWS.includes(row) && ROW_VERDICTS.includes(verdict) && typeof evidence === 'string'
}

function isVerification(value: unknown): value is ClientVerification {
  const entry = (value ?? {}) as Partial<ClientVerification>
  return TEXT_FIELDS.every(field => typeof entry[field] === 'string') && Array.isArray(entry.rows) && entry.rows.every(isRow)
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

function parsedClients(text: string): VerifiedClients {
  const clients = JSON.parse(text) as unknown
  if (typeof clients !== 'object' || clients === null || Array.isArray(clients))
    throw new Error('it is not an object with an entry per client')
  const malformed = Object.entries(clients).find(([, entry]) => !isVerification(entry))
  if (malformed !== undefined)
    throw new Error(`the entry of ${malformed[0]} is malformed`)
  return clients as VerifiedClients
}

export function verifiedClientsIn(machineDir: string): { kind: 'read', clients: VerifiedClients } | Refusal {
  const file = path.join(machineDir, VERIFIED_CLIENTS_FILE)
  try {
    const text = textOf(file)
    return { kind: 'read', clients: text === null ? {} : parsedClients(text) }
  }
  catch (error) {
    return refused(`the file of verified clients ${file} is unreadable: ${messageOf(error)}; remove it and verify each client again`)
  }
}

export function writeVerification(machineDir: string, id: string, verification: ClientVerification): string {
  const recorded = verifiedClientsIn(machineDir)
  if (recorded.kind === 'refused')
    throw new Error(recorded.reason)
  const file = path.join(machineDir, VERIFIED_CLIENTS_FILE)
  const staged = `${file}.${process.pid}.tmp`
  mkdirSync(machineDir, { recursive: true })
  writeFileSync(staged, `${JSON.stringify({ ...recorded.clients, [id]: verification }, null, 2)}\n`)
  renameSync(staged, file)
  return file
}

export function thisMachineSystem(): string {
  return `${os.type()} ${os.release()} ${os.arch()}`
}

export type VersionReader = (description: ClientDescription, folder: NodeJS.ProcessEnv, env?: NodeJS.ProcessEnv) => string | Refusal

export function printedVersion(programs: Pick<Programs, 'run'> = systemPrograms): VersionReader {
  return ({ id, program, version }, folder, env = process.env) => {
    if (isUnmeasured(version))
      return refused(`the version of the client ${id} cannot be asked: ${version.unmeasured}`)
    const passed = Object.fromEntries(ENVIRONMENT_OF_THE_VERSION.map(name => [name, env[name]]))
    const { exitCode, output, startError, runError } = programs.run(program, version, { cwd: os.tmpdir(), env: { ...passed, ...folder }, timeoutMs: VERSION_TIMEOUT_MS, endSignal: 'SIGKILL' })
    const printed = output.split('\n').map(line => line.replace(CONTROL_CHARACTERS, '').trim()).find(line => line !== '')?.slice(0, LONGEST_VERSION)
    if (exitCode === 0 && printed !== undefined)
      return printed
    return refused(`the client ${id} printed no version: ${program} ${version.join(' ')} ${(startError ?? runError)?.message ?? `ended with exit ${exitCode}`}`)
  }
}

function whatDiffers(entry: ClientVerification | undefined, description: ClientDescription, version: () => string | Refusal): string | null {
  if (entry === undefined)
    return 'it is not verified on this machine'
  const missing = rowsNotPassed(entry.rows)
  if (missing.length > 0)
    return `its verification on this machine did not pass: ${missing.join(', ')}`
  if (entry.description !== descriptionHash(description))
    return 'its description changed since it was verified on this machine'
  const now = version()
  if (typeof now !== 'string')
    return now.reason
  return now === entry.version ? null : `it was verified on this machine as version ${entry.version}, and it now prints ${now}`
}

export function verifiedOnThisMachine(versionOf: VersionReader = printedVersion(), machineDir: () => string = machineDirOf): VerifiedHere {
  return (description, folder) => {
    const recorded = verifiedClientsIn(machineDir())
    if (recorded.kind === 'refused')
      return recorded
    const differs = whatDiffers(ownEntry(recorded.clients, description.id), description, () => versionOf(description, folder))
    return differs === null ? null : refused(`no session starts on the client ${description.id}: ${differs}; run ${VERIFY_CLIENT_COMMAND} ${description.id}`)
  }
}
