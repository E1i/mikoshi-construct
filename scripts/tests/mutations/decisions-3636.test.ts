/* eslint-disable test/prefer-lowercase-title -- card #3636 asks each title to be the id of its mutation */
import type { OwnerAnswerBus } from '../../owner/answer-process.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { consumerDecisionCommand, GENERAL_DECISION_TARGET, STANDING_FLAG } from '../../core/command-registry/consumer-commands.js'
import { ANSWER_SOURCE } from '../../core/decisions/inbox.js'
import { ownerAnswerProcess, PREFIX, runOwnerAnswer, USAGE } from '../../owner/answer-process.js'
import { OWNER_ITSELF } from '../../owner/channel.js'
import { noEndRefusal, OWNER_SOURCE } from '../../policy/decisions/decisions.js'

const CARD = '#3636'
const OPEN_WAIT = 'Q7'
const NO_TARGET = 'nonsense'
const NOW = new Date('2026-12-31T00:00:00.000Z')
const OPTION_REFUSALS = ['Q7 has no option 9', 'nothing written']
const DECISION = { kind: 'decisions:add', text: `${OWNER_SOURCE} keep it`, from: ANSWER_SOURCE, supersedes: [] }
const USAGE_SHOWN = { code: 2, requests: [], lines: [`${PREFIX}${USAGE}`] }

interface Answered {
  code: number
  requests: Record<string, unknown>[]
  lines: string[]
}

let channel: string

beforeEach(() => {
  channel = mkdtempSync(path.join(tmpdir(), 'decisions-3636-'))
})

afterEach(() => {
  rmSync(channel, { recursive: true, force: true })
})

function answeredThrough(run: (bus: OwnerAnswerBus, out: (line: string) => void) => number): Answered {
  const requests: Record<string, unknown>[] = []
  const lines: string[] = []
  const code = run({
    answers: {
      openWaitOf: id => id === OPEN_WAIT ? { id, state: 'open', need: 'a word', card_id: null, pr: null } : null,
      openWaitsOfCard: () => [],
    },
    toWindow: (_ts, _session, request) => requests.push(request),
    optionSaid: () => ({ refused: OPTION_REFUSALS }),
  }, line => lines.push(line))
  return { code, requests, lines }
}

function answered(...args: readonly string[]): Answered {
  return answeredThrough((bus, out) => runOwnerAnswer(args, bus, channel, NOW, out))
}

function answeredByTheProcess(...args: readonly string[]): Answered {
  return answeredThrough((bus, out) => ownerAnswerProcess(args, {
    invoker: OWNER_ITSELF,
    withBus: run => run(bus, channel),
    now: () => NOW,
    out,
    err: out,
  }))
}

function expectABoundDecisionIsWrittenForItsCard(): void {
  expect(answered(GENERAL_DECISION_TARGET, CARD, 'keep', 'it').requests).toEqual([{ ...DECISION, cards: [CARD] }])
}

function expectAStandingDecisionIsWrittenForNoCard(): void {
  expect(answered(GENERAL_DECISION_TARGET, STANDING_FLAG, 'keep', 'it').requests).toEqual([{ ...DECISION, cards: [], standing: true }])
}

function expectTheLineOfAStandingDecisionNamesNoCard(): void {
  expect(answered(GENERAL_DECISION_TARGET, STANDING_FLAG, 'keep', 'it').lines).toEqual([expect.stringContaining('as a general decision bound to no card or wait;')])
}

function expectADecisionWithNoEndIsRefused(): void {
  expect(answered(GENERAL_DECISION_TARGET, 'keep', 'it')).toEqual({ code: 2, requests: [], lines: [`${PREFIX}${noEndRefusal(consumerDecisionCommand('keep it'))}`] })
}

function expectARefusedOptionSaysWhyAndWritesNothing(): void {
  expect(answered(OPEN_WAIT, '9')).toEqual({ code: 2, requests: [], lines: OPTION_REFUSALS.map(line => `${PREFIX}${line}`) })
}

it('Md7820d16c6d2e8d8b00302d2f8dee783de4aa8663adc6fc8ba82dd601c6e6d36', expectTheLineOfAStandingDecisionNamesNoCard)

it('Mfa01b0e66602568976db970a6534f56d853e859dc37dd1b049ce30a7ddf201dd', expectTheLineOfAStandingDecisionNamesNoCard)

it('M7ebf40da4de638c803725a7acce3637106e838035999b115c2df8076e180316c', expectARefusedOptionSaysWhyAndWritesNothing)

it('M5276874eacbb349d39197d9b7e313e2f502fdab86c831a920e945a8d46f036d4', () => {
  expect(answered(OPEN_WAIT, '9').code).toBe(2)
  expect(answered(NO_TARGET, 'launch')).toEqual(USAGE_SHOWN)
  expect(answeredByTheProcess(NO_TARGET, 'launch')).toEqual(USAGE_SHOWN)
})

it('M53130458d74d9cbec71c504f5b61e62c802cb23a19bb15c4c57839c15aa3102c', expectABoundDecisionIsWrittenForItsCard)

it('M956d3f49a36d8de9c1d657347511da086a44ecc6a05d0bfb8bec0f7caeced99b', expectABoundDecisionIsWrittenForItsCard)

it('Ma869e24eb1e10adea811c7ee0f72ee10a7ae75c78541cb477181c82e177d07ab', expectABoundDecisionIsWrittenForItsCard)

it('Md8b090912d6a3531a6ada7cc6f33b7e6bd165ae2ac73ce8379428149ead4189e', expectADecisionWithNoEndIsRefused)

it('Mfa6212a541611fc3c3dc479d78ca6d8da62543d8a3b2bdb4aeacc0b0acb7ca0a', expectADecisionWithNoEndIsRefused)

it('M10c844e228410e6c5bf860469906a63c1d8e4a7d9b073e740d2c7a6d9daa7113', expectABoundDecisionIsWrittenForItsCard)

it('M2bec7e4ba93e1e74942d2c08ebf235ea00340cde9778a9c5e03e3829641933d8', expectAStandingDecisionIsWrittenForNoCard)

it('M9044a8a2c0c1b9a2835fad7bc8a2c91e1fb88d2b38ef0de5a6ba32797bbb7de9', expectABoundDecisionIsWrittenForItsCard)

it('Me90f0ad07d4e787a85cb200cc2bd754642413897e1d394f54dea5d10d4189870', expectAStandingDecisionIsWrittenForNoCard)

it('Mf4b4d6297e58c79952298ee5bb1e374623cb51e6ffe188e5abea4eb61bac7fde', expectABoundDecisionIsWrittenForItsCard)

it('Mb0cc21e9098579f47134b7a054941f177a7a4f382afd09a1f460ff67198ddedd', expectARefusedOptionSaysWhyAndWritesNothing)
