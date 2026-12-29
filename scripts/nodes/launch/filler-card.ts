import type { CardEvent } from '../../../src/card/grammar.js'
import type { PackEdit } from '../../core/quality/pack-edits.js'
import type { LaunchRepository } from '../../core/repositories/launch-repository.js'
import { parkingFileText, parseParkingFile } from '../../../src/card/parking.js'
import { textSha } from '../../../src/card/text-sha.js'
import { MUTATIONS_DIR } from '../../../src/commands/mutate/record.js'
import { MUTATIONS_JOB } from '../../ci/mutants/survivors.js'
import { CLOSED_CARD, DROPPED_CARD, MERGED_CARD } from '../../core/card/card-automaton.js'
import { pnpmCommand } from '../../core/command-registry/owner-commands.js'
import { CARD_ADMITTED } from '../../core/events/events.js'
import { MODULE_FILES } from '../../core/layout/declarations.js'
import { editsFileOf, packEditsText, startsOf } from '../../core/quality/pack-edits.js'

export const FILLER_SOURCE = 'filler'
export const FILLER_ACTOR = `worker:intake:${FILLER_SOURCE}`
export const MUTATION_TITLE = 'M'
const NO_MODULE = 'no-module'
const FILLER_MILESTONE = 'construct'
const TESTS_OF_THE_PACKS = 'scripts/tests/mutations'
const LINES_FILE = `${MUTATIONS_DIR}/pack.md`
const LINE_BREAK = '\n'
const MUTATION_LINE = /^M([0-9a-f]{64}) \| /gm
const MODULE_IN_THE_TEXT = /^creates: scripts\/tests\/mutations\/([^,\n]+)-\d+\.test\.ts(?:,|$)/m
const CREATES_IN_THE_TEXT = /^creates: (.+)$/m

export interface PackedMutation {
  edit: PackEdit
  find: string
  replacement: string
}

export interface Pack {
  card: number
  event: number
  mutations: string[]
  testFile: string
  editsFile: string | null
}

export interface EarlierTest {
  id: string
  testFile: string
  editsFile: string | null
}

export type PackReads = Pick<LaunchRepository, 'archivedInState' | 'cards' | 'events' | 'mergedCards'>

function lineAt(text: string, at: number): number {
  return text.slice(0, at).split(LINE_BREAK).length
}

export function packedMutationOf(edit: PackEdit, line: number, text: string): PackedMutation | null {
  const { source, replacement } = edit
  const nearest = startsOf(text, source).sort((a, b) => Math.abs(lineAt(text, a) - line) - Math.abs(lineAt(text, b) - line))[0]
  if (nearest === undefined)
    return null
  let from = nearest
  let to = nearest + source.length
  while (startsOf(text, text.slice(from, to)).length > 1) {
    const lineEnd = text.indexOf(LINE_BREAK, to + 1)
    from = from === 0 ? 0 : text.lastIndexOf(LINE_BREAK, from - 2) + 1
    to = lineEnd === -1 ? text.length : lineEnd
  }
  return { edit, find: text.slice(from, to), replacement: text.slice(from, nearest) + replacement + text.slice(nearest + source.length, to) }
}

function testFileOf(module: string | null, card: number): string {
  return `${TESTS_OF_THE_PACKS}/${module ?? NO_MODULE}-${card}.test.ts`
}

function mutationLine({ edit: { id, file }, find, replacement }: PackedMutation, testFile: string): string {
  const title = `${MUTATION_TITLE}${id}`
  return `${title} | ${file} | find: ${JSON.stringify(find)} → ${JSON.stringify(replacement)} | red: ${testFile} › ${title}`
}

function earlierTestsText(earlier: readonly EarlierTest[]): string[] {
  if (earlier.length === 0)
    return []
  return [
    'An earlier pack killed some of these mutations, and they survived again since. One test per id stays, the one in the new file. Remove the old test of each id below, with the helpers no other test uses, and delete a file left with no test. Where an old edits file is named too, take the entry of the id out of it, and delete it together with its test file:',
    '',
    ...earlier.map(({ id, testFile, editsFile }) => `- ${MUTATION_TITLE}${id} in ${testFile}${editsFile === null ? '' : ` and ${editsFile}`}`),
    '',
  ]
}

