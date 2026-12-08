import type { ExpectLore } from './expect-lore.js'
import { constructCommand, pnpmCommand } from '../../scripts/core/owner-commands.js'
import { EXPECT_LORE } from './expect-lore.js'

const BLOCK_REPLACED_WHOLE = 'block-replaced-whole-discovery-bodies-carried-over'

export interface ConfigTreeWords {
  title: string
  noFile: string
  changes: (count: number) => string
  edit: string
  keys: { sessions: string, workers: string, loadPerCore: string, reviewModel: string }
  live: (count: number) => string
  busy: (count: number) => string
  loadNow: (load: string, cores: number) => string
  fromCores: (cores: number, perSession: number) => string
  fromConstant: (name: string) => string
  noCap: string
  clientModel: string
  envOverride: (variable: string) => string
  change: (who: string, at: string) => string
  shift: (key: string, was: string | null, became: string) => string
}

const CONFIG_TREE_WORDS: ConfigTreeWords = {
  title: 'CONFIG',
  noFile: 'NO limit.json · DEFAULTS',
  changes: count => `CHANGES · ${count}`,
  edit: 'edit › terminal',
  keys: { sessions: 'sessions', workers: 'workers', loadPerCore: 'load / core', reviewModel: 'review model' },
  live: count => `${count} live now`,
  busy: count => `${count} busy now`,
  loadNow: (load, cores) => `load ${load} on ${cores} cores now`,
  fromCores: (cores, perSession) => `default · ${cores} cores / ${perSession}`,
  fromConstant: name => `default · ${name}`,
  noCap: 'default · no cap',
  clientModel: 'default · the client picks',
  envOverride: variable => `${variable} overrides limit.json`,
  change: (who, at) => `${who} · ${at}`,
  shift: (key, was, became) => `${key} ${was ?? 'default'} → ${became}`,
}

export const BANNER = String.raw`
  ███╗   ███╗██╗██╗  ██╗ ██████╗ ███████╗██╗  ██╗██╗
  ████╗ ████║██║██║ ██╔╝██╔═══██╗██╔════╝██║  ██║██║
  ██╔████╔██║██║█████╔╝ ██║   ██║███████╗███████║██║
  ██║╚██╔╝██║██║██╔═██╗ ██║   ██║╚════██║██╔══██║██║
  ██║ ╚═╝ ██║██║██║  ██╗╚██████╔╝███████║██║  ██║██║
  ╚═╝     ╚═╝╚═╝╚═╝  ╚═╝ ╚═════╝ ╚══════╝╚═╝  ╚═╝╚═╝`

export interface Notice {
  what: string
  why: string
  next: string
}

export interface Lore extends Omit<ExpectLore, 'expectRoleForecast'> {
  expectNoneRaisedBy: (short: number, label: string) => string
  expectRoleForecast: (role: string, tokens: string, minutes: string, band: string, n: number) => string
  expectRoleMinutes: (minutes: string) => string
  expectRoleMinutesNotRecorded: (undated: number, runs: number, source: string) => string
  subtitle: (version: string) => string
  johnnyWakeUp: string
  soulkiller: string
  soulkillerDetail: string
  phaseScan: string
  phaseConfigure: string
  phaseMaterialize: string
  phaseOnline: string
  materializeAi: string
  materializeContracts: string
  materializePolicies: string
  askPreset: string
  askAi: string
  askName: string
  askReview: string
  askLanes: string
  presetUnavailable: string
  nameInvalid: string
  lanesInvalid: string
  cancelled: string
  needsTerminal: string
  unknownFlag: (flags: string[]) => string
  sayNeedsWords: string
  ownerSaid: (file: string) => string
  limitQuietInvalid: (given: string | undefined) => string
  limitQuietWritten: (quiet: boolean, file: string) => string
  limitInvalid: (flag: string, given: string) => string
  limitWritten: (changes: readonly string[], file: string) => string
  limitChange: (key: string, was: string | null, became: string) => string
  limitNeedsBus: (command: string) => string
  boardConfigTree: ConfigTreeWords
  runRecorded: (outcome: 'bus' | 'file' | 'present' | 'refused' | 'needsBus', detail: string) => string
  initRefusedForeignStack: (preset: string, stack: string, manifests: string[]) => string
  initRefusedAttached: string
  confirm: string
  dryRun: string
  sampleOmitted: string
  unknownStructure: string
  glitch: string
  flatlined: string
  stable: string
  doctorAttached: string
  doctorAttachedHarness: (command: string, state: string) => string
  doctorAttachedNoHarness: string
  doctorAttachedVersions: (attached: string | null, installed: string) => string
  doctorCarriersStale: (attached: string, installed: string) => string
  doctorCarriersUnknown: string
  doctorCarriersAhead: (attached: string, installed: string) => string
  discoveryIncomplete: string
  provenance: string
  stillConstructAuthored: (count: number) => string
  ownerAuthored: (count: number) => string
  noProvenanceRecorded: (count: number) => string
  provenanceUnreadable: (count: number) => string
  baselineCurrent: string
  baselineMoved: (count: number) => string
  baselineGapUnknown: string
  enforcement: string
  typecheckCaveat: string
  harnessCoverageUnknown: (command: string) => string
  harnessDoesNotCover: (command: string) => string
  uncollectedTests: string
  unreadableFiles: string
  executesNothing: string
  verdictHeld: (mechanism: string) => string
  verdictUnsupported: (mechanism: string, doesNotHold: readonly [string, ...string[]]) => string
  verdictUnevaluable: (mechanism: string, unevaluable: readonly [string, ...string[]]) => string
  verdictNothingNamed: (mechanism: string) => string
  enforcementNoModel: string
  enforcementNoClaim: string
  hypotheses: string
  hypothesisHeld: (statement: string) => string
  hypothesisUnsupported: (statement: string, doesNotHold: readonly [string, ...string[]]) => string
  hypothesisUnevaluable: (statement: string, unevaluable: readonly [string, ...string[]]) => string
  hypothesisNothingNamed: (statement: string) => string
  hypothesisUncommittedEvidence: string
  hypothesesNoModel: string
  hypothesesNoneNamed: string
  youAreHereUnsupported: (claimId: string, stage: string, doesNotHold: readonly [string, ...string[]]) => string
  youAreHereUnevaluable: (claimId: string, stage: string, unevaluable: readonly [string, ...string[]]) => string
  youAreHereNothingNamed: (claimId: string, stage: string) => string
  youAreHereNone: string
  youAreHereNoClaim: string
  youAreHereNoModel: string
  wireHarness: string
  wireHarnessSteps: string[]
  costMeasuredBy: (version: string) => string
  costUnsupported: (runtime: string) => string
  costEmpty: string
  costKeyMismatch: (key: string) => string
  costKeyUnknown: (key: string) => string
  turnsNotRecorded: (file: string) => string
  turnsCounts: (turns: number, sessions: number, main: string, subagents: string, unmeasured: number, unread: number, gaps: number) => string
  costRunTotal: (tokens: string, calls: number, inputEquivalent: string) => string
  costRunsTotal: (runs: number, tokens: string, calls: number, inputEquivalent: string, cacheWrite: number, cacheRead: number, output: number) => string
  turnsMalformed: (count: number) => string
  ledgerCounts: (runs: number, agents: number, failures: number, tokens: string) => string
  ledgerMalformed: (count: number) => string
  ledgerDrift: (entriesWithoutSession: number, sessionsWithoutEntry: number, unjoinable: number) => string
  ledgerEntryWithoutSession: string
  ledgerSessionWithoutEntry: string
  costCheapTitle: (taskClass: string) => string
  costCheapContract: (taskClass: string, shiftRoot: string, windowJournal: string) => string
  costCheapForecast: (tokens: string, minutes: number, taskClass: string, n: number) => string
  costCheapNone: (taskClass: string, n: number, minimum: number) => string
  costCheapAction: (tasks: number, counted: number, projectsDir: string, notes: string[]) => string
  costCheapResultForecast: string
  costCheapResultNone: string
  costCheapNoTasksTitle: string
  costCheapNoTasksContract: (shiftRoot: string, windowJournal: string) => string
  costCheapNoTasksExpect: (shiftRoot: string, windowJournal: string) => string
  costCheapNoTasksAction: (shiftRoot: string, windowJournal: string) => string
  graphNothingDrawn: (reading: string) => string
  syncTitle: string
  syncClasses: string
  syncClassMeaning: Record<string, string>
  syncMergedKeys: (keys: string[]) => string
  syncMergedNotWritten: string
  syncWriteEffect: Record<string, string>
  syncVariantUnknown: (shape: string) => string
  syncRecordPredatesBlockFields: string
  syncApplyUnknown: string
  syncNothingToWrite: string
  syncPending: (count: number) => string
  syncApplyTitle: string
  syncApplyWritten: string
  syncApplyRetired: string
  baselineMovedToSuccessor: (files: string[]) => string
  factoryFilesMissing: (files: string[]) => string
  factoryChecklist: (bus: string) => string
  factoryGoes: string
  factoryStalls: string
  factoryItem: Record<string, string>
  factoryRun: (command: string) => string
  factoryRefusedRoles: (label: string, refused: string[]) => string
  factoryVerdict: (goes: boolean, stalled: number) => string
  syncApplyRefused: string
  syncApplyWrote: (count: number) => string
  syncApplyNothingWritten: string
  syncApplyLeftToYou: (count: number) => string
  syncVersionGap: (from: string, to: string) => string
  syncNoManifest: string
  written: (applied: number, changed: number) => string
  recordAnswered: (names: string[]) => string
  recordCarriedOver: (carried: number, added: number) => string
  recordVarsChanged: (changed: { name: string, from: string, to: string }[]) => string
  policyGainedKeys: (added: { dir: string, allowed: string[] }[]) => string
  recordFactsRetained: (facts: string[], entries: string[]) => string
  recordClaimNotBorn: (claimId: string, doesNotHold: readonly [string, ...string[]]) => string
  recordAhead: (record: string, field: string, found: number, understood: number) => string
  modelIsWrittenByInit: string
  atlasNothingInterpreted: string
  atlasNothingInterpretedAttached: string
  atlasPageWritten: (target: string) => string
  atlasRefusedUnconstructed: string
  intakeRefusedAdmitWithDraft: string
  intakeRefusedNoDraft: string
  intakeRefusedNoTaken: string
  intakeRefusedBothFromStdin: string
  intakeRefusedUnreadable: (why: string) => string
  intakeRefusedInvalid: string
  intakeRefusedInvalidTestPattern: string
  intakeRefusedSharedCodeMask: string
  intakeWritten: (file: string, card: string) => string
  intakeUnclear: (count: number, who: string) => string
  intakeCorrected: (text: string) => string
  intakeCorrections: (count: number) => string
  intakeConfirmed: (count: number, autoConfirm: boolean, inBus: boolean, windowShard: string | null) => string
  intakeAwaitingCard: (card: string, whole?: string) => string
  intakeAwaiting: (parking: string, token: string) => string
  intakeConfirmStale: string
  intakeAdmitNeedsBus: string
  intakeDraftNeedsBus: string
  intakeDryRun: (parking: string) => string
  intakeAdmitted: (file: string, card: string, inBus: boolean) => string
  intakeAlreadyAdmitted: (file: string, card: string, inBus: boolean) => string
  intakeAdmittedEvent: (event: number) => string
  intakeMoved: (from: string, to: string, event: string) => string
  intakeMoveRecordedInPlace: (file: string, event: string) => string
  intakeMoveNotFound: (id: number) => string
  intakeMoveAmbiguous: (id: number, paths: string) => string
  intakeDropRepointed: (card: number, dropped: number, children: string) => string
  intakeDropLeavesDependents: (dropped: number, cards: string) => string
  intakeMoveNeedsBoth: string
  intakeMoveNeedsTheBus: string
  intakeMoveTargetOutside: (to: string) => string
  intakeAmended: (file: string, card: string, inBus: boolean) => string
  intakeAdmitUnclear: (count: number) => string
  intakeAdmitAwaiting: (file: string, token: string) => string
  intakeAdmitDryRun: (file: string) => string
  intakeAdmitWaiting: (file: string, card: string, depends: string, inBus: boolean) => string
  intakeAdmitWaitingDryRun: (file: string, card: string, depends: string) => string
  intakeAdmitDowngrade: (file: string, card: string, witnesses: number, inBus: boolean) => string
  intakeAdmitDowngradeDryRun: (file: string, card: string, witnesses: number) => string
  intakeAdmitDowngradeAction: (cardId: number, action: string) => string
  notCarried: string
  notCarriedDoesNotHold: (claimId: string, target: string) => string
  notCarriedUnevaluable: (claimId: string, target: string) => string
  notCarriedEveryFactHolds: (claimId: string) => string
  notCarriedSourcesOmitted: (claimId: string) => string
  askHarnessCandidate: (count: number) => string
  harnessCandidateInvalid: (count: number) => string
  attachHarnessCandidates: string
  attachHarnessCandidate: (index: number, command: string, source: string) => string
  attachNoHarnessCandidates: string
  attachHarnessNone: string
  attachFactoryUnavailable: (host: string) => string
  attachNeedsTerminal: string
  attachConfirm: string
  attachRefusedNoGit: string
  attachRefusedLinkedGit: string
  attachRefusedAttached: string
  attachRefusedNothingToAttach: string
  attachRefusedCollision: (paths: string[]) => string
  attachCollisionExplained: (recognised: number, total: number, remove: string | null, rerun: string) => { why: string, next: string }
  attachCollisionEarlier: (date: string) => string
  attachCollisionForeign: string
  attachRefusedCursor: string
  attachRefusedNotACommand: (word: string, suggestions: string[]) => Notice
  attachRefusedRequiredCheck: Notice
  attachHarnessEditsFiles: (marks: string[]) => Notice
  attachRefusedSettingsIndex: Notice
  attachRefusedSettingsTracked: Notice
  attachRefusedSettingsUnreadable: Notice
  attachRefusedSettingsGuarded: Notice
  attachRefusedSettingsOriginal: Notice
  attachRefusedOriginalPending: Notice
  attachSettingsPlan: (created: boolean) => string
  attachRolledBack: (count: number) => string
  attachBlockKept: string
  attached: string
  attachTrailer: (version: string) => string
  attachPullRequest: (version: string) => string
  attachThen: string
  attachItsConstructCarries: (count: number) => string
  attachFactoryBeside: (home: string) => string
  attachDetach: string
  attachGuard: string
  attachLedgerExcluded: string
  attachUpgradeRefusedFlags: (flags: string[]) => string
  attachUpgradeRefusedNotAttached: string
  attachUpgradeRefusedAhead: (attached: string, installed: string) => string
  attachUpgradeRefusedIndex: string
  attachUpgradeRefusedChanged: (count: number) => string
  attachUpgradeRefusedCollision: (count: number) => string
  attachUpgradeNeedsTerminal: string
  attachUpgradeConfirm: (version: string) => string
  attachUpgradeCurrent: (version: string) => string
  attachUpgraded: (version: string) => string
  attachUpgradeKept: string
  attachUpgradeAdopted: (paths: string[]) => string
  attachUpgradeRetired: (paths: string[]) => string
  attachUpgradeHooksOlder: string
  initSettingsSkippedNoExclusion: (command: string) => string
  initBrowserLabExcluded: (command: string) => string
  detachNothingAttached: string
  detachRefusedOrphanBlock: string
  detachRefusedRecordVersion: string
  detachRefusedSeparator: string
  detachRefusedSeparatorMismatch: string
  detachRefusedChanged: (count: number) => string
  detachRefusedHookRecord: string
  detachRefusedSettingsUnreadable: string
  detachRefusedOriginalCopy: string
  detachRefusedFactoryKeptAlive: string
  detachRefusedBesideUnremovable: string
  detachFactoryKeepAlive: (plist: string) => string
  detachFactoryKeepAliveUnreadable: (plist: string) => string
  detachSettingsEntry: string
  detachEntryRemoved: (file: string) => string
  detachOriginalRestored: (file: string) => string
  detachRefusedIndexV4: string
  detachRefusedSplitIndex: string
  detachRefusedSparseIndex: string
  detachRefusedObjectFormat: string
  detachPresentOnDisk: string
  detachAbsentOnDisk: string
  detachAdopted: (target: string) => string
  detachAlreadyAbsent: (target: string) => string
  detachLeftBehind: (target: string) => string
  detachBookkeeping: string
  detached: (count: number) => string
  detachGoes: string
  detachGoesEntry: (target: string, paths: number) => string
  detachGoesFiles: (count: number) => string
  detachGoesTotal: (count: number) => string
  detachConfirm: string
  detachNeedsTerminal: string
  detachAborted: string
  mutateApplied: (id: string, file: string) => string
  mutateApplyNext: (id: string) => string
  mutateRefusedNoBaseline: string
  mutateRefusedUnsafeId: (id: string) => string
  mutateRefusedFromUnreadable: (from: string) => string
  mutateRefusedUnknownId: (id: string) => string
  mutateRefusedDuplicateId: (count: string) => string
  mutateRefusedMalformedLine: (why: string) => string
  mutateRefusedEditLine: string
  mutateRefusedRecordExists: (id: string) => string
  mutateRefusedOutsideDir: (file: string) => string
  mutateRefusedFileMissing: (file: string) => string
  mutateRefusedChangedAfterBaseline: (file: string) => string
  mutateRefusedFindCount: (count: string) => string
  mutateBaselineRecorded: (tests: number) => string
  mutateRefusedNoMode: string
  mutateRefusedReportUnreadable: (why: string) => string
  mutateRefusedReportRed: (count: string) => string
  mutateRefusedReportEmpty: string
  mutateRefusedReportNoTest: string
  mutateRefusedNoRecord: (id: string) => string
  mutateRefusedNamedTestMissing: string
  mutateRefusedNamedTestAmbiguous: (count: string) => string
  mutateRefusedNamedTestSkipped: string
  mutateHardFileChanged: (file: string) => string
  mutateHardCopyUnreadable: (file: string) => string
  mutateHardRestoreFailed: (file: string) => string
  mutateCopyKept: (copy: string) => string
  mutateRestored: (file: string) => string
  mutateNoWitness: (why: string) => string
  mutateNamedRed: string
  mutateOtherRed: string
  mutateNothingRed: string
  mutateGreenHeld: string
  mutateMatched: string
  mutateUnmatched: string
  mutateFileFailedToRun: string
  mutateRestsOn: (report: string, startedAt: string) => string
  mutateRefusedBadCard: (card: string) => string
  mutateRefusedNoBus: string
  mutateRefusedCardRequired: (card: string) => string
  mutateJournaled: (bus: string) => string
  boardColumns: string[]
  boardExpectNotRecorded: string
  boardActual: (tokens: number | 'unknown', seconds: number) => string
  boardSummary: (open: number, running: number, waiting: number, blocked: number, stale: number, hours: number, merged: number) => string
  boardLedgerRead: (file: string, runs: number) => string
  boardLedgerAbsent: (file: string) => string
  boardLedgerMalformed: (lines: number[]) => string
  boardPrsRead: (file: string, count: number) => string
  boardPrsNotRead: string
  boardPrsUnreadable: (file: string, reason: string) => string
  boardStale: (age: string) => string
  boardClockSkew: (age: string) => string
  boardMerged: (tasks: string[], older: boolean) => string
  boardNothing: (ledger: string | undefined, prs: string, prsStatus: 'read' | 'not read' | 'unreadable') => string
  boardNoLadderRuns: (file: string) => string
  boardNoRecentLadderRuns: (file: string, hours: number) => string
  boardNoOpenPrs: string
  boardPrsClauseNotRead: (command: string) => string
  boardPrsClauseUnreadable: (reason: string) => string
  boardStart: string
  boardNoImplement: string
  boardHeader: (version: string, mode: string | undefined) => string
  boardTabFlow: string
  boardHeaderReadings: { model: string, ui: string, refresh: string }
  boardTabBacklog: string
  boardTabServices: string
  boardFlowColumns: string[]
  boardColumnLine: (title: string, cards: string[]) => string
  boardLaneLine: (lane: string | undefined, count: number) => string
  boardBacklogRow: (card: string, state: string) => string
  boardServiceLine: (role: string, task: string, tree: string | undefined, step: string) => string
  boardNoServices: string
  boardWindowAgentsStep: string
  boardAgentsLine: (count: number, largest: string, limit: string) => string
  boardAgentPulse: (minutes: number) => string
  boardSessionNoPulse: (minutes: number) => string
  boardWindowRole: string
  boardWindowName: string
  boardHint: (who: string, command: string) => string
  boardNoPlan: (hint: string) => string
  boardReleaseDropped: (cards: string[]) => string
  boardFlowEmpty: (hint: string) => string
  boardFooter: (agents: number, failure: string | undefined, queue: number) => string
  boardBusAbsent: (file: string) => string
  boardBusUnreadable: (file: string, reason: string) => string
  boardEveryInvalid: string
  boardEveryWithJson: string
  boardEveryWithStdin: string
  boardStaleInvalid: string
  boardTerminal: { listening: (url: string, tokenFile: string) => string, running: (url: string) => string, opened: string, noOpener: (platform: string) => string, openPage: (url: string) => string, openLive: string, offline: (command: string) => string, daemon: string, shellIn: (folder: string, install: string) => string, ptyInstall: string, newTerminal: string, noShell: string, noneRunning: { before: string, after: string }, needsPty: (install: string) => string, unreachable: (command: string) => string, shellFailed: (reason: string) => string, xtermMissing: string, helpHead: string, help: readonly { term: string, line: string, note?: string }[] }
  boardCardStanding: (release: string | null, why: string) => string
  boardCardHeld: (reason: string) => string
  boardCardBlockedBy: (cards: string[]) => string
  boardCardWaitsOn: (reason: string) => string
  boardCardNoBlocker: string
  boardMikoChip: string
  boardMikoWhere: (hijacked: boolean, path: string) => string
  boardMikoTree: typeof MIKO_TREE_LORE
  boardDaemonsHead: { title: string, installed: (count: number) => string, loaded: (count: number) => string }
  boardDaemonState: (loaded: boolean) => string
  boardBusRestarting: (sha: string | null, elapsed: string) => string
  boardDaemonPane: { mutations: (count: number) => string, count: (count: number) => string, noDescription: string }
  boardDaemonsUnread: (reader: string, loadedIn: string) => string
  boardLedger: typeof LEDGER_LORE
}

