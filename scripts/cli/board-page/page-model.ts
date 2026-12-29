import type { BusFacts, BusService } from '../../../src/commands/board/bus.js'
import type { BoardReading } from '../../../src/commands/board/index.js'
import type { FactoryState, TranscriptReader } from '../../../src/commands/liveness.js'
import type { ModuleDeclaration } from '../../core/layout/declarations.js'
import type { RoundReads } from '../../core/repositories/round-repository.js'
import type { CardFields } from '../../intake/card-contract.js'
import type { WitnessTable } from '../../intake/witness-fields-backfill.js'
import type { RoundKind, RoundSample } from '../../supervisor/expected-time.js'
import type { BoardWarning } from '../board-warnings.js'
import type { CardChain } from '../card-chain.js'
import type { BoardSnapshot, Handoff } from './bus-panel.js'
import type { busChoiceOf } from './bus-picker.js'
import type { BoardDecisions, BoardMutations, BoardPageRepository } from './bus-port.js'
import type { ConfigReading } from './config-tree.js'
import type { RunsReading } from './runs-html.js'
import type { EddiesLimits, EventSlices, Gauges, SessionView } from './session-card.js'
import { readFileSync } from 'node:fs'
import os from 'node:os'
import { clientTranscriptReader, readTranscript } from '../../../src/commands/liveness.js'
import { checkCatalogOf } from '../../ci/card-runs.js'
import { CARD_STOPPED, TASK_LEASED } from '../../core/events/events.js'
import { readLayerMap } from '../../core/quality/layer-map.js'
import { cardContract } from '../../intake/card-contract.js'
import { recordedWitnessFieldsBackfill, witnessTableOf } from '../../intake/witness-fields-backfill.js'
import { cardSessionOf, expectedMinutes, roundSamples, shapeOf } from '../../supervisor/expected-time.js'
import { outsideTouchesStopsReadBy } from '../board-warnings.js'
import { cardChain } from '../card-chain.js'
import { PACKAGE_FILE, SETTLED_STAGES } from './constants.js'
import { runsReadingOf, writtenEntries } from './runs-html.js'
import { CARD_TASK, MINUTE_MS, nodeViewOf, SESSIONLESS_ROLES, STEPPED_ROLE, stepsAfter, terminalOf } from './session-card.js'

export interface CardDetail {
  contract: CardFields | null
  chain: CardChain | null
  pr: number | null
  witnessTable: WitnessTable | null
  runs: RunsReading | null
}

export interface MachineLoad {
  load: number
  cores: number
}

export function machineLoad(): MachineLoad {
  return { load: os.loadavg()[0]!, cores: os.availableParallelism() }
}

export interface BoardPage {
  version: string
  machine: MachineLoad
  liveness: FactoryState
  modelVersion: number | null
  facts: BusFacts
  windowGauges: Gauges | null
  limits: EddiesLimits
  details: Map<number, CardDetail>
  modules?: readonly ModuleDeclaration[]
  decisions: BoardDecisions
  handoff: Handoff
  repository: string | null
  tickMs: number | null
  warnings: BoardWarning[]
  sessions?: ReadonlyMap<string, SessionView>
  snapshot?: BoardSnapshot | null
  held?: ReadonlyMap<number, string>
  config?: ConfigReading
  mutations?: BoardMutations
  mutationsRun?: BoardReading['mutations']
  buses?: ReturnType<typeof busChoiceOf>
  busVersion?: number
}

const ROUND_QUEUES: Readonly<Partial<Record<string, RoundKind>>> = { answer: 'answer', review: 'review', launch: 'launch' }

export function readRepositoryUrl(file: string = PACKAGE_FILE): string | null {
  try {
    const url = (JSON.parse(readFileSync(file, 'utf8')) as { repository?: { url?: unknown } } | null)?.repository?.url
    return typeof url === 'string' ? url.replace(/^git\+/, '').replace(/\.git$/, '') : null
  }
  catch {
    return null
  }
}

export function cardDetails(board: BoardPageRepository, facts: BusFacts, kept: (card: number) => CardDetail | undefined): Map<number, CardDetail> {
  const cards = board.cards()
  const prs = cards.linkedPrs()
  const bodies = board.bodies()
  const witnesses = board.witnesses()
  const backfill = recordedWitnessFieldsBackfill(witnesses)
  const catalog = checkCatalogOf(board.catalog())
  const map = readLayerMap()
  const chainReads = board.chains()
  return new Map(facts.cards.map((card): [number, CardDetail] => {
    const reused = kept(card.id)
    if (reused !== undefined)
      return [card.id, reused]
    const contract = cardContract(bodies, cards, card.id)
    const pr = prs.get(card.id) ?? null
    const witnessTable = witnessTableOf(witnesses, contract, pr, board.headOf, backfill)
    const named = witnessTable?.runs ?? contract?.runs ?? []
    const runs = contract === null
      ? null
      : SETTLED_STAGES.includes(card.stage)
        ? { full: null, groups: [], paths: writtenEntries(named, contract.masks) }
        : runsReadingOf(contract.touches, named, contract.masks, catalog, map)
    return [card.id, { contract, chain: cardChain(chainReads, card.id, board.pullRequestsOfCard(card.id)), pr, witnessTable, runs }]
  }))
}

function sessionViewOf(board: BoardPageRepository, rounds: Pick<RoundReads, 'sessionOfCard'>, service: BusService, cardLine: string | null, samples: () => readonly RoundSample[], transcripts: TranscriptReader): SessionView {
  const card = Number(CARD_TASK.exec(service.task)?.[1])
  const slices: EventSlices = (type, fields, from, last) => board.slices({ card, from }, type, fields, last ? 'last' : 'all')
  if (SESSIONLESS_ROLES.has(service.role))
    return nodeViewOf(slices, service.role)
  const session = cardSessionOf(rounds, card)
  const lease = board.slices({ card }, TASK_LEASED, ['queue'], 'last')[0]
  const kind = ROUND_QUEUES[service.role]
  const expected = kind === undefined ? null : expectedMinutes(samples(), kind, shapeOf(cardLine))
  const sessionId = service.session ?? session?.session ?? null
  const text = session?.worktree == null || sessionId === null ? null : transcripts(session.worktree, sessionId)
  const steps = lease === undefined || service.role !== STEPPED_ROLE ? [] : stepsAfter(slices, lease.id)
  return { startedAt: lease?.ts ?? session?.startedAt ?? null, expectedMs: expected === null ? null : expected * MINUTE_MS, steps, terminal: terminalOf(text, transcript => readTranscript(transcript).actions) }
}

export function sessionViewsOf(board: BoardPageRepository, facts: Pick<BusFacts, 'services' | 'cards'>, transcripts: TranscriptReader = clientTranscriptReader): Map<string, SessionView> {
  const rounds = board.rounds()
  let samples: readonly RoundSample[] | null = null
  const measured = (): readonly RoundSample[] => samples ??= roundSamples(rounds)
  const lineOf = (task: string): string | null => facts.cards.find(card => `#${card.id}` === task)?.line ?? null
  return new Map(facts.services.filter(service => CARD_TASK.test(service.task)).map(service => [`${service.role} ${service.task}`, sessionViewOf(board, rounds, service, lineOf(service.task), measured, transcripts)]))
}

export function ownerHoldsOf(board: BoardPageRepository): Map<number, string> {
  return board.ownerHolds(outsideTouchesStopsReadBy(board.holds(), board.slices({}, CARD_STOPPED, ['code', 'paths'], 'all')))
}
