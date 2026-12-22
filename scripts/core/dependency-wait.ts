import type { DatabaseSync } from 'node:sqlite'
import { archivedInState } from './archive.js'
import { REVIVE_SOURCE } from './events.js'

export interface DependencyWaitNames {
  admitted: string
  backfillSource: string
  mergeDone: string
  prClosed: string
  prOpened: string
  prObserved: string
  settledUpdateStates: readonly string[]
  verified: string
}

export interface DependencyWait {
  unmerged: string
  updateDue: string
  held: string
  unmergedDependenciesOf: (db: DatabaseSync, mergedCards: readonly number[], cardId: number) => number[]
  unmergedDependenciesAmong: (db: DatabaseSync, everyMergedCard: readonly number[], cardId: number) => number[]
  updateDueOn: (db: DatabaseSync, mergedCards: readonly number[], head: { card: number, pr: number, head: string }) => boolean
}

export const MERGED_CARDS = 'merged_cards'

const ARCHIVED_MERGED = 'merged'

export function mergedWithTheArchive(db: DatabaseSync, mergedCards: readonly number[]): number[] {
  return [...new Set([...mergedCards, ...archivedInState(db, ARCHIVED_MERGED)])]
}

export function mergedCardsBinding(mergedCards: readonly number[]): Record<typeof MERGED_CARDS, string> {
  return { [MERGED_CARDS]: JSON.stringify(mergedCards) }
}

function latestAdmissionDepends(names: DependencyWaitNames, card: string): string {
  return `
  SELECT depends.value AS card_id FROM json_each((
    SELECT admitted.payload FROM events AS admitted
    WHERE admitted.legacy = 0 AND admitted.type = '${names.admitted}' AND admitted.card_id = ${card}
      AND json_extract(admitted.payload, '$.source') IS NOT '${names.backfillSource}'
    ORDER BY admitted.id DESC LIMIT 1
  ), '$.depends') AS depends
  WHERE depends.type = 'integer'
`
}

function aMergeOfTheDependency(names: DependencyWaitNames, merge: string): string {
  return `((${merge}.type = '${names.mergeDone}' AND ${merge}.legacy = 0) OR (${merge}.type = '${names.prClosed}' AND json_extract(${merge}.payload, '$.merged') = 1))`
}

function unmergedDependenciesWhere(names: DependencyWaitNames, card: string): string {
  return `
  SELECT dependency.card_id FROM (${latestAdmissionDepends(names, card)}) AS dependency
  WHERE NOT EXISTS (SELECT 1 FROM events AS done WHERE ${aMergeOfTheDependency(names, 'done')} AND done.card_id = dependency.card_id)
    AND dependency.card_id NOT IN (SELECT value FROM json_each(:${MERGED_CARDS}))
    AND NOT EXISTS (SELECT 1 FROM events AS legacy WHERE legacy.type = 'merge' AND legacy.legacy = 1 AND legacy.card_id = dependency.card_id)
    AND NOT EXISTS (SELECT 1 FROM events AS verified WHERE verified.type = '${names.verified}' AND verified.legacy = 0 AND verified.pr IS NULL
      AND verified.card_id = dependency.card_id AND json_extract(verified.payload, '$.report') IS NOT NULL
      AND verified.id > coalesce((SELECT max(revived.id) FROM events AS revived WHERE revived.legacy = 0 AND revived.type = '${names.admitted}'
        AND revived.card_id = dependency.card_id AND json_extract(revived.payload, '$.source') = '${REVIVE_SOURCE}'), 0))
  ORDER BY dependency.card_id
`
}

interface HeadRef {
  card: string
  pr: string
  head: string
}

const THE_PRS_ROW: HeadRef = { card: 'prs.card_id', pr: 'prs.pr', head: 'prs.head' }

const BOUND_PARAMETERS: HeadRef = { card: ':card', pr: ':pr', head: ':head' }

function aDependencyMergedUnderTheHead(names: DependencyWaitNames, at: HeadRef): string {
  return `EXISTS (
  SELECT 1 FROM (${latestAdmissionDepends(names, at.card)}) AS dependency
  JOIN events AS dependency_merge ON dependency_merge.card_id = dependency.card_id
    AND ${aMergeOfTheDependency(names, 'dependency_merge')}
  WHERE dependency_merge.id > (SELECT min(seen.id) FROM events AS seen WHERE seen.pr = ${at.pr} AND seen.head = ${at.head} AND seen.type IN ('${names.prOpened}', '${names.prObserved}'))
    AND NOT EXISTS (SELECT 1 FROM tasks AS tried WHERE tried.queue = 'update' AND tried.pr = ${at.pr} AND tried.head = ${at.head}
      AND tried.state IN (${names.settledUpdateStates.map(state => `'${state}'`).join(', ')}) AND tried.event_id > dependency_merge.id)
)`
}

export function dependencyWaitOf(names: DependencyWaitNames): DependencyWait {
  const unmerged = `EXISTS (${unmergedDependenciesWhere(names, 'prs.card_id')})`
  const updateDue = `(NOT ${unmerged} AND ${aDependencyMergedUnderTheHead(names, THE_PRS_ROW)})`
  const ofACard = unmergedDependenciesWhere(names, '?')
  const mergedUnderABoundHead = `SELECT ${aDependencyMergedUnderTheHead(names, BOUND_PARAMETERS)} AS merged`
  const unmergedDependenciesAmong = (db: DatabaseSync, everyMergedCard: readonly number[], cardId: number): number[] =>
    (db.prepare(ofACard).all(mergedCardsBinding(everyMergedCard), cardId) as { card_id: number }[]).map(row => Number(row.card_id))
  const unmergedDependenciesOf = (db: DatabaseSync, mergedCards: readonly number[], cardId: number): number[] =>
    unmergedDependenciesAmong(db, mergedWithTheArchive(db, mergedCards), cardId)
  return {
    unmerged,
    updateDue,
    held: `(${unmerged} OR ${updateDue})`,
    unmergedDependenciesOf,
    unmergedDependenciesAmong,
    updateDueOn: (db, mergedCards, head) => unmergedDependenciesOf(db, mergedCards, head.card).length === 0
      && (db.prepare(mergedUnderABoundHead).get({ card: head.card, pr: head.pr, head: head.head }) as { merged: number }).merged === 1,
  }
}
