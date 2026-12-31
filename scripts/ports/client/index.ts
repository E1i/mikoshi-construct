import type { ClientAdapter, ClientIdentity, ClientProcesses, ModelChoice, ModelPick, Refusal, Role, WindowCommand } from './contract.js'
import type { DescribedClient } from './described/descriptions.js'
import process from 'node:process'
import { DEFAULT_CLIENT_MODEL } from '../../../src/client-record.js'
import { constructCommand } from '../../core/command-registry/owner-commands.js'
import { claudeIdentity } from './claude/adapter.js'
import { codexAdapter, HOME_VARIABLE } from './codex/adapter.js'
import { describedClientsIn } from './described/descriptions.js'
import { verifiedOnThisMachine } from './verification/record.js'

export { CLIENT_SANDBOX_DIRECTORY } from './claude/adapter.js'

export const CLIENT_HOME_VARIABLES: readonly string[] = [HOME_VARIABLE]

const OTHER_ADAPTERS: readonly ClientAdapter[] = [codexAdapter]
const PREFIX_JOINER = /_$/

export type DescribedClientsReader = (root: string) => readonly DescribedClient[]

export const describedClientsOf: DescribedClientsReader = root => describedClientsIn(root, [claudeIdentity.id, ...OTHER_ADAPTERS.map(({ id }) => id)], { verified: verifiedOnThisMachine() })

function adaptersOf(described: readonly DescribedClient[]): ClientAdapter[] {
  return described.flatMap(({ client }) => 'kind' in client ? [] : [client])
}

function describedHere(): ClientAdapter[] {
  try {
    return adaptersOf(describedClientsOf(process.cwd()))
  }
  catch {
    return []
  }
}

function knownClients(): readonly ClientIdentity[] {
  return [claudeIdentity, ...OTHER_ADAPTERS, ...describedHere()]
}

export function sessionOfAnyClient(env: NodeJS.ProcessEnv): string | null {
  return knownClients().map(client => client.ownSession(env)).find(session => session !== null && session.trim() !== '') ?? null
}

export function projectRootOfAnyClient(env: NodeJS.ProcessEnv): string | null {
  return knownClients().map(client => client.projectRoot(env)).find(root => root !== null) ?? null
}

export function isHeadlessInAnyClient(env: NodeJS.ProcessEnv): boolean {
  return knownClients().some(client => client.isHeadless(env))
}

export function isVariableOfAnyClient(name: string): boolean {
  return knownClients().some(client => client.envPrefixes.some(prefix => name.startsWith(prefix.replace(PREFIX_JOINER, ''))))
}

export interface ClientChoice {
  adapter: ClientAdapter
  model: ModelChoice
}

export interface TurnClient {
  adapter: ClientAdapter
  pick: ModelPick
  resumes: boolean
  subagents: boolean
}

export interface ClientConfig {
  id: string | null
  model: ModelChoice
}

export type ClientConfigReader = (root: string, role: Role) => ClientConfig

export const CLIENT_REFUSED = 'client_refused'

export type RecordedAdapter = () => ClientAdapter | Refusal

export interface RecordedClient {
  refusal: () => string | null
  opened: () => ClientAdapter
  atEachUse: ClientAdapter
}

const RECORDED_ROLES: readonly Role[] = ['launch', 'answer', 'review', 'window', 'ladder']

function adapterReadAtEachUse(opened: () => ClientAdapter): ClientAdapter {
  return {
    get id() {
      return opened().id
    },
    get envPrefixes() {
      return opened().envPrefixes
    },
    get capabilities() {
      return opened().capabilities
    },
    get processes() {
      return opened().processes
    },
    invocation: spec => opened().invocation(spec),
    confinement: policy => opened().confinement(policy),
    window: pick => opened().window(pick),
    get windowTurns() {
      return opened().windowTurns
    },
    get wakeWords() {
      return opened().wakeWords
    },
    reading: place => opened().reading(place),
    get streamedCommand() {
      return opened().streamedCommand
    },
    get transcripts() {
      return opened().transcripts
    },
    measure: place => opened().measure(place),
    models: () => opened().models(),
    modelFor: ask => opened().modelFor(ask),
    get recordedModel() {
      return opened().recordedModel
    },
    ownSession: env => opened().ownSession(env),
    projectRoot: env => opened().projectRoot(env),
    isHeadless: env => opened().isHeadless(env),
    compactionOverlay: (root, base, size) => opened().compactionOverlay(root, base, size),
    roleText: name => opened().roleText(name),
  }
}

