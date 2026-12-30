/* eslint-disable test/prefer-lowercase-title -- card #3611 asks each title to be the id of its mutation */
import type { Question } from '../../core/ports/question.js'
import type { StandingFacts, StandingVerdict } from '../../policy/standing-answers.js'
import { expect, it, onTestFinished, vi } from 'vitest'
import { riskOf } from '../../../src/card/risk.js'
import { WEIGHTS_PATH } from '../../core/layout/factory-paths.js'
import { GENERATED_FILES } from '../../core/layout/generated-files.js'
import { factsAtHead, mergePolicy } from '../../policy/policy.js'
import { BUS_ADAPTER_SUITE, isLeftToTheOwner, STANDING_ANSWERS, standingAnswer, standingDecisionOn, suiteFactsAtHead, underItsStandingDecision } from '../../policy/standing-answers.js'
import { questionRecord } from '../nodes/question-report.js'

vi.mock('../../../src/card/risk.js', { spy: true })

const MODULE_FILES = GENERATED_FILES.moduleFiles.path
const PACK = 'scripts/tests/mutations/bus-9001.test.ts'
const EDITS = 'scripts/tests/mutations/bus-9001.json'
const NO_PACK = 'scripts/tests/bus/new.test.ts'
const BUS_FILE = 'scripts/core/archive.ts'
const OTHER_FILE = 'scripts/policy/policy.ts'
const D_1251 = { decisionId: 1251, text: 'words no check reads', cards: [] }
const EDITS_UNREAD = { kind: 'asked', why: `D-1251 does not answer it: the mutated files could not be read from ${EDITS}` }
const OWNER_MERGES = [
  '| kind | paths | merges under a shard |',
  '|---|---|---|',
  '| workflow | `.github/workflows/**` | no |',
].join('\n')

const TEXTS: Readonly<Record<string, string>> = {
  [MODULE_FILES]: JSON.stringify({ bus: [BUS_FILE] }),
  [PACK]: 'import { openBus } from \'../../core/db.js\'\n',
  [EDITS]: JSON.stringify([{ file: BUS_FILE }]),
}
const textOf = (file: string): string | null => TEXTS[file] ?? null
const STANDING: StandingFacts = { decisions: [D_1251], textOf }

function suitePatch(...added: string[]): { filename: string, patch: string } {
  return { filename: BUS_ADAPTER_SUITE, patch: ['@@ -1,2 +1,3 @@', ' [', ...added.map(test => `+  "${test}",`), '   "scripts/tests/bus/zz.test.ts"'].join('\n') }
}

function joiningTheSuite(...paths: string[]): Question {
  return questionRecord('may the pack join the suite?', { kind: 'owner-kept-decision', paths: [BUS_ADAPTER_SUITE, ...paths] })
}

function verdictOnEdits(edits: unknown[]): StandingVerdict {
  const editedText = (file: string): string | null => file === EDITS ? JSON.stringify(edits) : textOf(file)
  return standingAnswer({ kind: 'ratchet-growth', decisions: [D_1251], suite: { added: [PACK], textOf: editedText } })
}

it('Ma5b6178c0b18d2d99aaa4ad07f087ed774058d74599b9159a22a0deeff8258e4', () => {
  expect(factsAtHead([OTHER_FILE], [], textOf)).toStrictEqual({ weightsAtHead: null })
})

it('Me3cd23a3782e42d51ffaa9dd3550c1562de60f9ec08c656e4b0ae3d459dd19af', () => {
  const textAtHead = (file: string): string => `text of ${file}`
  expect(factsAtHead([WEIGHTS_PATH], [], textAtHead).weightsAtHead).toBe(`text of ${WEIGHTS_PATH}`)
  expect(factsAtHead([OTHER_FILE], [], textAtHead).weightsAtHead).toBeNull()
})

