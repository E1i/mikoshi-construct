import type { CheckoutRecord, ClientInForce, ClientRecord, ClientRole, ClientSources, MachineClients, ProviderRecord } from '../client-record.js'
import type { Ui } from '../ui/console.js'
import type { AccessGap } from './client-access.js'
import type { LimitPlace } from './limit.js'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { checkoutKeyOf, checkoutRootOf, repositoryRoot } from '../../scripts/core/layout/bus-path.js'
import { CLIENT_DESCRIPTIONS_DIR, CLIENT_ROLES, clientInForce, CLIENTS_FILE_NAME, machineClientsIn, machineClientsText, modelWithProvider, ownEntry, RESERVED_CLIENT_IDS } from '../client-record.js'
import { CLIENT_IDS, clientIdsNamed, clientIdsWithNoAdapter, MANIFEST_FILE, repositoryClientIn } from '../manifest.js'
import { accessGaps } from './client-access.js'
import { limitDirOf } from './limit.js'

export const CLIENT_EXIT = { shown: 0, written: 0, refused: 2 } as const
export const CLIENT_ROLE_NAMES = CLIENT_ROLES.join(', ')

const NO_CLIENTS: MachineClients = { homes: {}, checkouts: {}, providers: {} }
const ROLE_SEPARATOR = ','
const ROLE_NAMES_CLIENT = '='

export interface ClientGiven {
  id?: string
  provider?: string
  model?: string
  roles?: string
  home?: string
  carryOver?: boolean
}

export interface ClientHere {
  file: string
  checkout: string
  clients: MachineClients
  sources: ClientSources
  client: ClientInForce
}

export type ClientGap
  = | { kind: 'adapter', id: string }
    | { kind: 'model', provider: string }
    | { kind: 'provider', provider: string }
    | { kind: 'variable', variable: string, provider: string }
    | { kind: AccessGap }

interface ClientReading {
  here: ClientHere
  gaps: ClientGap[]
}

export type ClientResult
  = | { kind: 'shown' | 'kept' | 'nothing-to-carry', reading: ClientReading }
    | { kind: 'written', reading: ClientReading, switched: boolean }
    | { kind: 'carried', reading: ClientReading, lines: string[] }
    | { kind: 'refused', reasonIn: RefusalLine }

type RefusalLine = (lore: Ui['lore']) => string

class ClientRefused extends Error {
  constructor(readonly reasonIn: RefusalLine) {
    super()
  }
}

