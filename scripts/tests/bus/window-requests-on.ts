import type { DatabaseSync } from 'node:sqlite'
import type { DecisionPort, DecisionProjections } from '../../core/repositories/decision-repository.js'
import type { RequestToolsPort } from '../../core/repositories/window-request-repository.js'
import type { WindowRequestBus, WindowRequestRepository } from '../../window/requests/context.js'
import type { RequestInvocation, RequestTools } from '../../window/window-requests.js'
import { decisionRepositoryOf } from '../../core/repositories/decision-repository.js'
import { requestToolRecordsOf } from '../../core/repositories/window-request-repository.js'
import { realProcesses } from '../../nodes/restart/chain-process.js'
import { decisionWritesOfBus } from '../../policy/decisions/projection.js'
import { decisionsDisk } from '../../ports/decisions-disk.js'
import { OsProcessTable } from '../../ports/process-table.js'
import { RequestContext as ContextOverARepository } from '../../window/requests/context.js'
import { realRequestTools as realToolsOver } from '../../window/window-request-tools.js'
import * as requests from '../../window/window-requests.js'

export * from '../../window/window-requests.js'

type RestOf<Arguments extends unknown[], Taken extends unknown[]> = Arguments extends [...Taken, ...infer Rest] ? Rest : never
type AfterTheTools = RestOf<ConstructorParameters<typeof requests.WindowRequestRunner>, [WindowRequestRepository, () => Date, RequestTools]>
type ContextParts = ConstructorParameters<typeof ContextOverARepository>

export function requestRepositoryOn(db: DatabaseSync, bus: WindowRequestBus): WindowRequestRepository {
  return requests.requestRepositoryOver(bus)(db)
}

export class WindowRequests extends requests.WindowRequestRunner {
  constructor(db: DatabaseSync, clock: () => Date, tools: RequestTools, bus: WindowRequestBus, ...rest: AfterTheTools) {
    super(requestRepositoryOn(db, bus), clock, tools, ...rest)
  }
}

export class RequestContext extends ContextOverARepository {
  constructor(db: DatabaseSync, clock: ContextParts[1], tools: RequestTools, ownerChannel: string, releaseVersion: ContextParts[4], repository: string, gitHub: ContextParts[6], bus: WindowRequestBus | null) {
    super(bus === null ? null : requestRepositoryOn(db, bus), clock, tools, ownerChannel, releaseVersion, repository, gitHub)
  }
}

export function pendingRequests(bus: WindowRequestBus, db: DatabaseSync): ReturnType<typeof requests.pendingRequests> {
  return requests.pendingRequests(requestRepositoryOn(db, bus))
}

export function requestFromWindow(bus: WindowRequestBus, db: DatabaseSync, ts: string, session: string, request: Record<string, unknown>): number {
  return requests.requestFromWindow(requestRepositoryOn(db, bus), ts, session, request)
}

export function openWindowQuestion(bus: WindowRequestBus, db: DatabaseSync, ts: string, session: string, question: string): string {
  return requests.openWindowQuestion(requestRepositoryOn(db, bus), ts, session, question)
}

export function runRequest(bus: WindowRequestBus, argv: readonly string[], db: DatabaseSync, now: Date, session: string, out: (line: string) => void, invocation: RequestInvocation | null = null): number {
  return requests.runRequest(requestRepositoryOn(db, bus), argv, now, session, out, invocation)
}

export function realRequestTools(bus: RequestToolsPort, db: DatabaseSync, busPath: string, repo: string, env: NodeJS.ProcessEnv, projections: DecisionProjections, decisionReads: DecisionPort, programs?: Parameters<typeof realToolsOver>[7]): RequestTools {
  return realToolsOver(requestToolRecordsOf(db, bus), decisionWritesOfBus(decisionRepositoryOf(db, decisionReads), decisionsDisk, busPath, () => new Date(), projections), busPath, repo, env, () => new Date(), realProcesses(new OsProcessTable()), programs)
}
