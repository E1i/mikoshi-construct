import type { BusCard } from '../../../src/commands/board/bus.js'
import type { LaneChain, LaneRow, LaneTail, LaneTree, LaneWait } from '../../../src/commands/board/lane-chains.js'
import path from 'node:path'
import { PLAIN_LORE } from '../../../src/ui/lore/index.js'
import { QUEUE_FILTER } from './constants.js'
import { filterId } from './live-cards.js'
import { escaped } from './session-card.js'

const WORDS = PLAIN_LORE.boardQueue
const SEPARATOR = ' · '
const LANE_TREE = 'lane'
const TAILS_TREE = 'lane-tails'

export interface CardNaming {
  slugOf: (card: BusCard) => string
  openerOf: (card: BusCard) => string
}

interface WaitWords {
  short: string
  full: string
}

const hashed = (cards: readonly number[]): string => cards.map(card => `#${card}`).join(', ')

function overlapWords(holder: string, file: string): WaitWords {
  return { short: WORDS.waits(`${holder}${SEPARATOR}${path.posix.basename(file)}`), full: WORDS.waits(`${holder}${SEPARATOR}${file}`) }
}

function waitWords(wait: LaneWait): WaitWords {
  switch (wait.kind) {
    case 'card': return overlapWords(`#${wait.card}`, wait.file)
    case 'pr': return overlapWords(`PR #${wait.pr}`, wait.file)
    case 'every': return { short: WORDS.waits(WORDS.every(wait.cards.length)), full: WORDS.waits(hashed(wait.cards)) }
    case 'cards': return {
      short: WORDS.waits([...wait.lanes.map(each => WORDS.times(each.lane, each.cards.length)), ...wait.singles.map(card => `#${card}`)].join(', ')),
      full: WORDS.waits(hashed([...wait.lanes.flatMap(each => each.cards), ...wait.singles])),
    }
    case 'reason': return { short: wait.reason, full: wait.reason }
    case 'behind': return { short: WORDS.behind(`#${wait.card}`), full: WORDS.behind(`#${wait.card}`) }
    case 'unknown': return { short: PLAIN_LORE.boardCardNoBlocker, full: PLAIN_LORE.boardCardNoBlocker }
  }
}

function waitSpan(wait: LaneWait): string {
  const { short, full } = waitWords(wait)
  return `<span class="q-why d" title="${escaped(full)}">${escaped(short)}</span>`
}

function cardRow({ card, mark, wait }: LaneRow, naming: CardNaming): string {
  const why = wait === null ? `<span class="q-why">${escaped(card.stage)}</span>` : waitSpan(wait)
  return `<li><div class="q-row" data-mark="${mark}"${naming.openerOf(card)}><span class="q-mark">${WORDS.marks[mark]}</span><span class="q-name"><b>#${card.id}</b> ${escaped(naming.slugOf(card))}</span>${why}</div></li>`
}

function cardRows({ rows }: LaneTail, naming: CardNaming): string {
  return `<ul>${rows.map(row => cardRow(row, naming)).join('')}</ul>`
}

function laneName({ lane, rows }: LaneChain, naming: CardNaming): string {
  const only = rows.length === 1 ? rows[0]!.card : null
  return `<b>${escaped(lane)}</b>${SEPARATOR}${only === null ? rows.length : `#${only.id} ${escaped(naming.slugOf(only))}`}`
}

function laneStanding({ running, stopped, wait }: LaneChain): string {
  return [
    ...running === 0 ? [] : [`<span class="q-why" data-running>${WORDS.running(running)}</span>`],
    ...stopped === 0 ? [] : [`<span class="q-why" data-stopped>${WORDS.stopped(stopped)}</span>`],
    ...running > 0 || wait === null ? [] : [waitSpan(wait)],
  ].join('')
}

function laneBranch(chain: LaneChain, naming: CardNaming): string {
  const lane = escaped(chain.lane)
  return `<li data-lane="${lane}"><details data-tree="${LANE_TREE}:${lane}" open><summary><span class="q-name">${laneName(chain, naming)}</span>${laneStanding(chain)}</summary>${cardRows(chain, naming)}</details></li>`
}

function tailsBranch(tails: readonly LaneTail[], naming: CardNaming): string {
  const count = tails.reduce((sum, { rows }) => sum + rows.length, 0)
  const lanes = tails.map(tail => `<li data-lane="${escaped(tail.lane)}"><b>${escaped(tail.lane)}</b>${cardRows(tail, naming)}</li>`).join('')
  return `<details class="q-tails" data-tree="${TAILS_TREE}"><summary><span class="q-name d">${escaped(WORDS.tails(count))}</span></summary><ul>${lanes}</ul></details>`
}

function queueHead({ releases, left, slots }: LaneTree): string {
  const parts = releases.length === 0 ? [WORDS.left(left)] : releases.flatMap(release => [escaped(release.title), WORDS.left(release.left)])
  const used = slots === null ? '' : `<span class="q-why d">${WORDS.slots(slots.used, slots.total)}</span>`
  return `<p class="q-head"><span class="q-name">${parts.join(SEPARATOR)}</span>${used}</p>`
}

export function queueTreeHtml(tree: LaneTree, naming: CardNaming): string {
  const { chains, free, tails } = tree
  return [
    '<div class="mtree queue-tree">',
    queueHead(tree),
    chains.length + tails.length === 0 ? `<p class="d">${WORDS.empty}</p>` : '',
    chains.length === 0 ? '' : `<ul>${chains.map(chain => laneBranch(chain, naming)).join('')}</ul>`,
    free.length === 0 ? '' : `<p class="q-free d">${escaped(WORDS.free(free))}</p>`,
    tails.length === 0 ? '' : tailsBranch(tails, naming),
    '</div>',
  ].join('')
}

export function queueChip(): string {
  return `<a class="chip" href="#${filterId(QUEUE_FILTER)}">${WORDS.title}</a>`
}
