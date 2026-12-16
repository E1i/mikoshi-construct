import type { BusCard } from '../../../src/commands/board/bus.js'
import type { LaneChain, LaneRow, LaneTree, LaneWait } from '../../../src/commands/board/lane-chains.js'
import path from 'node:path'
import { PLAIN_LORE } from '../../../src/ui/lore/index.js'
import { escaped } from './session-card.js'

const WORDS = PLAIN_LORE.boardQueue
const SEPARATOR = ' · '
const ROOT_TREE = 'queue'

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
    case 'reason': return { short: WORDS.waits(wait.reason), full: WORDS.waits(wait.reason) }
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
  const runs = chain.running > 0
  return `<li data-lane="${escaped(chain.lane)}"><details data-tree="${ROOT_TREE}:${escaped(chain.lane)}:${runs ? 'runs' : 'waits'}"${runs ? ' open' : ''}><summary><span class="q-name">${laneName(chain, naming)}</span>${laneStanding(chain)}</summary><ul>${chain.rows.map(row => cardRow(row, naming)).join('')}</ul></details></li>`
}

export function queueTreeHtml(tree: LaneTree, naming: CardNaming): string {
  const left = tree.releases.length === 0 ? [WORDS.left(tree.left)] : tree.releases.flatMap(release => [escaped(release.title), WORDS.left(release.left)])
  const slots = tree.slots === null ? '' : `<span class="q-why d">${WORDS.slots(tree.slots.used, tree.slots.total)}</span>`
  const lanes = tree.chains.length === 0 ? `<li class="d">${WORDS.empty}</li>` : tree.chains.map(chain => laneBranch(chain, naming)).join('')
  return `<div class="mtree queue-tree"><details data-tree="${ROOT_TREE}" open><summary class="root-sum"><span class="q-name"><span class="head-c">${WORDS.title}</span>${SEPARATOR}${left.join(SEPARATOR)}</span>${slots}</summary><ul>${lanes}</ul></details></div>`
}