export class ClientFileRefused extends ClientRefused {
  constructor(readonly file: string, readonly why: string, reasonIn: RefusalLine) {
    super(reasonIn)
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function refusedBy<T>(file: string, read: () => T, reasonOf: (error: unknown) => RefusalLine): T {
  try {
    return read()
  }
  catch (error) {
    throw new ClientFileRefused(file, messageOf(error), reasonOf(error))
  }
}

function machineClientsAt(file: string): MachineClients {
  return refusedBy(file, () => existsSync(file) ? machineClientsIn(readFileSync(file, 'utf8')) : NO_CLIENTS, error => lore => lore.clientMachineFileRefused(file, messageOf(error)))
}

function repositoryClientAt(root: string): ClientRecord | undefined {
  const file = path.join(root, MANIFEST_FILE)
  return refusedBy(file, () => repositoryClientIn(root), error => lore => lore.clientBranchRefused(file, messageOf(error)))
}

function folderInTheMainCheckout(dir: string): string {
  const root = repositoryRoot(dir)
  return root === null ? path.resolve(dir) : path.join(checkoutRootOf(dir), path.relative(root, path.resolve(dir)))
}

function constructRootOf(dir: string): string {
  const top = checkoutRootOf(dir)
  let folder = folderInTheMainCheckout(dir)
  while (folder !== top && !existsSync(path.join(folder, MANIFEST_FILE)))
    folder = path.dirname(folder)
  return folder
}

export function clientHere(dir: string, place: LimitPlace, constructRoot: string = constructRootOf(dir)): ClientHere {
  const file = path.join(limitDirOf(place), CLIENTS_FILE_NAME)
  const checkout = checkoutKeyOf(dir)
  const clients = machineClientsAt(file)
  const sources = { machine: ownEntry(clients.checkouts, checkout), repository: repositoryClientAt(constructRoot), defaultId: CLIENT_IDS[0] }
  return { file, checkout, clients, sources, client: clientInForce(sources) }
}

function descriptionFilesOf(checkout: string): string[] {
  const folder = path.join(checkout, CLIENT_DESCRIPTIONS_DIR)
  return existsSync(folder) ? readdirSync(folder) : []
}

function idsInForce(sources: ClientSources): string[] {
  return [...new Set([clientInForce(sources), ...CLIENT_ROLES.map(role => clientInForce(sources, role))].map(({ id }) => id))]
}

function providerGap({ client: { provider, model }, clients }: ClientHere, env: NodeJS.ProcessEnv): ClientGap[] {
  if (provider === null)
    return []
  const reached = ownEntry(clients.providers, provider)
  const unpaired: ClientGap[] = modelIsPaired({ provider, model }) ? [] : [{ kind: 'model', provider }]
  if (reached === undefined)
    return [...unpaired, { kind: 'provider', provider }]
  return env[reached.keyVariable] ? unpaired : [...unpaired, { kind: 'variable', variable: reached.keyVariable, provider }]
}

function modelIsPaired(client: Pick<ClientInForce, 'provider' | 'model'>): boolean {
  try {
    modelWithProvider(client)
    return true
  }
  catch {
    return false
  }
}

function readingAt(dir: string, place: LimitPlace): ClientReading {
  const here = clientHere(dir, place)
  const files = descriptionFilesOf(here.checkout)
  const withNoAdapter = idsInForce(here.sources).flatMap(id => clientIdsWithNoAdapter({ id }, files))
  return {
    here,
    gaps: [
      ...withNoAdapter.map(id => ({ kind: 'adapter' as const, id })),
      ...providerGap(here, place.env),
      ...accessGaps(dir, place).map(kind => ({ kind })),
    ],
  }
}

function writeMachineClients(file: string, clients: MachineClients): void {
  mkdirSync(path.dirname(file), { recursive: true })
  const staged = `${file}.${process.pid}.tmp`
  writeFileSync(staged, machineClientsText(clients))
  renameSync(staged, file)
}

function isRole(role: string): role is ClientRole {
  return (CLIENT_ROLES as readonly string[]).includes(role)
}

function rolesGiven(text: string | undefined): ClientRecord['roles'] {
  if (text === undefined)
    return undefined
  return Object.fromEntries(text.split(ROLE_SEPARATOR).map((pair) => {
    const [role = '', id = '', ...rest] = pair.split(ROLE_NAMES_CLIENT).map(part => part.trim())
    if (!isRole(role) || id === '' || rest.length > 0)
      throw new ClientRefused(lore => lore.clientRoleInvalid(CLIENT_ROLE_NAMES))
    return [role, id]
  }))
}

function assertGiven(given: ClientGiven): void {
  for (const flag of ['id', 'provider', 'model', 'home'] as const) {
    if (given[flag] !== undefined && given[flag].trim() === '')
      throw new ClientRefused(lore => lore.clientValueEmpty(flag))
  }
  if (given.home !== undefined && !path.isAbsolute(given.home))
    throw new ClientRefused(lore => lore.clientHomeNotAbsolute)
}

function assertClientsKnown(record: ClientRecord, checkout: string): void {
  const reserved = clientIdsNamed(record).find(id => RESERVED_CLIENT_IDS.includes(id))
  if (reserved !== undefined)
    throw new ClientRefused(lore => lore.clientIdReserved(reserved))
  const [unknown] = clientIdsWithNoAdapter(record, descriptionFilesOf(checkout))
  if (unknown !== undefined)
    throw new ClientRefused(lore => lore.clientIdUnknown(unknown, CLIENT_IDS))
}

function withoutUndefined<T extends object>(record: T): T {
  return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined)) as T
}

