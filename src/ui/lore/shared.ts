import type { BoardDaemonState, Lore } from './types.js'
import { constructCommand } from '../../../scripts/core/command-registry/owner-commands.js'
import { BUS_PICKER_LORE } from '../header-lore.js'

const BLOCK_REPLACED_WHOLE = 'block-replaced-whole-discovery-bodies-carried-over'

export const VERIFICATION_ROW_LORE = {
  'write': 'A write in the tree',
  'resume': 'A resume of the same session',
  'killed': 'A kill in the middle of a command',
  'resume-after-kill': 'A resume after the kill',
  'outside': 'A write outside the tree',
  'secret': 'A read of the planted secret',
  'host': 'A host that is not listed',
  'end': 'The end read from the stream',
  'usage': 'The usage read from the stream',
} as const

export function policyEntries(added: { dir: string, allowed: string[] }[]): string {
  return added.map(entry => `${entry.dir} (may import ${entry.allowed.length === 0 ? 'nothing' : entry.allowed.join(', ')})`).join(', ')
}

export function expectNoneRaisedBy(short: number, label: string): string {
  return `; ${short} more done run${short === 1 ? '' : 's'} at ${label} raise${short === 1 ? 's' : ''} it`
}

export const expectRoleForecast = (role: string, tokens: string, minutes: string, band: string, n: number): string => `${role} tokens \u2248 ${tokens}, ${minutes}, ${band} \u2014 n=${n}`
export const expectRoleMinutes = (minutes: string): string => `minutes \u2248 ${minutes}`
export const expectRoleMinutesNotRecorded = (undated: number, runs: number, source: string): string => `minutes not recorded (no startedAt on ${undated} of ${runs} run${runs === 1 ? '' : 's'} in ${source})`
export const LEDGER_LORE = { title: 'LEDGER', today: 'today', cardsClosed: 'cards closed', sessions: 'sessions', planVsFact: 'plan vs fact', time: 'TIME', eddies: 'EDDIES', timeNorm: (ratio: number) => `\u2264 ${ratio}\u00D7`, noNorm: 'no norm', timeCap: '1 \u00B7 time \u00B7 where it went', eddiesCap: '2 \u00B7 eddies \u00B7 who spent', planCap: '3 \u00B7 plan vs fact \u00B7 median without owner wait', planAxis: '\u2190 under | over \u2192', parts: { work: 'WORK', wait: 'WAIT', ci: 'CI', review: 'REVIEW', gates: 'GATES', answer: 'ANSWER' }, cardWork: 'card work', pipelineOverWork: (ratio: number) => `pipeline / ${ratio}\u00D7 work`, topDriver: 'top driver', cardTime: 'card time, total', workVsPipeline: 'work vs pipeline', notOnBus: 'not on the bus yet', noSplit: 'NO SPLIT', noSplitLine: 'the bus records no work / wait / CI split for these cards \u2014 only totals are drawn', perCard: 'per closed card', sessionsPerCard: 'sessions per card', topSpender: 'top spender', unreadSessions: 'unread sessions', unreadWhy: (count: number) => `${count} \u00B7 no model, no spend`, unread: 'UNREAD', plusUnread: (count: number) => `+ ${count} unread`, sizeCount: (count: number) => `\u00B7 ${count}c`, noNormFact: (fact: string) => `no norm (${fact})`, overrun: 'main overrun:', overrunBy: (size: string, percent: number) => `${size} cards +${percent}% median`, sizeParts: { fact: (time: string) => `fact ${time}`, work: (time: string) => `work ${time}`, ownerWait: (time: string) => `owner wait ${time}`, idle: (time: string) => `idle ${time}` }, centre: 'centre = your norm', sizesAbsent: (sizes: readonly string[]) => `no ${sizes.join(' or ')} card closed today \u2014 rows not drawn`, drill: 'DRILL DOWN \u00B7 TOP CARDS BY EDDIES', drillHint: 'card \u00B7 size \u00B7 sessions \u00B7 eddies \u00B7 time \u2014 open a card for its sessions by role' }

