import type { QualityBus } from '../../ci/card-runs.js'
import type { ClientAdapter } from '../../ports/client/contract.js'
import type { PrOpenedBus, TreePrCliPorts } from './tree-pr-process.js'
import type { TreePrPorts } from './tree-pr.js'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { busCheckCatalog } from '../../ci/card-runs.js'
import { greenGateOfCard } from '../../ci/prepush.js'
import { defaultBusPath } from '../../core/bus-path.js'
import { pushPolicyOf } from '../../core/push-policy.js'
import { claudeAdapterWith } from '../../ports/client/claude/adapter.js'
import { execGh, stdoutOrThrow } from '../../ports/gh.js'
import { pnpmRerun, processGit } from '../../ports/git.js'
import { settingsFlag, shiftSettings } from '../../ports/shift-settings.js'
import { cardAllowances, LAUNCH_BUS } from '../../supervisor/composition.js'
import { collectReport } from './report-collect.js'
import { busAllowances, busAtContextLine, busCardReturned, busCardStopped, busCardText, busCardWaited, busClosedWaitTexts, busLastRefusal, busOwnerWait, busPrOpened, busScopeWidened, busTouchesFollowed, claudeResume, runTreePr } from './tree-pr-process.js'

const REAL_BUS: PrOpenedBus = { bus: LAUNCH_BUS, busPath: defaultBusPath(), pid: process.pid, now: () => new Date(), err: line => process.stderr.write(`${line}\n`) }

const QUALITY_BUS: QualityBus = { openReadOnly: LAUNCH_BUS.openReadOnly, open: LAUNCH_BUS.open, appendEvent: LAUNCH_BUS.appendEvent, events: LAUNCH_BUS.events }

const REAL_GIT: TreePrPorts['git'] = (cwd, args) => processGit.read(cwd, args)

function realPorts(client: ClientAdapter): TreePrCliPorts {
  return {
    git: REAL_GIT,
    rebuild: pnpmRerun,
    ownerWait: busOwnerWait(REAL_BUS, LAUNCH_BUS.ownerWait),
    allowances: busAllowances(LAUNCH_BUS, REAL_BUS.busPath, cardAllowances),
    closedWaitTexts: busClosedWaitTexts(LAUNCH_BUS, REAL_BUS.busPath),
    gh: stdoutOrThrow(execGh),
    pushPolicy: worktree => pushPolicyOf(REAL_GIT, worktree),
    card: busCardText(LAUNCH_BUS, REAL_BUS.busPath),
    opened: busPrOpened(REAL_BUS),
    followed: busTouchesFollowed(REAL_BUS),
    widened: busScopeWidened(REAL_BUS, LAUNCH_BUS),
    stopped: busCardStopped(REAL_BUS),
    waited: busCardWaited(REAL_BUS),
    lastRefusal: busLastRefusal(LAUNCH_BUS, REAL_BUS.busPath),
    returned: busCardReturned(REAL_BUS),
    resume: claudeResume(LAUNCH_BUS, client, REAL_BUS.busPath),
    collect: (worktree, saved) => collectReport(LAUNCH_BUS, worktree, saved),
    atContextLine: busAtContextLine(LAUNCH_BUS, REAL_BUS.busPath),
    greenGate: (cardId, worktree) => greenGateOfCard(worktree, cardId, QUALITY_BUS, REAL_BUS.busPath),
    catalog: () => busCheckCatalog(QUALITY_BUS, REAL_BUS.busPath),
  }
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = runTreePr(process.argv.slice(2), realPorts(claudeAdapterWith({ shiftSettings, settingsFlag })))
