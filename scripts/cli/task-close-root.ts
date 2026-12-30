import type { CostBus } from '../../src/commands/cost/bus.js'
import type { TaskCloseDeps } from '../nodes/close/task-close.js'
import type { AbsorbedDenial, WitnessDenial } from '../policy/witness-denial.js'
import type { ClientAdapter } from '../ports/client/contract.js'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { readOnlyBus } from '../../src/commands/cost/bus.js'
import { cheapForecastOf, claudeProjectsDir, defaultShiftRoot } from '../../src/commands/cost/cheap.js'
import { terminalStyle } from '../../src/ui/signal.js'
import { CLOSE_BUS } from '../core/bus-adapter.js'
import { busCardReads } from '../core/bus-readings.js'
import { cardReadsOf } from '../core/card/card-reads.js'
import { defaultBusPath } from '../core/db.js'
import { headOf } from '../core/pr/pr-readings.js'
import { closeBusFileOf } from '../core/repositories/close-repository.js'
import { witnessRecordRulesOf } from '../core/repositories/rule-repository.js'
import { ghInRepositoryOf } from '../core/session/places.js'
import { openIssueOf, prBodyOf, prCardOf, realpathOrSelf, runTaskClose } from '../nodes/close/task-close.js'
import { defaultDecisionsFile } from '../policy/decisions/read.js'
import { absorbedWitnessDenial, closeWitnessDenial } from '../policy/witness-denial.js'
import { execGh } from '../ports/gh.js'
import { defaultClient } from './default-client.js'

const CLOSE_COST_BUS: CostBus = {
  readOnly: readOnlyBus,
  busReads: busCardReads,
  cardReads: db => cardReadsOf(db, busCardReads(db)),
}

function realDeps(client: Pick<ClientAdapter, 'ownSession'>): TaskCloseDeps {
  const gh = ghInRepositoryOf(process.cwd(), execGh)
  const busPath = defaultBusPath()
  const bus = closeBusFileOf(CLOSE_BUS, busPath)
  return {
    bus,
    witnessDenial: (cardId, pr) => CLOSE_BUS.readOnlyPortAt(busPath)<WitnessDenial | null>(null, db => closeWitnessDenial(witnessRecordRulesOf(db, CLOSE_BUS), cardId, pr, headOf(db, pr))),
    absorbedDenial: (cardId, pr) => CLOSE_BUS.readOnlyPortAt(busPath)<AbsorbedDenial | null>(null, db => absorbedWitnessDenial(witnessRecordRulesOf(db, CLOSE_BUS), cardId, pr, headOf(db, pr))),
    cwd: process.cwd(),
    read: file => existsSync(file) ? readFileSync(file, 'utf8') : null,
    now: () => new Date(),
    constructDir: path.join(os.homedir(), '.construct'),
    realpath: realpathOrSelf,
    busPath,
    prCard: pr => prCardOf(bus, pr),
    exists: existsSync,
    session: client.ownSession(process.env) ?? undefined,
    projectsDir: claudeProjectsDir(),
    forecast: taskClass => cheapForecastOf(defaultShiftRoot(), taskClass, claudeProjectsDir(), busPath, CLOSE_COST_BUS),
    style: terminalStyle(process.stdout.isTTY, process.env.NO_COLOR),
    prBody: prBodyOf(gh),
    decisionsFile: defaultDecisionsFile(),
    openIssue: openIssueOf(gh),
    closeIssue: (issue, comment) => gh(['issue', 'close', String(issue), '--comment', comment]),
  }
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === import.meta.filename) {
  const result = runTaskClose(process.argv.slice(2), realDeps(await defaultClient()))
  for (const line of result.stdout)
    console.log(line)
  for (const line of result.stderr)
    console.error(line)
  process.exitCode = result.exitCode
}