function policyEntries(added: { dir: string, allowed: string[] }[]): string {
  return added.map(entry => `${entry.dir} (may import ${entry.allowed.length === 0 ? 'nothing' : entry.allowed.join(', ')})`).join(', ')
}

function expectNoneRaisedBy(short: number, label: string): string {
  return `; ${short} more done run${short === 1 ? '' : 's'} at ${label} raise${short === 1 ? 's' : ''} it`
}

const expectRoleForecast = (role: string, tokens: string, minutes: string, band: string, n: number): string => `${role} tokens \u2248 ${tokens}, ${minutes}, ${band} \u2014 n=${n}`
const expectRoleMinutes = (minutes: string): string => `minutes \u2248 ${minutes}`
const expectRoleMinutesNotRecorded = (undated: number, runs: number, source: string): string => `minutes not recorded (no startedAt on ${undated} of ${runs} run${runs === 1 ? '' : 's'} in ${source})`
const LEDGER_LORE = { title: 'LEDGER', today: 'today', cardsClosed: 'cards closed', sessions: 'sessions', planVsFact: 'plan vs fact', time: 'TIME', eddies: 'EDDIES', timeNorm: (ratio: number) => `\u2264 ${ratio}\u00D7`, noNorm: 'no norm', timeCap: '1 \u00B7 time \u00B7 where it went', eddiesCap: '2 \u00B7 eddies \u00B7 who spent', planCap: '3 \u00B7 plan vs fact \u00B7 time per card', planAxis: '\u2190 under | over \u2192', parts: { work: 'WORK', wait: 'WAIT', ci: 'CI', review: 'REVIEW', gates: 'GATES', answer: 'ANSWER' }, cardWork: 'card work', pipelineOverWork: (ratio: number) => `pipeline / ${ratio}\u00D7 work`, topDriver: 'top driver', cardTime: 'card time, total', workVsPipeline: 'work vs pipeline', notOnBus: 'not on the bus yet', noSplit: 'NO SPLIT', noSplitLine: 'the bus records no work / wait / CI split for these cards \u2014 only totals are drawn', perCard: 'per closed card', sessionsPerCard: 'sessions per card', topSpender: 'top spender', unreadSessions: 'unread sessions', unreadWhy: (count: number) => `${count} \u00B7 no model, no spend`, unread: 'UNREAD', plusUnread: (count: number) => `+ ${count} unread`, sizeCount: (count: number) => `\u00B7 ${count}c`, noNormFact: (fact: string) => `no norm (${fact})`, overrun: 'main overrun:', overrunBy: (size: string, percent: number) => `${size} cards +${percent}% avg`, centre: 'centre = your norm', sizesAbsent: (sizes: readonly string[]) => `no ${sizes.join(' or ')} card closed today \u2014 rows not drawn`, drill: 'DRILL DOWN \u00B7 TOP CARDS BY EDDIES', drillHint: 'card \u00B7 size \u00B7 sessions \u00B7 eddies \u00B7 time \u2014 open a card for its sessions by role' }

const confirmedByLine = (autoConfirm: boolean, windowShard: string | null): string => autoConfirm ? 'accepted in advance by --auto-confirm' : windowShard === null ? 'confirmed by a person' : `confirmed by window under shard ${windowShard}`
const andMore = (rest: readonly string[]): string => rest.length === 0 ? '' : `, and ${rest.length} more ${rest.length === 1 ? 'fact' : 'facts'}`
const SYNC_WRITE_EFFECT = { [BLOCK_REPLACED_WHOLE]: 'the construct block is replaced whole \u2014 edits between the delimiters do not survive; the discovery marker bodies are carried over' }
const MIKO_TREE_LORE = { where: 'where', window: 'window', shard: 'shard', ctx: 'ctx', spent: 'spent', skills: 'skills', task: 'task', crawlers: 'CRAWLERS', handoff: 'handoff', tokens: (count: string) => `${count} tok`, ends: 'ends', left: (span: string) => `${span} left`, noHandoff: 'NONE', noShard: 'NO SHARD', noShardLine: 'every merge outside the shard waits on you', noSkills: 'none loaded', liveCrawlers: (count: number) => `LIVE · ${count}`, flatlined: 'FLATLINED' }

const BOARD_TABS_LORE = {
  boardMikoTree: MIKO_TREE_LORE,
  boardTabFlow: 'Flow',
  boardHeaderReadings: { model: 'ghost protocol', ui: 'board', refresh: 'refresh in' },
  boardTabBacklog: 'Backlog',
  boardTabServices: 'Services',
  boardFlowColumns: ['planned', 'in work', 'in review', 'ready to merge'],
  boardColumnLine: (title: string, cards: string[]) => `${title} (${cards.length}): ${cards.length === 0 ? '\u2014' : cards.join(' \u00B7 ')}`,
  boardLaneLine: (lane: string | undefined, count: number) => `${lane ?? 'no lane'} (${count})`,
  boardBacklogRow: (card: string, state: string) => `  ${card} \u00B7 ${state}`,
  boardServiceLine: (role: string, task: string, tree: string | undefined, step: string) => `${role} \u00B7 ${task} \u00B7 ${tree ?? '\u2014'} \u00B7 ${step}`,
  boardNoServices: 'no session is running',
  boardReleaseDropped: (cards: string[]) => `dropped ${cards.length}: ${cards.join(', ')}`,
  boardFlowEmpty: (hint: string) => `nothing in the flow \u00B7 ${hint}`,
  boardWindowAgentsStep: 'subagents at work',
  boardAgentPulse: (minutes: number) => `pulse ${minutes} min ago`,
  boardSessionNoPulse: (minutes: number) => `WAITING \u00B7 NO PULSE ${minutes} min`,
  boardColumns: ['TASK', 'PATH', 'STAGE', 'AGE', 'NEXT', 'EXPECT', 'ACTUAL'],
  boardExpectNotRecorded: 'expect not recorded in .construct/runs.jsonl',
  boardActual: (tokens: number | 'unknown', seconds: number) => `tokens ${tokens}, seconds ${seconds}`,
  boardSummary: (open: number, running: number, waiting: number, blocked: number, stale: number, hours: number, merged: number) => `open ${open}: running ${running}, waiting ${waiting}, blocked ${blocked}, stale ${stale} \u00B7 merged ${hours}h: ${merged}`,
  boardLedgerRead: (file: string, runs: number) => `ledger ${file}: ${runs} runs`,
  boardLedgerAbsent: (file: string) => `ledger ${file}: absent`,
  boardLedgerMalformed: (lines: number[]) => `malformed lines ${lines.join(', ')}`,
  boardPrsRead: (file: string, count: number) => `prs ${file}: ${count} pull requests`,
  boardPrsNotRead: 'prs: not read; pass --prs <file>, or - for stdin',
  boardPrsUnreadable: (file: string, reason: string) => `prs ${file}: unreadable (${reason})`,
  boardStale: (age: string) => `stale ${age} \u00B7 `,
  boardClockSkew: (age: string) => `clock skew (${age} ahead)`,
  boardMerged: (tasks: string[], older: boolean) => `merged: ${tasks.length === 0 ? '\u2014' : tasks.join(' \u00B7 ')}${older ? '   (older: --all)' : ''}`,
  boardNothing: (ledger: string | undefined, prs: string, prsStatus: 'read' | 'not read' | 'unreadable') => `nothing open \u2014 ${ledger === undefined ? '' : `${ledger}${prsStatus === 'read' ? ' and ' : '; '}`}${prs}${prsStatus === 'not read' ? '' : '.'}`,
  boardNoLadderRuns: (file: string) => `no ladder runs in ${file}`,
  boardNoRecentLadderRuns: (file: string, hours: number) => `no ladder runs from the last ${hours} hours in ${file}`,
  boardNoOpenPrs: 'no open pull requests',
  boardPrsClauseNotRead: (command: string) => `pull requests not read: ${command} | ${constructCommand('board', '--prs', '-')}`,
  boardPrsClauseUnreadable: (reason: string) => `pull requests unreadable (${reason})`,
  boardStart: 'Miko chooses how each task runs: herself in the window, handed to the Operator, or through Ghost Protocol. With autonomy and delegation on, ask in chat and the mechanism does the rest.',
  boardNoImplement: 'This repository has no /implement, so the board lists pull requests only.',
  boardHeader: (version: string, mode: string | undefined) => `construct ${version}${mode === undefined ? '' : ` \u00B7 ${mode.toUpperCase()}`}`,
  boardHint: (who: string, command: string) => `${who} runs: ${command}`,
  boardNoPlan: (hint: string) => `plan not registered \u00B7 ${hint}`,
  boardFooter: (agents: number, failure: string | undefined, queue: number) => `agents at work: ${agents} \u00B7 last failure: ${failure ?? 'none'} \u00B7 review queue: ${queue} \u00B7 geek mode: --geek`,
  boardBusAbsent: (file: string) => `bus ${file}: absent`,
  boardBusUnreadable: (file: string, reason: string) => `bus ${file}: unreadable (${reason})`,
  boardEveryInvalid: '--every takes a whole number of seconds, at least 1',
  boardEveryWithJson: '--every redraws the text board and cannot be combined with --json',
  boardEveryWithStdin: '--every re-reads --prs each frame, and stdin can be read once: pass --prs a file',
  boardStaleInvalid: '--stale takes a number of hours greater than 0',
  boardTerminal: { listening: (url: string, tokenFile: string) => `live board and terminal server on ${url}, 127.0.0.1 only; a request is admitted with Authorization: Bearer <the token in ${tokenFile}>, and never from a window or card session. Ctrl-C stops it`, running: (url: string) => `the live board already runs on ${url}, kept up by the factory`, opened: 'the live board is opening in your browser', noOpener: (platform: string) => `no browser opener is known on ${platform} · open the address below yourself`, openPage: (url: string) => `open the live board with its terminal at ${url}; the address carries the token, so keep it to yourself`, openLive: 'open the live board', offline: (command: string) => `this copy of the board has no terminal · ${command} serves the live board and prints its address`, daemon: 'the live board and the owner terminal on 127.0.0.1; the factory restarts it when it exits', shellIn: (folder: string, install: string) => `a shell request opens your default shell in ${folder}; without node-pty it is answered 501 · install it: ${install}`, ptyInstall: 'npm install -g mikoshi-construct --include=optional', newTerminal: 'new terminal', noShell: 'NO SHELL', noneRunning: { before: 'no terminal is running · hit', after: 'to launch a new terminal' }, needsPty: (install: string) => `the terminal needs node-pty · install it: ${install}`, unreachable: (command: string) => `the terminal server is not reachable · start it with ${command}`, shellFailed: (reason: string) => `the shell did not open · the server says: ${reason}`, xtermMissing: 'the terminal could not load xterm from the server · reinstall mikoshi-construct so @xterm/xterm is present', helpHead: 'HELP', help: [{ term: 'say', line: `${constructCommand('say')} "…"`, note: 'your words go to the owner channel; Miko turns them into the act, the bus accepts it only with your word' }, { term: 'answer a wait', line: `${constructCommand('say')} "Q<n>: yes — local only"` }, { term: 'give a shard', line: `${constructCommand('say')} "ghost-protocol 12h"` }, { term: 'launch · decide', line: `${constructCommand('say')} "launch #<card>" · ${constructCommand('say')} "decide: …"` }] },
  boardCardStanding: (release: string | null, why: string) => `${release === null ? 'no open release' : `release ${release}`} \u00B7 ${why}`,
  boardCardHeld: (reason: string) => `held: ${reason}`,
  boardCardBlockedBy: (cards: string[]) => `blocked by ${cards.join(', ')}`,
  boardCardWaitsOn: (reason: string) => `waits: ${reason}`,
  boardCardNoBlocker: 'no blocker recorded',
  boardDaemonsHead: { title: 'DAEMONS', installed: (count: number) => `INSTALLED \u00B7 ${count}`, loaded: (count: number) => `${count} LOADED` },
  boardDaemonState: (loaded: boolean) => loaded ? 'LOADED' : 'SLEEPING',
  boardBusRestarting: (sha: string | null, elapsed: string) => `RESTARTING · new main ${sha ?? '—'} · ${elapsed}`,
  boardDaemonPane: { mutations: (count: number) => `MUTATIONS \u00B7 ${count}`, count: (count: number) => `${count} ${count === 1 ? 'mutation' : 'mutations'}`, noDescription: 'no description' },
  boardDaemonsUnread: (reader: string, loadedIn: string) => `no daemon in the catalog yet \u00B7 ${reader} reads it \u00B7 LOADED is observed in ${loadedIn}`,
  boardLedger: LEDGER_LORE,
} satisfies Partial<Lore>

