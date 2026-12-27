import path from 'node:path'

const ROOT = '\u0001'
const UNKNOWN = '\0'
const BASE_OF_A_URL = '\u0002'
const OUTSIDE = `${ROOT}/..`
const SEPARATOR = '/'
const PARENT = '..'
const SEGMENTS_AT_MOST = 24
const WAYS_AT_MOST = 512
const WILDCARD = /[*?{]/
const EXCLUDES = '!'
const HIDDEN_SEGMENT = /(^|\/)\./g
const LEADING_SEPARATORS = /^\/+/
const TRAILING_SEPARATORS = /\/+$/

export const EVERYTHING = '**'

export type Pieces<Given extends object> = readonly (string | Given)[]
export type Ways<Given extends object> = readonly Pieces<Given>[]

export const UNKNOWN_WAY: Ways<never> = [[UNKNOWN]]
export const ROOT_WAY: Ways<never> = [[ROOT]]
export const EVERY_WAY: Ways<never> = [[`${ROOT}/${UNKNOWN}`]]

export function fileWay(file: string): Ways<never> {
  return [[`${ROOT}/${file}`]]
}

function withoutLastSegment(folder: string): string {
  const trimmed = folder.replace(TRAILING_SEPARATORS, '')
  if (trimmed === ROOT)
    return `${ROOT}/`
  return trimmed === '' ? `${PARENT}/` : trimmed.slice(0, trimmed.lastIndexOf(SEPARATOR) + 1)
}

function openedAt(text: string, at: number): string[] {
  let known = text.slice(0, at)
  let below = 1
  for (const segment of text.slice(at + 1).split(SEPARATOR).slice(1)) {
    if (segment !== PARENT) {
      below += segment === '' || segment === '.' ? 0 : 1
      continue
    }
    below -= 1
    if (below === 0 && !known.endsWith(SEPARATOR))
      known = known.slice(0, known.lastIndexOf(SEPARATOR) + 1)
    if (below < 0) {
      known = withoutLastSegment(known)
      below = 0
    }
  }
  return below === 0 && known !== '' ? [`${known}${UNKNOWN}`, known] : [`${known}${UNKNOWN}`]
}

function normal(text: string): string {
  if (text === '' || text === UNKNOWN)
    return text
  const tidy = path.posix.normalize(text)
  if (tidy === '..' || tidy.startsWith('../'))
    return text.startsWith(ROOT) ? OUTSIDE : tidy
  const segments = tidy.split(SEPARATOR)
  return segments.length > SEGMENTS_AT_MOST ? `${segments.slice(0, SEGMENTS_AT_MOST).join(SEPARATOR)}/${UNKNOWN}` : tidy
}

function settled(raw: string): string[] {
  const text = raw.slice(Math.max(0, raw.lastIndexOf(ROOT)))
  const [first, ...after] = text.split(BASE_OF_A_URL)
  const based = after.reduce((base, rest) => `${base.endsWith(SEPARATOR) ? base : `${base}/../`}${rest}`, first!)
  const at = based.indexOf(UNKNOWN)
  return (at === -1 ? [based] : openedAt(based, at)).map(anchored)
}

function anchored(known: string): string {
  const tail = known.startsWith(`${ROOT}/`) ? known.slice(ROOT.length).replace(LEADING_SEPARATORS, '') : null
  if (tail === null)
    return normal(known)
  if (tail === '' || tail.startsWith(UNKNOWN))
    return `${ROOT}/${tail}`
  const tidy = normal(tail)
  return tidy === '..' || tidy.startsWith('../') ? OUTSIDE : `${ROOT}/${tidy === '.' ? '' : tidy}`
}

function merged<Given extends object>(pieces: Pieces<Given>): Ways<Given> {
  const out: (string | Given)[] = []
  for (const piece of pieces) {
    const last = out.at(-1)
    if (typeof piece === 'string' && typeof last === 'string')
      out[out.length - 1] = last + piece
    else
      out.push(piece)
  }
  return out.length === 1 && typeof out[0] === 'string' ? settled(out[0]).map(way => [way]) : [out]
}

function keyed<Given extends object>(ways: Ways<Given>): Ways<Given> {
  const texts = new Set<string>()
  const kept = ways.filter((way) => {
    const [only] = way
    if (way.length !== 1 || typeof only !== 'string')
      return true
    return !texts.has(only) && texts.add(only) !== undefined
  })
  return kept.length > WAYS_AT_MOST ? EVERY_WAY : kept
}

export function anyWay<Given extends object>(all: readonly Ways<Given>[]): Ways<Given> {
  return keyed(all.flat())
}

export function inSequence<Given extends object>(parts: readonly Ways<Given>[], between: string): Ways<Given> {
  let ways: Ways<Given> = [[]]
  parts.forEach((part, index) => {
    if (ways.length * part.length > WAYS_AT_MOST)
      ways = EVERY_WAY
    else
      ways = ways.flatMap(way => part.map(next => [...way, ...(index === 0 ? [] : [between]), ...next]))
  })
  return keyed(ways.flatMap(merged))
}

export function besideAUrl<Given extends object>(reference: Ways<Given>, base: Ways<Given>): Ways<Given> {
  return inSequence([base, reference], BASE_OF_A_URL)
}

export function parentOf<Given extends object>(ways: Ways<Given>): Ways<Given> {
  return inSequence([ways, [[PARENT]]], SEPARATOR)
}

export function inside<Given extends object>(ways: Ways<Given>): Ways<Given> {
  return inSequence([ways, UNKNOWN_WAY], SEPARATOR)
}

export function filledWays<Given extends object>(ways: Ways<Given>, given: (piece: Given) => Ways<Given>): Ways<Given> {
  return anyWay(ways.map(way => way.some(piece => typeof piece !== 'string') ? inSequence(way.map(piece => typeof piece === 'string' ? [[piece]] : given(piece)), '') : [way]))
}

function remainder<Given extends object>(from: Pieces<Given>, to: Pieces<Given>): Ways<Given> {
  const last = from.length - 1
  const isUnderIt = from.every((piece, index) => piece === to[index] || (index === last && typeof piece === 'string' && String(to[index]).startsWith(piece)))
  const start = from[last]
  const end = to[last]
  const cut = typeof start === 'string' && typeof end === 'string' ? end.slice(start.length) : ''
  const [next, ...rest] = [...(cut === '' ? [] : [cut]), ...to.slice(from.length)]
  const isWhole = typeof next === 'string' && (next.startsWith(SEPARATOR) || (typeof start === 'string' && start.endsWith(SEPARATOR)))
  return isUnderIt && isWhole ? merged([next.replace(LEADING_SEPARATORS, ''), ...rest]) : UNKNOWN_WAY
}

export function relativeWays<Given extends object>(from: Ways<Given>, to: Ways<Given>): Ways<Given> {
  return keyed(from.flatMap(start => to.flatMap(end => remainder(start, end))))
}

function namedBy(way: string): string[] {
  if (way === OUTSIDE || way.startsWith(SEPARATOR) || way.startsWith(PARENT))
    return []
  const file = (way.startsWith(ROOT) ? way.slice(ROOT.length) : way).replace(LEADING_SEPARATORS, '')
  if (file === '' || file === '.' || file.startsWith(UNKNOWN))
    return [EVERYTHING]
  if (file.startsWith(EXCLUDES))
    return []
  if (!file.endsWith(UNKNOWN))
    return [file.replace(TRAILING_SEPARATORS, '')]
  const known = file.slice(0, -UNKNOWN.length)
  return known.endsWith(SEPARATOR) ? [known.slice(0, -1)] : [`${known}*`]
}

export function pathsNamed<Given extends object>(ways: Ways<Given>): string[] {
  const texts = ways.map(way => way.length === 1 && typeof way[0] === 'string' ? way[0] : UNKNOWN)
  const started = texts.filter(text => !text.startsWith(UNKNOWN))
  return [...new Set((started.length === 0 ? texts : started).flatMap(namedBy))]
}

export function isUnder(file: string, folder: string): boolean {
  return file === folder || file.startsWith(`${folder}/`)
}

function meetsOne(file: string, read: string): boolean {
  if (read === EVERYTHING)
    return true
  if (!WILDCARD.test(read))
    return isUnder(file, read)
  const shown = (text: string): string => text.replaceAll(HIDDEN_SEGMENT, '$1')
  return [read, `${read}/**`].some(mask => path.posix.matchesGlob(shown(file), shown(mask)))
}

export function meets(changed: readonly string[], reads: readonly string[]): boolean {
  return reads.some(read => changed.some(file => meetsOne(file, read)))
}