interface PlannedClients {
  clients: MachineClients
  switched: boolean
}

function plannedClients({ clients, sources, client, checkout }: ClientHere, given: ClientGiven): PlannedClients {
  assertGiven(given)
  const roles = rolesGiven(given.roles)
  const named = withoutUndefined<CheckoutRecord>({ id: given.id, provider: given.provider, model: given.model, roles })
  assertClientsKnown(named, checkout)
  const { provider, model, ...rest } = sources.machine ?? {}
  const movesOff = given.id !== undefined && given.id !== client.id
  const kept = movesOff ? rest : withoutUndefined<CheckoutRecord>({ ...rest, provider, model })
  const machine = withoutUndefined<CheckoutRecord>({ ...kept, ...named, roles: roles === undefined ? rest.roles : { ...rest.roles, ...roles } })
  const next = clientInForce({ ...sources, machine })
  const { provider: nextProvider } = next
  if (Object.keys(named).length > 0 && nextProvider !== null && !modelIsPaired(next))
    throw new ClientRefused(lore => lore.clientMissingModel(nextProvider))
  const home = given.home === undefined ? {} : { [next.id]: { home: given.home } }
  const checkouts = Object.keys(named).length === 0 ? {} : { [checkout]: machine }
  return {
    clients: { homes: { ...clients.homes, ...home }, checkouts: { ...clients.checkouts, ...checkouts }, providers: clients.providers },
    switched: movesOff && (provider !== undefined || model !== undefined),
  }
}

function write(dir: string, given: ClientGiven, place: LimitPlace): ClientResult {
  const here = clientHere(dir, place)
  const { clients, switched } = plannedClients(here, given)
  writeMachineClients(here.file, clients)
  return { kind: 'written', reading: readingAt(dir, place), switched }
}

function removableLines(record: ClientRecord): string[] {
  return JSON.stringify({ client: record }, null, 2).split('\n').slice(1, -1)
}

function carryOver(dir: string, place: LimitPlace): ClientResult {
  const { file, checkout, clients, sources: { machine, repository } } = clientHere(dir, place)
  if (repository === undefined)
    return { kind: 'nothing-to-carry', reading: readingAt(dir, place) }
  if (machine !== undefined)
    return { kind: 'kept', reading: readingAt(dir, place) }
  writeMachineClients(file, { ...clients, checkouts: { ...clients.checkouts, [checkout]: repository } })
  return { kind: 'carried', reading: readingAt(dir, place), lines: removableLines(repository) }
}

export function runClient(dir: string, { carryOver: carries, ...given }: ClientGiven, place: LimitPlace): ClientResult {
  const writes = Object.values(given).some(value => value !== undefined)
  try {
    if (carries === true && writes)
      throw new ClientRefused(lore => lore.clientCarryOverAlone)
    if (carries === true)
      return carryOver(dir, place)
    return writes ? write(dir, given, place) : { kind: 'shown', reading: readingAt(dir, place) }
  }
  catch (error) {
    if (error instanceof ClientRefused)
      return { kind: 'refused', reasonIn: error.reasonIn }
    throw error
  }
}

function assertChoiceHolds(ui: Ui, dir: string, id: string, place: LimitPlace): void {
  try {
    plannedClients(clientHere(dir, place), { id })
  }
  catch (error) {
    throw error instanceof ClientRefused ? new Error(error.reasonIn(ui.lore)) : error
  }
}

export async function withClientChoice<T extends { status: string }>(ui: Ui, choice: { dir: string, client?: string } & LimitPlace, run: () => Promise<T>): Promise<T> {
  const { dir, client: id, env, home } = choice
  if (id === undefined)
    return run()
  const place = { env, home }
  assertChoiceHolds(ui, dir, id, place)
  const result = await run()
  if (result.status !== 'done')
    return result
  const written = runClient(dir, { id }, place)
  if (written.kind === 'refused')
    ui.glitch(ui.lore.clientRefused(written.reasonIn(ui.lore)))
  else
    ui.ok(ui.lore.clientWritten(written.reading.here.file))
  return result
}

