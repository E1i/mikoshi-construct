import type { McpRecord } from './record.js'
import type { JsonContainer } from './settings.js'
import { lstatSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { isJsonObject, MCP_SERVERS_KEY, mcpSettingsIn, strategyFor } from '../../materialize/strategies.js'
import { listTemplateFiles } from '../../materialize/templates.js'
import { ATTACH_MCP } from '../../presets/index.js'
import { readTrackedPaths } from '../detach/index-reader.js'
import { appendInContainer, readContainer, renderedAt, skipWhitespace, slotNamed, withoutSlot } from './settings.js'
import { rewriteCarrier } from './write.js'

export const MCP_FILE = ATTACH_MCP.target

type JsonObject = Record<string, unknown>

type McpReading
  = | { kind: 'absent' }
    | { kind: 'unreadable' }
    | { kind: 'read', text: string, settings: JsonObject, servers: JsonObject }

function readMcp(root: string): McpReading {
  const file = path.join(root, MCP_FILE)
  const stat = lstatSync(file, { throwIfNoEntry: false })
  if (stat === undefined)
    return { kind: 'absent' }
  if (!stat.isFile())
    return { kind: 'unreadable' }
  const text = readFileSync(file, 'utf8')
  const parsed = mcpSettingsIn(text)
  return parsed === null ? { kind: 'unreadable' } : { kind: 'read', text, ...parsed }
}

function shippedSettings(): { text: string, entry: JsonObject } {
  const template = listTemplateFiles(ATTACH_MCP.group).find(file => file.target === MCP_FILE)
  const text = template == null ? '' : readFileSync(template.source, 'utf8')
  const entry = mcpSettingsIn(text)?.servers[ATTACH_MCP.server]
  if (!isJsonObject(entry))
    throw new Error(`the MCP server entry is missing from the templates: ${ATTACH_MCP.group}`)
  return { text, entry }
}

export type McpRefusalReason = 'mcp-index' | 'mcp-tracked' | 'mcp-unreadable'

export function mcpRefusal(root: string): McpRefusalReason | null {
  const index = readTrackedPaths(root)
  if ('unreadable' in index)
    return 'mcp-index'
  if (index.tracked.has(MCP_FILE))
    return 'mcp-tracked'
  return readMcp(root).kind === 'unreadable' ? 'mcp-unreadable' : null
}

export type McpPlan = 'create' | 'add' | 'held'

export function planMcp(root: string): McpPlan {
  const reading = readMcp(root)
  if (reading.kind === 'absent')
    return 'create'
  return reading.kind === 'read' && !(ATTACH_MCP.server in reading.servers) ? 'add' : 'held'
}

function withServer(text: string, entry: JsonObject): string {
  const container = readContainer(text, skipWhitespace(text, 0))
  const servers = slotNamed(container, MCP_SERVERS_KEY)
  if (servers == null)
    return appendInContainer(text, container, indent => `${JSON.stringify(MCP_SERVERS_KEY)}: ${renderedAt({ [ATTACH_MCP.server]: entry }, indent)}`)
  return appendInContainer(text, readContainer(text, servers.valueStart), indent => `${JSON.stringify(ATTACH_MCP.server)}: ${renderedAt(entry, indent)}`)
}

function rewriteMcp(root: string, content: string): void {
  rewriteCarrier(root, { target: MCP_FILE, strategy: strategyFor(MCP_FILE), action: 'merge', content })
}

export function writeMcpEntry(root: string): McpRecord | null {
  const { text, entry } = shippedSettings()
  try {
    const reading = readMcp(root)
    if (reading.kind === 'absent') {
      writeFileSync(path.join(root, MCP_FILE), text, { flag: 'wx' })
      return { file: MCP_FILE, entry, created: { file: true, servers: true } }
    }
    if (reading.kind === 'unreadable' || ATTACH_MCP.server in reading.servers)
      return null
    rewriteMcp(root, withServer(reading.text, entry))
    return { file: MCP_FILE, entry, created: { file: false, servers: !(MCP_SERVERS_KEY in reading.settings) } }
  }
  catch {
    return null
  }
}

export function isMcpRecord(value: unknown): value is McpRecord {
  return isJsonObject(value)
    && value.file === MCP_FILE
    && isJsonObject(value.entry)
    && isJsonObject(value.created)
    && typeof value.created.file === 'boolean'
    && typeof value.created.servers === 'boolean'
}

function withoutKey(text: string, container: JsonContainer, key: string): string {
  const slot = slotNamed(container, key)
  return slot == null ? text : withoutSlot(text, container, container.slots.indexOf(slot))
}

function serversContainer(text: string): { outer: JsonContainer, servers: JsonContainer | null } {
  const outer = readContainer(text, skipWhitespace(text, 0))
  const slot = slotNamed(outer, MCP_SERVERS_KEY)
  return { outer, servers: slot == null ? null : readContainer(text, slot.valueStart) }
}

function withoutServer(text: string, record: McpRecord): string {
  const { servers } = serversContainer(text)
  const cut = servers == null ? text : withoutKey(text, servers, ATTACH_MCP.server)
  const left = serversContainer(cut)
  return record.created.servers && left.servers?.slots.length === 0 ? withoutKey(cut, left.outer, MCP_SERVERS_KEY) : cut
}

export type McpRemoval = 'adopted' | 'absent' | 'edited' | 'cut' | 'delete'

function readRemoval(root: string, record: McpRecord, tracked: ReadonlySet<string>): { kind: McpRemoval, content: string } {
  if (tracked.has(MCP_FILE))
    return { kind: 'adopted', content: '' }
  const reading = readMcp(root)
  if (reading.kind !== 'read')
    return { kind: reading.kind === 'absent' ? 'absent' : 'edited', content: '' }
  const present = ATTACH_MCP.server in reading.servers
  if (present && !isDeepStrictEqual(reading.servers[ATTACH_MCP.server], record.entry))
    return { kind: 'edited', content: '' }
  const content = withoutServer(reading.text, record)
  if (record.created.file && serversContainer(content).outer.slots.length === 0)
    return { kind: 'delete', content }
  return { kind: present ? 'cut' : 'absent', content }
}

export function planMcpRemoval(root: string, record: McpRecord, tracked: ReadonlySet<string>): McpRemoval {
  return readRemoval(root, record, tracked).kind
}

export function takeOutMcpEntry(root: string, record: McpRecord, tracked: ReadonlySet<string> = new Set()): McpRemoval {
  const { kind, content } = readRemoval(root, record, tracked)
  if (kind === 'delete')
    rmSync(path.join(root, MCP_FILE))
  if (kind === 'cut')
    rewriteMcp(root, content)
  return kind
}