export function recordedClient(read: RecordedAdapter): RecordedClient {
  const opened = (): ClientAdapter => {
    const client = read()
    if ('kind' in client)
      throw new Error(client.reason)
    return client
  }
  return {
    refusal: () => {
      const client = read()
      return 'kind' in client ? client.reason : null
    },
    opened,
    atEachUse: adapterReadAtEachUse(opened),
  }
}

export class ClientPort {
  constructor(private readonly defaultAdapter: ClientAdapter, private readonly configOf: ClientConfigReader, private readonly otherAdapters: readonly ClientAdapter[] = OTHER_ADAPTERS, private readonly describedIn: DescribedClientsReader = () => []) {}

  clientAdapterById(id: string, root?: string): ClientAdapter | Refusal {
    const own = this.ownAdapters().find(adapter => adapter.id === id)
    if (own !== undefined)
      return own
    const described = this.described(root)
    return described.find(client => client.id === id)?.client ?? this.noAdapterFor(id, [...this.ownAdapters(), ...adaptersOf(described)])
  }

  clientFor({ id, model }: ClientConfig, root?: string): ClientChoice | Refusal {
    const adapter = id == null ? this.defaultAdapter : this.clientAdapterById(id, root)
    if ('kind' in adapter)
      return adapter
    return { adapter: model === DEFAULT_CLIENT_MODEL ? adapter : { ...adapter, recordedModel: model }, model }
  }

  clientForRoleIn(root: string, role: Role): ClientChoice | Refusal {
    const config = this.configIn(root, role)
    return 'kind' in config ? config : this.clientFor(config, root)
  }

  processNamesIn(root: string): ClientProcesses['processNames'] {
    const recorded = RECORDED_ROLES.map(role => this.clientForRoleIn(root, role))
    const named = recorded.flatMap(choice => 'kind' in choice ? [] : [choice.adapter])
    const clients = named.length < recorded.length ? [...this.ownAdapters(), ...adaptersOf(this.described(root))] : [this.defaultAdapter, ...named]
    return [...new Set(clients.flatMap(client => client.processes.processNames))]
  }

  windowAdapterIn(root: string): ClientAdapter | Refusal {
    const choice = this.clientForRoleIn(root, 'window')
    if ('kind' in choice)
      return choice
    const window = choice.adapter.window()
    return 'kind' in window && choice.adapter.windowTurns === undefined ? { ...window, reason: `${window.reason}; ${this.windowCure()}` } : choice.adapter
  }

  windowTurnsIn(root: string, pickOf: (client: ClientAdapter) => ModelPick | Refusal): TurnClient | Refusal {
    const adapter = this.windowAdapterIn(root)
    if ('kind' in adapter)
      return adapter
    if (adapter.windowTurns === undefined)
      return { kind: 'refused', reason: `the client ${adapter.id} gives no window turn: it keeps its interactive window` }
    const pick = pickOf(adapter)
    return 'kind' in pick ? pick : { adapter, pick, ...adapter.windowTurns }
  }

  windowCommandIn(root: string, pickOf: (client: ClientAdapter) => ModelPick | Refusal): WindowCommand | Refusal {
    const adapter = this.windowAdapterIn(root)
    if ('kind' in adapter)
      return adapter
    const pick = pickOf(adapter)
    return 'kind' in pick ? pick : adapter.window(pick)
  }

  defaultWindowCommand(): WindowCommand {
    const window = this.defaultAdapter.window()
    if ('kind' in window)
      throw new Error(window.reason)
    return window
  }

  private ownAdapters(): readonly ClientAdapter[] {
    return [this.defaultAdapter, ...this.otherAdapters]
  }

  private described(root: string | undefined): readonly DescribedClient[] {
    return root === undefined ? [] : this.describedIn(root)
  }

  private windowCure(): string {
    return `it gives neither an interactive window command nor a window turn; to open the window, run ${constructCommand('client')} --role window=${this.defaultAdapter.id}`
  }

  private noAdapterFor(id: string, known: readonly ClientAdapter[]): Refusal {
    return { kind: 'refused', reason: `no client adapter for id ${JSON.stringify(id)}; known: ${known.map(adapter => adapter.id).join(', ')}` }
  }

  private configIn(root: string, role: Role): ClientConfig | Refusal {
    try {
      return this.configOf(root, role)
    }
    catch (error) {
      return { kind: 'refused', reason: `the client record of ${root} is unreadable: ${error instanceof Error ? error.message : String(error)}` }
    }
  }
}
