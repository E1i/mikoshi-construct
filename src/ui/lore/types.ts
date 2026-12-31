import type { ClientLore } from '../client-lore.js'
import type { BUS_PICKER_LORE } from '../header-lore.js'
import type { LimitLore } from '../limit-lore.js'
import type { ExpectLore } from './expect.js'
import type { LEDGER_LORE, MIKO_TREE_LORE, QUEUE_LORE, VERIFICATION_ROW_LORE } from './shared.js'

export type BoardDaemonState = 'loaded' | 'sleep' | 'unread'

export type VerificationRowName = keyof typeof VERIFICATION_ROW_LORE

export type VerificationVerdict = 'passed' | 'failed' | 'unmeasured'

export interface Notice {
  what: string
  why: string
  next: string
}

export interface Lore extends Omit<ExpectLore, 'expectRoleForecast'>, LimitLore, ClientLore {
  expectNoneRaisedBy: (short: number, label: string) => string
  expectRoleForecast: (role: string, tokens: string, minutes: string, band: string, n: number) => string
  expectRoleMinutes: (minutes: string) => string
  expectRoleMinutesNotRecorded: (undated: number, runs: number, source: string) => string
  subtitle: (version: string, picker?: boolean) => string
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
  askMutations: string
  askMutationsOff: string
  askMutationsCi: string
  presetUnavailable: string
  nameInvalid: string
  lanesInvalid: string
  mutationsInCi: (minutes: number) => string
  mutationsOff: string
  mutationsRunUnknown: (value: string) => string
  mutationMinutesInvalid: (value: string) => string
  cancelled: string
  needsTerminal: string
  unknownFlag: (flags: string[]) => string
  sayNeedsWords: string
  ownerSaid: (file: string) => string
  runRecorded: (outcome: 'bus' | 'file' | 'present' | 'refused' | 'needsBus', detail: string) => string
  mcpNeedsPorts: string
  verifyClientNeedsPort: (command: string) => string
  verifyClientNeedsId: (command: string) => string
  verifyClientLimitInvalid: (given: string, longest: number) => string
  verifyClientCosts: (id: string, rows: number, seconds: number) => string
  verifyClientRow: (row: VerificationRowName) => string
  verifyClientVerdict: (verdict: VerificationVerdict, evidence: string) => string
  verifyClientRefused: (reason: string) => string
  verifyClientSaid: (said: string) => string
  verifyClientKept: (folder: string) => string
  verifyClientPassed: (id: string, version: string, file: string) => string
  verifyClientNotPassed: (id: string, file: string) => string
  verifyClientAgain: (command: string) => string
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
  eddiesNotRecorded: (file: string, directory: string) => string
  eddiesTranscripts: (transcripts: number, input: string, cacheWrite: string, cacheRead: string) => string
  eddiesNoTranscripts: (directory: string) => string
  eddiesSessions: (sessions: number) => string
  eddiesNoSessions: (file: string) => string
  eddiesSession: (session: string, spent: string, limit: string, at: string) => string
  eddiesUnreadStates: (count: number, directory: string) => string
  eddiesMalformed: (count: number) => string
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
  intakeOpenChoices: (count: number, wait: string | null) => string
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
  intakeAdmitDowngrade: (file: string, card: string, witnesses: number, wait: 'open' | 'kept' | 'noBus') => string
  intakeAdmitDowngradeDryRun: (file: string, card: string, witnesses: number, asks: boolean) => string
  intakeAdmitDowngradeAction: (cardId: number, action: string, waitIsOpen: boolean) => string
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
  attachRefusedMcpIndex: Notice
  attachRefusedMcpTracked: Notice
  attachRefusedMcpUnreadable: Notice
  attachRefusedMcpUnwritable: Notice
  attachMcpPlan: (created: boolean) => string
  attachMcpHeld: string
  initMcpUnreadable: (file: string) => string
  detachRefusedMcpRecord: string
  detachMcpEntry: string
  detachMcpRemoved: (file: string) => string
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
  attachMutationsToCommit: (file: string) => string
  attachMutationsHeld: (file: string) => string
  attachMutationsHeldTracked: (file: string) => string
  attachMutationsHeldUnread: (file: string) => string
  attachMutationsTracked: (file: string) => string
  attachMutationsNotPlain: (file: string) => string
  attachMutationsIndexUnreadable: (file: string) => string
  attachMutationsOffGitHub: (host: string) => string
  attachMutationsUnwritable: (file: string, why: string) => Notice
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
  attachUpgradeMutationsRenewed: (file: string) => string
  attachUpgradeMutationsLeft: (file: string) => string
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
  detachRefusedFactoryKeptAlive: (keeper: string) => string
  detachRefusedBesideUnremovable: string
  detachFactoryKeepAlive: (plist: string) => string
  detachFactoryKeepAliveUnit: (file: string, unit: string) => string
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
  detachEditedStays: (target: string) => string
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
  boardTabBlindSpots: string
  boardTabBlindSpotsHint: string
  boardBlindSpots: {
    columns: { contour: string, open: string, pack: string, unchecked: string, closed: string }
    find: string
    none: string
    survivors: string
    replacement: string
    unchecked: string
    change: string
    removed: string
    from: (card: string) => string
    pack: (card: string | null) => string
    reason: (reason: string) => string
    failed: string
  }
  boardMutationsOff: string
  boardTable: { find: string, same: string }
  boardTabServices: string
  boardFlowColumns: string[]
  boardColumnLine: (title: string, cards: string[]) => string
  boardLaneLine: (lane: string | undefined, count: number) => string
  boardBacklogRow: (card: string, state: string) => string
  boardServiceLine: (role: string, task: string, tree: string | undefined, step: string) => string
  boardFillerLine: (pack: { card: number, module: string | null } | null, records: { open: number, openAWeekAgo: number, opened: number, closed: number }) => string
  boardNoServices: string
  boardWindowAgentsStep: string
  boardAgentsLine: (count: number, largest: string, limit: string) => string
  boardAgentPulse: (minutes: number) => string
  boardSessionNoPulse: (minutes: number) => string
  boardWindowRole: string
  boardWindowName: string
  boardQuestionAsks: (wait: string, text: string) => string
  boardQuestionOption: (number: number, label: string, effect: string, command: string) => string
  boardQuestionRecommended: (number: number, why: string) => string
  boardQuestionDecider: (decider: 'owner' | 'window') => string
  boardQuestionUnreadable: (wait: string, text: string, reasons: string) => string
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
  boardCardDrop: { label: string, send: (card: number) => string, dependents: (cards: readonly string[]) => string, sending: string, dropped: string, asked: string, refused: (reason: string) => string, unreachable: string, absent: string }
  boardTerminal: { listening: (url: string, tokenFile: string) => string, running: (url: string) => string, opened: string, yielded: string, noOpener: (platform: string) => string, openPage: (url: string) => string, openLive: string, offline: (command: string) => string, daemon: string, shellIn: (folder: string, install: string) => string, ptyInstall: string, newTerminal: string, noShell: string, noneRunning: { before: string, after: string }, needsPty: (install: string) => string, unreachable: (command: string) => string, shellFailed: (reason: string) => string, xtermMissing: string, title: string, link: { live: string, reconnecting: string, lost: (reason: string) => string, unanswered: string, taken: string }, closeTab: string, helpHead: string, help: readonly { term: string, line: string, note?: string }[] }
  boardCardStanding: (release: string | null, why: string) => string
  boardCardHeld: (reason: string) => string
  boardCardBlockedBy: (cards: string[]) => string
  boardCardWaitsOn: (reason: string) => string
  boardCardBehind: (card: string, reason: string) => string
  boardCardNoBlocker: string
  boardMikoChip: string
  boardMikoWhere: (hijacked: boolean, path: string) => string
  boardMikoTree: typeof MIKO_TREE_LORE
  boardQueue: typeof QUEUE_LORE
  boardDaemonsHead: { title: string, installed: (count: number) => string, loaded: (count: number) => string }
  boardDaemonState: (state: BoardDaemonState) => string
  boardBusRestarting: (sha: string | null, elapsed: string) => string
  boardDaemonPane: { mutations: (count: number) => string, count: (count: number) => string, noDescription: string }
  boardDaemonsUnread: (reader: string, loadedIn: string) => string
  boardLedger: typeof LEDGER_LORE
  boardBusPicker: typeof BUS_PICKER_LORE
}