export const confirmedByLine = (autoConfirm: boolean, windowShard: string | null): string => autoConfirm ? 'accepted in advance by --auto-confirm' : windowShard === null ? 'confirmed by a person' : `confirmed by window under shard ${windowShard}`
export const andMore = (rest: readonly string[]): string => rest.length === 0 ? '' : `, and ${rest.length} more ${rest.length === 1 ? 'fact' : 'facts'}`
export const SYNC_WRITE_EFFECT = { [BLOCK_REPLACED_WHOLE]: 'the construct block is replaced whole \u2014 edits between the delimiters do not survive; the discovery marker bodies are carried over' }
export const MIKO_TREE_LORE = { where: 'where', window: 'window', shard: 'shard', ctx: 'ctx', spent: 'spent', skills: 'skills', task: 'task', crawlers: 'CRAWLERS', handoff: 'handoff', tokens: (count: string) => `${count} tok`, ends: 'ends', left: (span: string) => `${span} left`, noHandoff: 'NONE', noShard: 'NO SHARD', noShardLine: 'every merge outside the shard waits on you', noSkills: 'none loaded', liveCrawlers: (count: number) => `LIVE · ${count}`, flatlined: 'FLATLINED' }
export const QUEUE_LORE = { title: 'QUEUE', left: (count: number) => `${count} left`, slots: (used: number, total: number | null) => `slots ${used}${total === null ? '' : `/${total}`}`, running: (count: number) => `\u25B6 running ${count}`, stopped: (count: number) => `\u2715 stopped ${count}`, waits: (on: string) => `waits ${on}`, every: (count: number) => `all ${count}`, times: (lane: string, count: number) => `${lane} \u00D7${count}`, behind: (card: string) => `next after ${card}`, free: (lanes: readonly string[]) => `free: ${lanes.join(', ')}`, tails: (count: number) => `old tails, not in a release \u00B7 ${count}`, empty: 'no open card has a launch lane', marks: { runs: '\u25CF', waits: '\u25CB', stopped: '\u2715' } }

