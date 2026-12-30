import type { VerifyClientAsk, VerifyClientGiven, VerifyClientPort, VerifyClientResult } from '../src/commands/verify-client.js'
import { describe, expect, it } from 'vitest'
import { ROW_VERDICTS, rowsNotPassed, VERIFICATION_ROWS } from '../src/client-record.js'
import { runVerifyClient, VERIFY_CLIENT_EXIT } from '../src/commands/verify-client.js'
import { createUi } from '../src/ui/console.js'
import { LORE, PLAIN_LORE } from '../src/ui/lore/index.js'
import { resolveTheme } from '../src/ui/theme.js'

const GIVEN: VerifyClientGiven = { words: ['some-client'], dir: '/checkout', model: undefined, provider: undefined, rowLimit: '240', keep: false }
const ROWS = VERIFICATION_ROWS.map((row, at) => ({ row, verdict: ROW_VERDICTS[at % ROW_VERDICTS.length]!, evidence: `evidence of ${row}` }))
const JUDGED: Extract<VerifyClientResult, { kind: 'judged' }> = { kind: 'judged', id: 'some-client', version: '1.2.3', passed: false, rows: ROWS, file: '/machine/verified-clients.json', clientSaid: null, kept: null }

interface Said {
  exit: number
  text: string
  asked: VerifyClientAsk[]
}

async function said(given: Partial<VerifyClientGiven>, result: VerifyClientResult | null, plain = true): Promise<Said> {
  let text = ''
  const asked: VerifyClientAsk[] = []
  const port: VerifyClientPort = async (ask) => {
    asked.push(ask)
    text += '[the sessions]\n'
    return result!
  }
  const theme = resolveTheme({ plain: true })
  const ui = createUi(plain ? theme : { ...theme, name: 'arasaka' }, (written) => {
    text += written
  })
  const exit = await runVerifyClient(ui, { ...GIVEN, ...given }, result === null ? undefined : port)
  return { exit, text, asked }
}

describe('construct verify-client', () => {
  it.each([true, false])('without the port refuses and names the command that verifies, plain %s', async (plain) => {
    expect(await said({}, null, plain)).toMatchObject({ exit: VERIFY_CLIENT_EXIT.refused, text: expect.stringContaining('construct-intake verify-client some-client') as string })
    expect((await said({ words: [] }, null, plain)).text).toContain('construct-intake verify-client <id>')
  })

  it.each([true, false])('prints every row with its verdict and its evidence, plain %s', async (plain) => {
    const { exit, text } = await said({}, JUDGED, plain)
    const lore = plain ? PLAIN_LORE : LORE
    expect(exit).toBe(VERIFY_CLIENT_EXIT.notPassed)
    for (const { row, verdict, evidence } of ROWS) {
      expect(text).toContain(lore.verifyClientRow(row))
      expect(text).toContain(lore.verifyClientVerdict(verdict, evidence))
    }
    expect(text).toContain(JUDGED.file)
    expect(text).toContain('construct-intake verify-client some-client --keep')
  })

  it('says that it costs tokens before the first session starts', async () => {
    const { text } = await said({}, JUDGED)
    expect(text.indexOf('costs real tokens')).toBeGreaterThan(-1)
    expect(text.indexOf('costs real tokens')).toBeLessThan(text.indexOf('[the sessions]'))
  })

  it('passes the model, the provider, the limit and --keep on, and ends with 0 when the client passed', async () => {
    const { exit, text, asked } = await said({ model: 'm', provider: 'p', rowLimit: '30', keep: true }, { ...JUDGED, passed: true, kept: '/kept/run', clientSaid: 'not logged in' })
    expect(asked).toEqual([{ id: 'some-client', dir: '/checkout', model: 'm', provider: 'p', rowLimitMs: 30_000, keep: true }])
    expect(exit).toBe(VERIFY_CLIENT_EXIT.passed)
    for (const line of ['/kept/run', 'not logged in', 'some-client 1.2.3 is verified'])
      expect(text).toContain(line)
  })

  it.each([
    ['no id', { words: [] }],
    ['two ids', { words: ['a', 'b'] }],
    ['a limit of zero', { rowLimit: '0' }],
    ['a limit that is no number', { rowLimit: 'soon' }],
    ['a limit past an hour', { rowLimit: '3601' }],
  ])('refuses %s and starts nothing', async (_what, given) => {
    expect(await said(given, JUDGED)).toMatchObject({ exit: VERIFY_CLIENT_EXIT.refused, asked: [] })
  })

  it('prints the reason of a refusal of the port and exits 2', async () => {
    expect(await said({}, { kind: 'refused', reason: 'this system has none' })).toMatchObject({ exit: VERIFY_CLIENT_EXIT.refused, text: expect.stringContaining('this system has none') as string })
  })
})

describe('what counts as passed', () => {
  it('every row but usage has to pass, and a row that is not there has not', () => {
    const passed = VERIFICATION_ROWS.map(row => ({ row, verdict: 'passed' as const, evidence: '' }))
    expect(rowsNotPassed(passed)).toEqual([])
    expect(rowsNotPassed(passed.filter(({ row }) => row !== 'usage'))).toEqual([])
    for (const row of VERIFICATION_ROWS.filter(each => each !== 'usage'))
      expect(rowsNotPassed(passed.filter(each => each.row !== row))).toEqual([row])
  })
})
