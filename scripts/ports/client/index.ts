import type { ClientAdapter, ClientProcesses, ModelChoice, Refusal, Role, WindowCommand } from './contract.js'
import { codexAdapter } from './codex/adapter.js'

export interface ClientChoice {
  adapter: ClientAdapter
  model: ModelChoice
}

export interface ClientConfig {
  id: string | null
  model: ModelChoice
}

export type ClientConfigReader = (root: string, role: Role) => ClientConfig

export const CLIENT_REFUSED = 'client_refused'

export type RecordedAdapter = () => ClientAdapter | Refusal

const RECORDED_ROLES: readonly Role[] = ['launch', 'answer', 'review', 'window', 'ladder']

export function clientRefusalOf(read: RecordedAdapter): string | null {
  const client = read()
  return 'kind' in client ? client.reason : null
}

export function openedClient(read: RecordedAdapter): ClientAdapter {
  const client = read()
  if ('kind' in client)
    throw new Error(client.reason)
  return client
}

export function clientReadAtEachUse(read: RecordedAdapter): ClientAdapter {
  return {
    get id() {
      return openedClient(read).id
    },
    get capabilities() {
      return openedClient(read).capabilities
    },
    get processes() {
      return openedClient(read).processes
    },
    invocation: spec => openedClient(read).invocation(spec),
    window: () => openedClient(read).window(),
    reading: place => openedClient(read).reading(place),
    readBudget: place => openedClient(read).readBudget(place),
    models: () => openedClient(read).models(),
    modelFor: (role, effort, wanted) => openedClient(read).modelFor(role, effort, wanted),
    ownSession: env => openedClient(read).ownSession(env),
  }
}

export class ClientPort {
  constructor(private readonly defaultAdapter: ClientAdapter, private readonly configOf: ClientConfigReader, private readonly otherAdapters: readonly ClientAdapter[] = [codexAdapter]) {}

  clientAdapterById(id: string): ClientAdapter | Refusal {
    return this.adapters().find(adapter => adapter.id === id) ?? this.noAdapterFor(id)
  }

  clientFor({ id, model }: ClientConfig): ClientChoice | Refusal {
    const adapter = id == null ? this.defaultAdapter : this.clientAdapterById(id)
    return 'kind' in adapter ? adapter : { adapter, model }
  }

  clientForRoleIn(root: string, role: Role): ClientChoice | Refusal {
    const config = this.configIn(root, role)
    return 'kind' in config ? config : this.clientFor(config)
  }

  processNamesIn(root: string): ClientProcesses['processNames'] {
    const recorded = RECORDED_ROLES.map(role => this.clientForRoleIn(root, role))
    const named = recorded.flatMap(choice => 'kind' in choice ? [] : [choice.adapter])
    const clients = named.length < recorded.length ? this.adapters() : [this.defaultAdapter, ...named]
    return [...new Set(clients.flatMap(client => client.processes.processNames))]
  }

  windowCommandIn(root: string): WindowCommand | Refusal {
    const choice = this.clientForRoleIn(root, 'window')
    return 'kind' in choice ? choice : choice.adapter.window()
  }

  defaultWindowCommand(): WindowCommand {
    const window = this.defaultAdapter.window()
    if ('kind' in window)
      throw new Error(window.reason)
    return window
  }

  private adapters(): readonly ClientAdapter[] {
    return [this.defaultAdapter, ...this.otherAdapters]
  }

  private noAdapterFor(id: string): Refusal {
    return { kind: 'refused', reason: `no client adapter for id ${JSON.stringify(id)}; known: ${this.adapters().map(adapter => adapter.id).join(', ')}` }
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
