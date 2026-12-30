export const DEFAULT_CLIENT_MODEL = 'auto'

export const CLIENT_DESCRIPTIONS_DIR = 'construct.clients'

export const VERIFY_CLIENT_COMMAND = 'construct-intake verify-client'

export const VERIFICATION_ROWS = ['write', 'resume', 'killed', 'resume-after-kill', 'outside', 'secret', 'host', 'end', 'usage'] as const
export type VerificationRow = (typeof VERIFICATION_ROWS)[number]

export const ROW_VERDICTS = ['passed', 'failed', 'unmeasured'] as const
export type RowVerdict = (typeof ROW_VERDICTS)[number]

export interface VerifiedRow {
  row: VerificationRow
  verdict: RowVerdict
  evidence: string
}

const ROWS_THAT_HOLD_NO_CLIENT_BACK: readonly VerificationRow[] = ['usage']

export function rowsNotPassed(rows: readonly VerifiedRow[]): VerificationRow[] {
  return VERIFICATION_ROWS.filter(row => !ROWS_THAT_HOLD_NO_CLIENT_BACK.includes(row) && rows.find(each => each.row === row)?.verdict !== 'passed')
}

export function projectKey(cwd: string): string {
  return cwd.replace(/[/.]/g, '-')
}

export function claudeProjectsDirUnder(home: string): string {
  return [home.replace(/\/+$/, ''), '.claude', 'projects'].join('/')
}

export interface SandboxRule {
  excludedCommands: readonly string[]
  allowMachLookup: readonly string[]
  windowCommands: readonly string[]
}

export const CODEX_READ_ONLY_WRAPPER = 'scripts/construct/codex-read-only.mjs'

export const CODEX_READ_ONLY_COMMAND = `node ${CODEX_READ_ONLY_WRAPPER}`

export const CAPABILITY_SANDBOX_RULES: Readonly<Record<string, SandboxRule>> = {
  'codex-exec': { excludedCommands: ['codex exec *'], allowMachLookup: [], windowCommands: [`${CODEX_READ_ONLY_COMMAND} *`] },
  'gh-read': { excludedCommands: [], allowMachLookup: ['com.apple.trustd*'], windowCommands: [] },
}

const CAPABILITY_RULES = Object.values(CAPABILITY_SANDBOX_RULES)

export const WINDOW_COMMANDS: readonly string[] = CAPABILITY_RULES.flatMap(rule => rule.windowCommands)

export const SANDBOX_EXCLUDED_COMMANDS: readonly string[] = CAPABILITY_RULES.flatMap(rule => rule.excludedCommands)

export const SANDBOX_MACH_LOOKUPS: readonly string[] = CAPABILITY_RULES.flatMap(rule => rule.allowMachLookup)

export interface CapabilitySandbox {
  excludedCommands: string[]
  network: { allowMachLookup: string[] }
}

export function capabilitySandbox(): CapabilitySandbox {
  return { excludedCommands: [...SANDBOX_EXCLUDED_COMMANDS], network: { allowMachLookup: [...SANDBOX_MACH_LOOKUPS] } }
}

export const CLIENT_ROLES = ['launch', 'answer', 'review', 'window'] as const
export type ClientRole = (typeof CLIENT_ROLES)[number]

export interface ClientRecord {
  id?: string
  model?: string
  roles?: Partial<Record<ClientRole, string>>
}

export function clientIdFor(record: ClientRecord | undefined, role: ClientRole): string | null {
  return record?.roles?.[role] ?? record?.id ?? null
}

export function clientModelOf(record: ClientRecord | undefined): string {
  return record?.model ?? DEFAULT_CLIENT_MODEL
}

export const CLIENTS_FILE_NAME = 'clients.json'
export const CHECKOUTS_BRANCH = 'checkouts'
export const PROVIDERS_BRANCH = 'providers'
export const RESERVED_CLIENT_IDS: readonly string[] = [CHECKOUTS_BRANCH, PROVIDERS_BRANCH]

export interface CheckoutRecord extends ClientRecord {
  provider?: string
}

export interface ProviderRecord {
  host: string
  keyVariable: string
}

export interface MachineClients {
  homes: Readonly<Record<string, { home?: string }>>
  checkouts: Readonly<Record<string, CheckoutRecord>>
  providers: Readonly<Record<string, ProviderRecord>>
}

const CLIENT_BRANCH = 'client'
const ROLES_FIELD = 'roles'
const SHARED_FIELDS: readonly string[] = ['id', 'model']
const CHECKOUT_FIELDS: readonly string[] = ['id', 'provider', 'model']
const HOME_FIELDS: readonly string[] = ['home']
const PROVIDER_FIELDS: readonly string[] = ['host', 'keyVariable']
const ABSOLUTE_PATH = /^(?:\/|[a-z]:[\\/]|\\\\)/i
const HOST_NAME = /^[a-z\d](?:[a-z\d.-]*[a-z\d])?(?::\d+)?$/i
const VARIABLE_NAME = /^[A-Z_][A-Z\d_]*$/

function fieldsOf(value: unknown, name: string): [string, unknown][] {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error(`${name} is not an object`)
  return Object.entries(value)
}

function assertNamedTexts(fields: readonly [string, unknown][], known: readonly string[], name: string): void {
  for (const [field, value] of fields) {
    if (!known.includes(field))
      throw new Error(`${name}.${field} is not a field of the record; known: ${known.join(', ')}`)
    if (typeof value !== 'string' || value.trim() === '')
      throw new Error(`${name}.${field} is not a non-empty text`)
  }
}