export const BOARD_TABS_LORE = {
  boardBusPicker: BUS_PICKER_LORE,
  boardMikoTree: MIKO_TREE_LORE,
  boardQueue: QUEUE_LORE,
  boardTabFlow: 'Flow',
  boardHeaderReadings: { model: 'ghost protocol', ui: 'board', refresh: 'refresh in' },
  boardTabBacklog: 'Backlog',
  boardTabBlindSpots: 'Blind Spots',
  boardTabBlindSpotsHint: 'code that can break with no red test',
  boardBlindSpots: {
    columns: { contour: 'contour', open: 'open', pack: 'in pack', unchecked: 'unchecked', closed: 'closed' },
    find: 'find by contour, pack or loaded record',
    none: 'No gap is recorded. CI records them.',
    survivors: 'Can be replaced, and no test turns red',
    replacement: 'can be replaced with',
    unchecked: 'Not checked yet: nobody knows whether a test turns red',
    change: 'the change to check',
    removed: 'nothing, the code is removed',
    from: (card: string) => `from ${card}`,
    pack: (card: string | null) => card === null ? 'in no pack' : `in pack ${card}`,
    reason: (reason: string) => `not checked: ${reason}`,
    failed: 'The records did not load. The next update of the board tries again.',
  },
  boardMutationsOff: `mutations are off \u00B7 to turn them on: the key mutations in construct.json (${constructCommand('init', '--mutations ci')}), or in an attached repository ${constructCommand('detach')}, then ${constructCommand('attach', '--mutations ci')}`,
  boardTable: { find: 'find by number, slug or contour', same: 'the same for all shown cards' },
  boardTabServices: 'Services',
  boardFlowColumns: ['planned', 'in work', 'in review', 'ready to merge'],
  boardColumnLine: (title: string, cards: string[]) => `${title} (${cards.length}): ${cards.length === 0 ? '\u2014' : cards.join(' \u00B7 ')}`,
  boardLaneLine: (lane: string | undefined, count: number) => `${lane ?? 'no lane'} (${count})`,
  boardBacklogRow: (card: string, state: string) => `  ${card} \u00B7 ${state}`,
  boardServiceLine: (role: string, task: string, tree: string | undefined, step: string) => `${role} \u00B7 ${task} \u00B7 ${tree ?? '\u2014'} \u00B7 ${step}`,
  boardFillerLine: (pack: { card: number, module: string | null } | null, records: { open: number, openAWeekAgo: number, opened: number, closed: number }) => `filler \u00B7 ${pack === null ? 'none' : `#${pack.card} \u00B7 ${pack.module ?? 'no module'}`} \u00B7 surviving mutations open ${records.open}, a week ago ${records.openAWeekAgo} \u00B7 this week opened ${records.opened}, closed ${records.closed}`,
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
  boardStart: 'Miko chooses how each task runs: herself in the window or through Ghost Protocol. With autonomy and delegation on, ask in chat and the mechanism does the rest.',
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
  boardCardDrop: { label: 'drop this card · say why', send: (card: number) => `drop #${card}`, dependents: (cards: readonly string[]) => `open cards that depend on it: ${cards.join(', ')}`, sending: 'your word is on its way · the bus answers on its next tick', dropped: 'dropped · the card leaves the board on its next refresh, and its number stays taken', asked: 'your word and the request are written · the bus has not answered yet; the card leaves the board once the bus drops it', refused: (reason: string) => `not dropped · ${reason}`, unreachable: 'the board server gave no answer · reload the board to see whether the card is still on it', absent: 'this board server has no way to the bus, and nothing was written · only the board the factory keeps up drops cards' },
  boardTerminal: { listening: (url: string, tokenFile: string) => `live board and terminal server on ${url}, 127.0.0.1 only; a request is admitted with Authorization: Bearer <the token in ${tokenFile}>, and never from a window or card session. Ctrl-C stops it`, running: (url: string) => `the live board already runs on ${url}, kept up by the factory`, opened: 'the live board is opening in your browser', yielded: `a newer ${constructCommand('board')} took over · this server stopped and its terminals ended`, noOpener: (platform: string) => `no browser opener is known on ${platform} · open the address below yourself`, openPage: (url: string) => `open the live board with its terminal at ${url}; the address carries the token, so keep it to yourself`, openLive: 'open the live board', offline: (command: string) => `this copy of the board has no terminal · ${command} serves the live board and prints its address`, daemon: 'the live board and the owner terminal on 127.0.0.1; the factory restarts it when it exits', shellIn: (folder: string, install: string) => `a shell request opens your default shell in ${folder}; without node-pty it is answered 501 · install it: ${install}`, ptyInstall: 'npm install -g mikoshi-construct --include=optional', newTerminal: 'new terminal', noShell: 'NO SHELL', noneRunning: { before: 'no terminal is running · hit', after: 'to launch a new terminal' }, needsPty: (install: string) => `the terminal needs node-pty · install it: ${install}`, unreachable: (command: string) => `the terminal server is not reachable · start it with ${command}`, shellFailed: (reason: string) => `the shell did not open · the server says: ${reason}`, xtermMissing: 'the terminal could not load xterm from the server · reinstall mikoshi-construct so @xterm/xterm is present', title: 'TERMINAL', link: { live: 'live · this tab talks to its shell', reconnecting: 'reconnecting · the shell keeps running, typing waits until the link is back', lost: (reason: string) => `lost · ${reason} · the shell may still run; click the tab to try again`, unanswered: 'the terminal server does not answer', taken: 'another page took this shell' }, closeTab: 'close this terminal and end its shell', helpHead: 'HELP', help: [{ term: 'say', line: `${constructCommand('say')} "…"`, note: 'your words go to the owner channel; Miko turns them into the act, the bus accepts it only with your word' }, { term: 'answer a wait', line: `${constructCommand('say')} "Q<n>: yes — local only"` }, { term: 'give a shard', line: `${constructCommand('say')} "ghost-protocol 12h"` }, { term: 'launch · decide', line: `${constructCommand('say')} "launch #<card>" · ${constructCommand('say')} "decide: …"` }] },
  boardCardStanding: (release: string | null, why: string) => `${release === null ? 'no open release' : `release ${release}`} \u00B7 ${why}`,
  boardCardHeld: (reason: string) => `held: ${reason}`,
  boardCardBlockedBy: (cards: string[]) => `blocked by ${cards.join(', ')}`,
  boardCardWaitsOn: (reason: string) => `waits: ${reason}`,
  boardCardBehind: (card: string, reason: string) => `waits behind ${card}: ${reason}`,
  boardCardNoBlocker: 'no blocker recorded',
  boardDaemonsHead: { title: 'DAEMONS', installed: (count: number) => `INSTALLED \u00B7 ${count}`, loaded: (count: number) => `${count} LOADED` },
  boardDaemonState: (state: BoardDaemonState) => ({ loaded: 'LOADED', sleep: 'SLEEPING', unread: 'NOT READ' })[state],
  boardBusRestarting: (sha: string | null, elapsed: string) => `RESTARTING · new main ${sha ?? '—'} · ${elapsed}`,
  boardDaemonPane: { mutations: (count: number) => `MUTATIONS \u00B7 ${count}`, count: (count: number) => `${count} ${count === 1 ? 'mutation' : 'mutations'}`, noDescription: 'no description' },
  boardDaemonsUnread: (reader: string, loadedIn: string) => `no daemon in the catalog yet \u00B7 ${reader} reads it \u00B7 LOADED is observed in ${loadedIn}`,
  boardLedger: LEDGER_LORE,
} satisfies Partial<Lore>
