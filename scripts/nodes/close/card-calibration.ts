export const CALIBRATION_SIZES = ['XS', 'S', 'M', 'L'] as const
export const WORK_TYPES = ['logic', 'move', 'migration', 'registry'] as const
export const VERDICTS = ['under', 'matched', 'over', 'unknown'] as const

export type CalibrationSize = typeof CALIBRATION_SIZES[number]
export type WorkType = typeof WORK_TYPES[number]
export type Verdict = typeof VERDICTS[number]

type Bounds = readonly [xs: number, s: number, m: number]

export const READING_BOUNDS: Bounds = [10_000, 30_000, 55_000]
export const DIFF_LINE_BOUNDS: Bounds = [30, 150, 600]
export const ROUND_BOUNDS: Bounds = [1, 1, 2]
export const MINUTE_BOUNDS: Bounds = [20, 60, 120]
const MS_PER_MINUTE = 60_000
export const MOVE_MIN_LINES = 20
export const MOVE_BALANCE = 0.1
export const MIGRATION_MIN_FILES = 5
export const MIGRATION_LINES_PER_FILE = 8

const READ_BEFORE_EDIT = 'read_before_edit'
const ACCOMPANYING = /\.(?:test|spec)\.[cm]?[jt]sx?$|^\.changeset\//
const REGISTRY_FILE = /\.json$/
const NUMSTAT_ROW = /^(\d+|-)\t(\d+|-)\t(.+)$/

export interface DiffFile {
  path: string
  added: number
  removed: number
}

export interface CalibrationInput {
  card: number
  size: string
  estimatedReading: number | null
  heartbeats: readonly Readonly<Record<string, unknown>>[]
  diff: readonly DiffFile[]
  rounds: number
  minutes?: number | null
  workType?: WorkType
}

export interface Measured<Value> {
  value: Value
  impliedSize: CalibrationSize | null
  verdict: Verdict
}

export interface CalibrationRecord {
  card: number
  estimate: { size: string, reading: number | null }
  readBeforeEdit: Measured<number | null>
  diff: Measured<{ lines: number, files: number }>
  rounds: Measured<number>
  time: Measured<number | null>
  workType: WorkType
  workSize: CalibrationSize
  costSize: CalibrationSize
}

export function numstatFiles(numstat: string): DiffFile[] {
  return numstat.split('\n').flatMap((row) => {
    const match = NUMSTAT_ROW.exec(row.trim())
    if (match === null)
      return []
    const count = (cell: string): number => (cell === '-' ? 0 : Number(cell))
    return [{ path: match[3]!, added: count(match[1]!), removed: count(match[2]!) }]
  })
}

export function readBeforeEditOf(heartbeats: readonly Readonly<Record<string, unknown>>[]): number | null {
  const values = heartbeats.flatMap((beat) => {
    const value = beat[READ_BEFORE_EDIT]
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? [value] : []
  })
  return values.length === 0 ? null : Math.max(...values)
}

function changedLines(files: readonly DiffFile[]): number {
  return files.reduce((sum, file) => sum + file.added + file.removed, 0)
}

export function workTypeOf(diff: readonly DiffFile[]): WorkType {
  const work = diff.filter(file => !ACCOMPANYING.test(file.path))
  if (work.length > 0 && work.every(file => REGISTRY_FILE.test(file.path)))
    return 'registry'
  if (work.length >= MIGRATION_MIN_FILES && changedLines(work) <= MIGRATION_LINES_PER_FILE * work.length)
    return 'migration'
  const added = work.reduce((sum, file) => sum + file.added, 0)
  const removed = work.reduce((sum, file) => sum + file.removed, 0)
  return Math.min(added, removed) >= MOVE_MIN_LINES && Math.abs(added - removed) <= MOVE_BALANCE * Math.max(added, removed) ? 'move' : 'logic'
}

function impliedSize(value: number, bounds: Bounds): CalibrationSize {
  const at = bounds.findIndex(bound => value <= bound)
  return CALIBRATION_SIZES[at < 0 ? bounds.length : at]!
}

function verdictOf(size: string, value: number | null, bounds: Bounds): Verdict {
  const estimated = CALIBRATION_SIZES.findIndex(each => each === size)
  if (value === null || estimated < 0)
    return 'unknown'
  if (estimated < bounds.length && value > bounds[estimated]!)
    return 'over'
  const below = estimated - 1
  if (below >= 0 && value <= bounds[below]! && bounds[below]! < (bounds[estimated] ?? Number.POSITIVE_INFINITY))
    return 'under'
  return 'matched'
}

function measured<Value>(value: Value, quantity: number | null, size: string, bounds: Bounds): Measured<Value> {
  return { value, impliedSize: quantity === null ? null : impliedSize(quantity, bounds), verdict: verdictOf(size, quantity, bounds) }
}

function larger(a: CalibrationSize, b: CalibrationSize): CalibrationSize {
  return CALIBRATION_SIZES.indexOf(a) >= CALIBRATION_SIZES.indexOf(b) ? a : b
}

function minutesOf(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

export function cardCalibration(input: CalibrationInput): CalibrationRecord {
  const readBeforeEdit = readBeforeEditOf(input.heartbeats)
  const lines = changedLines(input.diff)
  const diff = measured({ lines, files: input.diff.length }, lines, input.size, DIFF_LINE_BOUNDS)
  const rounds = measured(input.rounds, input.rounds, input.size, ROUND_BOUNDS)
  const minutes = minutesOf(input.minutes)
  const time = measured(minutes, minutes, input.size, MINUTE_BOUNDS)
  const roundsSize = impliedSize(input.rounds, ROUND_BOUNDS)
  return {
    card: input.card,
    estimate: { size: input.size, reading: input.estimatedReading },
    readBeforeEdit: measured(readBeforeEdit, readBeforeEdit, input.size, READING_BOUNDS),
    diff,
    rounds,
    time,
    workType: input.workType ?? workTypeOf(input.diff),
    workSize: larger(impliedSize(lines, DIFF_LINE_BOUNDS), roundsSize),
    costSize: time.impliedSize === null ? roundsSize : larger(time.impliedSize, roundsSize),
  }
}

const ESTIMATED_READING = /about (\d+) tokens of reading/

export interface ClosedCardReadings {
  card: number
  size: string
  seam: readonly string[]
  heartbeats: readonly Readonly<Record<string, unknown>>[]
  reviews: number
  numstat: string
  minutes?: number | null
}

export function totalMinutes(started: string | null, ended: string): number | null {
  if (started === null)
    return null
  const elapsed = Date.parse(ended) - Date.parse(started)
  return minutesOf(Math.round(elapsed / MS_PER_MINUTE * 10) / 10)
}

export function estimatedReadingOf(seam: readonly string[]): number | null {
  const estimate = seam.map(line => ESTIMATED_READING.exec(line)).find(match => match !== null)
  return estimate === undefined ? null : Number(estimate[1])
}

export function closedCardCalibration(readings: ClosedCardReadings): CalibrationRecord {
  return cardCalibration({
    card: readings.card,
    size: readings.size,
    estimatedReading: estimatedReadingOf(readings.seam),
    heartbeats: readings.heartbeats,
    diff: numstatFiles(readings.numstat),
    rounds: Math.max(1, readings.reviews),
    minutes: readings.minutes ?? null,
  })
}