function gapLine(ui: Ui, gap: ClientGap, file: string): string {
  switch (gap.kind) {
    case 'adapter':
      return ui.lore.clientMissingAdapter(gap.id)
    case 'model':
      return ui.lore.clientMissingModel(gap.provider)
    case 'provider':
      return ui.lore.clientMissingProvider(gap.provider, file)
    case 'variable':
      return ui.lore.clientMissingVariable(gap.variable, gap.provider)
    case 'git-name':
      return ui.lore.clientMissingGitName
    case 'git-email':
      return ui.lore.clientMissingGitEmail
    case 'gh-login':
      return ui.lore.clientMissingGhLogin
  }
}

function roleLines(ui: Ui, { sources, client }: ClientHere): [string, string][] {
  return CLIENT_ROLES.flatMap((role) => {
    const inForce = clientInForce(sources, role)
    const differs = inForce.id !== client.id || inForce.idFrom !== client.idFrom || inForce.model !== client.model
    return differs
      ? [
          [ui.lore.clientLabels.role(role), ui.lore.clientValue(inForce.id, inForce.idFrom)] as [string, string],
          ...(inForce.model === client.model ? [] : [[ui.lore.clientLabels.roleModel(role), ui.lore.clientValue(inForce.model, inForce.modelFrom)] as [string, string]]),
        ]
      : []
  })
}

function printReading(ui: Ui, { here, gaps }: ClientReading): void {
  const { file, checkout, client, clients } = here
  const { clientLabels: labels } = ui.lore
  const provider: ProviderRecord | undefined = client.provider === null ? undefined : ownEntry(clients.providers, client.provider)
  const home = ownEntry(clients.homes, client.id)?.home
  ui.tree([
    [labels.file, ui.lore.clientFile(file, existsSync(file))],
    [labels.checkout, checkout],
    [labels.client, ui.lore.clientValue(client.id, client.idFrom)],
    ...roleLines(ui, here),
    [labels.model, ui.lore.clientValue(client.model, client.modelFrom)],
    ...(client.provider === null ? [] : [[labels.provider, ui.lore.clientValue(ui.lore.clientProvider(client.provider, provider ?? null), 'machine')] as [string, string]]),
    ...(home === undefined ? [] : [[labels.home, ui.lore.clientHome(home)] as [string, string]]),
  ])
  if (gaps.length > 0)
    ui.glitch(ui.lore.clientMissing, gaps.map(gap => gapLine(ui, gap, file)))
}

function printOutcome(ui: Ui, result: Exclude<ClientResult, { kind: 'refused' }>): void {
  const { file, checkout } = result.reading.here
  switch (result.kind) {
    case 'shown':
      return
    case 'written':
      ui.ok(ui.lore.clientWritten(file))
      if (result.switched)
        ui.line(`  ${ui.lore.clientSwitched}`)
      return
    case 'kept':
      ui.line(ui.lore.clientKept(checkout, file))
      return
    case 'nothing-to-carry':
      ui.line(ui.lore.clientNothingToCarry)
      return
    case 'carried':
      ui.ok(ui.lore.clientCarried(file))
      for (const line of result.lines)
        ui.line(`  ${line}`)
  }
}

export function printClient(ui: Ui, result: ClientResult): number {
  if (result.kind === 'refused') {
    ui.flatline(ui.lore.clientRefused(result.reasonIn(ui.lore)))
    return CLIENT_EXIT.refused
  }
  printOutcome(ui, result)
  printReading(ui, result.reading)
  return result.kind === 'written' || result.kind === 'carried' ? CLIENT_EXIT.written : CLIENT_EXIT.shown
}