export function fillerCardText(card: number, module: string | null, mutations: readonly PackedMutation[], earlier: readonly EarlierTest[] = []): string {
  const testFile = testFileOf(module, card)
  const editsFile = editsFileOf(testFile)
  const earlierFiles = [...new Set(earlier.flatMap(each => each.editsFile === null ? [each.testFile] : [each.testFile, each.editsFile]))]
  const name = `kill-mutations-${module ?? NO_MODULE}-${card}`
  const run = pnpmCommand('exec', 'vitest', 'run', testFile)
  const apply = pnpmCommand('mutate', 'apply')
  const witness = { id: 'W1', run, test: null, head: 'pass', base: 'fail', proves: `the surviving mutations of ${module ?? NO_MODULE} in this pack turn a test red` }
  return parkingFileText({
    card: `#${card} ${name} [implement/${FILLER_MILESTONE}/M/cheap/auto] · depends — · blocks —`,
    branch: `feat/${name}`,
    touches: [testFile, editsFile, ...earlierFiles, MODULE_FILES],
    creates: [testFile, editsFile],
    continue: 'auto',
    who: 'shift',
    priority: 'p2',
    body: [
      `A pack of ${mutations.length} surviving mutations of the module ${module ?? NO_MODULE}, admitted by the bus into a free slot under D-1199. Kill each one with a test in ${testFile}.`,
      '',
      `Only tests change: this card writes that one test file and its edits file ${editsFile}${earlierFiles.length === 0 ? '' : ' and takes the old tests named below out of theirs'}, and ${MODULE_FILES} is rebuilt with \`${pnpmCommand('declarations:update')}\`. A mutation that shows a defect of the code is reported in the pull request and not repaired here.`,
      '',
      `Each test stands at the top level of the file, and its title is the id of its mutation, such as ${MUTATION_TITLE}${mutations[0]?.edit.id ?? ''}. The mutations, one per line in the format of \`${apply}\`:`,
      '',
      ...mutations.map(mutation => mutationLine(mutation, testFile)),
      '',
      `The edits file ${editsFile} holds the same mutations as the bus records them. Write it with exactly this content, every character as it stands: CI hashes each entry, and an entry that does not give its id is not judged.`,
      '',
      '```json',
      packEditsText(mutations.map(({ edit }) => edit)).trimEnd(),
      '```',
      '',
      ...earlierTestsText(earlier),
      `CI judges the pack after the push: its job ${MUTATIONS_JOB} applies each mutation and runs this test file. A mutation is killed only when the test titled with its id fails, and not when another test or a hook does. Where the mutated line stands in several places of its file, that test must fail for each of them. The bus reads that verdict after the merge and closes the records of the killed ones and of those whose text left its file; one that is left open raises an alarm and enters no later pack by itself. Nothing is recorded by hand.`,
      '',
      `A mutation may be tried here, one at a time and never two at once: copy its line word for word into ${LINES_FILE}, run \`${apply} --from ${LINES_FILE} --id <id>\`, or make that one replacement by hand where the command refuses, and then \`${run}\`, which must be red in the test of that id. Put the file back at once with \`git restore -- <file>\`. End the session with \`git status --short\`: it names no file outside the touches, for a mutation left applied stops the card.`,
      '',
      `witnesses: ${JSON.stringify([witness])}`,
    ].join(LINE_BREAK),
  })
}

export function fillerAdmission(card: number, text: string, after: number | null, at: Date, bodySha: (text: string) => string): CardEvent {
  const parsed = parseParkingFile(`${card}.md`, text)
  if (parsed.kind === 'refused')
    throw new Error(`the filler card #${card} does not parse: ${parsed.reason}`)
  const { card: { line, depends, decision, contour } } = parsed.parked.task
  return {
    type: CARD_ADMITTED,
    cardId: card,
    ts: at.toISOString(),
    dedupeKey: `${CARD_ADMITTED}:${FILLER_SOURCE}:after-${after ?? 'none'}`,
    payload: { card: line, depends, decision, contour, confirmation: 'auto', corrections: [], bodySha: bodySha(text), text, textSha: textSha(text), source: FILLER_SOURCE },
  }
}

export function mutationsPackedIn(text: string): string[] {
  return [...text.matchAll(MUTATION_LINE)].map(([, id]) => id!)
}

export function modulePackedIn(text: string): string {
  return MODULE_IN_THE_TEXT.exec(text)?.[1] ?? NO_MODULE
}

interface Admission {
  card: number
  event: number
  text: string
}

function admissionsBy(launches: Pick<LaunchRepository, 'events'>, actor: string): Admission[] {
  return launches.events({ types: [CARD_ADMITTED], withCard: true })
    .filter(row => row.actor === actor && row.card_id !== null)
    .map(row => ({ card: row.card_id!, event: row.id, text: String(row.data?.text ?? '') }))
}

function editsFileNamedIn(text: string, testFile: string): string | null {
  const editsFile = editsFileOf(testFile)
  return CREATES_IN_THE_TEXT.exec(text)?.[1]?.split(', ').includes(editsFile) === true ? editsFile : null
}

function packAdmittedBy({ card, event, text }: Admission): Pack {
  const testFile = testFileOf(modulePackedIn(text), card)
  return { card, event, mutations: mutationsPackedIn(text), testFile, editsFile: editsFileNamedIn(text, testFile) }
}

export function packsIn(launches: Pick<LaunchRepository, 'events'>): Pack[] {
  return admissionsBy(launches, FILLER_ACTOR).map(packAdmittedBy)
}

export function mergedAmong(launches: Omit<PackReads, 'events'>, packs: readonly Pack[]): Pack[] {
  const states = launches.cards().cardsWithAState()
  const merged = new Set([...launches.mergedCards(), ...launches.archivedInState('merged')])
  return packs.filter(({ card }) => states.get(card) === MERGED_CARD || merged.has(card))
}

export function isMergedPack(launches: Omit<PackReads, 'events'>, card: number): boolean {
  return launches.cards().cardsWithAState().get(card) === MERGED_CARD || launches.mergedCards().includes(card) || launches.archivedInState('merged').includes(card)
}

export function isOpenPack(launches: Omit<PackReads, 'events'>, card: number): boolean {
  const state = launches.cards().cardsWithAState().get(card)
  return state !== CLOSED_CARD && state !== DROPPED_CARD && !isMergedPack(launches, card) && !launches.archivedInState().includes(card)
}

export function openCardAdmittedBy(launches: PackReads, actor: string): number | null {
  const last = admissionsBy(launches, actor).at(-1)
  return last !== undefined && isOpenPack(launches, last.card) ? last.card : null
}
