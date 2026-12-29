import type { QueueSource } from '../core/queue.js'
import type { LaunchBinding, LaunchPort } from '../core/repositories/launch-repository.js'
import type { FillerParts, MainOfTheRepository, SlotFiller } from '../nodes/launch/filler.js'
import type { RoleStamp } from '../ports/client/contract.js'
import type { GitHub } from '../ports/github.js'
import process from 'node:process'
import { bodySha } from '../../src/commands/intake/confirm.js'
import { nextCardNumbers } from '../../src/commands/intake/numbers.js'
import { fromArchivedCardRows } from '../core/archive.js'
import { LAUNCH_BUS_PARTS } from '../core/bus-adapter.js'
import { appendEvent } from '../core/db.js'
import { events } from '../core/events-query.js'
import { MODULE_FILES } from '../core/layout/declarations.js'
import { orderDeclarationsAt } from '../core/order/overlap.js'
import { mutationRowsOf } from '../core/quality/mutation-rows.js'
import { decisionReadsOf } from '../core/repositories/decision-repository.js'
import { LaunchMemory, launchRepositoryOf } from '../core/repositories/launch-repository.js'
import { mutationRepositoryOf } from '../core/repositories/mutation-repository.js'
import { busHeldCards } from '../intake/bus-intake.js'
import { INTAKE_BUS } from '../intake/intake-ports.js'
import { intakeRepositoryOf } from '../intake/intake-repository.js'
import { FILLER_ACTOR, fillerAdmission, packsIn } from '../nodes/launch/filler-card.js'
import { MutationFiller } from '../nodes/launch/filler.js'
import { launchSource } from '../nodes/launch/launch-candidates.js'
import { packIsJudged, PackVerdicts } from '../nodes/merge/pack-verdicts.js'
import { latestGitHubNumber } from '../nodes/review/pr-close.js'
import { inForceDecisions } from '../policy/decisions/index.js'
import { processGit } from '../ports/git.js'
import { FETCH_MAIN_OVER_HTTPS, gitIn } from '../ports/worktree.js'
import { heartbeatEnv } from './heartbeat.js'

const LAUNCH_PORT: LaunchPort = { ...LAUNCH_BUS_PARTS, inForceDecisions: db => inForceDecisions(decisionReadsOf(db)), decisionRecordedAfter: (db, decisionId, eventId) => decisionReadsOf(db).recordedAfter(decisionId, eventId), memory: new LaunchMemory(() => orderDeclarationsAt(process.cwd())) }
const launches: LaunchBinding['launches'] = db => launchRepositoryOf(db, LAUNCH_PORT)
const MAIN = 'origin/main'
const FILE_BUFFER = 1 << 26

type BusConnection = Parameters<typeof launches>[0]

export const LAUNCH_BUS = { ...LAUNCH_BUS_PARTS, launches } as const

export function launchSessionEnv(cardId: number, stamp?: RoleStamp): Record<string, string> {
  return heartbeatEnv({ cardId, pr: null, head: null, queue: 'launch' }, stamp)
}

export function launchQueueRow(): QueueSource {
  return launchSource(LAUNCH_BUS.launches, () => Date.now())
}

function mainAt(root: string): MainOfTheRepository {
  const holds = (commit: string, file: string): boolean => gitIn(root, ['ls-tree', '--full-tree', '--name-only', commit, '--', file]) !== ''
  const textAt = (commit: string, file: string): string | null => holds(commit, file) ? processGit.read(root, ['show', `${commit}:${file}`], { maxBuffer: FILE_BUFFER }) : null
  return {
    modules: head => JSON.parse(textAt(head, MODULE_FILES) ?? '{}') as ReturnType<MainOfTheRepository['modules']>,
    head: () => {
      gitIn(root, FETCH_MAIN_OVER_HTTPS)
      return gitIn(root, ['rev-parse', MAIN])
    },
    textAt,
  }
}

function admitsAPack(db: BusConnection, gitHub: GitHub, clock: () => Date): FillerParts['admit'] {
  const intake = intakeRepositoryOf(db, INTAKE_BUS)
  return (textOf, after) => {
    const onGitHub = latestGitHubNumber(gitHub)
    return intake.inTransaction(() => {
      const [card] = nextCardNumbers(busHeldCards(intake), [intake.latestPr(), onGitHub], 1)
      if (!intake.appendCard(FILLER_ACTOR, fillerAdmission(card!, textOf(card!), after, clock(), bodySha)))
        throw new Error(`the card.admitted of filler card #${card} was not appended`)
      return card!
    })
  }
}

export function packVerdicts(db: BusConnection): PackVerdicts {
  const bus = launches(db)
  return new PackVerdicts({
    packs: () => packsIn(bus),
    reads: bus,
    append: event => bus.append(event),
    mutations: mutationRepositoryOf(db, { appendEvent, rows: mutationRowsOf }),
    together: work => bus.inTransaction(work),
    clock: () => new Date(),
  })
}

export function mutationFiller(gitHub: GitHub, root: string): (db: BusConnection) => SlotFiller {
  const clock = (): Date => new Date()
  return db => new MutationFiller({
    launches: launches(db),
    isJudged: card => packIsJudged(launches(db), card),
    mutations: mutationRepositoryOf(db, { appendEvent, rows: mutationRowsOf }),
    archivedPacks: () => fromArchivedCardRows(db, archive => packsIn({ events: query => events(archive, query) }), []),
    main: mainAt(root),
    admit: admitsAPack(db, gitHub, clock),
    clock,
  })
}
