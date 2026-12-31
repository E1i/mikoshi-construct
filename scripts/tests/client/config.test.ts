import type { ClientRecord, ClientRole } from '../../../src/client-record.js'
import type { ClientConfig } from '../../ports/client/index.js'
import { describe, expect, it } from 'vitest'
import { CLIENT_ROLES, clientIdFor, clientModelOf, DEFAULT_CLIENT_MODEL } from '../../../src/client-record.js'
import { CLIENT_IDS } from '../../../src/manifest.js'
import { modelPickOf } from '../../policy/model-policy.js'
import { codexAdapter } from '../../ports/client/codex/adapter.js'
import { ClientPort, recordedClient } from '../../ports/client/index.js'
import { claudeClient } from './claude-client.js'
import { verifiedClient } from './described-clients.js'

const claudeAdapter = claudeClient

const UNKNOWN = 'no-such-client'

const CONFIG_OF_ROOT: Record<string, ClientConfig> = { '/a-repository': { id: codexAdapter.id, model: DEFAULT_CLIENT_MODEL } }

const port = new ClientPort(claudeAdapter, root => CONFIG_OF_ROOT[root] ?? { id: null, model: DEFAULT_CLIENT_MODEL })

function clientAdapterById(id: string): ReturnType<ClientPort['clientAdapterById']> {
  return port.clientAdapterById(id)
}

function clientForRole(record: ClientRecord | undefined, role: ClientRole): ReturnType<ClientPort['clientFor']> {
  return port.clientFor({ id: clientIdFor(record, role), model: clientModelOf(record) })
}

describe('client choice is configuration (D-323)', () => {
  it('no record gives the default adapter and auto for every role', () => {
    expect(DEFAULT_CLIENT_MODEL).toBe('auto')
    for (const role of CLIENT_ROLES) {
      expect(clientForRole(undefined, role)).toEqual({ adapter: claudeAdapter, model: 'auto' })
      expect(clientForRole({}, role)).toEqual({ adapter: claudeAdapter, model: 'auto' })
    }
  })

  it('claudeClient with no argument stays the default adapter', () => {
    expect(claudeClient).toBe(claudeAdapter)
  })

  it('looks an adapter up by its id', () => {
    expect(clientAdapterById(claudeAdapter.id)).toBe(claudeAdapter)
    expect(clientAdapterById(codexAdapter.id)).toBe(codexAdapter)
  })

  it('a role resolves to its adapter, over the record id, and carries the model', () => {
    const record: ClientRecord = { id: claudeAdapter.id, model: 'some-model', roles: { review: codexAdapter.id } }
    expect(clientForRole(record, 'review')).toEqual({ adapter: { ...codexAdapter, recordedModel: 'some-model' }, model: 'some-model' })
    expect(clientForRole(record, 'launch')).toEqual({ adapter: { ...claudeAdapter, recordedModel: 'some-model' }, model: 'some-model' })
    expect(clientForRole({ id: codexAdapter.id }, 'window')).toEqual({ adapter: codexAdapter, model: 'auto' })
  })

  it('a node that reads its client at each use reads the recorded model with it', () => {
    let record: ClientRecord = {}
    const { atEachUse } = recordedClient(() => {
      const choice = clientForRole(record, 'launch')
      return 'kind' in choice ? choice : choice.adapter
    })
    expect(modelPickOf(atEachUse, 'launch')).toEqual({ model: null, effort: null })
    record = { model: 'opus' }
    expect(modelPickOf(atEachUse, 'launch')).toEqual({ model: 'opus', effort: null })
  })

  it('the adapters written in code carry exactly the ids doctor knows without a description', () => {
    expect([claudeAdapter.id, codexAdapter.id]).toEqual([...CLIENT_IDS])
    expect(clientAdapterById(UNKNOWN)).toEqual({ kind: 'refused', reason: expect.stringContaining(`known: ${CLIENT_IDS.join(', ')}`) })
  })

  it('the list of clients is open: a described one joins it at the root that describes it, and never replaces an adapter', () => {
    const described = verifiedClient('described-opencode')
    const open = new ClientPort(claudeAdapter, () => ({ id: described.id, model: 'a/b' }), undefined, root => root === '/a-repository' ? [{ id: described.id, client: described }, { id: codexAdapter.id, client: described }] : [])
    expect(open.clientForRoleIn('/a-repository', 'launch')).toEqual({ adapter: { ...described, recordedModel: 'a/b' }, model: 'a/b' })
    expect(open.clientAdapterById(codexAdapter.id, '/a-repository')).toBe(codexAdapter)
    expect(open.clientForRoleIn('/another-repository', 'launch')).toEqual({ kind: 'refused', reason: expect.stringContaining(`known: ${CLIENT_IDS.join(', ')}`) as string })
    expect(open.clientAdapterById(UNKNOWN, '/a-repository')).toEqual({ kind: 'refused', reason: expect.stringContaining(`known: ${CLIENT_IDS.join(', ')}, ${described.id}`) as string })
  })

  it('an id with no adapter is a Refusal naming the id and the known ones', () => {
    const refusal = clientAdapterById(UNKNOWN)
    expect(refusal).toEqual({ kind: 'refused', reason: `no client adapter for id "${UNKNOWN}"; known: ${claudeAdapter.id}, ${codexAdapter.id}` })
    expect(clientForRole({ roles: { answer: UNKNOWN } }, 'answer')).toEqual(refusal)
    expect(clientForRole({ id: UNKNOWN }, 'launch')).toEqual(refusal)
  })

  it('reads the client config of a root only through the reader its builder hands it', () => {
    expect(port.clientForRoleIn('/a-repository', 'window')).toEqual({ adapter: codexAdapter, model: 'auto' })
    expect(port.clientForRoleIn('/another-repository', 'window')).toEqual({ adapter: claudeAdapter, model: 'auto' })
    expect(port.windowAdapterIn('/another-repository')).toBe(claudeAdapter)
  })

  it('a client with no window is refused for the window with its own reason and the cure', () => {
    const refusal = { kind: 'refused', reason: expect.stringMatching(/^this client opens no window: .*; to open the window, run construct client --role window=claude$/) }
    const described = verifiedClient('described-opencode')
    const windowless = new ClientPort(claudeAdapter, () => ({ id: described.id, model: DEFAULT_CLIENT_MODEL }), undefined, () => [{ id: described.id, client: described }])
    expect(windowless.windowAdapterIn('/a-repository')).toEqual(refusal)
    expect(windowless.windowCommandIn('/a-repository', client => modelPickOf(client, 'window'))).toEqual(refusal)
  })

  it('a client that serves the window by turns is the window client and still opens no interactive window', () => {
    expect(port.windowAdapterIn('/a-repository')).toEqual(codexAdapter)
    expect(port.windowCommandIn('/a-repository', client => modelPickOf(client, 'window'))).toEqual(codexAdapter.window())
  })

  it('a reader that throws becomes a Refusal naming the root', () => {
    const unreadable = new ClientPort(claudeAdapter, () => {
      throw new Error('broken record')
    })
    expect(unreadable.clientForRoleIn('/a-repository', 'launch')).toEqual({ kind: 'refused', reason: 'the client record of /a-repository is unreadable: broken record' })
  })
})
