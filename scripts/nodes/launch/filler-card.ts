import type { CardEvent } from '../../../src/card/grammar.js'
import type { MutationRecord } from '../../core/quality/mutation-record.js'
import type { LaunchRepository } from '../../core/repositories/launch-repository.js'
import { parkingFileText, parseParkingFile } from '../../../src/card/parking.js'
import { textSha } from '../../../src/card/text-sha.js'
import { MUTATIONS_DIR } from '../../../src/commands/mutate/record.js'
import { CLOSED_CARD, DROPPED_CARD, MERGED_CARD } from '../../core/card/card-automaton.js'
import { pnpmCommand } from '../../core/command-registry/owner-commands.js'
import { CARD_ADMITTED } from '../../core/events/events.js'
import { MODULE_FILES } from '../../core/layout/declarations.js'

export const FILLER_SOURCE = 'filler'
export const FILLER_ACTOR = `worker:intake:${FILLER_SOURCE}`
export const MUTATION_TITLE = 'M'
const NO_MODULE = 'no-module'
const FILLER_MILESTONE = 'construct'
const TESTS_OF_THE_PACKS = 'scripts/tests/mutations'
const LINES_FILE = `${MUTATIONS_DIR}/pack.md`
const REPORT_FILE = `${MUTATIONS_DIR}/report.json`
const LINE_BREAK = '\n'
const MUTATION_LINE = /^M([0-9a-f]{64}) \| /gm
const MODULE_IN_THE_TEXT = /^creates: scripts\/tests\/mutations\/(.+)-\d+\.test\.ts$/m

export interface PackedMutation {
  id: string
  file: string
  find: string
  replacement: string
}

export interface Pack {
  card: number
  event: number
  mutations: string[]
}

export type PackReads = Pick<LaunchRepository, 'archivedInState' | 'cards' | 'events' | 'mergedCards'>

function startsOf(text: string, wanted: string): number[] {
  const starts: number[] = []
  for (let at = text.indexOf(wanted); at !== -1; at = text.indexOf(wanted, at + 1))
    starts.push(at)
  return starts
}

function lineAt(text: string, at: number): number {
  return text.slice(0, at).split(LINE_BREAK).length
}

export function packedMutationOf(id: string, { file, line, source, replacement }: Pick<MutationRecord, 'file' | 'line' | 'source' | 'replacement'>, text: string): PackedMutation | null {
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
  return { id, file, find: text.slice(from, to), replacement: text.slice(from, nearest) + replacement + text.slice(nearest + source.length, to) }
}

function testFileOf(module: string | null, card: number): string {
  return `${TESTS_OF_THE_PACKS}/${module ?? NO_MODULE}-${card}.test.ts`
}

function mutationLine({ id, file, find, replacement }: PackedMutation, testFile: string): string {
  const title = `${MUTATION_TITLE}${id}`
  return `${title} | ${file} | find: ${JSON.stringify(find)} → ${JSON.stringify(replacement)} | red: ${testFile} › ${title}`
}

export function fillerCardText(card: number, module: string | null, mutations: readonly PackedMutation[]): string {
  const testFile = testFileOf(module, card)
  const name = `kill-mutations-${module ?? NO_MODULE}-${card}`
  const run = pnpmCommand('exec', 'vitest', 'run', testFile)
  const reported = `${run} --reporter=json --outputFile=${REPORT_FILE}`
  const apply = pnpmCommand('mutate', 'apply')
  const judge = pnpmCommand('mutate', 'judge')
  const witness = { id: 'W1', run, test: null, head: 'pass', base: 'fail', proves: `the surviving mutations of ${module ?? NO_MODULE} in this pack turn a test red` }
  return parkingFileText({
    card: `#${card} ${name} [implement/${FILLER_MILESTONE}/M/cheap/auto] · depends — · blocks —`,
    branch: `feat/${name}`,
    touches: [testFile, MODULE_FILES],
    creates: [testFile],
    continue: 'auto',
    who: 'shift',
    priority: 'p2',
    body: [
      `A pack of ${mutations.length} surviving mutations of the module ${module ?? NO_MODULE}, admitted by the bus into a free slot under D-1199. Kill each one with a test in ${testFile}.`,
      '',
      `Only tests change: this card writes that one test file, and ${MODULE_FILES} is rebuilt with \`${pnpmCommand('declarations:update')}\`. A mutation that shows a defect of the code is reported in the pull request and not repaired here.`,
      '',
      `Each test stands at the top level of the file, and its title is the id of its mutation, such as ${MUTATION_TITLE}${mutations[0]?.id ?? ''}. The mutations, one per line in the format of \`${apply}\`:`,
      '',
      ...mutations.map(mutation => mutationLine(mutation, testFile)),
      '',
      `Copy these lines word for word into ${LINES_FILE}. With every test green, record the baseline once: \`${reported}\`, then \`${judge} --baseline --report ${REPORT_FILE}\`. Then, for each line, in this order:`,
      '',
      `1. \`${apply} --from ${LINES_FILE} --id <id>\``,
      `2. \`${reported}\`, which must be red in the test of that id`,
      `3. \`${judge} --id <id> --report ${REPORT_FILE} --card ${card}\`, which restores the file and records the verdict`,
      '',
      'The pull request carries a table with one row per mutation: id, source text, replacement, test, the red line. A mutation with no row is not closed: its record stays open and comes back in a later pack.',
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

export function packsIn(launches: Pick<LaunchRepository, 'events'>): Pack[] {
  return admissionsBy(launches, FILLER_ACTOR).map(({ card, event, text }) => ({ card, event, mutations: mutationsPackedIn(text) }))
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
