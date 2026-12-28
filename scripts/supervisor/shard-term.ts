import { printedTerm } from '../policy/shards.js'

export interface ShardOnTerm {
  id: string
  scope: string
  until: string
}

export interface ShardWait {
  text: string
  command: string
}

export interface TermEndParts {
  ended: () => string | null
  asked: (ended: string) => boolean
  ready: () => number
}

export interface ShardTermParts {
  noticeHours: number
  renewal: string
  active: (now: Date) => ShardOnTerm[]
  expired: (now: Date) => ShardOnTerm[]
  noticed: (id: string) => boolean
  ask: (wait: ShardWait, now: Date, expiring: string | null, closingOlder?: string) => string
  retire: (id: string, now: Date) => void
  termEnd?: TermEndParts
}

export const SHARD_TERM_ACTOR = 'worker:supervisor:shard-term'
const HOUR_MS = 3_600_000

function hoursLeft(shard: ShardOnTerm, now: Date): string {
  return ((Date.parse(shard.until) - now.getTime()) / HOUR_MS).toFixed(1)
}

function noticeOf(id: string): string {
  return `window shard ${id} (scope `
}

export function namesNoticeOf(text: string, id: string): boolean {
  return text.includes(noticeOf(id))
}

export function endingShardsText(shards: readonly ShardOnTerm[], now: Date): string {
  const ends = shards.map(shard => `${noticeOf(shard.id)}${shard.scope}) ends at ${printedTerm(shard.until)}, ${hoursLeft(shard, now)} h left`)
  return `${ends.join('; ')}; without a renewal the window works without a shard from then on, and a night run merges nothing a shard covers`
}

export function expiredShardText(id: string, now: Date, scope: string | null = null): string {
  return `window shard ${id}${scope === null ? '' : ` (scope ${scope})`} expired at ${printedTerm(now.toISOString())}; until a renewal the window works without a shard and merges under it are refused`
}

const SCOPE_PARTS = '+'

export function coversScope(live: string, ended: string): boolean {
  const held = new Set(live.split(SCOPE_PARTS))
  return ended.split(SCOPE_PARTS).every(part => held.has(part))
}

export function supersededShardText(id: string, by: string): string {
  return `window shard ${id} expired, superseded by the live shard ${by} of equal or wider scope; no owner wait`
}

interface NamedShard {
  id: string
  scope: string
  until: string | null
}

const SHARD_NAMED = /window shard (\S+) \(scope ([^)]+)\)(?: ends at (\S+?),)?/g

function shardsNamedIn(text: string): NamedShard[] {
  return [...text.matchAll(SHARD_NAMED)].map(([, id, scope, until]) => ({ id: id!, scope: scope!, until: until ?? null }))
}

function renews(live: ShardOnTerm, named: NamedShard): boolean {
  return live.id !== named.id && coversScope(live.scope, named.scope) && (named.until === null || Date.parse(live.until) > Date.parse(named.until))
}

export function renewalOf(text: string, live: readonly ShardOnTerm[]): ShardOnTerm | null {
  const named = shardsNamedIn(text)
  if (named.length === 0)
    return null
  return live.find(shard => named.every(each => renews(shard, each))) ?? null
}

export function renewedShardAnswer(by: ShardOnTerm): string {
  return `lifted: the window shard ${by.id} (scope ${by.scope}) until ${printedTerm(by.until)} renews it`
}

const MERGE_SCOPE = 'merge'
const TERM_END_NAMED = /^merge off since (\S+), \d+ PRs ready, renew: /

export function termEndText(ended: string, ready: number, renewal: string): string {
  return `merge off since ${printedTerm(ended)}, ${ready} PRs ready, renew: ${renewal}`
}

function termEndNamedIn(text: string): string | null {
  return TERM_END_NAMED.exec(text)?.[1] ?? null
}

export function namesTermEndOf(text: string, ended: string): boolean {
  const named = termEndNamedIn(text)
  return named !== null && (named === ended || Date.parse(named) === Date.parse(ended))
}

export function supersededByTermEndAnswer(ended: string): string {
  return `superseded: the mode term ended at ${printedTerm(ended)} and one wait names the merge that is off since then`
}

export function renewalOfTermEnd(text: string, issuedSince: readonly ShardOnTerm[]): ShardOnTerm | null {
  const ended = termEndNamedIn(text)
  return ended === null ? null : issuedSince.find(shard => coversScope(shard.scope, MERGE_SCOPE) && Date.parse(shard.until) > Date.parse(ended)) ?? null
}

export class ShardTerm {
  private readonly reported = new Set<string>()

  constructor(private readonly parts: ShardTermParts, private readonly clock: () => Date, private readonly prefix: string = '') {}

  step(): string[] {
    try {
      return this.sweep(this.clock())
    }
    catch (error) {
      return [`${this.prefix}reading the terms of window shards failed: ${error instanceof Error ? error.message : String(error)}; retried on the next tick`]
    }
  }

  private noticeDue(shard: ShardOnTerm, now: Date): boolean {
    return Date.parse(shard.until) - now.getTime() <= this.parts.noticeHours * HOUR_MS && !this.parts.noticed(shard.id)
  }

  private termEnd(now: Date): string[] | null {
    const { termEnd, renewal } = this.parts
    const ended = termEnd?.ended() ?? null
    if (termEnd === undefined || ended === null || termEnd.asked(ended))
      return null
    for (const shard of this.parts.expired(now))
      this.parts.retire(shard.id, now)
    const text = termEndText(ended, termEnd.ready(), renewal)
    const wait = this.parts.ask({ text, command: renewal }, now, null, supersededByTermEndAnswer(ended))
    this.reported.add(wait)
    return [`${this.prefix}owner wait ${wait}: ${text}`]
  }

  private sweep(now: Date): string[] {
    return this.termEnd(now) ?? this.shardTerms(now)
  }

  private shardTerms(now: Date): string[] {
    const live = this.parts.active(now)
    const expired = this.parts.expired(now).map((shard) => {
      const successor = live.find(each => coversScope(each.scope, shard.scope))
      if (successor === undefined)
        return this.ask(now, expiredShardText(shard.id, now, shard.scope), shard.id)
      this.parts.retire(shard.id, now)
      return `${this.prefix}${supersededShardText(shard.id, successor.id)}`
    })
    const due = live.filter(shard => this.noticeDue(shard, now) && renewalOf(endingShardsText([shard], now), live) === null)
    const ending = due.length === 0 ? [] : [this.ask(now, endingShardsText(due, now), null)]
    return [...expired, ...ending].flatMap(line => line === null ? [] : [line])
  }

  private ask(now: Date, text: string, expiring: string | null): string | null {
    const wait = this.parts.ask({ text, command: this.parts.renewal }, now, expiring)
    if (this.reported.has(wait))
      return null
    this.reported.add(wait)
    return `${this.prefix}owner wait ${wait}: ${text}; renew with ${this.parts.renewal}`
  }
}