it('Mb73460c2e882b2d3b5e7b7636697a56772f4c6065850e094c876f3fe51330975', () => {
  const row = STANDING_ANSWERS['ratchet-growth']
  onTestFinished(() => void Object.assign(STANDING_ANSWERS, { 'ratchet-growth': row }))
  Object.assign(STANDING_ANSWERS, { 'ratchet-growth': null })
  const verdict = mergePolicy({
    cardId: 3611,
    description: '#3611 card [implement/construct/S/cheap/auto] · depends — · blocks —',
    headRef: 'feat/card',
    title: 'feat: card',
    files: [BUS_ADAPTER_SUITE],
    patched: [suitePatch(PACK)],
    ownerMergesText: OWNER_MERGES,
    shardActive: false,
    shardUnder: null,
    windowShard: null,
    decisions: [D_1251],
  })
  expect(verdict).toMatchObject({ kind: 'denied', rule: 'ratchet_grows', detail: expect.stringMatching(/only by the owner's decision$/) as unknown })
})

it('M8b6e0a355d979252e9341d7652b3378c3670a46e2d2724addef3261dd733cef9', () => {
  const parse = vi.spyOn(JSON, 'parse')
  onTestFinished(() => parse.mockRestore())
  const verdict = standingAnswer({ kind: 'ratchet-growth', decisions: [D_1251], suite: { added: [PACK], textOf: () => null } })
  expect(verdict).toEqual({ kind: 'asked', why: `D-1251 does not answer it: the files of the module bus could not be read from ${MODULE_FILES}` })
  expect(parse).not.toHaveBeenCalled()
  const allButThePack = (file: string): string | null => file === PACK ? null : textOf(file)
  const unreadPack = standingAnswer({ kind: 'ratchet-growth', decisions: [D_1251], suite: { added: [PACK], textOf: allButThePack } })
  expect(unreadPack).toEqual({ kind: 'asked', why: `D-1251 does not answer it: ${PACK} could not be read` })
})

it('M77f7bce6109643d43f7328343444ef59e3beeee71a2f60f2c8472a3e76823ced', () => {
  expect(verdictOnEdits([null])).toEqual(EDITS_UNREAD)
})

it('Maae453b3e247c1ac0717f4e068d74a61b8ec0845b5a55eda41e3e0c15eee349f', () => {
  expect(verdictOnEdits([{ file: BUS_FILE }])).toEqual({ kind: 'answered', decision: 'D-1251' })
  expect(verdictOnEdits([{ file: BUS_FILE }, { id: 'names no file' }])).toEqual(EDITS_UNREAD)
})

it('Mfec312cd7d5efb490347a409f8f2e644b5355c058e0a2f1e86860893fc1c4635', () => {
  expect(suiteFactsAtHead([{ filename: BUS_ADAPTER_SUITE }], textOf)).toBeUndefined()
})

it('M5422eb36131b83ec559aa550964ac8dd7308151232b98175a6ea26f5782acdf2', () => {
  expect(suiteFactsAtHead([suitePatch()], textOf)).toBeUndefined()
})

it('Ma700e5598990ef23f2b2159ba01d285b7caadafecfc11b94b6b7b4b0ced5c5df', () => {
  expect([...suiteFactsAtHead([suitePatch(PACK, NO_PACK)], textOf)!.keys()]).toEqual([MODULE_FILES, PACK, EDITS])
})

it('Mb5c06ac9e797d6a6b21fc09476fad9334792a9df55d69e3d4bb53885b4d3286a', () => {
  expect(standingDecisionOn(joiningTheSuite(PACK, EDITS), STANDING)).toBe('D-1251')
  expect(standingDecisionOn(joiningTheSuite(PACK, EDITS, OTHER_FILE), STANDING)).toBeNull()
})

it('Md445cf9f88ae73afdba1a50d618c53844647ebbd28703651168a4d117be4d878', () => {
  expect(isLeftToTheOwner(questionRecord('which name?', { kind: 'agent-question' }))).toBe(false)
})

it('M7075da44170511118d4b39d61e00ba4d6f8d41f35a9b20147b5301d6c652728d', () => {
  const question = joiningTheSuite(PACK, EDITS)
  expect(underItsStandingDecision(question, STANDING)).toEqual({ ...question, decision: 'D-1251' })
  vi.mocked(riskOf).mockImplementation(touch => ({ touch, level: touch === PACK ? 'R1' : 'R4', why: 'the level this test gives it' }))
  onTestFinished(() => void vi.mocked(riskOf).mockRestore())
  expect(standingDecisionOn(question, STANDING)).toBe('D-1251')
  expect(underItsStandingDecision(question, STANDING)).toBe(question)
})
