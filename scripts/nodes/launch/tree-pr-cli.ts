import type { PrOpenedBus, TreePrCliPorts } from './tree-pr-process.js'
import type { TreePrPorts } from './tree-pr.js'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { busCheckCatalog } from '../../ci/card-runs.js'
import { greenGateOfCard } from '../../ci/prepush.js'
import { defaultBusPath } from '../../core/layout/bus-path.js'
import { checkCatalogsOf } from '../../core/repositories/check-catalog-repository.js'
import { treePullRequestsOf } from '../../core/repositories/tree-pull-request-repository.js'
import { pushPolicyOf } from '../../core/rules/push-policy.js'
import { CLIENT_REFUSED } from '../../ports/client/index.js'
import { execGh, stdoutOrThrow } from '../../ports/gh.js'
import { pnpmRerun, processGit } from '../../ports/git.js'
import { cardAllowances, clientAdapterOfTheBus, LAUNCH_BUS, PROCESS_ENVIRONMENT } from '../../supervisor/composition.js'
import { collectReport } from './report-collect.js'
import { busAllowances, busAtContextLine, busCardReturned, busCardStopped, busCardText, busCardWaited, busClosedWaitTexts, busLastRefusal, busOwnerWait, busPrOpened, busScopeWidened, busTouchesFollowed, claudeResume, PREFIX, runTreePr, waitOfTheReturned } from './tree-pr-process.js'

const TREES = treePullRequestsOf({ ...LAUNCH_BUS, allowancesOf: cardAllowances })

const REAL_BUS: PrOpenedBus = { bus: TREES, busPath: defaultBusPath(), pid: process.pid, now: () => new Date(), err: line => process.stderr.write(`${line}\n`) }

const CATALOGS = checkCatalogsOf(LAUNCH_BUS)

const REAL_GIT: TreePrPorts['git'] = (cwd, args) => processGit.read(cwd, args)

export const resumeOnTheRecordedClient: TreePrCliPorts['resume'] = (cardId, worktree, prompt) => {
  const client = clientAdapterOfTheBus('launch')
  if ('kind' in client) {
    REAL_BUS.err(`${PREFIX}card #${cardId} is not returned to its session, ${CLIENT_REFUSED}: ${client.reason}`)
    return false
  }
  return claudeResume(TREES, client, REAL_BUS.busPath, PROCESS_ENVIRONMENT)(cardId, worktree, prompt)
}

const waitOnTheRecordedClient: NonNullable<TreePrCliPorts['waitOfTheReturned']> = (cardId, worktree) => {
  const client = clientAdapterOfTheBus('launch')
  return 'kind' in client ? null : waitOfTheReturned(TREES, client, REAL_BUS.busPath, PROCESS_ENVIRONMENT)(cardId, worktree)
}

function realPorts(): TreePrCliPorts {
  return {
    git: REAL_GIT,
    rebuild: pnpmRerun,
    ownerWait: busOwnerWait(REAL_BUS),
    allowances: busAllowances(TREES, REAL_BUS.busPath),
    closedWaitTexts: busClosedWaitTexts(TREES, REAL_BUS.busPath),
    gh: stdoutOrThrow(execGh),
    pushPolicy: worktree => pushPolicyOf(REAL_GIT, worktree),
    card: busCardText(TREES, REAL_BUS.busPath),
    opened: busPrOpened(REAL_BUS),
    followed: busTouchesFollowed(REAL_BUS),
    widened: busScopeWidened(REAL_BUS),
    stopped: busCardStopped(REAL_BUS),
    waited: busCardWaited(REAL_BUS),
    lastRefusal: busLastRefusal(TREES, REAL_BUS.busPath),
    returned: busCardReturned(REAL_BUS),
    resume: resumeOnTheRecordedClient,
    waitOfTheReturned: waitOnTheRecordedClient,
    collect: (worktree, saved) => collectReport(LAUNCH_BUS, worktree, saved),
    atContextLine: busAtContextLine(TREES, REAL_BUS.busPath),
    greenGate: (cardId, worktree) => greenGateOfCard(worktree, cardId, CATALOGS, REAL_BUS.busPath),
    catalog: () => busCheckCatalog(CATALOGS, REAL_BUS.busPath),
  }
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = runTreePr(process.argv.slice(2), realPorts())