export const LORE: Lore = {
  ...EXPECT_LORE,
  boardAgentsLine: (count: number, largest: string, limit: string) => `CRAWLERS ${count} · top spend ${largest} / ${limit} cap`,
  boardWindowRole: 'FIXER',
  boardWindowName: 'MIKO',
  expectNoneRaisedBy,
  expectRoleForecast,
  expectRoleMinutes,
  expectRoleMinutesNotRecorded,
  subtitle: (version: string) => `--- CONSTRUCT ENGINE v${version} // ARASAKA SUB-NET ---`,
  johnnyWakeUp: 'Wake up, Netrunner. We have a repository to build.',
  soulkiller: 'RUNNING SOULKILLER PROTOCOL...',
  soulkillerDetail: 'Extracting codebase consciousness...',
  phaseScan: 'REPOSITORY SCAN COMPLETE',
  phaseConfigure: 'CONSTRUCT CONFIGURATION',
  phaseMaterialize: 'MATERIALIZING CONSTRUCT',
  phaseOnline: 'CONSTRUCT ONLINE',
  materializeAi: 'Injecting instruction sets for AI Netrunners...',
  materializeContracts: 'Generating architecture contracts...',
  materializePolicies: 'Locking ESLint & Security policies...',
  askPreset: 'Which construct are we building?',
  askAi: 'Which Netrunners will jack in?',
  askName: 'Project name',
  askReview: 'Add the Claude code-review workflow on pull requests? (label-triggered, needs a CODE_REVIEW_API_KEY secret)',
  askLanes: 'How many parallel lanes will the Netrunners run?',
  presetUnavailable: 'not materialized yet in this version',
  nameInvalid: 'lowercase letters, digits, "-", "." and "_" only',
  lanesInvalid: 'a whole number of lanes, 1 or more',
  cancelled: 'Netrunner jacked out. Nothing was written.',
  needsTerminal: 'No terminal for the interactive flow; pass --yes (and --preset) to run non-interactively.',
  sayNeedsWords: `DEAD AIR // the owner channel takes words: ${constructCommand('say')} "<your words>"; nothing was written`,
  ownerSaid: (file: string) => `WORD BURNED INTO THE OWNER CHANNEL // ${file}`,
  limitQuietInvalid: (given: string | undefined) => `BAD SIGNAL // --quiet takes on or off${given === undefined ? '' : `, not ${given}`}: ${constructCommand('limit')} --quiet on|off; nothing was written`,
  limitQuietWritten: (quiet: boolean, file: string) => `MACHINE LIMIT REWRITTEN // quiet ${quiet ? 'on' : 'off'} in ${file}`,
  limitInvalid: (flag: string, given: string) => `BAD SIGNAL // --${flag} does not take ${given === '' ? 'an empty value' : given}: ${constructCommand('limit')} --${flag} <value>; nothing was written`,
  limitWritten: (changes: readonly string[], file: string) => `MACHINE LIMIT REWRITTEN // ${changes.join(' · ')} in ${file}; the bus logged the change`,
  limitChange: (key: string, was: string | null, became: string) => `${key} ${was ?? 'default'} → ${became}`,
  limitNeedsBus: (command: string) => `NO BUS ON THE LINE // a limit change is logged on the bus, and this build has none wired: ${command}; nothing was written`,
  boardConfigTree: CONFIG_TREE_WORDS,
  runRecorded: (outcome: 'bus' | 'file' | 'present' | 'refused' | 'needsBus', detail: string) => ({ bus: `RUN BURNED INTO THE BUS // one ladder.run event in ${detail}`, file: `RUN BURNED INTO THE LEDGER // one line in ${detail}; no bus is wired here`, present: `RUN ALREADY ON THE BUS // ${detail} holds this exact ladder.run; nothing new was written`, refused: `RUN REJECTED // ${detail}; a run record is one JSON object with only the fields step 4 of /implement names; nothing was written`, needsBus: `RUN HELD // a bus is wired at ${detail} and only the factory writes to it; run construct-intake run-record with the same record; nothing was written` })[outcome],
  unknownFlag: (flags: string[]) => `BREACH FAILED // UNKNOWN ICE: ${flags.join(', ')} ${flags.length === 1 ? 'is' : 'are'} not wired into this command; nothing was written`,
  initRefusedForeignStack: (preset: string, stack: string, manifests: string[]) => `BREACH FAILED // WRONG CHROME: --preset ${preset} is a ${stack} preset, and this directory has ${manifests.join(', ')} and no package.json; nothing was written`,
  initRefusedAttached: `BREACH FAILED // ALREADY ATTACHED: .construct/attach.json is here; run ${constructCommand('detach')} first`,
  confirm: 'Inject Construct into repository?',
  dryRun: 'DRY RUN — nothing was written.',
  sampleOmitted: 'Sample sources omitted: the directory is not empty. Discovery maps what is already here.',
  unknownStructure: 'I don\'t recognize this structure. Choose a target directory with --dir.',
  glitch: 'GLITCH',
  flatlined: 'FLATLINED',
  stable: 'CONSTRUCT STABLE',
  doctorAttached: 'ATTACHED // NO CONSTRUCT, NETRUN ONLY',
  doctorAttachedHarness: (command: string, state: string) => `Harness \`${command}\` reads ${state}.`,
  doctorAttachedNoHarness: `Harness: none \u2014 NOT COVERED. No gate verifies a change here; to name one, run ${constructCommand('detach')}, then ${constructCommand('attach')} --harness "<command>".`,
  doctorAttachedVersions: (attached: string | null, installed: string) => `Jacked in at ${attached ?? 'unknown'}; this deck runs ${installed}.`,
  doctorCarriersStale: (attached: string, installed: string) => `STALE CARRIERS: written by ${attached}, this deck writes ${installed}. ${constructCommand('attach', '--upgrade')} rewrites them and nothing else.`,
  doctorCarriersUnknown: `CARRIER VERSION UNKNOWN: this record predates the attached version. ${constructCommand('attach', '--upgrade')} rewrites the carriers and records it.`,
  doctorCarriersAhead: (attached: string, installed: string) => `DECK BEHIND THE CARRIERS: ${attached} wrote them, this deck is ${installed}. Update the CLI, not the carriers: npm i -g mikoshi-construct@latest.`,
  discoveryIncomplete: 'Discovery incomplete.',
  provenance: 'AUTHORSHIP TRACE',
  stillConstructAuthored: (count: number) => `Still the construct's own words: ${count} marker${count === 1 ? '' : 's'} nobody has stood behind yet.`,
  ownerAuthored: (count: number) => `Rewritten in your own hand: ${count} marker${count === 1 ? '' : 's'} no longer matching the trace on file.`,
  noProvenanceRecorded: (count: number) => `No trace on file: ${count} marker${count === 1 ? '' : 's'} with nothing recorded to compare a body against.`,
  provenanceUnreadable: (count: number) => `Trace on file, body gone: ${count} marker${count === 1 ? '' : 's'} recorded but unreadable here.`,
  baselineCurrent: 'The baseline reads back what today\'s templates produce.',
  baselineMoved: (count: number) => `THE BASELINE MOVED ON: ${count} recorded path${count === 1 ? '' : 's'} a sync would add or update \u2014 run \`${constructCommand('sync')}\`.`,
  baselineGapUnknown: `What a sync would add or update cannot be established from this manifest: run \`${constructCommand('sync')}\`.`,
  enforcement: 'ENFORCEMENT TRACE',
  typecheckCaveat: 'Typecheck cannot carry this stack alone.',
  harnessCoverageUnknown: (command: string) => `HARNESS UNKNOWN: nothing observed \`${command}\` running this repository's own verification surface. It needs a harness-covers-target claim and a report newer than the surface.`,
  harnessDoesNotCover: (command: string) => `HARNESS MISSES THE TARGET: the report shows \`${command}\` ran none of this repository's own verification surface. A green run here verified something else.`,
  uncollectedTests: 'TESTS THE RECORD CARRIES AND THE RUNNER NEVER COLLECTS.',
  unreadableFiles: 'FILES THE RECORD NAMES AND THIS PROBE COULD NOT OPEN: they are neither missing nor modified, and nothing is said about them.',
  executesNothing: 'NOTHING HERE IS EXECUTED: doctor reads files and runs nothing from the repository it inspects, so it does not speak about whether the harness passes.',
  verdictHeld: (mechanism: string) => mechanism,
  verdictUnsupported: (mechanism: string, doesNotHold: readonly [string, ...string[]]) => `EXPECTS ${mechanism} \u2014 no longer matching: ${doesNotHold.join(', ')}`,
  verdictUnevaluable: (mechanism: string, unevaluable: readonly [string, ...string[]]) => `EXPECTS ${mechanism} \u2014 could not be read here, so nothing is said about it: ${unevaluable.join(', ')}`,
  verdictNothingNamed: (mechanism: string) => `EXPECTS ${mechanism} \u2014 no fact is named under it, so nothing was read`,
  enforcementNoModel: 'THERE IS NO construct.model.json HERE: nothing was read, so nothing is known about what this repository claims \u2014 which is not a reading that nothing is enforced.',
  enforcementNoClaim: 'construct.model.json NAMES NO CLAIM: it was read and it asserts nothing about this repository \u2014 which is not a reading that nothing is enforced.',
  hypotheses: 'STANDING HYPOTHESES',
  hypothesisHeld: (statement: string) => statement,
  hypothesisUnsupported: (statement: string, doesNotHold: readonly [string, ...string[]]) => `READS ${statement} \u2014 no longer matching: ${doesNotHold.join(', ')}`,
  hypothesisUnevaluable: (statement: string, unevaluable: readonly [string, ...string[]]) => `READS ${statement} \u2014 could not be read here, so nothing is said about it: ${unevaluable.join(', ')}`,
  hypothesisNothingNamed: (statement: string) => `READS ${statement} \u2014 no fact is named under it, so nothing was read`,
  hypothesisUncommittedEvidence: '\u2014 the evidence under it carried uncommitted changes when it was read, so no commit holds the bytes it stands on',
  hypothesesNoModel: 'THERE IS NO construct.model.json HERE: nothing was read, so nothing is known about what this repository was taken to be.',
  hypothesesNoneNamed: 'construct.model.json NAMES NO HYPOTHESIS: it was read and it holds nothing open about this repository \u2014 which is not a reading that everything is settled.',
  youAreHereUnsupported: (claimId: string, stage: string, [first, ...rest]: readonly [string, ...string[]]) => `YOU ARE HERE: ${claimId} \u2014 ${stage} unsupported: ${first} no longer matches${andMore(rest)}`,
  youAreHereUnevaluable: (claimId: string, stage: string, [first, ...rest]: readonly [string, ...string[]]) => `YOU ARE HERE: ${claimId} \u2014 ${stage} unknown: ${first} could not be read${andMore(rest)}, so nothing is said about it`,
  youAreHereNothingNamed: (claimId: string, stage: string) => `YOU ARE HERE: ${claimId} \u2014 ${stage} unknown: no fact is named under it, so nothing was read`,
  youAreHereNone: 'YOU ARE HERE: no claim stops before the end of its chain',
  youAreHereNoClaim: 'YOU ARE HERE: construct.model.json carries no claim, so there is none to place',
  youAreHereNoModel: 'YOU ARE HERE: nowhere to place you \u2014 there is no construct.model.json, so nothing is known about claims',
  wireHarness: 'Existing configs were kept, so the harness is not wired in yet. /construct-discover does this first; by hand:',
  wireHarnessSteps: ['tsconfig: include scripts/**/*.ts; vitest: include scripts/tests/**/*.test.ts', 'package.json: make the quality script run composition:check (and contracts:check when there is a contract)'],
  costMeasuredBy: (version: string) => `Measured by construct v${version} \u2014 quote the version with every figure taken from here.`,
  costUnsupported: (runtime: string) => `No usage feed: the ${runtime} runtime does not expose per-run token usage.`,
  costEmpty: 'No /implement runs recorded here yet.',
  costKeyMismatch: (key: string) => `Runs for this repository were recorded under another path. Looked up: ${key}`,
  costKeyUnknown: (key: string) => `Runs may be recorded under another path — the evidence is not conclusive. Looked up: ${key}`,
  turnsNotRecorded: (file: string) => `Turn journal: not recorded \u2014 ${file} is absent, so no turn of any session was measured here.`,
  turnsCounts: (turns: number, sessions: number, main: string, subagents: string, unmeasured: number, unread: number, gaps: number) => `Turn journal, written by hooks: ${turns} turns, ${sessions} sessions, ${main} main-thread and ${subagents} subagent tokens without cache reads, ${unmeasured} unmeasured, ${unread} unread, ${gaps} gaps.`,
  costRunTotal: (tokens: string, calls: number, inputEquivalent: string) => `total ${tokens} tokens without cache reads (input, cache writes and output) in ${calls} calls \u2248 ${inputEquivalent} input-equivalent`,
  costRunsTotal: (runs: number, tokens: string, calls: number, inputEquivalent: string, cacheWrite: number, cacheRead: number, output: number) => `${runs} runs: ${tokens} tokens without cache reads (input, cache writes and output) in ${calls} calls \u2248 ${inputEquivalent} input-equivalent (cache-write \u00D7${cacheWrite}, cache-read \u00D7${cacheRead}, output \u00D7${output})`,
  turnsMalformed: (count: number) => `${count} turn journal line${count === 1 ? '' : 's'} could not be read.`,
  ledgerCounts: (runs: number, agents: number, failures: number, tokens: string) => `Ledger, kept by hand and trusted by nobody: ${runs} runs, ${agents} agents, ${failures} unfinished, ${tokens} tokens.`,
  ledgerMalformed: (count: number) => `${count} ledger line${count === 1 ? '' : 's'} could not be read as a run record.`,
  ledgerDrift: (entriesWithoutSession: number, sessionsWithoutEntry: number, unjoinable: number) => `Ledger against the traces it claims: ${entriesWithoutSession} entries with no session, ${sessionsWithoutEntry} sessions with no entry, ${unjoinable} entries with no run id.`,
  ledgerEntryWithoutSession: 'logged as a run, no session behind it',
  ledgerSessionWithoutEntry: 'ran, never logged',
  costCheapTitle: (taskClass: string) => `cost \u00B7 cheap ${taskClass}`,
  costCheapContract: (taskClass: string, shiftRoot: string, windowJournal: string) => `finished cheap tasks of class ${taskClass} in the shift journals under ${shiftRoot} and the window journal ${windowJournal}`,
  costCheapForecast: (tokens: string, minutes: number, taskClass: string, n: number) => `tokens \u2248 ${tokens} from Claude Code shift and window sessions (input, cache writes and output; cache reads left out), minutes \u2248 ${minutes} \u2014 class ${taskClass}, n=${n}, median`,
  costCheapNone: (taskClass: string, n: number, minimum: number) => `none: ${n} finished cheap task${n === 1 ? '' : 's'} of ${taskClass} from Claude Code shift and window sessions with every session readable, fewer than ${minimum}, so no forecast`,
  costCheapAction: (tasks: number, counted: number, projectsDir: string, notes: string[]) => `read ${tasks} finished task${tasks === 1 ? '' : 's'} of the class; ${counted} with every session in ${projectsDir}${notes.length === 0 ? '' : `; ${notes.join('; ')}`}`,
  costCheapResultForecast: 'forecast for the next task of this class',
  costCheapResultNone: 'no forecast for this class',
  costCheapNoTasksTitle: 'cost \u00B7 cheap',
  costCheapNoTasksContract: (shiftRoot: string, windowJournal: string) => `finished cheap tasks in the shift journals under ${shiftRoot} and the window journal ${windowJournal}`,
  costCheapNoTasksExpect: (shiftRoot: string, windowJournal: string) => `none: finished cheap tasks not recorded in ${shiftRoot} or ${windowJournal}`,
  costCheapNoTasksAction: (shiftRoot: string, windowJournal: string) => `read ${shiftRoot}/*/shift.jsonl and ${windowJournal}`,
  graphNothingDrawn: (reading: string) => `NO SIGNAL: ${reading}`,
  syncTitle: 'BRAINDANCE \u2014 ENGRAM REPLAY',
  syncClasses: 'PATH CLASSES',
  syncClassMeaning: {
    'add': 'not in the tree; the templates produce it',
    'update': 'the construct owns this and the template moved on',
    'conflict': 'yours \u2014 you wrote or changed it; sync never touches these',
    'unknown': 'which template variant wrote this block cannot be established; you changed nothing, and sync writes nothing here',
    'removed': 'you deleted it; sync never puts it back',
    'orphaned': 'the construct wrote it once and no longer produces it; it is yours now',
    'moved': 'the construct wrote it, it is unchanged since, and today it is written under a new path; --apply removes it and writes the new one',
    'keep': 'already what the templates produce',
    'foreign': 'never ours',
    'block-edited': 'the construct block differs from the block the last write recorded \u2014 someone edited it; sync never touches it',
    'record-vars-edited': 'the block is what the last write recorded, but the vars in construct.json differ from the vars it was written with \u2014 the record was edited; sync never touches it',
    'template-moved-on': 'the block and the vars are what the last write recorded, and today\'s template renders differently from them',
  },
  syncMergedKeys: (keys: string[]) => `keys: ${keys.join(', ')}`,
  syncMergedNotWritten: 'A merged target is reported by its keys and never rewritten: no merge-json file is written in this version.',
  syncWriteEffect: SYNC_WRITE_EFFECT,
  syncVariantUnknown: (shape: string) => `no record of the variant that wrote it and no rendering matches the recorded hash; the shape reads like the ${shape} variant, which is a guess and never enough to write on`,
  syncRecordPredatesBlockFields: 'construct.json predates the fields that would answer (the recorded block sha and vars snapshot of manifest version 6); run the construct again to record them',
  syncApplyUnknown: 'BEYOND THE BLACKWALL',
  syncNothingToWrite: 'NOTHING TO WRITE \u2014 the replay reads back what the tree already carries.',
  syncPending: (count: number) => `${count} path${count === 1 ? '' : 's'} can be written: run \`${constructCommand('sync', '--apply')}\`.`,
  syncApplyTitle: 'RELIC WRITE',
  syncApplyWritten: 'WRITTEN',
  syncApplyRetired: 'RETIRED \u2014 removed, the new path written in their place',
  baselineMovedToSuccessor: (files: string[]) => `${files.length === 1 ? 'A recorded baseline file is' : `${files.length} recorded baseline files are`} gone from the old path and present at the new one (${files.join(', ')}); not missing: sync --apply records the new path, or the old record stays until then`,
  factoryFilesMissing: (files: string[]) => `The factory reads ${files.length === 1 ? 'a file' : `${files.length} files`} this jack does not carry (${files.join(', ')}). Run: ${constructCommand('sync', '--apply')}`,
  factoryChecklist: (bus: string) => `FACTORY // START CHECK · bus ${bus}`,
  factoryGoes: 'GOES   ',
  factoryStalls: 'NO GO  ',
  factoryItem: {
    'factory-files': 'every file the factory reads is jacked in',
    'factory-hooks': 'settings.json carries the eddies guard, prompt and window heartbeat hooks',
    'pnpm-floor': 'packageManager pins pnpm at or above the mikoshi floor',
    'pnpm-store-ignored': '.gitignore ignores .pnpm-store/',
    'card-permissions': 'settings.local.json widens no card session: no permissions.allow, additionalDirectories, defaultMode or sandbox beyond the one exclusion of the browser organ there; keep them in ~/.claude/settings.json, which card sessions never read',
    'role-environment': 'every role takes its first step in the environment this jack writes, not in your user settings: the window reads its handoff, runs miko watch --once and commits in a branch; launch and answer commit in the card tree; review reads it. A red line names the role and the step its sandbox refuses; sync --apply writes the environment into .claude/settings.json',
    'browser-lab-roles': 'browser-lab starts outside the sandbox in every role that calls it (window, launch, answer): the installed absolute command is excluded from the sandbox where that role reads it. A red line names the role where it does not start; sync --apply writes the exclusion',
    'gh-account': 'gh calls of the nodes and launched card sessions jack in as the GitHub account the factory recorded; a RUN line here warns that gh is switched to another one, and ladder and answer sessions and the pushes of the nodes still follow it: run it to put them and your own gh commands back on this repository',
    'window-live': 'a window heartbeat is fresh on the bus',
    'window-continue': 'the last STATUS: line of the window handoff is CONTINUE; write it with STATUS: CONTINUE through the handoff writer once the window may go on without the owner',
    'live-merge': 'allow-live merge is in force',
    'live-update': 'allow-live update is in force',
  },
  factoryRun: (command: string) => `RUN // ${command}`,
  factoryRefusedRoles: (label: string, refused: string[]) => `${label} // REFUSED: ${refused.join('; ')}`,
  factoryVerdict: (goes: boolean, stalled: number) => goes ? 'THE FACTORY GOES' : `THE FACTORY DOES NOT GO // ${stalled} RED`,
  syncApplyRefused: 'LEFT TO YOU',
  syncApplyWrote: (count: number) => `${count} path${count === 1 ? '' : 's'} written. The manifest records the owned view of each of them.`,
  syncApplyNothingWritten: 'NOTHING WRITTEN \u2014 the tree already carries what the construct owns.',
  syncApplyLeftToYou: (count: number) => `${count} path${count === 1 ? '' : 's'} the record cannot prove the construct owns. Yours to carry across.`,
  syncVersionGap: (from: string, to: string) => `ENGRAM CUT BY v${from} // REPLAYED BY v${to}`,
  syncNoManifest: `No construct.json here. Run \`${constructCommand('init')}\` first.`,
  written: (applied: number, changed: number) => `${applied} file${applied === 1 ? '' : 's'}, ${changed} changed`,
  recordAnswered: (names: string[]) => `ENGRAM READ: ${names.join(', ')} came from the construct.json already here, so ${names.length === 1 ? 'it was' : 'they were'} not asked again. A flag overrides ${names.length === 1 ? 'it' : 'them'}.`,
  recordCarriedOver: (carried: number, added: number) => `ENGRAM EXTENDED: ${carried} record${carried === 1 ? '' : 's'} carried over from the construct.json already here, ${added} added.`,
  policyGainedKeys: (added: { dir: string, allowed: string[] }[]) => `ENGRAM WIDENED: allowedWorkspaceImports gained ${policyEntries(added)}. eslint.config.mjs is not rewritten by this run, so it still carries the policy recorded before it; \`${constructCommand('sync', '--apply')}\` would write the new one into that file.`,
  recordVarsChanged: (changed: { name: string, from: string, to: string }[]) => `ENGRAM REWRITTEN: this run changed ${changed.map(entry => `${entry.name} (${entry.from} \u2192 ${entry.to})`).join(', ')} in the record; the recorded hashes were taken with the old value${changed.length === 1 ? '' : 's'}.`,
  recordFactsRetained: (facts: string[], entries: string[]) => `ENGRAM HELD: ${facts.length} construct-authored fact${facts.length === 1 ? '' : 's'} this preset no longer makes ${facts.length === 1 ? 'was' : 'were'} kept, because ${entries.join(', ')} still ${entries.length === 1 ? 'stands' : 'stand'} on ${facts.length === 1 ? 'it' : 'them'}.`,
  recordClaimNotBorn: (claimId: string, [first, ...rest]: readonly [string, ...string[]]) => `ENGRAM WITHHELD: ${claimId} was not recorded \u2014 ${first} does not carry what this preset expects${andMore(rest)}, so nothing is claimed about it here.`,
  recordAhead: (record: string, field: string, found: number, understood: number) => `RELIC FROM A LATER BUILD: ${record} declares ${field} ${found}, and this binary reads ${understood}. Nothing was read and nothing was written \u2014 upgrade the CLI (npx mikoshi-construct@latest) and run this again.`,
  modelIsWrittenByInit: `ENGRAM UNWRITTEN: one is written by \`${constructCommand('init')}\`, which is additive and overwrites nothing it does not own. Nothing forces you to have one.`,
  atlasNothingInterpreted: 'NO PART NAMED IN THE ENGRAM YET: run /construct-atlas, or /construct-discover and then this again, and the agent names the parts; until then the picture shows the parts the code itself declares.',
  atlasNothingInterpretedAttached: 'NO PART NAMED IN THE ENGRAM YET: run /construct-atlas, or /attached-discover and then this again, and the agent names the parts; until then the picture shows the parts the code itself declares.',
  atlasPageWritten: (target: string) => `PICTURE COMMITTED TO GLASS: ${target} \u2014 one file, no network, open it from disk.`,
  atlasRefusedUnconstructed: `ATLAS REFUSED // NO CONSTRUCT HERE: neither a construct.json from \`${constructCommand('init')}\` nor an attach record. Jack in first (\`${constructCommand('attach')}\`), then run this again; nothing was written.`,
  intakeRefusedAdmitWithDraft: 'INTAKE REFUSED // ONE DOOR: --admit takes a card already parked; --draft and --taken slice new ones, never in the same run',
  intakeRefusedNoDraft: 'INTAKE REFUSED // NO DRAFT: --draft names the sliced cards as JSON, a file or - for stdin',
  intakeRefusedNoTaken: 'INTAKE REFUSED // NO TAKEN NUMBERS: --taken names the pull request and issue numbers, a file or - for stdin; a card number shared with one of them is worse than no card',
  intakeRefusedBothFromStdin: 'INTAKE REFUSED // ONE STDIN: --draft and --taken cannot both read -',
  intakeRefusedUnreadable: (why: string) => `INTAKE REFUSED // NO SIGNAL: ${why}`,
  intakeRefusedInvalidTestPattern: 'INTAKE REFUSED // a witness passes vitest a -t that is not a regular expression and can never exit 0; nothing parked',
  intakeRefusedSharedCodeMask: 'INTAKE REFUSED // a ** mask over shared factory code would hold every card that touches it; name the files, nothing parked',
  intakeRefusedInvalid: 'INTAKE REFUSED // the draft does not slice into valid cards; nothing parked',
  intakeWritten: (file: string, card: string) => `CARD PARKED // ${file}: ${card}`,
  intakeUnclear: (count: number, who: string) => `${count} UNCLEAR // marked in the card, held for who: ${who} until a person settles them`,
  intakeCorrected: (text: string) => `CORRECTED // ${text}`,
  intakeCorrections: (count: number) => `${count} CORRECTED // written in the card; parked only once a person confirms them`,
  intakeConfirmed: (count: number, autoConfirm: boolean, inBus: boolean, windowShard: string | null) => `${count} CORRECTED // ${confirmedByLine(autoConfirm, windowShard)}, recorded in the ${inBus ? 'bus' : 'journal'}`,
  intakeAwaitingCard: (card: string, whole?: string) => (whole === undefined ? `CARD HELD // ${card}` : `CARD WHOLE // ${card} (whole: ${whole})`),
  intakeAwaiting: (parking: string, token: string) => `AWAITING CONFIRMATION // nothing parked in ${parking}; confirm the corrections above with --confirm ${token}, or accept them in advance with --auto-confirm`,
  intakeConfirmStale: 'CONFIRMATION STALE // --confirm names a different list of corrections than this run holds; nothing parked',
  intakeAdmitNeedsBus: 'BUS UNREACHED // a bus runs here and this entry cannot write card.admitted to it; nothing admitted. Run construct-intake --admit',
  intakeDraftNeedsBus: 'BUS UNREACHED // a bus runs here and this entry cannot write card.admitted to it; nothing parked. Run construct-intake',
  intakeDryRun: (parking: string) => `DRY RUN // nothing parked in ${parking}`,
  intakeAdmitted: (file: string, card: string, inBus: boolean) => inBus
    ? `CARD ADMITTED // ${file}: ${card}; its card.admitted is in the bus`
    : `CARD ADMITTED // ${file}: ${card}; its intake line is in the journal. NO BUS // no card.admitted written`,
  intakeAlreadyAdmitted: (file: string, card: string, inBus: boolean) => inBus
    ? `ALREADY ADMITTED // ${file}: ${card}; its card.admitted is in the bus`
    : `ALREADY ADMITTED // ${file}: ${card}; the journal holds its intake line. NO BUS // nothing written`,
  intakeAdmittedEvent: (event: number) => `CARD.ADMITTED // event ${event}`,
  intakeMoved: (from: string, to: string, event: string) => `MOVED // ${from} -> ${to}; the bus holds it as ${event}, the card is unchanged`,
  intakeMoveRecordedInPlace: (file: string, event: string) => `MOVE RECORDED // ${file} is already there; the bus holds it as ${event}, the file stays put`,
  intakeMoveNotFound: (id: number) => `INTAKE REFUSED // NO CARD: #${id} is in no parking directory under the root`,
  intakeMoveAmbiguous: (id: number, paths: string) => `INTAKE REFUSED // AMBIGUOUS: #${id} is parked in more than one place: ${paths}`,
  intakeDropRepointed: (card: number, dropped: number, children: string) => `REWIRED // #${card} depends on ${children} where it waited on #${dropped}`,
  intakeDropLeavesDependents: (dropped: number, cards: string) => `INTAKE REFUSED // ORPHANS: ${cards} depend on #${dropped} and no slice of it takes them over (names them in its blocks without depending on them); re-point their depends first`,
  intakeMoveNeedsBoth: 'INTAKE REFUSED // --move and --to go together, with no --draft, --taken or --admit',
  intakeMoveNeedsTheBus: 'INTAKE REFUSED // NO BUS: a move is held only by the bus, and this entry has none; run construct-intake --move; nothing moved',
  intakeMoveTargetOutside: (to: string) => `INTAKE REFUSED // OUTSIDE: --to ${to} is not the parking root (.) or one directory directly under it; nothing moved`,
  intakeAmended: (file: string, card: string, inBus: boolean) => `CARD AMENDED // ${file}: ${card}; its text differs from the admitted one, a new ${inBus ? 'card.admitted is in the bus' : 'intake line is in the journal'}`,
  intakeAdmitUnclear: (count: number) => `${count} UNCLEAR // marked in the card; who is left as the card states it`,
  intakeAdmitAwaiting: (file: string, token: string) => `AWAITING CONFIRMATION // ${file} unchanged, no intake line; confirm the corrections above with --confirm ${token}, or accept them in advance with --auto-confirm`,
  intakeAdmitDryRun: (file: string) => `DRY RUN // ${file} unchanged, no intake line`,
  intakeAdmitWaiting: (file: string, card: string, depends: string, inBus: boolean) => inBus
    ? `WAITING // ${file}: ${card}; depends ${depends} not merged, not admitted; card.waiting is in the bus. Admit again once they merge`
    : `WAITING // ${file}: ${card}; depends ${depends} not merged, not admitted. NO BUS // nothing written. Admit again once they merge`,
  intakeAdmitWaitingDryRun: (file: string, card: string, depends: string) => `DRY RUN // WAITING // ${file}: ${card}; depends ${depends} not merged, so --admit would not admit it and would write card.waiting. Nothing written`,
  intakeAdmitDowngrade: (file: string, card: string, witnesses: number, inBus: boolean) => inBus
    ? `OWNER WAIT // ${file}: ${card}; the amend lowers ${witnesses} admitted witness${witnesses === 1 ? '' : 'es'}, not admitted; an owner wait is in the bus. Admit again once the owner allows it`
    : `OWNER WAIT // ${file}: ${card}; the amend lowers ${witnesses} admitted witness${witnesses === 1 ? '' : 'es'}, not admitted. NO BUS // nothing written. Admit again once the owner allows it`,
  intakeAdmitDowngradeDryRun: (file: string, card: string, witnesses: number) => `DRY RUN // OWNER WAIT // ${file}: ${card}; the amend lowers ${witnesses} admitted witness${witnesses === 1 ? '' : 'es'}, so --admit would not admit it and would open an owner wait. Nothing written`,
  intakeAdmitDowngradeAction: (cardId: number, action: string) => `OWNER // ${action} — ${pnpmCommand('owner:answer')} #${cardId} "${action}"`,
  notCarried: 'NOT CLAIMED HERE: this preset can make these and this repository does not carry them. No level, because nothing is enforced by a claim that was never made.',
  notCarriedDoesNotHold: (claimId: string, target: string) => `  ${claimId} \u2014 ${target} does not carry what it would stand on.`,
  notCarriedUnevaluable: (claimId: string, target: string) => `  ${claimId} \u2014 ${target} could not be read, so whether it would stand cannot be determined.`,
  notCarriedEveryFactHolds: (claimId: string) => `  ${claimId} \u2014 every fact it would stand on holds; \`${constructCommand('init')}\` would record it.`,
  notCarriedSourcesOmitted: (claimId: string) => `  ${claimId} \u2014 every fact it would stand on holds, but the construct never wrote the sample sources it stands on into this repository, and it writes those only into an empty directory; no run here records it.`,
  askHarnessCandidate: (count: number) => `Jack the ladder into 1? yes / no / a number (1\u2013${count})`,
  harnessCandidateInvalid: (count: number) => `Answer yes, no or a number from 1 to ${count}.`,
  attachHarnessCandidates: 'Harness candidates the net read off this repository, tests first, lint never:',
  attachHarnessCandidate: (index: number, command: string, source: string) => `${index}. ${command}  \u2190 ${source}`,
  attachNoHarnessCandidates: 'The net read no CI step or package.json script here that runs tests.',
  attachHarnessNone: 'Harness: none \u2014 jacking in without a gate; doctor flags the harness as not covered until one is named.',
  attachFactoryUnavailable: (host: string) => `NO FACTORY ON THIS NET: the remote lives on ${host}, not GitHub \u2014 jacking in the window alone, no harness, no factory beside it`,
  attachNeedsTerminal: 'No terminal for the interactive flow; pass --yes --harness <command> to run non-interactively.',
  attachConfirm: 'Jack in?',
  attachRefusedNoGit: 'BREACH FAILED // NO NET: not a git repository',
  attachRefusedLinkedGit: 'BREACH FAILED // LINKED NET: .git is a file',
  attachRefusedAttached: `BREACH FAILED // ALREADY ATTACHED: .construct/attach.json is here; run ${constructCommand('attach', '--upgrade')} to rewrite its carriers, or ${constructCommand('detach')} first`,
  attachUpgradeRefusedFlags: (flags: string[]) => `UPGRADE REFUSED // THE RECORD HOLDS THESE: ${flags.join(', ')} ${flags.length === 1 ? 'is' : 'are'} kept from the attach record; to change ${flags.length === 1 ? 'it' : 'them'}, run ${constructCommand('detach')}, then ${constructCommand('attach')}. Nothing was written.`,
  attachUpgradeRefusedNotAttached: `UPGRADE REFUSED // NO NETRUN OPEN: no .construct/attach.json here; run ${constructCommand('attach')} first. Nothing was written.`,
  attachUpgradeRefusedAhead: (attached: string, installed: string) => `UPGRADE REFUSED // DECK BEHIND THE CARRIERS: ${attached} wrote them, this deck is ${installed}; update the CLI (npm i -g mikoshi-construct@latest). Nothing was written.`,
  attachUpgradeRefusedIndex: 'UPGRADE REFUSED // INDEX UNREADABLE: the git index cannot be read, so which carriers git has adopted cannot be told. Nothing was written.',
  attachUpgradeRefusedChanged: (count: number) => `UPGRADE REFUSED // CARRIER REWRITTEN: ${count} attached file${count === 1 ? '' : 's'} no longer match${count === 1 ? 'es' : ''} the record, and the edit is yours. Move ${count === 1 ? 'it' : 'them'} aside or restore ${count === 1 ? 'it' : 'them'}, then run this again. Nothing was written:`,
  attachUpgradeRefusedCollision: (count: number) => `UPGRADE REFUSED // COLLISION: ${count} new carrier path${count === 1 ? '' : 's'} already exist${count === 1 ? 's' : ''} and the record does not name ${count === 1 ? 'it' : 'them'}; the net never writes over ${count === 1 ? 'it' : 'them'}. Move ${count === 1 ? 'it' : 'them'} aside, then run this again. No carrier was rewritten:`,
  attachUpgradeNeedsTerminal: 'No terminal for the interactive flow; pass --yes to upgrade non-interactively.',
  attachUpgradeConfirm: (version: string) => `Rewrite these carriers to ${version}?`,
  attachUpgradeCurrent: (version: string) => `CARRIERS CURRENT // ${version}: nothing to rewrite`,
  attachUpgraded: (version: string) => `CARRIERS UPGRADED // ${version}`,
  attachUpgradeKept: 'Kept: .construct data, the handoff, the bus. In .claude/settings.local.json only the browser organ exclusion is added when it is missing, and a detach removes it.',
  attachUpgradeAdopted: (paths: string[]) => `Git tracks these, so they stay as they are: ${paths.join(', ')}.`,
  attachUpgradeRetired: (paths: string[]) => `No longer carriers, left in place and recorded; ${constructCommand('detach')} removes them: ${paths.join(', ')}.`,
  attachUpgradeHooksOlder: `This record predates the window hooks, and upgrade adds only the browser organ exclusion to .claude/settings.local.json, so they are written and not wired; ${constructCommand('detach')}, then ${constructCommand('attach')} wires them.`,
  attachRefusedNothingToAttach: 'BREACH FAILED // NO TARGET: nothing here to jack into',
  attachRefusedCollision: (paths: string[]) => `BREACH FAILED // COLLISION: ${paths.length} path${paths.length === 1 ? '' : 's'} already exist${paths.length === 1 ? 's' : ''}`,
  attachCollisionExplained: (recognised: number, total: number, remove: string | null, rerun: string) => ({
    why: recognised === 0
      ? 'None of them is byte for byte a construct template of any version, so they are yours; the net writes over nothing.'
      : `${recognised} of ${total} are construct's own, byte for byte a carrier template of an earlier construct run; the net writes over nothing, not even its own.`,
    next: recognised === 0
      ? `Move or remove them yourself, then run: ${rerun}`
      : recognised === total
        ? `${remove} && ${rerun}`
        : `Move the paths marked not recognised yourself, then run: ${remove} && ${rerun}`,
  }),
  attachCollisionEarlier: (date: string) => `construct's own: byte for byte the template of ${date}`,
  attachCollisionForeign: 'not recognised: the net never writes over it',
  attachRefusedCursor: 'BREACH FAILED // CURSOR OUT OF SCOPE: alwaysApply rules govern the whole tree',
  attachRefusedNotACommand: (word: string, suggestions: string[]) => ({
    what: `BREACH FAILED // DEAD COMMAND: "${word}" is nowhere on PATH`,
    why: 'The ladder runs the harness as written in a plain shell; a package script name or a node_modules/.bin binary never resolves there, so every rung would flatline before it measured anything.',
    next: suggestions.map(suggestion => `--harness ${suggestion}`).join('  or  '),
  }),
  attachRefusedRequiredCheck: { what: 'BREACH FAILED // CHECK UNRESOLVED: no CI job with a fixed check name runs this gate (none runs it, or it is a matrix, an expression or a reusable workflow)', why: 'The bus waits for a check run named after the job; a name that only exists once the workflow has expanded, or a job that was not found, cannot be read from the file.', next: 'Name the CI job with --required-check "<name>", or attach without a gate with --harness none. Nothing was written.' },
  attachHarnessEditsFiles: (marks: string[]) => ({ what: `The harness rewrites the tree: ${marks.join(', ')}`, why: 'It runs on the base and after every change; a gate that fixes what it checks turns a red change green and slips its own edits into the diff under review.', next: `${constructCommand('detach')}, then jack in again with the form that only checks (eslint . rather than eslint . --fix).` }),
  attachRefusedSettingsIndex: { what: 'BREACH FAILED // INDEX UNREADABLE: .claude/settings.local.json exists and .git/index cannot be read here, so whether git tracks it cannot be told', why: 'The guard entry goes into that file only while git does not track it; an edit to a tracked file would sit in the owner\'s diff.', next: 'Rewrite the index in a form this CLI reads (git update-index --index-version 3, no split or sparse index) or move .claude/settings.local.json aside, then jack in again. Nothing was written.' },
  attachRefusedSettingsTracked: {
    what: 'BREACH FAILED // SETTINGS TRACKED: .claude/settings.local.json is tracked by git',
    why: 'The guard entry would be written into a tracked file and sit in the owner\'s diff; an exclude line does nothing for a tracked path.',
    next: 'Stop tracking it (git rm --cached .claude/settings.local.json) or move it aside, then jack in again. Nothing was written.',
  },
  attachRefusedSettingsUnreadable: {
    what: 'BREACH FAILED // SETTINGS UNREADABLE: .claude/settings.local.json is not a settings file the net can edit',
    why: 'It does not parse as a JSON object, its hooks or hooks.PreToolUse has the wrong shape, or it is not a regular file; editing it blind could wipe what is in it.',
    next: 'Fix or move .claude/settings.local.json, then jack in again. Nothing was written.',
  },
  attachRefusedSettingsGuarded: {
    what: 'BREACH FAILED // GUARD ALREADY THERE: .claude/settings.local.json already carries an entry that runs .construct/commit-guard.mjs',
    why: 'The net writes one guard entry and removes exactly that one; a second beside it would outlive the detach that removes the first.',
    next: 'Keep the file, it holds your own settings too. If this repository is still attached, jack out first; if not, delete only that entry from hooks.PreToolUse, then jack in again. Nothing was written.',
  },
  attachRefusedSettingsOriginal: {
    what: 'BREACH FAILED // NO PRE-IMAGE: the copy of .claude/settings.local.json the net keeps outside the repository could not be written',
    why: 'Detach puts that file back byte for byte from the copy; without it the file could not be returned to what it was.',
    next: 'Make the directory the path below names writable, then jack in again. This run was rolled back and the settings file is as it was found.',
  },
  attachRefusedOriginalPending: {
    what: 'BREACH FAILED // EARLIER NETRUN UNFINISHED: a copy of .claude/settings.local.json from an earlier attach is still there',
    why: 'The earlier detach did not finish, and a second copy would overwrite the only record of what that file held.',
    next: `No .construct/attach.json is at this path, so ${constructCommand('detach')} here cannot finish it. If the repository attached from this path was moved, run ${constructCommand('detach')} where it is now. Otherwise the file below is .claude/settings.local.json as it was before that attach: compare it with the current file, keep what is needed, delete the copy, then attach again. Nothing was written.`,
  },
  attachSettingsPlan: (created: boolean) => created ? '.claude/settings.local.json is created holding the commit guard entry and the Engram allow rules.' : '.claude/settings.local.json gets the commit guard entry and the Engram allow rules appended; nothing else in it changes.',
  attachRolledBack: (count: number) => `Netrun aborted: ${count} file${count === 1 ? '' : 's'} this run wrote wiped, exclude restored to the byte.`,
  attachBlockKept: `Block left in .git/info/exclude: the bytes before it are no longer what this run wrote, so it was not cut out. ${constructCommand('detach')} will name it.`,
  attached: 'JACKED IN // NETRUN STARTED',
  attachTrailer: (version: string) => `Attached-Construct: mikoshi-construct@${version}`,
  attachPullRequest: (version: string) => `This work was done under mikoshi-${constructCommand('attach')} v${version}: the agent commands were attached temporarily and left no tracked change.`,
  attachThen: 'claude \u2192 /plan <feature>',
  attachItsConstructCarries: (count: number) => `${count} carrier${count === 1 ? '' : 's'} this repository's own construct already tracks stay${count === 1 ? 's' : ''} its own: not written, not recorded, not touched by detach.`,
  attachFactoryBeside: (home: string) => `${home} \u2014 the factory's place beside this repository; run construct-factory here to start it; stop the factory before ${constructCommand('detach')}, which removes it`,
  attachDetach: `${constructCommand('detach')}`,
  attachGuard: `the agent is refused git commit, push, merge, rebase and tag here; ${constructCommand('detach')} removes the guard`,
  attachLedgerExcluded: '.construct/ is excluded through .git/info/exclude and will hold the ledger /implement writes.',
  initSettingsSkippedNoExclusion: (command: string) => `.claude/settings.local.json could not be edited (unreadable, or tracked by git, where a home path must not be committed), so the browser organ runs inside the sandbox without its exclusion; to give it the exclusion, add "${command}" to sandbox.excludedCommands of an untracked .claude/settings.local.json by hand.`,
  initBrowserLabExcluded: (command: string) => `.claude/settings.local.json excludes "${command}" from the sandbox on this machine only; a clone without that line runs the browser organ inside the sandbox.`,
  detachNothingAttached: 'NO NETRUN OPEN: nothing is attached here.',
  detachRefusedRecordVersion: 'BREACH FAILED // RECORD UNDATED: recordVersion in .construct/attach.json is missing or not a known integer, so which build wrote it cannot be told',
  detachRefusedSeparator: 'BREACH FAILED // RECORD UNREADABLE: excludeSeparator in .construct/attach.json is not 0, 1 or 2, so the block cannot be cut out to the byte',
  detachRefusedSeparatorMismatch: 'BREACH FAILED // BLOCK MOVED: the bytes before the construct block in .git/info/exclude are not the separator attach wrote, so cutting it out would take yours',
  detachRefusedOrphanBlock: 'BREACH FAILED // ORPHAN BLOCK: .git/info/exclude carries a construct block and no .construct/attach.json names what it hides',
  detachRefusedChanged: (count: number) => `BREACH FAILED // CARRIER REWRITTEN: ${count} attached file${count === 1 ? '' : 's'} no longer match${count === 1 ? 'es' : ''} the record`,
  detachRefusedHookRecord: 'BREACH FAILED // HOOK RECORD UNREADABLE: settingsHook in .construct/attach.json is missing or does not name .claude/settings.local.json, so what attach put there cannot be told; nothing was removed',
  detachRefusedSettingsUnreadable: 'BREACH FAILED // SETTINGS UNREADABLE: .claude/settings.local.json no longer parses as a settings file, so the guard entry cannot be taken out of it; nothing was removed',
  detachRefusedFactoryKeptAlive: `BREACH FAILED // FACTORY KEPT ALIVE: a keep-alive still names the factory beside this repository and would raise it again; unload and delete it, then run ${constructCommand('detach')} again; nothing was removed`,
  detachFactoryKeepAlive: (plist: string) => `keep-alive ${plist}: launchctl bootout gui/$(id -u) ${plist}, then delete the file`,
  detachFactoryKeepAliveUnreadable: (plist: string) => `keep-alive ${plist} cannot be read, so whether it names the factory cannot be told: fix or remove it`,
  detachRefusedBesideUnremovable: `BREACH FAILED // BESIDE STUCK: a path the factory deployed beside this repository could not be removed; the repository and its attach record are untouched; free it, then run ${constructCommand('detach')} again`,
  detachRefusedOriginalCopy: 'BREACH FAILED // PRE-IMAGE LOST: the copy of .claude/settings.local.json that attach kept is missing, is not the file attach read, or is not where attach keeps it; nothing was changed, the copy stays as the witness',
  detachSettingsEntry: '.claude/settings.local.json commit guard entry',
  detachEntryRemoved: (file: string) => `guard entry cut out of ${file}; the file stays`,
  detachOriginalRestored: (file: string) => `${file} put back as attach found it: the original bytes came back`,
  detachRefusedIndexV4: 'BREACH FAILED // INDEX V4: .git/index is version 4 (prefix-compressed names) and cannot be read here',
  detachRefusedSplitIndex: 'BREACH FAILED // SPLIT INDEX: .git/index carries a link extension and cannot be read here',
  detachRefusedSparseIndex: 'BREACH FAILED // SPARSE INDEX: .git/index carries an sdir extension and cannot be read here',
  detachRefusedObjectFormat: 'BREACH FAILED // UNKNOWN OBJECT FORMAT: extensions.objectFormat in .git/config is neither sha1 nor sha256',
  detachPresentOnDisk: 'on disk',
  detachAbsentOnDisk: 'not on disk',
  detachAdopted: (target: string) => `adopted by the net: ${target} is tracked now; left as yours`,
  detachAlreadyAbsent: (target: string) => `already gone: ${target}`,
  detachLeftBehind: (target: string) => `left behind: ${target} was not written by attach`,
  detachBookkeeping: 'Not counted: the record .construct/attach.json, .construct/ once empty if attach created it, and the exclude block in .git/info/exclude.',
  detached: (count: number) => `JACKED OUT // NETRUN CLOSED. ${count} paths wiped.`,
  detachGoes: 'JACKING OUT TAKES EVERYTHING THE NET BROUGHT // run evidence, the window\'s handoff, archive and decisions included:',
  detachGoesEntry: (target: string, paths: number) => `${target}  ${paths} path${paths === 1 ? '' : 's'}`,
  detachGoesFiles: (count: number) => `${count} recorded and runtime file${count === 1 ? '' : 's'} in the repository`,
  detachGoesTotal: (count: number) => `${count} path${count === 1 ? '' : 's'} to wipe.`,
  detachConfirm: 'Jack out and wipe these paths?',
  detachNeedsTerminal: 'No terminal to confirm the wipe; pass --yes to jack out without asking.',
  detachAborted: 'JACK-OUT CALLED OFF // nothing was wiped.',
  mutateApplied: (id: string, file: string) => `ICE CRACKED // ${id} jacked into ${file}.`,
  mutateApplyNext: (id: string) => `Run the suite and hand its report to: ${constructCommand('mutate', 'judge')} --id ${id} --report <file> --format vitest-json (Vitest's --reporter=json --outputFile=<file>) or --format junit-xml`,
  mutateRefusedNoBaseline: `BREACH FAILED // NO GREEN BASELINE: run the suite green with the JSON reporter and record it with ${constructCommand('mutate', 'judge')} --baseline --report <file>`,
  mutateRefusedUnsafeId: (id: string) => `BREACH FAILED // BAD ID: ${id} cannot name a record under .construct/mutations/`,
  mutateRefusedFromUnreadable: (from: string) => `BREACH FAILED // NO BRIEF: ${from} cannot be read`,
  mutateRefusedUnknownId: (id: string) => `BREACH FAILED // UNKNOWN MUTATION: no line of --from starts with ${id}`,
  mutateRefusedDuplicateId: (count: string) => `BREACH FAILED // ID CLASH: ${count} lines of --from carry this id`,
  mutateRefusedMalformedLine: (why: string) => `BREACH FAILED // LINE UNREADABLE: ${why}`,
  mutateRefusedEditLine: 'BREACH FAILED // PROSE, NOT CODE: the line says edit:, written before the code existed; rewrite it as find: `old` → `new`',
  mutateRefusedRecordExists: (id: string) => `BREACH FAILED // ALREADY JACKED IN: .construct/mutations/ still holds ${id}; judge it, or restore it by hand from its .orig copy`,
  mutateRefusedOutsideDir: (file: string) => `BREACH FAILED // OUTSIDE THE NET: ${file} is not a file under --dir`,
  mutateRefusedFileMissing: (file: string) => `BREACH FAILED // NO TARGET: ${file} does not exist`,
  mutateRefusedChangedAfterBaseline: (file: string) => `BREACH FAILED // STALE BASELINE: ${file} changed after the green run; run the suite again and record a new baseline`,
  mutateRefusedFindCount: (count: string) => `BREACH FAILED // FIND NOT UNIQUE: the find text occurs ${count} times, not once`,
  mutateBaselineRecorded: (tests: number) => `BASELINE LOCKED // ${tests} tests green.`,
  mutateRefusedNoMode: 'NO SIGNAL: judge takes --report and exactly one of --id <id> or --baseline',
  mutateRefusedReportUnreadable: (why: string) => `NO SIGNAL: ${why}`,
  mutateRefusedReportRed: (count: string) => `NO BASELINE // ${count} failures in the report: the baseline has to be green`,
  mutateRefusedReportEmpty: 'NO BASELINE // the report holds no test',
  mutateRefusedReportNoTest: 'NO VERDICT // no test ran in the report (the file is restored)',
  mutateRefusedNoRecord: (id: string) => `NO SIGNAL: .construct/mutations/ holds no record of ${id}`,
  mutateRefusedNamedTestMissing: 'NO VERDICT // the named test is not in the report (the file is restored)',
  mutateRefusedNamedTestAmbiguous: (count: string) => `NO VERDICT // ${count} tests in the report carry the named file, describe path and title (the file is restored)`,
  mutateRefusedNamedTestSkipped: 'NO VERDICT // the named test was skipped in the report: a witness that cannot fail proves nothing (the file is restored)',
  mutateHardFileChanged: (file: string) => `FLATLINE // ${file} is not what mutate wrote: someone else edited it, so it was not touched`,
  mutateHardCopyUnreadable: (file: string) => `FLATLINE // the copy of ${file} is missing or not the original, so it was not restored`,
  mutateHardRestoreFailed: (file: string) => `FLATLINE // ${file} could not be restored byte for byte`,
  mutateCopyKept: (copy: string) => `The original stays at ${copy}, with its record; a second apply of this id refuses until you restore it by hand.`,
  mutateRestored: (file: string) => `${file} restored byte for byte from the copy.`,
  mutateNoWitness: (why: string) => `NO WITNESS // ${why}`,
  mutateNamedRed: 'The named test turned red.',
  mutateOtherRed: 'A test other than the named one turned red:',
  mutateNothingRed: 'Nothing turned red: the criterion does not tell the implementation apart.',
  mutateGreenHeld: 'Nothing turned red, as predicted.',
  mutateMatched: 'PREDICTION HELD.',
  mutateUnmatched: 'PREDICTION MISSED.',
  mutateFileFailedToRun: '(the file failed to run)',
  mutateRestsOn: (report: string, startedAt: string) => `The verdict rests on ${report}, a report that started at ${startedAt}; construct did not see the run.`,
  mutateRefusedBadCard: (card: string) => `NO SIGNAL: --card ${card} is not a card number (#<n> or <n>); the file was not touched`,
  mutateRefusedNoBus: `NO SIGNAL: --card records its verdict in the bus, and this run has none; run it as ${pnpmCommand('mutate', 'judge')}. The file was not touched`,
  mutateRefusedCardRequired: (card: string) => `NO SIGNAL: this shift runs card #${card}; pass --card ${card} so the verdict is journaled. The file was not touched`,
  mutateJournaled: (bus: string) => `Verdict recorded in the bus ${bus}.`,
  ...BOARD_TABS_LORE,
  boardMikoChip: 'HIJACK',
  boardMikoWhere: (hijacked: boolean, path: string) => `${hijacked ? 'breached' : 'own repo'} ${path}`,
}