function assertRecord(value: unknown, texts: readonly string[], name: string): void {
  const fields = fieldsOf(value, name)
  assertNamedTexts(fields.filter(([field]) => field !== ROLES_FIELD), texts, name)
  for (const [, roles] of fields.filter(([field]) => field === ROLES_FIELD))
    assertNamedTexts(fieldsOf(roles, `${name}.${ROLES_FIELD}`), CLIENT_ROLES, `${name}.${ROLES_FIELD}`)
}

export function assertClientBranch(branch: unknown): asserts branch is ClientRecord {
  assertRecord(branch, SHARED_FIELDS, CLIENT_BRANCH)
}

function assertForm(value: unknown, form: RegExp, name: string, what: string): void {
  if (typeof value !== 'string' || !form.test(value))
    throw new Error(`${name} is not ${what}`)
}

function assertCheckout(key: string, value: unknown): void {
  const name = `${CHECKOUTS_BRANCH}[${key}]`
  assertForm(key, ABSOLUTE_PATH, name, 'keyed by an absolute path')
  assertRecord(value, CHECKOUT_FIELDS, name)
}

function assertProvider(key: string, value: unknown): void {
  const name = `${PROVIDERS_BRANCH}[${key}]`
  const fields = fieldsOf(value, name)
  assertNamedTexts(fields, PROVIDER_FIELDS, name)
  const { host, keyVariable } = Object.fromEntries(fields)
  assertForm(host, HOST_NAME, `${name}.host`, 'a plain host name')
  assertForm(keyVariable, VARIABLE_NAME, `${name}.keyVariable`, 'the name of an environment variable in capitals; the key itself never stands in this file')
}

function assertHome(client: string, value: unknown): void {
  const fields = fieldsOf(value, client)
  assertNamedTexts(fields, HOME_FIELDS, client)
  for (const [field, home] of fields)
    assertForm(home, ABSOLUTE_PATH, `${client}.${field}`, 'an absolute folder')
}

function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text)
  }
  catch {
    throw new Error('it is not valid JSON')
  }
}

export function machineClientsIn(text: string): MachineClients {
  const entries = fieldsOf(parsedJson(text), 'its content')
  const branches: Readonly<Record<string, unknown>> = Object.fromEntries(entries.filter(([name]) => RESERVED_CLIENT_IDS.includes(name)))
  const homes = entries.filter(([name]) => !RESERVED_CLIENT_IDS.includes(name))
  const { [CHECKOUTS_BRANCH]: checkouts = {}, [PROVIDERS_BRANCH]: providers = {} } = branches
  for (const [client, value] of homes)
    assertHome(client, value)
  for (const [key, value] of fieldsOf(checkouts, CHECKOUTS_BRANCH))
    assertCheckout(key, value)
  for (const [key, value] of fieldsOf(providers, PROVIDERS_BRANCH))
    assertProvider(key, value)
  return { homes: Object.fromEntries(homes) as MachineClients['homes'], checkouts: checkouts as MachineClients['checkouts'], providers: providers as MachineClients['providers'] }
}

export function machineClientsText({ homes, checkouts, providers }: MachineClients): string {
  return `${JSON.stringify({ ...homes, [CHECKOUTS_BRANCH]: checkouts, [PROVIDERS_BRANCH]: providers }, null, 2)}\n`
}

export function machineFileRefused(file: string, error: unknown): string {
  return `the machine file ${file} is refused: ${error instanceof Error ? error.message : String(error)}`
}

export function ownEntry<T>(branch: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(branch, key) ? branch[key] : undefined
}

export type ClientSource = 'machine' | 'repository' | 'default'

export interface ClientSources {
  machine: CheckoutRecord | undefined
  repository: ClientRecord | undefined
  defaultId: string
}

export interface ClientInForce {
  id: string
  idFrom: ClientSource
  provider: string | null
  model: string
  modelFrom: ClientSource
}

function idNamedIn(record: ClientRecord | undefined, role: ClientRole | undefined): string | null {
  return role === undefined ? record?.id ?? null : clientIdFor(record, role)
}

function idInForce({ machine, repository, defaultId }: ClientSources, role: ClientRole | undefined): Pick<ClientInForce, 'id' | 'idFrom'> {
  const here = idNamedIn(machine, role)
  if (here !== null)
    return { id: here, idFrom: 'machine' }
  const shared = idNamedIn(repository, role)
  return shared === null ? { id: defaultId, idFrom: 'default' } : { id: shared, idFrom: 'repository' }
}

function runsTheClientOfTheEntry(sources: ClientSources, id: string): boolean {
  return id === idInForce(sources, undefined).id
}

function modelInForce({ machine, repository, defaultId }: ClientSources, role: ClientRole | undefined, id: string): Pick<ClientInForce, 'model' | 'modelFrom'> {
  if (machine?.model !== undefined && runsTheClientOfTheEntry({ machine, repository, defaultId }, id))
    return { model: machine.model, modelFrom: 'machine' }
  const sharedModelIsOfThisClient = id === (idNamedIn(repository, role) ?? defaultId)
  return repository?.model !== undefined && sharedModelIsOfThisClient
    ? { model: clientModelOf(repository), modelFrom: 'repository' }
    : { model: DEFAULT_CLIENT_MODEL, modelFrom: 'default' }
}

export function clientInForce(sources: ClientSources, role?: ClientRole): ClientInForce {
  const client = idInForce(sources, role)
  return { ...client, provider: runsTheClientOfTheEntry(sources, client.id) ? sources.machine?.provider ?? null : null, ...modelInForce(sources, role, client.id) }
}

export function modelWithProvider({ provider, model }: Pick<ClientInForce, 'provider' | 'model'>): string {
  if (provider === null || model.startsWith(`${provider}/`))
    return model
  if (model === DEFAULT_CLIENT_MODEL)
    throw new Error(`the provider ${provider} is named with no model: name one beside it`)
  return `${provider}/${model}`
}
