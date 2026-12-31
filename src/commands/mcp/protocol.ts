export const MCP_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18'] as const

export const MCP_ERRORS = { brokenJson: -32700, invalidRequest: -32600, unknownMethod: -32601, invalidParams: -32602 } as const

const JSON_RPC = '2.0'

type RequestId = string | number
type Fields = Record<string, unknown>

export type McpProperty = { type: 'integer' | 'string', description: string } | { type: 'array', items: { type: 'string' }, description: string }

export interface McpToolDescription {
  name: string
  description: string
  inputSchema: { type: 'object', properties: Record<string, McpProperty>, required: string[], additionalProperties: false }
}

export interface McpAnswer {
  done: boolean
  text: string
}

export interface McpServer {
  info: { name: string, version: string }
  tools: readonly McpToolDescription[]
  call: (name: string, given: Fields) => McpAnswer | null
}

function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isRequestId(value: unknown): value is RequestId {
  return typeof value === 'string' || Number.isInteger(value)
}

function resultLine(id: RequestId, result: Fields): string {
  return JSON.stringify({ jsonrpc: JSON_RPC, id, result })
}

function errorLine(id: RequestId | undefined, code: number, message: string): string {
  return JSON.stringify({ jsonrpc: JSON_RPC, id, error: { code, message } })
}

function toolCallLine(id: RequestId, params: unknown, server: McpServer): string {
  const named = isFields(params) ? params : {}
  if (typeof named.name !== 'string')
    return errorLine(id, MCP_ERRORS.invalidParams, 'tools/call needs the name of a tool')
  const given = named.arguments ?? {}
  if (!isFields(given))
    return errorLine(id, MCP_ERRORS.invalidParams, `the arguments of ${named.name} are not an object`)
  const answer = server.call(named.name, given)
  if (answer === null)
    return errorLine(id, MCP_ERRORS.invalidParams, `unknown tool: ${named.name}`)
  return resultLine(id, { content: [{ type: 'text', text: answer.text }], isError: !answer.done })
}

function versionFor(params: unknown): string {
  const asked = isFields(params) ? params.protocolVersion : undefined
  return MCP_PROTOCOL_VERSIONS.find(version => version === asked) ?? MCP_PROTOCOL_VERSIONS[0]
}

function requestLine(id: RequestId, method: string, params: unknown, server: McpServer): string {
  switch (method) {
    case 'initialize':
      return resultLine(id, { protocolVersion: versionFor(params), capabilities: { tools: {} }, serverInfo: server.info })
    case 'ping':
      return resultLine(id, {})
    case 'tools/list':
      return resultLine(id, { tools: server.tools })
    case 'tools/call':
      return toolCallLine(id, params, server)
    default:
      return errorLine(id, MCP_ERRORS.unknownMethod, `unknown method: ${method}`)
  }
}

function parsedOf(line: string): { message: unknown } | null {
  try {
    return { message: JSON.parse(line) }
  }
  catch {
    return null
  }
}

export function replyTo(line: string, server: McpServer): string | null {
  const parsed = parsedOf(line)
  if (parsed === null)
    return errorLine(undefined, MCP_ERRORS.brokenJson, 'the line is not JSON')
  const { message } = parsed
  if (!isFields(message) || message.jsonrpc !== JSON_RPC || typeof message.method !== 'string' || ('id' in message && !isRequestId(message.id)))
    return errorLine(isFields(message) && isRequestId(message.id) ? message.id : undefined, MCP_ERRORS.invalidRequest, 'the line is not one JSON-RPC 2.0 request or notification')
  return isRequestId(message.id) ? requestLine(message.id, message.method, message.params, server) : null
}