export const PLAIN_LORE: Lore = {
  ...EXPECT_LORE,
  boardAgentsLine: (count: number, largest: string, limit: string) => `CRAWLERS ${count} · top spend ${largest} / ${limit} cap`,
  boardWindowRole: 'window',
  boardWindowName: 'Miko',
  expectNoneRaisedBy,
  expectRoleForecast,
  expectRoleMinutes,
  expectRoleMinutesNotRecorded,
  subtitle: (version: string) => `mikoshi-construct v${version}`,
  johnnyWakeUp: 'Wake up, Netrunner. We have a repository to build.',
  soulkiller: 'Inspecting repository...',
  soulkillerDetail: 'Detecting stack and layout...',
  phaseScan: 'Repository scan complete',
  phaseConfigure: 'Configuration',
  phaseMaterialize: 'Writing baseline',
  phaseOnline: 'Done',
  materializeAi: 'Writing AI agent instructions...',
  materializeContracts: 'Writing architecture and contracts...',
  materializePolicies: 'Writing lint and security policies...',
  askPreset: 'Preset',
  askAi: 'AI agents',
  askName: 'Project name',
  askReview: 'Add the Claude code-review workflow on pull requests? (label-triggered, needs a CODE_REVIEW_API_KEY secret)',
  askLanes: 'How many parallel lanes?',
  presetUnavailable: 'not available yet in this version',
  nameInvalid: 'lowercase letters, digits, "-", "." and "_" only',
  lanesInvalid: 'a whole number of lanes, 1 or more',
  cancelled: 'Cancelled. Nothing was written.',
  needsTerminal: 'No terminal for the interactive flow; pass --yes (and --preset) to run non-interactively.',
  sayNeedsWords: `No words given: run ${constructCommand('say')} "<your words>"; nothing was written.`,
  ownerSaid: (file: string) => `Said into the owner channel: ${file}`,
  limitQuietInvalid: (given: string | undefined) => `--quiet takes on or off${given === undefined ? '' : `, not ${given}`}: run ${constructCommand('limit')} --quiet on|off; nothing was written.`,
  limitQuietWritten: (quiet: boolean, file: string) => `Quiet is ${quiet ? 'on' : 'off'} in ${file}; the other machine limits there are unchanged.`,
  limitInvalid: (flag: string, given: string) => `--${flag} does not take ${given === '' ? 'an empty value' : given}: run ${constructCommand('limit')} --${flag} <value>; nothing was written.`,
  limitWritten: (changes: readonly string[], file: string) => `Wrote ${changes.join(', ')} to ${file}; each change is an event on the bus.`,
  limitChange: (key: string, was: string | null, became: string) => `${key} ${was ?? 'default'} → ${became}`,
  limitNeedsBus: (command: string) => `A limit change is recorded on the bus and this command has no bus wired; run ${command} instead. Nothing was written.`,
  boardConfigTree: CONFIG_TREE_WORDS,
  runRecorded: (outcome: 'bus' | 'file' | 'present' | 'refused' | 'needsBus', detail: string) => ({ bus: `Run recorded as one ladder.run event in ${detail}.`, file: `Run recorded as one line in ${detail}; no bus is wired here.`, present: `Run already recorded: ${detail} holds this exact ladder.run event; nothing new was written.`, refused: `Run not recorded (${detail}): a run record is one JSON object with only the fields step 4 of /implement names; nothing was written.`, needsBus: `Run not recorded: a bus is wired at ${detail}, and the published CLI does not write to a bus; run construct-intake run-record with the same record. Nothing was written.` })[outcome],
  unknownFlag: (flags: string[]) => `Unknown ${flags.length === 1 ? 'flag' : 'flags'}: ${flags.join(', ')} ${flags.length === 1 ? 'is' : 'are'} not part of this command; nothing was written.`,
  initRefusedForeignStack: (preset: string, stack: string, manifests: string[]) => `Refused: --preset ${preset} is a ${stack} preset, and this directory has ${manifests.join(', ')} and no package.json; nothing was written.`,
  initRefusedAttached: `Refused: this repository is attached (.construct/attach.json is here); run \`${constructCommand('detach')}\` first.`,
  confirm: 'Write these files?',
  dryRun: 'Dry run — nothing was written.',
  sampleOmitted: 'Sample sources omitted: the directory is not empty. Discovery maps what is already here.',
  unknownStructure: 'Unrecognized project structure. Choose a target directory with --dir.',
  glitch: 'WARNING',
  flatlined: 'ERROR',
  stable: 'OK',
  doctorAttached: 'Attached (no construct.json).',
  doctorAttachedHarness: (command: string, state: string) => `Harness \`${command}\` reads ${state}.`,
  doctorAttachedNoHarness: `Harness: none \u2014 not covered. No command verifies a change here; to name one, run ${constructCommand('detach')}, then ${constructCommand('attach')} --harness "<command>".`,
  doctorAttachedVersions: (attached: string | null, installed: string) => `Attached version ${attached ?? 'unknown'}; installed version ${installed}.`,
  doctorCarriersStale: (attached: string, installed: string) => `The carriers are stale: ${attached} wrote them, ${installed} is installed. Run ${constructCommand('attach', '--upgrade')}; it rewrites them and nothing else.`,
  doctorCarriersUnknown: `The version of the carriers is unknown: this record predates the attached version. Run ${constructCommand('attach', '--upgrade')}; it rewrites the carriers and records it.`,
  doctorCarriersAhead: (attached: string, installed: string) => `The carriers are newer than this CLI: ${attached} wrote them, ${installed} is installed. Update the CLI, not the carriers: npm i -g mikoshi-construct@latest.`,
  discoveryIncomplete: 'Discovery incomplete.',
  provenance: 'Discovery provenance',
  stillConstructAuthored: (count: number) => `Unchanged since discovery wrote them: ${count} marker${count === 1 ? '' : 's'} nobody has stood behind yet.`,
  ownerAuthored: (count: number) => `Edited since the sha was recorded: ${count} marker${count === 1 ? '' : 's'} now reading as yours rather than the construct's.`,
  noProvenanceRecorded: (count: number) => `No provenance recorded: ${count} marker${count === 1 ? '' : 's'} with nothing recorded to compare a body against.`,
  provenanceUnreadable: (count: number) => `Recorded but unreadable: ${count} marker${count === 1 ? '' : 's'} whose body could not be read here.`,
  baselineCurrent: 'The baseline reads back what today\'s templates produce.',
  baselineMoved: (count: number) => `The baseline moved on: ${count} recorded path${count === 1 ? '' : 's'} a sync would add or update \u2014 run \`${constructCommand('sync')}\`.`,
  baselineGapUnknown: `What a sync would add or update cannot be established from this manifest: run \`${constructCommand('sync')}\`.`,
  enforcement: 'Enforcement',
  typecheckCaveat: 'Typecheck cannot carry this stack alone.',
  harnessCoverageUnknown: (command: string) => `Harness coverage unknown: nothing observed \`${command}\` running this repository's own verification surface. It needs a harness-covers-target claim and a report newer than the surface.`,
  harnessDoesNotCover: (command: string) => `Harness does not cover this repository: the report shows \`${command}\` ran none of its own verification surface. A green run here verified something else.`,
  uncollectedTests: 'Tests the record carries and the runner does not collect.',
  unreadableFiles: 'Files the record names that could not be read: they are neither missing nor modified, and nothing is said about them.',
  executesNothing: 'doctor executes nothing from the repository it inspects, so it does not speak about whether the harness passes.',
  verdictHeld: (mechanism: string) => mechanism,
  verdictUnsupported: (mechanism: string, doesNotHold: readonly [string, ...string[]]) => `expects ${mechanism} \u2014 no longer matching: ${doesNotHold.join(', ')}`,
  verdictUnevaluable: (mechanism: string, unevaluable: readonly [string, ...string[]]) => `expects ${mechanism} \u2014 could not be read here, so nothing is said about it: ${unevaluable.join(', ')}`,
  verdictNothingNamed: (mechanism: string) => `expects ${mechanism} \u2014 no fact is named under it, so nothing was read`,
  enforcementNoModel: 'There is no construct.model.json here: nothing was read, so nothing is known about what this repository claims \u2014 which is not a reading that nothing is enforced.',
  enforcementNoClaim: 'construct.model.json names no claim: it was read and it asserts nothing about this repository \u2014 which is not a reading that nothing is enforced.',
  hypotheses: 'Hypotheses',
  hypothesisHeld: (statement: string) => statement,
  hypothesisUnsupported: (statement: string, doesNotHold: readonly [string, ...string[]]) => `reads ${statement} \u2014 no longer matching: ${doesNotHold.join(', ')}`,
  hypothesisUnevaluable: (statement: string, unevaluable: readonly [string, ...string[]]) => `reads ${statement} \u2014 could not be read here, so nothing is said about it: ${unevaluable.join(', ')}`,
  hypothesisNothingNamed: (statement: string) => `reads ${statement} \u2014 no fact is named under it, so nothing was read`,
  hypothesisUncommittedEvidence: '\u2014 the evidence under it carried uncommitted changes when it was read, so no commit holds the bytes it stands on',
  hypothesesNoModel: 'There is no construct.model.json here: nothing was read, so nothing is known about what this repository was taken to be.',
  hypothesesNoneNamed: 'construct.model.json names no hypothesis: it was read and it holds nothing open about this repository \u2014 which is not a reading that everything is settled.',
  youAreHereUnsupported: (claimId: string, stage: string, [first, ...rest]: readonly [string, ...string[]]) => `You are here: ${claimId} \u2014 ${stage} unsupported: ${first} no longer matches${andMore(rest)}`,
  youAreHereUnevaluable: (claimId: string, stage: string, [first, ...rest]: readonly [string, ...string[]]) => `You are here: ${claimId} \u2014 ${stage} unknown: ${first} could not be read${andMore(rest)}, so nothing is said about it`,
  youAreHereNothingNamed: (claimId: string, stage: string) => `You are here: ${claimId} \u2014 ${stage} unknown: no fact is named under it, so nothing was read`,
  youAreHereNone: 'You are here: no claim stops before the end of its chain',
  youAreHereNoClaim: 'You are here: construct.model.json carries no claim, so there is none to place',
  youAreHereNoModel: 'You are here: nowhere to place you \u2014 there is no construct.model.json, so nothing is known about claims',
  wireHarness: 'Existing configs were kept, so the harness is not wired in yet. /construct-discover does this first; by hand:',
  wireHarnessSteps: ['tsconfig: include scripts/**/*.ts; vitest: include scripts/tests/**/*.test.ts', 'package.json: make the quality script run composition:check (and contracts:check when there is a contract)'],
  costMeasuredBy: (version: string) => `Measured by construct v${version} \u2014 quote the version with every figure taken from here.`,
  costUnsupported: (runtime: string) => `The ${runtime} runtime does not expose per-run token usage.`,
  costEmpty: 'No /implement runs recorded here yet.',
  costKeyMismatch: (key: string) => `Runs for this repository were recorded under another path. Looked up: ${key}`,
  costKeyUnknown: (key: string) => `Runs may be recorded under another path — the evidence is not conclusive. Looked up: ${key}`,
  turnsNotRecorded: (file: string) => `Turn journal: not recorded \u2014 ${file} is absent, so no turn of any session was measured here.`,
  turnsCounts: (turns: number, sessions: number, main: string, subagents: string, unmeasured: number, unread: number, gaps: number) => `Turn journal, written by hooks: ${turns} turns, ${sessions} sessions, ${main} main-thread and ${subagents} subagent tokens without cache reads, ${unmeasured} unmeasured, ${unread} unread, ${gaps} gaps.`,
  costRunTotal: (tokens: string, calls: number, inputEquivalent: string) => `total ${tokens} tokens without cache reads (input, cache writes and output) in ${calls} calls \u2248 ${inputEquivalent} input-equivalent`,
  costRunsTotal: (runs: number, tokens: string, calls: number, inputEquivalent: string, cacheWrite: number, cacheRead: number, output: number) => `${runs} runs: ${tokens} tokens without cache reads (input, cache writes and output) in ${calls} calls \u2248 ${inputEquivalent} input-equivalent (cache-write \u00D7${cacheWrite}, cache-read \u00D7${cacheRead}, output \u00D7${output})`,
  turnsMalformed: (count: number) => `${count} turn journal line${count === 1 ? '' : 's'} could not be read.`,
  ledgerCounts: (runs: number, agents: number, failures: number, tokens: string) => `Ledger (a skill step writes it, nothing enforces it): ${runs} runs, ${agents} agents, ${failures} unfinished, ${tokens} tokens.`,
  ledgerMalformed: (count: number) => `${count} ledger line${count === 1 ? '' : 's'} could not be read as a run record.`,
  ledgerDrift: (entriesWithoutSession: number, sessionsWithoutEntry: number, unjoinable: number) => `Ledger against the runtime: ${entriesWithoutSession} entries with no session, ${sessionsWithoutEntry} sessions with no entry, ${unjoinable} entries with no run id.`,
  ledgerEntryWithoutSession: 'logged as a run, no session behind it',
  ledgerSessionWithoutEntry: 'ran, never logged',
  costCheapTitle: (taskClass: string) => `cost \u00B7 cheap ${taskClass}`,
  costCheapContract: (taskClass: string, shiftRoot: string, windowJournal: string) => `finished cheap tasks of class ${taskClass} in the shift journals under ${shiftRoot} and the window journal ${windowJournal}`,
  costCheapForecast: (tokens: string, minutes: number, taskClass: string, n: number) => `tokens \u2248 ${tokens} from Claude Code shift and window sessions (input, cache writes and output; cache reads left out), minutes \u2248 ${minutes} \u2014 class ${taskClass}, n=${n}, median`,
  costCheapNone: (taskClass: string, n: number, minimum: number) => `none: ${n} finished cheap task${n === 1 ? '' : 's'} of ${taskClass} from Claude Code shift and window sessions with every session readable, fewer than ${minimum}, so no forecast`,
  costCheapAction: (tasks: number, counted: number, projectsDir: string, notes: string[]) => `read ${tasks} finished task${tasks === 1 ? '' : 's'} of the class; ${counted} with every session in ${projectsDir}${notes.length === 0 ? '' : `; ${notes.join('; ')}`}`,
  costCheapResultForecast: 'forecast for the next task of this class',
  costCheapResultNone: 'no forecast for this class',
  costCheapNoTasksTitle: 'cost \u00B7 cheap',
  costCheapNoTasksContract: (shiftRoot: string, windowJournal: string) => `finished cheap tasks in the shift journals under ${shiftRoot} and the window journal ${windowJournal}`,
  costCheapNoTasksExpect: (shiftRoot: string, windowJournal: string) => `none: finished cheap tasks not recorded in ${shiftRoot} or ${windowJournal}`,
  costCheapNoTasksAction: (shiftRoot: string, windowJournal: string) => `read ${shiftRoot}/*/shift.jsonl and ${windowJournal}`,
  graphNothingDrawn: (reading: string) => reading,
  syncTitle: 'Sync report',
  syncClasses: 'Classes',
  syncClassMeaning: {
    'add': 'not in the tree; the templates produce it',
    'update': 'the construct owns this and the template moved on',
    'conflict': 'yours \u2014 you wrote or changed it; sync never touches these',
    'unknown': 'which template variant wrote this block cannot be established; you changed nothing, and sync writes nothing here',
    'removed': 'you deleted it; sync never puts it back',
    'orphaned': 'the construct wrote it once and no longer produces it; it is yours now',
    'moved': 'the construct wrote it, it is unchanged since, and today it is written under a new path; --apply removes it and writes the new one',
    'keep': 'already what the templates produce',
    'foreign': 'never ours',
    'block-edited': 'the construct block differs from the block the last write recorded \u2014 someone edited it; sync never touches it',
    'record-vars-edited': 'the block is what the last write recorded, but the vars in construct.json differ from the vars it was written with \u2014 the record was edited; sync never touches it',
    'template-moved-on': 'the block and the vars are what the last write recorded, and today\'s template renders differently from them',
  },
  syncMergedKeys: (keys: string[]) => `keys: ${keys.join(', ')}`,
  syncMergedNotWritten: 'A merged target is reported by its keys and never rewritten: no merge-json file is written in this version.',
  syncWriteEffect: SYNC_WRITE_EFFECT,
  syncVariantUnknown: (shape: string) => `no record of the variant that wrote it and no rendering matches the recorded hash; the shape reads like the ${shape} variant, which is a guess and never enough to write on`,
  syncRecordPredatesBlockFields: 'construct.json predates the fields that would answer (the recorded block sha and vars snapshot of manifest version 6); run the construct again to record them',
  syncApplyUnknown: 'Variant unknown',
  syncNothingToWrite: 'Nothing to write: the replay reads back what the tree already carries.',
  syncPending: (count: number) => `${count} path${count === 1 ? '' : 's'} can be written: run \`${constructCommand('sync', '--apply')}\`.`,
  syncApplyTitle: 'Sync apply',
  syncApplyWritten: 'Written',
  syncApplyRetired: 'Removed, the new path written in their place',
  baselineMovedToSuccessor: (files: string[]) => `${files.length === 1 ? 'A recorded baseline file is' : `${files.length} recorded baseline files are`} gone from the old path and present at the new one (${files.join(', ')}); not missing: sync --apply records the new path, or the old record stays until then`,
  factoryFilesMissing: (files: string[]) => `The factory reads ${files.length === 1 ? 'a file' : `${files.length} files`} this repository does not carry (${files.join(', ')}). Run: ${constructCommand('sync', '--apply')}`,
  factoryChecklist: (bus: string) => `Factory start check (bus ${bus})`,
  factoryGoes: 'goes        ',
  factoryStalls: 'does not go ',
  factoryItem: {
    'factory-files': 'every file the factory reads is in the repository',
    'factory-hooks': 'settings.json carries the eddies guard, prompt and window heartbeat hooks',
    'pnpm-floor': 'packageManager pins pnpm at or above the mikoshi floor',
    'pnpm-store-ignored': '.gitignore ignores .pnpm-store/',
    'card-permissions': '.claude/settings.local.json widens no card-session permission: it carries no permissions.allow, permissions.additionalDirectories, permissions.defaultMode or sandbox beyond the one exclusion of the browser lab; move them to ~/.claude/settings.json, which card sessions do not read',
    'role-environment': 'every role takes its first step in the environment the product writes, not in your user settings: the window reads its handoff, runs miko watch --once and commits in a branch; launch and answer commit in the card tree; review reads it. A red line names the role and the step its sandbox refuses; sync --apply writes the environment into .claude/settings.json',
    'browser-lab-roles': 'browser-lab starts outside the sandbox in every role that calls it (window, launch, answer): the installed absolute command is excluded from the sandbox where that role reads it. A red line names the role where it does not start; sync --apply writes the exclusion',
    'gh-account': 'gh calls of the nodes and launched card sessions run as the GitHub account the factory recorded; a Run line here warns that gh is switched to another one, and ladder and answer sessions and the pushes of the nodes still follow it: run it to put them and your own gh commands back on this repository',
    'window-live': 'a window heartbeat is fresh on the bus',
    'window-continue': 'the last STATUS: line of the window handoff is CONTINUE; write the handoff with STATUS: CONTINUE once the window may go on without the owner',
    'live-merge': 'allow-live merge is in force',
    'live-update': 'allow-live update is in force',
  },
  factoryRun: (command: string) => `Run: ${command}`,
  factoryRefusedRoles: (label: string, refused: string[]) => `${label}. Refused: ${refused.join('; ')}`,
  factoryVerdict: (goes: boolean, stalled: number) => goes ? 'The factory goes.' : `The factory does not go: ${stalled} item${stalled === 1 ? '' : 's'} red.`,
  syncApplyRefused: 'Left to you',
  syncApplyWrote: (count: number) => `${count} path${count === 1 ? '' : 's'} written. The manifest records the owned view of each of them.`,
  syncApplyNothingWritten: 'Nothing written: the tree already carries what the construct owns.',
  syncApplyLeftToYou: (count: number) => `${count} path${count === 1 ? '' : 's'} the record cannot prove the construct owns. Yours to carry across.`,
  syncVersionGap: (from: string, to: string) => `Materialized by construct ${from}, read by ${to}.`,
  syncNoManifest: `No construct.json here. Run \`${constructCommand('init')}\` first.`,
  written: (applied: number, changed: number) => `${applied} file${applied === 1 ? '' : 's'}, ${changed} changed`,
  recordAnswered: (names: string[]) => `${names.join(', ')} came from the construct.json already here, so ${names.length === 1 ? 'it was' : 'they were'} not asked again. A flag overrides ${names.length === 1 ? 'it' : 'them'}.`,
  recordCarriedOver: (carried: number, added: number) => `Carried over ${carried} record${carried === 1 ? '' : 's'} from the construct.json already here; added ${added}.`,
  policyGainedKeys: (added: { dir: string, allowed: string[] }[]) => `allowedWorkspaceImports gained ${policyEntries(added)}. eslint.config.mjs is not rewritten by this run, so it still carries the policy recorded before it; \`${constructCommand('sync', '--apply')}\` would write the new one into that file.`,
  recordVarsChanged: (changed: { name: string, from: string, to: string }[]) => `This run changed ${changed.map(entry => `${entry.name} (${entry.from} -> ${entry.to})`).join(', ')} in the record; the recorded hashes were taken with the old value${changed.length === 1 ? '' : 's'}.`,
  recordFactsRetained: (facts: string[], entries: string[]) => `Kept ${facts.length} construct-authored fact${facts.length === 1 ? '' : 's'} this preset no longer makes, because ${entries.join(', ')} still ${entries.length === 1 ? 'stands' : 'stand'} on ${facts.length === 1 ? 'it' : 'them'}.`,
  recordClaimNotBorn: (claimId: string, [first, ...rest]: readonly [string, ...string[]]) => `Did not record the claim ${claimId}: ${first} does not carry what this preset expects${andMore(rest)}, so nothing is claimed about it here.`,
  recordAhead: (record: string, field: string, found: number, understood: number) => `${record} declares ${field} ${found}, and this binary understands ${understood}. Nothing was read and nothing was written: upgrade the CLI (npx mikoshi-construct@latest) and run this again.`,
  modelIsWrittenByInit: `One is written by \`${constructCommand('init')}\`, which is additive and overwrites nothing it does not own. Nothing forces you to have one.`,
  atlasNothingInterpreted: 'No part is named in the model yet: run /construct-atlas, or /construct-discover and then this again, and the agent names the parts; until then the picture shows the parts the code itself declares.',
  atlasNothingInterpretedAttached: 'No part is named in the model yet: run /construct-atlas, or /attached-discover and then this again, and the agent names the parts; until then the picture shows the parts the code itself declares.',
  atlasPageWritten: (target: string) => `Wrote${target}: one self-contained file, no network, open it from disk.`,
  atlasRefusedUnconstructed: `Refused: this repository has neither a construct.json from \`${constructCommand('init')}\` nor an attach record. Run \`${constructCommand('attach')}\` first, then run this again; nothing was written.`,
  intakeRefusedAdmitWithDraft: 'Refused: --admit takes a card already parked, and --draft with --taken slices new ones; run them separately. Nothing was written.',
  intakeRefusedNoDraft: 'Refused: --draft names the sliced cards as JSON, a file or - for stdin. Nothing was written.',
  intakeRefusedNoTaken: 'Refused: --taken names the pull request and issue numbers, a file or - for stdin, because card numbers are shared with them. Nothing was written.',
  intakeRefusedBothFromStdin: 'Refused: --draft and --taken cannot both read stdin. Nothing was written.',
  intakeRefusedUnreadable: (why: string) => `Refused: ${why}. Nothing was written.`,
  intakeRefusedInvalidTestPattern: 'Refused: a witness passes vitest a -t that does not compile as a regular expression, so it can never exit 0. Nothing was written:',
  intakeRefusedSharedCodeMask: 'Refused: a ** mask in touches covers shared factory code and would serialize every card that touches it; list the files the change edits. Nothing was written:',
  intakeRefusedInvalid: 'Refused: the draft does not slice into valid cards. Nothing was written:',
  intakeWritten: (file: string, card: string) => `Wrote ${file}: ${card}`,
  intakeUnclear: (count: number, who: string) => `${count} unclear field${count === 1 ? '' : 's'} marked in the card; it stays with who: ${who} until a person settles them.`,
  intakeCorrected: (text: string) => `corrected: ${text}`,
  intakeCorrections: (count: number) => `${count} field${count === 1 ? '' : 's'} corrected against the repository and the grammar; the card is parked only once a person confirms them.`,
  intakeConfirmed: (count: number, autoConfirm: boolean, inBus: boolean, windowShard: string | null) => `${count} field${count === 1 ? '' : 's'} corrected against the repository and the grammar; ${confirmedByLine(autoConfirm, windowShard)}, and recorded in the ${inBus ? 'bus' : 'journal'}.`,
  intakeAwaitingCard: (card: string, whole?: string) => (whole === undefined ? `Held: ${card}` : `Whole: ${card} (whole: ${whole})`),
  intakeAwaiting: (parking: string, token: string) => `Nothing was written to ${parking}: the corrections above wait for a person. Run again with --confirm ${token} to park the cards as shown, or with --auto-confirm to accept corrections in advance.`,
  intakeAdmitNeedsBus: 'Not admitted: a bus exists on this machine, but this entry cannot write card.admitted to it, and task:start would refuse the card. Nothing was written; run construct-intake --admit instead.',
  intakeDraftNeedsBus: 'Not parked: a bus exists on this machine, but this entry cannot write card.admitted to it, and task:start would refuse the card. Nothing was written; run construct-intake with the same flags instead.',
  intakeConfirmStale: 'Not confirmed: --confirm names a different list of corrections than this run holds. Nothing was written; confirm the list below.',
  intakeDryRun: (parking: string) => `Dry run: nothing was written to ${parking}.`,
  intakeAdmitted: (file: string, card: string, inBus: boolean) => inBus
    ? `Admitted ${file}: ${card}. Its card.admitted is in the bus, so task:start and the shift take it.`
    : `Admitted ${file}: ${card}. Its intake line is in the journal; no bus is wired to this run, so no card.admitted was written.`,
  intakeAlreadyAdmitted: (file: string, card: string, inBus: boolean) => inBus
    ? `Already admitted ${file}: ${card}. Its card.admitted is in the bus, so task:start and the shift take it.`
    : `Already admitted ${file}: ${card}. The journal holds its intake line; no bus is wired to this run, so nothing was written.`,
  intakeAdmittedEvent: (event: number) => `card.admitted event ${event}`,
  intakeMoved: (from: string, to: string, event: string) => `Moved ${from} to ${to}. The bus holds the move as ${event}; the card is unchanged.`,
  intakeMoveRecordedInPlace: (file: string, event: string) => `${file} is already in that directory. The bus holds the move as ${event}; the file was not moved.`,
  intakeMoveNotFound: (id: number) => `Refused: #${id} is in no parking directory under the root. Nothing was written.`,
  intakeMoveAmbiguous: (id: number, paths: string) => `Refused: #${id} is parked in more than one place: ${paths}. Nothing was written.`,
  intakeDropRepointed: (card: number, dropped: number, children: string) => `#${card} now depends on ${children} instead of the dropped #${dropped}.`,
  intakeDropLeavesDependents: (dropped: number, cards: string) => `Refused: ${cards} depend on #${dropped}, and no slice of #${dropped} takes them over (names them in its blocks without depending on them), so they would wait for a card that never merges. Re-point their depends with an amend first. Nothing was written.`,
  intakeMoveNeedsBoth: 'Refused: --move and --to go together, with no --draft, --taken or --admit. Nothing was written.',
  intakeMoveNeedsTheBus: 'Refused: a move is held only by the bus, and this entry has none; run construct-intake --move. Nothing was moved.',
  intakeMoveTargetOutside: (to: string) => `Refused: --to ${to} is not the parking root (.) or one directory directly under it. Nothing was moved.`,
  intakeAmended: (file: string, card: string, inBus: boolean) => inBus
    ? `Amended ${file}: ${card}. Its card, task text or witnesses differ from what was admitted, so a new card.admitted with source amend is in the bus.`
    : `Amended ${file}: ${card}. Its card, task text or witnesses differ from what the journal admitted, so a new intake line with source amend is in the journal.`,
  intakeAdmitUnclear: (count: number) => `${count} unclear field${count === 1 ? '' : 's'} marked in the card; who is left as the card states it.`,
  intakeAdmitAwaiting: (file: string, token: string) => `${file} is unchanged and has no intake line: the corrections above wait for a person. Run again with --confirm ${token} to admit the card as shown, or with --auto-confirm to accept corrections in advance.`,
  intakeAdmitDryRun: (file: string) => `Dry run: ${file} is unchanged and no intake line was written.`,
  intakeAdmitWaiting: (file: string, card: string, depends: string, inBus: boolean) => inBus
    ? `Not admitted yet ${file}: ${card}. It depends on ${depends}, not merged yet, so it stays parked and a card.waiting naming them is in the bus. Run --admit again once they merge.`
    : `Not admitted yet ${file}: ${card}. It depends on ${depends}, not merged yet, so it stays parked; no bus is wired to this run, so nothing was written. Run --admit again once they merge.`,
  intakeAdmitWaitingDryRun: (file: string, card: string, depends: string) => `Dry run: ${file}: ${card} depends on ${depends}, not merged yet, so --admit would leave it parked and write a card.waiting. Nothing was written.`,
  intakeAdmitDowngrade: (file: string, card: string, witnesses: number, inBus: boolean) => inBus
    ? `Not admitted ${file}: ${card}. The amend removes, or drops red on main from, ${witnesses} admitted witness${witnesses === 1 ? '' : 'es'}, so the admitted body stands and an owner wait for the downgrade is in the bus. Run --admit again once the owner records the decision below.`
    : `Not admitted ${file}: ${card}. The amend removes, or drops red on main from, ${witnesses} admitted witness${witnesses === 1 ? '' : 'es'}, so the admitted body stands; no bus is wired to this run, so nothing was written. Run --admit again once the owner records the decision below.`,
  intakeAdmitDowngradeDryRun: (file: string, card: string, witnesses: number) => `Dry run: ${file}: ${card} lowers ${witnesses} admitted witness${witnesses === 1 ? '' : 'es'}, so --admit would leave the admitted body standing and open an owner wait. Nothing was written.`,
  intakeAdmitDowngradeAction: (cardId: number, action: string) => `The owner allows it with ${pnpmCommand('owner:answer')} #${cardId} "${action}"`,
  notCarried: 'Not claimed here: this preset can make these and this repository does not carry them. They have no level, because nothing is enforced by a claim that was never made.',
  notCarriedDoesNotHold: (claimId: string, target: string) => `  ${claimId} \u2014 ${target} does not carry what it would stand on.`,
  notCarriedUnevaluable: (claimId: string, target: string) => `  ${claimId} \u2014 ${target} could not be read, so whether it would stand cannot be determined.`,
  notCarriedEveryFactHolds: (claimId: string) => `  ${claimId} \u2014 every fact it would stand on holds; \`${constructCommand('init')}\` would record it.`,
  notCarriedSourcesOmitted: (claimId: string) => `  ${claimId} \u2014 every fact it would stand on holds, but the construct never wrote the sample sources it stands on into this repository, and it writes those only into an empty directory; no run here records it.`,
  askHarnessCandidate: (count: number) => `Use 1 as the harness? yes / no / a number (1\u2013${count})`,
  harnessCandidateInvalid: (count: number) => `Answer yes, no or a number from 1 to ${count}.`,
  attachHarnessCandidates: 'Harness candidates read from this repository (tests first; lint is never proposed):',
  attachHarnessCandidate: (index: number, command: string, source: string) => `${index}. ${command}  (${source})`,
  attachNoHarnessCandidates: 'No CI step or package.json script here runs tests.',
  attachHarnessNone: 'Harness: none \u2014 attach goes on without a gate, and doctor reports the harness as not covered until one is named.',
  attachFactoryUnavailable: (host: string) => `The factory is unavailable: the remote is on ${host}, not GitHub. Attach installs the window alone, without the harness and without the factory.`,
  attachNeedsTerminal: 'No terminal for the interactive flow; pass --yes --harness <command> to run non-interactively.',
  attachConfirm: 'Attach these files?',
  attachRefusedNoGit: 'Refused: not a git repository.',
  attachRefusedLinkedGit: 'Refused: .git is a file (worktree or submodule); attach needs the .git directory.',
  attachRefusedAttached: `Refused: this repository is already attached (.construct/attach.json is here); run \`${constructCommand('attach', '--upgrade')}\` to rewrite its carriers, or \`${constructCommand('detach')}\` first.`,
  attachUpgradeRefusedFlags: (flags: string[]) => `Refused: ${flags.join(', ')} ${flags.length === 1 ? 'is' : 'are'} kept from the attach record by --upgrade; to change ${flags.length === 1 ? 'it' : 'them'}, run ${constructCommand('detach')}, then ${constructCommand('attach')}. Nothing was written.`,
  attachUpgradeRefusedNotAttached: `Refused: nothing is attached here (no .construct/attach.json); run ${constructCommand('attach')} first. Nothing was written.`,
  attachUpgradeRefusedAhead: (attached: string, installed: string) => `Refused: ${attached} wrote the carriers and ${installed} is installed; update the CLI (npm i -g mikoshi-construct@latest). Nothing was written.`,
  attachUpgradeRefusedIndex: 'Refused: the git index cannot be read, so which carriers git has adopted cannot be told. Nothing was written.',
  attachUpgradeRefusedChanged: (count: number) => `Refused: ${count} attached file${count === 1 ? '' : 's'} no longer match${count === 1 ? 'es' : ''} the record, and the edit is yours. Move ${count === 1 ? 'it' : 'them'} aside or restore ${count === 1 ? 'it' : 'them'}, then run this again. Nothing was written:`,
  attachUpgradeRefusedCollision: (count: number) => `Refused: ${count} new carrier path${count === 1 ? '' : 's'} already exist${count === 1 ? 's' : ''} and the record does not name ${count === 1 ? 'it' : 'them'}; attach never writes over ${count === 1 ? 'it' : 'them'}. Move ${count === 1 ? 'it' : 'them'} aside, then run this again. No carrier was rewritten:`,
  attachUpgradeNeedsTerminal: 'No terminal for the interactive flow; pass --yes to upgrade non-interactively.',
  attachUpgradeConfirm: (version: string) => `Rewrite these carriers to ${version}?`,
  attachUpgradeCurrent: (version: string) => `The carriers are current at ${version}; nothing to rewrite.`,
  attachUpgraded: (version: string) => `Carriers upgraded to ${version}.`,
  attachUpgradeKept: 'Kept: .construct data, the handoff, the bus. In .claude/settings.local.json only the browser organ exclusion is added when it is missing, and a detach removes it.',
  attachUpgradeAdopted: (paths: string[]) => `Git tracks these, so they stay as they are: ${paths.join(', ')}.`,
  attachUpgradeRetired: (paths: string[]) => `No longer carriers, left in place and recorded; ${constructCommand('detach')} removes them: ${paths.join(', ')}.`,
  attachUpgradeHooksOlder: `This record predates the window hooks, and upgrade adds only the browser organ exclusion to .claude/settings.local.json, so they are written and not wired; ${constructCommand('detach')}, then ${constructCommand('attach')} wires them.`,
  attachRefusedNothingToAttach: 'Refused: this repository holds nothing to attach to.',
  attachRefusedCollision: (paths: string[]) => `Refused: ${paths.length} path${paths.length === 1 ? '' : 's'} attach would create already exist${paths.length === 1 ? 's' : ''}:`,
  attachCollisionExplained: (recognised: number, total: number, remove: string | null, rerun: string) => ({
    why: recognised === 0
      ? 'None of them is byte for byte a construct template of any version, so they are yours; attach writes over nothing.'
      : `${recognised} of ${total} are construct's own, byte for byte a carrier template of an earlier construct run; attach writes over nothing, not even its own.`,
    next: recognised === 0
      ? `Move or remove them yourself, then run: ${rerun}`
      : recognised === total
        ? `${remove} && ${rerun}`
        : `Move the paths marked not recognised yourself, then run: ${remove} && ${rerun}`,
  }),
  attachCollisionEarlier: (date: string) => `construct's own: byte for byte the template of ${date}`,
  attachCollisionForeign: 'not recognised: attach never writes over it',
  attachRefusedCursor: 'Refused: --ai cursor is not supported by attach yet; its rules would apply to the whole tree.',
  attachRefusedNotACommand: (word: string, suggestions: string[]) => ({
    what: `Refused: "${word}" is not a command found on PATH.`,
    why: 'The ladder runs the harness as written, in a plain shell; a package.json script name or a binary under node_modules/.bin is not on PATH there, so every rung would fail before it measured anything.',
    next: suggestions.map(suggestion => `--harness ${suggestion}`).join('  or  '),
  }),
  attachRefusedRequiredCheck: {
    what: 'Refused: the required check cannot be resolved, no CI job with a fixed check name runs this harness (none runs it, or it is a matrix, uses an expression or calls a reusable workflow).',
    why: 'The bus waits for a check run named after the job; a name that only exists once the workflow has expanded, or a job that was not found, cannot be read from the file.',
    next: 'Name the CI job with --required-check "<name>", or attach without a gate with --harness none. Nothing was written.',
  },
  attachHarnessEditsFiles: (marks: string[]) => ({ what: `The harness command edits files: ${marks.join(', ')}.`, why: 'The ladder runs it on the base and after every change; a gate that fixes what it checks can turn a red change green, and its edits land in the diff under review.', next: `${constructCommand('detach')}, then attach again with the form that only checks (eslint . rather than eslint . --fix).` }),
  attachRefusedSettingsIndex: {
    what: 'Refused: .claude/settings.local.json exists and .git/index cannot be read here, so whether git tracks it cannot be told.',
    why: 'The guard entry goes into that file only while git does not track it; an edit to a tracked file would sit in the owner\'s diff.',
    next: 'Rewrite the index in a form this CLI reads (git update-index --index-version 3, no split or sparse index) or move .claude/settings.local.json aside, then attach again. Nothing was written.',
  },
  attachRefusedSettingsTracked: {
    what: 'Refused: .claude/settings.local.json is tracked by git.',
    why: 'The guard entry would be written into a tracked file and sit in the owner\'s diff; an exclude line does nothing for a tracked path.',
    next: 'Stop tracking it (git rm --cached .claude/settings.local.json) or move it aside, then attach again. Nothing was written.',
  },
  attachRefusedSettingsUnreadable: {
    what: 'Refused: .claude/settings.local.json is not a settings file attach can edit.',
    why: 'It does not parse as a JSON object, its hooks or hooks.PreToolUse has the wrong shape, or it is not a regular file; editing it blind could wipe what is in it.',
    next: 'Fix or move .claude/settings.local.json, then attach again. Nothing was written.',
  },
  attachRefusedSettingsGuarded: {
    what: 'Refused: .claude/settings.local.json already carries an entry that runs .construct/commit-guard.mjs.',
    why: 'attach writes one guard entry and detach removes exactly that one; a second beside it would outlive the detach that removes the first.',
    next: `Keep the file, it holds your own settings too. If this repository is still attached, run ${constructCommand('detach')} first; if not, delete only that entry from hooks.PreToolUse, then attach again. Nothing was written.`,
  },
  attachRefusedSettingsOriginal: {
    what: 'Refused: the copy of .claude/settings.local.json that attach keeps outside the repository could not be written.',
    why: 'detach puts that file back byte for byte from the copy; without it the file could not be returned to what it was.',
    next: 'Make the directory of the path below writable, then attach again. This run was rolled back and the settings file is as it was found.',
  },
  attachRefusedOriginalPending: {
    what: 'Refused: a copy of .claude/settings.local.json from an earlier attach is still there.',
    why: 'The earlier detach did not finish, and a second copy would overwrite the only record of what that file held.',
    next: `No .construct/attach.json is at this path, so ${constructCommand('detach')} here cannot finish it. If the repository attached from this path was moved, run ${constructCommand('detach')} where it is now. Otherwise the file below is .claude/settings.local.json as it was before that attach: compare it with the current file, keep what is needed, delete the copy, then attach again. Nothing was written.`,
  },
  attachSettingsPlan: (created: boolean) => created ? '.claude/settings.local.json is created holding the commit guard entry and the Engram allow rules.' : '.claude/settings.local.json gets the commit guard entry and the Engram allow rules appended; nothing else in it changes.',
  attachRolledBack: (count: number) => `Rolled back: removed ${count} file${count === 1 ? '' : 's'} this run wrote and restored .git/info/exclude byte for byte.`,
  attachBlockKept: `The block this run added to .git/info/exclude was left in place: the bytes before it are no longer what this run wrote, so cutting it out would take yours. ${constructCommand('detach')} will name it.`,
  attached: 'Attached to repository.',
  attachTrailer: (version: string) => `Attached-Construct: mikoshi-construct@${version}`,
  attachPullRequest: (version: string) => `This work was done under mikoshi-${constructCommand('attach')} v${version}: the agent commands were attached temporarily and left no tracked change.`,
  attachThen: 'claude \u2192 /plan <feature>',
  attachItsConstructCarries: (count: number) => `${count} carrier${count === 1 ? '' : 's'} this repository's own construct already tracks stay${count === 1 ? 's' : ''} its own: not written, not recorded, not touched by detach.`,
  attachFactoryBeside: (home: string) => `${home} \u2014 the factory's place beside this repository; run construct-factory here to start it; stop the factory before ${constructCommand('detach')}, which removes it`,
  attachDetach: `${constructCommand('detach')}`,
  attachGuard: `the agent is refused git commit, push, merge, rebase and tag here; ${constructCommand('detach')} removes the guard.`,
  attachLedgerExcluded: '.construct/ is excluded through .git/info/exclude and will hold the ledger /implement writes.',
  initSettingsSkippedNoExclusion: (command: string) => `.claude/settings.local.json could not be edited (unreadable, or tracked by git, where a home path must not be committed), so the browser organ runs inside the sandbox without its exclusion; to give it the exclusion, add "${command}" to sandbox.excludedCommands of an untracked .claude/settings.local.json by hand.`,
  initBrowserLabExcluded: (command: string) => `.claude/settings.local.json excludes "${command}" from the sandbox on this machine only; a clone without that line runs the browser organ inside the sandbox.`,
  detachNothingAttached: 'Nothing is attached here.',
  detachRefusedRecordVersion: 'Refused: recordVersion in .construct/attach.json is missing or not a positive integer, so which build wrote the record cannot be told; nothing was removed. Found:',
  detachRefusedSeparator: 'Refused: excludeSeparator in .construct/attach.json is not 0, 1 or 2, so .git/info/exclude cannot be restored byte for byte; nothing was removed. Found:',
  detachRefusedSeparatorMismatch: 'Refused: the bytes before the construct block in .git/info/exclude are not the separator attach wrote (excludeSeparator), so the block cannot be cut out without taking yours; nothing was removed.',
  detachRefusedOrphanBlock: 'Refused: .git/info/exclude carries a construct block but .construct/attach.json is missing, so what it hides cannot be told from yours:',
  detachRefusedChanged: (count: number) => `Refused: ${count} attached file${count === 1 ? '' : 's'} no longer match${count === 1 ? 'es' : ''} the record; nothing was removed:`,
  detachRefusedHookRecord: 'Refused: settingsHook in .construct/attach.json is missing or does not name .claude/settings.local.json, so what attach put there cannot be told; nothing was removed.',
  detachRefusedSettingsUnreadable: 'Refused: .claude/settings.local.json no longer parses as a settings file, so the guard entry cannot be taken out of it; nothing was removed.',
  detachRefusedFactoryKeptAlive: `Refused: a keep-alive still names the factory beside this repository, and launchd would raise the factory into its place again after detach removed it; unload and delete it, then run \`${constructCommand('detach')}\` again. Nothing was removed:`,
  detachFactoryKeepAlive: (plist: string) => `keep-alive ${plist}: launchctl bootout gui/$(id -u) ${plist}, then delete the file`,
  detachFactoryKeepAliveUnreadable: (plist: string) => `keep-alive ${plist} cannot be read, so whether it names the factory cannot be told: fix or remove it`,
  detachRefusedBesideUnremovable: `Refused: a path the factory deployed beside this repository could not be removed, so detach stopped before changing the repository; the repository and its attach record are untouched. Free the path (permissions, a process holding it), then run \`${constructCommand('detach')}\` again, which removes what is left:`,
  detachRefusedOriginalCopy: 'Refused: the copy of .claude/settings.local.json that attach kept is missing, is not the file attach read, or is not where attach keeps copies, so the original bytes cannot be restored; nothing was changed and the copy stays as it is:',
  detachSettingsEntry: '.claude/settings.local.json commit guard entry',
  detachEntryRemoved: (file: string) => `removed the commit guard entry from ${file}; the file stays.`,
  detachOriginalRestored: (file: string) => `restored ${file}: the original bytes came back, byte for byte.`,
  detachRefusedIndexV4: 'Refused: .git/index is version 4 (prefix-compressed names), which detach cannot read; nothing was removed.',
  detachRefusedSplitIndex: 'Refused: .git/index is a split index (link extension), which detach cannot read; nothing was removed.',
  detachRefusedSparseIndex: 'Refused: .git/index is a sparse index (sdir extension), which detach cannot read; nothing was removed.',
  detachRefusedObjectFormat: 'Refused: extensions.objectFormat in .git/config is neither sha1 nor sha256, so .git/index cannot be read; nothing was removed.',
  detachPresentOnDisk: 'on disk',
  detachAbsentOnDisk: 'not on disk',
  detachAdopted: (target: string) => `adopted: ${target} is tracked by git now and stays.`,
  detachAlreadyAbsent: (target: string) => `already absent: ${target}`,
  detachLeftBehind: (target: string) => `left behind: ${target} was not written by attach and stays.`,
  detachBookkeeping: 'Not counted: the record .construct/attach.json, .construct/ once empty if attach created it, and the exclude block in .git/info/exclude.',
  detached: (count: number) => `Detached. Removed ${count} paths.`,
  detachGoes: 'detach removes everything attach brought, run evidence and the window\'s handoff, archive and decisions included:',
  detachGoesEntry: (target: string, paths: number) => `${target}  ${paths} path${paths === 1 ? '' : 's'}`,
  detachGoesFiles: (count: number) => `${count} recorded and runtime file${count === 1 ? '' : 's'} in the repository`,
  detachGoesTotal: (count: number) => `${count} path${count === 1 ? '' : 's'} in all.`,
  detachConfirm: 'Remove these paths?',
  detachNeedsTerminal: 'No terminal to confirm the removal; pass --yes to detach without asking.',
  detachAborted: 'Nothing was removed.',
  mutateApplied: (id: string, file: string) => `Applied ${id} to ${file}.`,
  mutateApplyNext: (id: string) => `Run the suite and hand its report to: ${constructCommand('mutate', 'judge')} --id ${id} --report <file> --format vitest-json (Vitest's --reporter=json --outputFile=<file>) or --format junit-xml`,
  mutateRefusedNoBaseline: `Refused: no green baseline is recorded. Run the suite with the JSON reporter and record it with ${constructCommand('mutate', 'judge')} --baseline --report <file>. The file is unchanged.`,
  mutateRefusedUnsafeId: (id: string) => `Refused: ${id} cannot name a record under .construct/mutations/. The file is unchanged.`,
  mutateRefusedFromUnreadable: (from: string) => `Refused: ${from} cannot be read. The file is unchanged.`,
  mutateRefusedUnknownId: (id: string) => `Refused: no line of --from starts with ${id}. The file is unchanged.`,
  mutateRefusedDuplicateId: (count: string) => `Refused: ${count} lines of --from carry this id. The file is unchanged.`,
  mutateRefusedMalformedLine: (why: string) => `Refused: the line cannot be read: ${why}. The file is unchanged.`,
  mutateRefusedEditLine: 'Refused: the line says edit:, a brief written before the code existed; rewrite it as find: `old` → `new`. The file is unchanged.',
  mutateRefusedRecordExists: (id: string) => `Refused: .construct/mutations/ still holds ${id}; judge it, or restore the file by hand from its .orig copy. The file is unchanged.`,
  mutateRefusedOutsideDir: (file: string) => `Refused: ${file} is not a file under --dir. Nothing was changed.`,
  mutateRefusedFileMissing: (file: string) => `Refused: ${file} does not exist. Nothing was changed.`,
  mutateRefusedChangedAfterBaseline: (file: string) => `Refused: ${file} changed after the green baseline run started; run the suite again and record a new baseline. The file is unchanged.`,
  mutateRefusedFindCount: (count: string) => `Refused: the find text occurs ${count} times, not exactly once. The file is unchanged.`,
  mutateBaselineRecorded: (tests: number) => `Baseline recorded: ${tests} tests, none failed.`,
  mutateRefusedNoMode: 'Refused: judge takes --report and exactly one of --id <id> or --baseline.',
  mutateRefusedReportUnreadable: (why: string) => `Refused: ${why}. No baseline was recorded.`,
  mutateRefusedReportRed: (count: string) => `Refused: the report has ${count} failures; a baseline has to be green. No baseline was recorded.`,
  mutateRefusedReportEmpty: 'Refused: the report holds no test. No baseline was recorded.',
  mutateRefusedReportNoTest: 'Refused: no test ran in the report, so there is no verdict and nothing was journaled. The file is restored.',
  mutateRefusedNoRecord: (id: string) => `Refused: .construct/mutations/ holds no record of ${id}. Nothing was changed.`,
  mutateRefusedNamedTestMissing: 'Refused: the named test is not in the report, so there is no verdict. The file is restored.',
  mutateRefusedNamedTestAmbiguous: (count: string) => `Refused: ${count} tests in the report carry the named file, describe path and title, so there is no verdict. The file is restored.`,
  mutateRefusedNamedTestSkipped: 'Refused: the named test was skipped in the report, so it could not have failed and there is no verdict. Nothing was journaled. The file is restored.',
  mutateHardFileChanged: (file: string) => `Hard failure: ${file} is not the content mutate wrote. It is someone else's edit and was not touched.`,
  mutateHardCopyUnreadable: (file: string) => `Hard failure: the copy of ${file} is missing or not the original, so the file was not restored.`,
  mutateHardRestoreFailed: (file: string) => `Hard failure: ${file} could not be restored byte for byte from the copy.`,
  mutateCopyKept: (copy: string) => `The original stays at ${copy}, with its record; a second apply of this id refuses until you restore it by hand.`,
  mutateRestored: (file: string) => `${file} restored byte for byte from the copy.`,
  mutateNoWitness: (why: string) => `No witness: ${why}.`,
  mutateNamedRed: 'The named test turned red.',
  mutateOtherRed: 'A test other than the named one turned red:',
  mutateNothingRed: 'Nothing turned red: the criterion does not tell the implementation apart.',
  mutateGreenHeld: 'Nothing turned red, as predicted.',
  mutateMatched: 'The outcome matches the prediction.',
  mutateUnmatched: 'The outcome does not match the prediction.',
  mutateFileFailedToRun: '(the file failed to run)',
  mutateRestsOn: (report: string, startedAt: string) => `The verdict rests on ${report}, a report that started at ${startedAt}; construct did not see the run.`,
  mutateRefusedBadCard: (card: string) => `Refused: --card ${card} is not a card number (#<n> or <n>). Nothing was changed.`,
  mutateRefusedNoBus: `Refused: --card records its verdict in the bus, and this run has none; run it as ${pnpmCommand('mutate', 'judge')}. Nothing was changed.`,
  mutateRefusedCardRequired: (card: string) => `Refused: this shift runs card #${card}; pass --card ${card} so the verdict is journaled. Nothing was changed.`,
  mutateJournaled: (bus: string) => `The verdict is recorded in the bus ${bus}.`,
  ...BOARD_TABS_LORE,
  boardMikoChip: 'ATTACHED',
  boardMikoWhere: (hijacked: boolean, path: string) => `${hijacked ? 'attached to' : 'own repo'} ${path}`,
  boardMikoTree: { ...MIKO_TREE_LORE, noShardLine: 'every merge outside the shard waits for the owner', flatlined: 'NO SUBAGENTS' },
}
