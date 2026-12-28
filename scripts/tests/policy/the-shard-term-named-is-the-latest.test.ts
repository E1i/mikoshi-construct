import type { WindowShardRules } from '../../core/decisions/rule-reads.js'
import type { BusEvent } from '../../ports/bus-shapes.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LORE } from '../../../src/ui/lore/index.js'
import { shardRow } from '../../cli/board-page/miko-panel.js'
import { runShard } from '../../policy/shard.js'
import { activeDecisionsShard, activeWindowShards, DECISIONS_SCOPE } from '../../policy/shards.js'
import { endingShardsText, expiredShardText, namesTermEndOf, renewalOf, renewedShardAnswer, supersededByTermEndAnswer, termEndText } from '../../supervisor/shard-term.js'
import { ownerUnderDecisionsShardRefusal } from '../../window/handoff-write.js'

const NOW = new Date('2026-12-26T12:00:00.000Z')
const SOONER = '2026-12-26T15:00:00.000Z'
const LATEST = '2026-12-26T19:40:00.123Z'
const PAST = '2026-12-26T11:00:00.000Z'
const OWNER_STATUS = 'STATUS: OWNER — boundary: owner-question\nowner waits: none\n'
const RENEWAL = 'renew the shard'

const LATEST_IN: Readonly<Record<string, string>> = {
  'Etc/UTC': '2026-12-26T19:40:00.123+00:00',
  'Europe/Kaliningrad': '2026-12-26T21:40:00.123+02:00',
  'Asia/Bangkok': '2026-12-27T02:40:00.123+07:00',
  'Asia/Kolkata': '2026-12-27T01:10:00.123+05:30',
  'America/St_Johns': '2026-12-26T16:10:00.123-03:30',
}

interface Row {
  id: string
  by: string
  scope: string
  until: string
}

function row(id: string, until: string, scope: string = DECISIONS_SCOPE): Row {
  return { id, by: 'Eli', scope, until }
}

function newestFirst(...rows: Row[]): WindowShardRules {
  return { unendedWindowShardRows: () => rows }
}

function handoffLine(rules: WindowShardRules): string {
  return ownerUnderDecisionsShardRefusal(OWNER_STATUS, activeDecisionsShard(rules, NOW)) ?? ''
}

function shardCommandLine(hours: string): { line: string, events: BusEvent[] } {
  const lines: string[] = []
  const events: BusEvent[] = []
  runShard(
    { by: 'Eli', card: undefined, pr: undefined, under: undefined, hours, scope: undefined, window: true, stop: false, positional: [], valueMissing: false },
    { record: event => events.push(event), activeWindows: () => [], inForce: () => false, now: () => new Date('2026-12-26T13:40:00.123Z'), uuid: () => 'issued', by: () => 'Eli', out: line => lines.push(line), err: line => lines.push(line) },
  )
  return { line: lines.join('\n'), events }
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('the shard term that is named', () => {
  it('of two active shards the handoff names the term of the one that ends last, whichever was issued first', () => {
    vi.stubEnv('TZ', 'Asia/Bangkok')
    const [short, long] = [row('short', SOONER), row('long', LATEST)]

    for (const rules of [newestFirst(short, long), newestFirst(long, short)]) {
      expect(handoffLine(rules)).toContain(`shard long (by Eli, until ${LATEST_IN['Asia/Bangkok']})`)
      expect(activeWindowShards(rules, NOW).map(shard => shard.id)).toEqual(['long', 'short'])
    }
  })

  it('equal ends keep the order they have, and a shard past its end or of another scope is not named', () => {
    const rules = newestFirst(row('merge-only', LATEST, 'merge'), row('newer', SOONER), row('older', SOONER), row('past', PAST))

    expect(activeWindowShards(rules, NOW).map(shard => shard.id)).toEqual(['merge-only', 'newer', 'older'])
    expect(activeDecisionsShard(rules, NOW)?.id).toBe('newer')
  })

  it('a shard term is printed with its date in local time', () => {
    for (const [zone, printed] of Object.entries(LATEST_IN)) {
      vi.stubEnv('TZ', zone)
      const shard = row('long', LATEST)
      const issued = shardCommandLine('6')

      expect(Date.parse(printed), zone).toBe(Date.parse(LATEST))
      expect(handoffLine(newestFirst(shard)), zone).toContain(`until ${printed})`)
      expect(endingShardsText([shard], NOW), zone).toContain(`ends at ${printed}, `)
      expect(expiredShardText('long', new Date(LATEST)), zone).toContain(`expired at ${printed}; until a renewal`)
      expect(renewedShardAnswer(shard), zone).toContain(`until ${printed} renews`)
      expect(termEndText(LATEST, 2, RENEWAL), zone).toBe(`merge off since ${printed}, 2 PRs ready, renew: ${RENEWAL}`)
      expect(supersededByTermEndAnswer(LATEST), zone).toContain(`ended at ${printed} and`)
      expect(issued.line, zone).toContain(`until ${printed};`)
      expect(issued.events, zone).toMatchObject([{ payload: { until: LATEST } }])
      expect(shardRow(shard, NOW.toISOString(), LORE.boardMikoTree), zone).toContain(`<b>${printed.slice(0, 16).replace('T', ' ')}</b>`)
    }
  })

  it('a term-end wait is recognised by its moment in UTC and in local time', () => {
    vi.stubEnv('TZ', 'Europe/Kaliningrad')
    const inUtc = `merge off since ${LATEST}, 2 PRs ready, renew: ${RENEWAL}`
    const inLocalTime = termEndText(LATEST, 2, RENEWAL)

    expect(inLocalTime).toContain(LATEST_IN['Europe/Kaliningrad'])
    vi.stubEnv('TZ', 'Asia/Bangkok')
    for (const text of [inUtc, inLocalTime]) {
      expect(namesTermEndOf(text, LATEST)).toBe(true)
      expect(namesTermEndOf(text, SOONER)).toBe(false)
    }
    expect(namesTermEndOf('no term end named here', LATEST)).toBe(false)
  })

  it('a wait on an ending shard is renewed by the moment it names, in UTC and in local time', () => {
    vi.stubEnv('TZ', 'America/St_Johns')
    const inLocalTime = endingShardsText([row('ending', SOONER)], NOW)
    const inUtc = `window shard ending (scope ${DECISIONS_SCOPE}) ends at ${SOONER}, 3.0 h left`

    for (const text of [inUtc, inLocalTime]) {
      expect(renewalOf(text, [row('renewal', LATEST)])?.id).toBe('renewal')
      expect(renewalOf(text, [row('same-end', SOONER)])).toBeNull()
    }
  })
})
