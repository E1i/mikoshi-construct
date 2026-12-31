/* eslint-disable test/prefer-lowercase-title -- card #3635 asks each title to be the id of its mutation */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { GENERAL_DECISION_TARGET, STANDING_FLAG } from '../../core/command-registry/consumer-commands.js'
import { ANSWER_SOURCE } from '../../core/decisions/inbox.js'
import { PREFIX, runOwnerAnswer, USAGE } from '../../owner/answer-process.js'
import { OWNER_SOURCE } from '../../policy/decisions/decisions.js'

const CARD = '#3635'
const NO_TARGET = 'nonsense'
const USAGE_SHOWN = { code: 2, requests: [], lines: [`${PREFIX}${USAGE}`] }
const DECISION = { kind: 'decisions:add', text: `${OWNER_SOURCE} keep it`, from: ANSWER_SOURCE, supersedes: [] }

let channel: string

beforeEach(() => {
  channel = mkdtempSync(path.join(tmpdir(), 'decisions-3635-'))
})

afterEach(() => {
  rmSync(channel, { recursive: true, force: true })
})

function answered(...args: readonly string[]): { code: number, requests: Record<string, unknown>[], lines: string[] } {
  const requests: Record<string, unknown>[] = []
  const lines: string[] = []
  const code = runOwnerAnswer(args, {
    answers: { openWaitOf: () => null, openWaitsOfCard: () => [] },
    toWindow: (_ts, _session, request) => requests.push(request),
    optionSaid: () => ({ refused: [] }),
  }, channel, new Date('2026-12-31T00:00:00.000Z'), line => lines.push(line))
  return { code, requests, lines }
}

function expectABoundDecisionIsWrittenForItsCardOnly(): void {
  expect(answered(GENERAL_DECISION_TARGET, CARD, 'keep', 'it').requests).toEqual([{ ...DECISION, cards: [CARD] }])
}

function expectAStandingDecisionIsWrittenWithoutItsFlag(): void {
  expect(answered(GENERAL_DECISION_TARGET, STANDING_FLAG, 'keep', 'it').requests).toEqual([{ ...DECISION, cards: [], standing: true }])
}

function expectAWordOnNoTargetShowsTheUsage(): void {
  expect(answered(NO_TARGET, 'launch')).toEqual(USAGE_SHOWN)
}

function expectTheLineNamesWhatTheDecisionIsBoundTo(): void {
  expect(answered(GENERAL_DECISION_TARGET, CARD, 'keep', 'it').lines).toEqual([expect.stringContaining(`as a decision bound to card ${CARD};`)])
  expect(answered(GENERAL_DECISION_TARGET, STANDING_FLAG, 'keep', 'it').lines).toEqual([expect.stringContaining('as a general decision bound to no card or wait;')])
}

it('M73524faa10a18de78a329ca4a3ed9144ad45c95f603b8b533a9ec570f753e7ca', expectABoundDecisionIsWrittenForItsCardOnly)

it('Mca453e565045ef3ef2f59e7e6307c77f05df8db5f745f0d5e0c0dc13c9d77765', expectAStandingDecisionIsWrittenWithoutItsFlag)

it('Me5daff2541099cd40002cb583aaac5caddff76a7238914ef4123899749d097c7', expectAStandingDecisionIsWrittenWithoutItsFlag)

it('M0726699533a576db57217e7649be3206d031ec0da795d18f4730e53f94325ed8', expectAStandingDecisionIsWrittenWithoutItsFlag)

it('M47ff2489d32b527c94cf528dd713b26726bf0955f6151f2e377fdc0e7b12c14a', expectABoundDecisionIsWrittenForItsCardOnly)

it('M643b2f698f42698917efc4e4287e8222db8d943537661f63459bf0d145cbd402', expectABoundDecisionIsWrittenForItsCardOnly)

it('M8208c475fdcbc854d896d0e4ee7873a297fed0617f1842df54c5c6feb7865ec0', expectAWordOnNoTargetShowsTheUsage)

it('M84123ec35cd515ce1821f29bc0192d45938146ad5e77038ab43fb65927e42ec4', expectABoundDecisionIsWrittenForItsCardOnly)

it('Mc3b41905991d5372ae11f425ed1ac705baf85322f096b51f9eef330ac7f94273', expectABoundDecisionIsWrittenForItsCardOnly)

it('Md121efcd25008cd254caa84067468fa2d5e931578d0e9334ac4429b6258502e6', expectABoundDecisionIsWrittenForItsCardOnly)

it('Mf28f7180904b16d06fe11edc6354eaf7ad5671522ab027eac730d5e1b6ec2feb', () => {
  expect(answered(GENERAL_DECISION_TARGET, STANDING_FLAG)).toEqual(USAGE_SHOWN)
})

it('M5b0be2a79ddfdae3d5253077b7131dd5f509df070ed62ca7643813902531d15a', expectAWordOnNoTargetShowsTheUsage)

it('M907e0365f7acac8c722117806a0e822246d21901618067c387c829c25a86714e', () => {
  expect(answered(CARD)).toEqual(USAGE_SHOWN)
})

it('M5a026e4415f65f00a59e9a8afeeb5157658b065c8e85444c49895670c5e3446a', expectTheLineNamesWhatTheDecisionIsBoundTo)

it('M746f2c4c4de0f90fd307145f0283c3b202cbb75bb81449532a0cd7f34d89a997', expectTheLineNamesWhatTheDecisionIsBoundTo)
