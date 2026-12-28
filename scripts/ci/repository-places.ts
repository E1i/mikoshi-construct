import type TS from 'typescript'
import type { Ways } from './repository-paths.js'
import path from 'node:path'
import { GENERATED_ROWS } from '../core/layout/generated-files.js'
import { anyWay, EVERY_WAY, fileWay, filledWays, inSequence, inside, isUnder, pathsNamed, ROOT_WAY, UNKNOWN_WAY } from './repository-paths.js'

export type FunctionNode = TS.FunctionDeclaration | TS.FunctionExpression | TS.ArrowFunction | TS.MethodDeclaration | TS.ConstructorDeclaration | TS.AccessorDeclaration

export interface Parameter { owner: FunctionNode, index: number }

export interface Place {
  inRepository: boolean
  untracked: boolean
  ofGit: boolean
  relative: boolean
  parameters: readonly Parameter[]
  startsAt: readonly Parameter[]
  ways: Ways<Parameter>
}

export const ELSEWHERE: Place = { inRepository: false, untracked: false, ofGit: false, relative: false, parameters: [], startsAt: [], ways: UNKNOWN_WAY }
export const REPOSITORY: Place = { ...ELSEWHERE, inRepository: true, ways: ROOT_WAY }
export const WHERE_IT_RUNS: Place = { ...ELSEWHERE, ways: ROOT_WAY }
export const EVERY_TRACKED_FILE: Place = { ...REPOSITORY, ways: EVERY_WAY }
export const UNTRACKED: Place = { ...ELSEWHERE, untracked: true }
const RELATIVE: Place = { ...ELSEWHERE, relative: true }
const OF_GIT: Place = { ...UNTRACKED, ofGit: true }

export const UNTRACKED_SEGMENT = /(?:^|\/)(?:[\w.-]*fixture[\w.-]*|node_modules|dist|\.git|\.construct)(?:\/|$)/
const GIT_FOLDER = /(?:^|\/)\.git(?:\/|$)/
const NOT_A_RELATIVE_PATH = /^(?:[/~\-]|[a-z][\w+.-]*:)|[\n<>|{}*]/
const PUBLISHED_CONTENT = 'templates'

export function joined(places: readonly Place[], between = '/'): Place {
  if (places.some(place => place.untracked))
    return places.some(place => place.ofGit) ? OF_GIT : UNTRACKED
  return {
    inRepository: places.some(place => place.inRepository),
    untracked: false,
    ofGit: false,
    relative: places[0]?.relative ?? false,
    parameters: places.flatMap(place => place.parameters),
    startsAt: places[0]?.startsAt ?? [],
    ways: inSequence(places.map(place => place.ways), between),
  }
}

export function anyOf(places: readonly Place[]): Place {
  const tracked = places.filter(place => !place.untracked)
  if (tracked.length === 0)
    return places.length === 0 ? ELSEWHERE : UNTRACKED
  return {
    inRepository: tracked.some(place => place.inRepository),
    untracked: false,
    ofGit: false,
    relative: tracked.some(place => place.relative),
    parameters: tracked.flatMap(place => place.parameters),
    startsAt: tracked.flatMap(place => place.startsAt),
    ways: anyWay(tracked.map(place => place.ways)),
  }
}

export function oneOf(places: readonly Place[]): Place {
  return places.some(place => place.ofGit) ? OF_GIT : anyOf(places)
}

export function placeOfGiven(parameter: Parameter): Place {
  return { ...ELSEWHERE, parameters: [parameter], startsAt: [parameter], ways: [[parameter]] }
}

export function placeOfText(text: string): Place {
  if (GIT_FOLDER.test(text))
    return OF_GIT
  if (UNTRACKED_SEGMENT.test(text))
    return UNTRACKED
  return { ...(text === '' || NOT_A_RELATIVE_PATH.test(text) ? ELSEWHERE : RELATIVE), ways: [[text]] }
}

export function generatedPlace(id: string): Place {
  const row = GENERATED_ROWS.find(generated => generated.id === id)
  return row === undefined ? ELSEWHERE : placeOfText(row.path)
}

export function placeOfTheModule(property: string, file: string): Place {
  if (property === 'dirname')
    return { ...REPOSITORY, ways: fileWay(path.posix.dirname(file)) }
  return property === 'filename' || property === 'url' ? { ...REPOSITORY, ways: fileWay(file) } : ELSEWHERE
}

export function filledBy(place: Place, given: (parameter: Parameter) => Place): Place {
  const starts = place.startsAt.map(given).filter(start => !start.untracked)
  const { inRepository, untracked, ofGit, parameters } = joined([{ ...place, parameters: [] }, ...place.parameters.map(given)])
  return { inRepository, untracked, ofGit, parameters, relative: !untracked && (place.relative || starts.some(start => start.relative)), startsAt: starts.flatMap(start => start.startsAt), ways: filledWays(place.ways, parameter => given(parameter).ways) }
}

export function isTracked(place: Place): boolean {
  return !place.untracked && (place.inRepository || place.relative)
}

export function publishedOnly(place: Place): Place {
  const ways = place.ways.filter(way => pathsNamed([way]).some(file => isUnder(file, PUBLISHED_CONTENT)))
  return ways.length === 0 ? { ...place, inRepository: false, relative: false } : { ...place, ways }
}

export function namedInTheRepository(given: readonly Place[], isRun: boolean): Place[] {
  const isNamed = !isRun || given.some(isTracked)
  return given.map(place => isNamed && !place.untracked ? place : { ...place, ways: UNKNOWN_WAY })
}

export function widened(place: Place): Place {
  return { ...place, ways: isTracked(place) ? EVERY_WAY : UNKNOWN_WAY }
}

export function listedIn(folder: Place): Place {
  return { ...folder, ways: inside(folder.ways) }
}

export function readPaths(place: Place): string[] {
  return !isTracked(place) ? [] : pathsNamed(place.ways).filter(file => !UNTRACKED_SEGMENT.test(file))
}
