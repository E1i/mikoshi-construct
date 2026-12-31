/* eslint-disable test/prefer-lowercase-title -- card #3637 asks each title to be the id of its mutation */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { downgradeWaitId } from '../../core/card/downgrade-wait.js'
import { ownerMoveAnswerLine } from '../../core/command-registry/owner-commands.js'
import { ANSWER_SOURCE } from '../../core/decisions/inbox.js'
import { PREFIX, runOwnerAnswer, USAGE } from '../../owner/answer-process.js'

const CARD_ID = 3637
const CARD = `#${CARD_ID}`
const REASON = 'no longer needed'
const DOWNGRADE_WAIT = downgradeWaitId(41)
const OPTION_RECORD = { option: 1 }
const NOW = new Date('2026-12-31T00:00:00.000Z')

let channel: string

beforeEach(() => {
  channel = mkdtempSync(path.join(tmpdir(), 'decisions-3637-'))
})

afterEach(() => {
  rmSync(channel, { recursive: true, force: true })
})

function answeredWith(waitsOfCard: readonly string[], ...args: readonly string[]): { code: number, requests: Record<string, unknown>[], lines: string[] } {
  const requests: Record<string, unknown>[] = []
  const lines: string[] = []
  const code = runOwnerAnswer(args, {
    answers: {
      openWaitOf: () => null,
      openWaitsOfCard: () => waitsOfCard.map(id => ({ id, state: 'open', need: 'a word', card_id: CARD_ID, pr: null })),
    },
    toWindow: (_ts, _session, request) => requests.push(request),
    optionSaid: id => ({ line: `${id} 1`, record: OPTION_RECORD }),
  }, channel, NOW, line => lines.push(line))
  return { code, requests, lines }
}

function expectADropWithoutAReasonIsRefused(): void {
  expect(answeredWith([], CARD, 'drop')).toEqual({
    code: 2,
    requests: [],
    lines: [`${PREFIX}a drop needs its reason: ${ownerMoveAnswerLine('drop', CARD_ID)}; nothing written`],
  })
}

function expectALaunchWithoutACommentIsWrittenWithoutAReason(): void {
  expect(answeredWith([], CARD, 'launch')).toEqual({
    code: 0,
    requests: [{ kind: 'owner.launch', card: CARD_ID, from: ANSWER_SOURCE }],
    lines: [expect.stringContaining(`(owner.launch ${CARD}) written with the owner's word; bus:run queues the launch`)],
  })
}

function expectADropWithAReasonIsWrittenAndNamesIt(): void {
  expect(answeredWith([], CARD, 'drop', REASON)).toEqual({
    code: 0,
    requests: [{ kind: 'owner.drop', card: CARD_ID, reason: REASON, from: ANSWER_SOURCE }],
    lines: [expect.stringContaining(`(owner.drop ${CARD}) written with the owner's word and the reason "${REASON}"; bus:run drops the card`)],
  })
}

function expectAWordThatIsNoActionMovesNothing(): void {
  expect(answeredWith([], CARD, 'hello')).toEqual({
    code: 2,
    requests: [],
    lines: [expect.stringContaining('words move nothing; nothing written'), expect.stringContaining('a decision on the card is recorded with')],
  })
}

function expectAnOptionOnTheCardAnswersItsOnlyDowngradeWait(): void {
  expect(answeredWith([DOWNGRADE_WAIT], CARD, '1')).toEqual({
    code: 0,
    requests: [{ kind: 'owner.answer', id: DOWNGRADE_WAIT, answer: OPTION_RECORD, from: ANSWER_SOURCE }],
    lines: [expect.stringContaining(`(owner.answer ${DOWNGRADE_WAIT}) written with the owner's option`)],
  })
}

it('M0c507b30ccb98ebcfac85160ab1466e36d2650d3df413aa037b7e121a5bceb43', expectADropWithoutAReasonIsRefused)

it('M3a9154b4ddbb2bdf160b3442c1a86f2f86c2b696b132ccedde3d715b0777c4f9', expectADropWithoutAReasonIsRefused)

it('M819e3928a8da011381c190f0eea2f647a1541f2fb046615ddc58cb9a0bd53402', expectALaunchWithoutACommentIsWrittenWithoutAReason)

it('Md7193cafab3c550f17a4d4aa60bbdd8619320b47b498850e70ae650ffdcd26e6', expectALaunchWithoutACommentIsWrittenWithoutAReason)

it('Mf4753679f9f5d2808eddf5421f3bee6fb33b825a5c95fd5d90c9e420c9d4f13c', expectALaunchWithoutACommentIsWrittenWithoutAReason)

it('M1b252f4d4d52417b0334cee09d45be493a8f2bbbaf840daec5b1d5a893dd24c1', expectADropWithAReasonIsWrittenAndNamesIt)

it('Ma680766aa0f21200a22fb184a856fb787f86b22467473925973b5a090dc682f1', expectADropWithAReasonIsWrittenAndNamesIt)

it('Mb900a4b922b9894b853b59f8a3bd3a7af77995332c540421d6c101bdca683297', expectALaunchWithoutACommentIsWrittenWithoutAReason)

it('Mbaaf087d2aecefebf09b9b2653adea4f1e722e55d2a324589c47038936e1231f', expectADropWithAReasonIsWrittenAndNamesIt)

it('M74eb18a81a74490926a94ff130124912ad8a348bad92072426be640df3eaa36c', () => {
  expect(answeredWith([], 'nonsense', 'launch')).toEqual({ code: 2, requests: [], lines: [`${PREFIX}${USAGE}`] })
})

it('M2abbf513c5382e93ec8100c820a1c7cf1293fded89b690377a1e5d2952c37cd0', () => {
  expect(answeredWith([], 'Q7', '1')).toEqual({ code: 2, requests: [], lines: [`${PREFIX}Q7 is no open owner wait; nothing written`] })
})

it('Mfc0154b0af80643e58cd347702417489aed9516dc52200602f05896db99074e8', expectAWordThatIsNoActionMovesNothing)

it('M0af07c4ae10ecc2dca019c686805b4b230dfa83b7c6e84186423e64945eec733', expectAnOptionOnTheCardAnswersItsOnlyDowngradeWait)

it('M24656dcca82504148fd94b9b29e6072b6476539ba0b95ca5ac30a7c9b0cf487a', expectAWordThatIsNoActionMovesNothing)

it('M5b8a3b84502cdb09d3782ba7e565d9bdd66d02327585d59bf889fc62d25dbc0b', expectAnOptionOnTheCardAnswersItsOnlyDowngradeWait)
