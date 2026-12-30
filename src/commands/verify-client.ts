import type { VerifiedRow } from '../client-record.js'
import type { Ui } from '../ui/console.js'
import { VERIFICATION_ROWS, VERIFY_CLIENT_COMMAND } from '../client-record.js'

export const VERIFY_CLIENT_EXIT = { passed: 0, refused: 2, notPassed: 3 } as const

export const DEFAULT_ROW_LIMIT_S = 240
const LONGEST_ROW_LIMIT_S = 3600
const MS_PER_SECOND = 1000
const WHOLE_NUMBER = /^\d+$/

export interface VerifyClientAsk {
  id: string
  dir: string
  model: string | null
  provider: string | null
  rowLimitMs: number
  keep: boolean
}

export type VerifyClientResult
  = | { kind: 'refused', reason: string }
    | { kind: 'judged', id: string, version: string, passed: boolean, rows: readonly VerifiedRow[], file: string, clientSaid: string | null, kept: string | null }

export type VerifyClientPort = (ask: VerifyClientAsk) => Promise<VerifyClientResult>

export interface VerifyClientGiven {
  words: readonly string[]
  dir: string
  model: string | undefined
  provider: string | undefined
  rowLimit: string
  keep: boolean
}

function rowLimitOf(given: string): number | null {
  const seconds = WHOLE_NUMBER.test(given) ? Number(given) : 0
  return seconds >= 1 && seconds <= LONGEST_ROW_LIMIT_S ? seconds : null
}

function refuse(ui: Ui, line: string): number {
  ui.flatline(line)
  return VERIFY_CLIENT_EXIT.refused
}

function printRows(ui: Ui, rows: readonly VerifiedRow[]): void {
  ui.tree(rows.map(({ row, verdict, evidence }): [string, string] => [ui.lore.verifyClientRow(row), ui.lore.verifyClientVerdict(verdict, evidence)]))
}

export function printVerifyClient(ui: Ui, result: VerifyClientResult): number {
  if (result.kind === 'refused')
    return refuse(ui, ui.lore.verifyClientRefused(result.reason))
  const { id, version, passed, rows, file, clientSaid, kept } = result
  printRows(ui, rows)
  if (clientSaid !== null)
    ui.line(ui.lore.verifyClientSaid(clientSaid))
  if (kept !== null)
    ui.line(ui.lore.verifyClientKept(kept))
  if (passed)
    ui.ok(ui.lore.verifyClientPassed(id, version, file))
  else
    ui.glitch(ui.lore.verifyClientNotPassed(id, file), [ui.lore.verifyClientAgain(`${VERIFY_CLIENT_COMMAND} ${id} --keep`)])
  return passed ? VERIFY_CLIENT_EXIT.passed : VERIFY_CLIENT_EXIT.notPassed
}

export async function runVerifyClient(ui: Ui, given: VerifyClientGiven, port: VerifyClientPort | undefined): Promise<number> {
  const [id, ...rest] = given.words
  if (port === undefined)
    return refuse(ui, ui.lore.verifyClientNeedsPort(`${VERIFY_CLIENT_COMMAND} ${id ?? '<id>'}`))
  if (id === undefined || rest.length > 0)
    return refuse(ui, ui.lore.verifyClientNeedsId(`${VERIFY_CLIENT_COMMAND} <id>`))
  const seconds = rowLimitOf(given.rowLimit)
  if (seconds === null)
    return refuse(ui, ui.lore.verifyClientLimitInvalid(given.rowLimit, LONGEST_ROW_LIMIT_S))
  ui.line(ui.lore.verifyClientCosts(id, VERIFICATION_ROWS.length, seconds))
  return printVerifyClient(ui, await port({ id, dir: given.dir, model: given.model ?? null, provider: given.provider ?? null, rowLimitMs: seconds * MS_PER_SECOND, keep: given.keep }))
}
