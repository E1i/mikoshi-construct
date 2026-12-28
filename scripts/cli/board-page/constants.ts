import path from 'node:path'
import { SIZES } from '../../../src/card/grammar.js'
import { CARD_STAGES } from '../../../src/commands/board/live-view.js'
import { PLAIN_LORE } from '../../../src/ui/lore/index.js'
import { repositoryRoot } from '../../core/layout/built-entry.js'
import { UNKNOWN_CONTOUR } from './card-contour.js'
import { FILTER_ATTRIBUTE, filterId, LIVE_FILTER } from './live-cards.js'

export const PREFIX = '[bus:board] '
const REPOSITORY_ROOT = repositoryRoot(import.meta.dirname, '../../..')
export const MODEL_FILE = path.join(REPOSITORY_ROOT, 'construct.model.json')
export const PACKAGE_FILE = path.join(REPOSITORY_ROOT, 'package.json')

export const WINDOW_PLAIN_TITLE = ` title="${PLAIN_LORE.boardWindowRole} · ${PLAIN_LORE.boardWindowName}"`
export const AGENT_WORDS = { pulse: PLAIN_LORE.boardAgentPulse, line: PLAIN_LORE.boardAgentsLine }
export const WINDOW_ROLE = 'window'
export const CARD_PREFIX = /^card:\s*/
export const FIELD_COUNT = 5
export const NONE = '—'
export const ALL_FILTER = 'all'
const ENSO = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><rect width='32' height='32' rx='7' fill='GROUND'/><path d='M20.4 7A10 10 0 1 0 25.4 12.6' fill='none' stroke='#2de2e6' stroke-width='4.5' stroke-linecap='round' transform='translate(-1.5 0)'/><path d='M20.4 7A10 10 0 1 0 25.4 12.6' fill='none' stroke='INK' stroke-width='4.5' stroke-linecap='round'/></svg>`
export const BOARD_ICON = { id: 'board-icon', calm: `data:image/svg+xml,${encodeURIComponent(ENSO.replace('GROUND', '#07080d').replace('INK', '#ff3b5c'))}`, alarm: `data:image/svg+xml,${encodeURIComponent(ENSO.replace('GROUND', '#ff3b5c').replace('INK', '#07080d'))}` }
export const BOARD_DATA_FILE = 'board-data.js'
export const BOARD_DATA_PREFIX = 'window.BOARD = '
export const BOARD_STAMP_PREFIX = 'window.BOARD_STAMP = '
export const SNAPSHOT_PREFIXES = [BOARD_DATA_PREFIX, BOARD_STAMP_PREFIX]
export const PLAN_FLAG = '--plan'
export const EVENTS_PER_CARD = 5
export const STALE_TICKS = 2
export const STALE_READING = 'STALE'
export const SLOT_PREFIX = 'slot-'
export const BUS_LIVE = 'bus-live'
export const PULSE_ELEMENT_ID = 'bus-pulse'
export const REFRESH_IN = 'refresh-in'
export const OFFLINE_READING = 'bus offline'
export const FACTORY_LIVE = 'live'
export const BACKLOG = 'backlog'
export const DRILL = 'drill'
export const DRILL_CONTENT = 'drill-content'
export const BACKLOG_SCROLL = 'backlog-scroll'
export const DIALOG_PREFIX = 'dialog-'
export const HANDOFF_DIALOG = 'handoff'
export const DECISIONS_DIALOG = 'decisions'
export const OPEN_HINT = '<span class="open-hint">open ›</span>'
export const PULL_TITLE = 'Re-read the board now instead of at the next refresh; the bus catches the list up as it reduces'
export const CARD_REFERENCE = /(?<!&|PR )#(\d+)\b/g
export const FLOW_META = 'live and recently ended cards by stage'
export const CODE_SPAN = /`([^`]+)`/g
export const HANDOFF_LINE = /^([^\s#:*-][^:]*):(?: (.*))?$/
export const LIST_ITEM = /^\s*[-*]\s+/
export const PUNCH_DIGITS = 16
export const SETTLED_STAGES: readonly string[] = ['merged', 'dropped']
export const WAIT_NEEDS: Readonly<Record<string, string>> = { decision: 'D', merge: 'M', command: 'C' }
export const NOT_RUN_ON_HEAD = 'not run'
export const NOT_REACHED_ON_HEAD = 'not reached'
export const COULD_NOT_CHECK_ON_HEAD = 'could not check'
export const NEGATED_RUN = /^!\s+/
export const WITNESS_ID_COLUMN = 'id'
export const WITNESS_COLUMNS = ['run', 'test', 'head/base', 'proves']
export const COLUMNS = ['card', 'slug', 'kind', 'contour', 'size', 'path', 'gate', 'depends', 'blocks', 'state', '']
export const BACKLOG_FIND = 'backlog-find'
export const BACKLOG_SAME = 'backlog-same'
export const QUEUE_FILTER = 'queue'
export const QUEUE_SLOT = `${SLOT_PREFIX}${QUEUE_FILTER}`
export const BACKLOG_TABLE = {
  table: `${SLOT_PREFIX}rows`,
  row: 'data-card',
  find: BACKLOG_FIND,
  line: BACKLOG_SAME,
  findIn: ['card', 'slug', 'contour'],
  keep: 'contour',
  blank: [NONE, UNKNOWN_CONTOUR],
  columns: {
    card: { by: 'number', stay: true },
    slug: { by: 'text', stay: true },
    kind: { by: 'text' },
    contour: { by: 'text' },
    size: { by: SIZES },
    path: { by: 'text' },
    gate: { by: 'text' },
    depends: { by: 'text' },
    blocks: { by: 'text' },
    state: { by: CARD_STAGES },
  },
  chips: { on: BACKLOG, attribute: FILTER_ATTRIBUTE, rows: Object.fromEntries([[filterId(LIVE_FILTER), '[data-live]'], ...CARD_STAGES.filter(stage => stage !== QUEUE_FILTER).map(stage => [filterId(stage), `[data-stage="${stage}"]`])]) },
}
export const GAPS_SLOT = `${SLOT_PREFIX}gaps`
export const GAPS_FILTER = 'gaps'
export const GAPS_ROW = 'data-gaps'
export const GAPS_TEMPLATE_PREFIX = 'gaps-of-'
export const GAPS_TABLE = {
  table: 'gaps-table',
  row: GAPS_ROW,
  find: 'gaps-find',
  findIn: ['contour', 'pack', 'records'],
  keep: 'contour',
  blank: [NONE, UNKNOWN_CONTOUR],
  columns: {
    contour: { by: 'text', stay: true },
    open: { by: 'number', stay: true },
    pack: { by: 'number', stay: true },
    unchecked: { by: 'number', stay: true },
    closed: { by: 'number', stay: true },
  },
  chips: { on: BACKLOG, attribute: FILTER_ATTRIBUTE, rows: {} },
}
export const VIEW_KEY = 'construct-board:view'
export const BOARD_TIMER_PREFIX = '[bus:board-timer] '
export const BOARD_TIMER_BUS_PATH = 'boardTimerBusPath'
export const BOARD_TIMER_PERIOD = 'boardTimerPeriodMs'
