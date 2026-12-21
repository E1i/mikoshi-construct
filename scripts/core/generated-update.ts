import type { GeneratedRow } from './generated-files.js'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { ADMITTED_ONLY_BY_THE_OWNER, commandLine, GENERATED_FILES, GENERATED_ROWS, LEFT_OUT_OF_THE_UPDATE, RATCHET_FILE } from './generated-files.js'

export interface UpdateStep {
  rebuild: readonly string[]
  paths: readonly string[]
}

type RebuiltRow = Pick<GeneratedRow, 'id' | 'path'> & { rebuild: readonly string[] }

function rebuiltRows(rows: readonly GeneratedRow[]): RebuiltRow[] {
  return rows.flatMap(({ id, path, rebuild }) => rebuild === null || ADMITTED_ONLY_BY_THE_OWNER.includes(path) ? [] : [{ id, path, rebuild }])
}

export function updateSteps(rows: readonly GeneratedRow[] = GENERATED_ROWS): UpdateStep[] {
  const declarations = commandLine(GENERATED_FILES.moduleFiles.rebuild)
  const steps = new Map<string, UpdateStep>()
  for (const { path, rebuild } of rebuiltRows(rows)) {
    const command = commandLine(rebuild)
    steps.set(command, { rebuild, paths: [...steps.get(command)?.paths ?? [], path] })
  }
  const ordered = [...steps]
  return [
    ...ordered.filter(([command]) => command === declarations).map(([, step]) => step),
    ...ordered.filter(([command]) => command !== declarations).map(([, step]) => step),
    { rebuild: RATCHET_FILE.rebuild, paths: [RATCHET_FILE.path] },
  ]
}

export function placeProblems(rows: readonly GeneratedRow[] = GENERATED_ROWS, reasons: Readonly<Record<string, string>> = LEFT_OUT_OF_THE_UPDATE): string[] {
  const placed = new Set(rebuiltRows(rows).map(row => row.id))
  const registered = new Set(rows.map(row => row.id))
  return [
    ...rows.filter(row => !placed.has(row.id) && !(row.id in reasons)).map(row => `${row.id} (${row.path}) is neither rebuilt by generated:update nor given a reason in LEFT_OUT_OF_THE_UPDATE`),
    ...Object.entries(reasons).filter(([, reason]) => reason.trim() === '').map(([id]) => `${id} has a blank reason in LEFT_OUT_OF_THE_UPDATE`),
    ...Object.keys(reasons).filter(id => placed.has(id)).map(id => `${id} has a reason in LEFT_OUT_OF_THE_UPDATE and a place in generated:update`),
    ...Object.keys(reasons).filter(id => !registered.has(id)).map(id => `${id} has a reason in LEFT_OUT_OF_THE_UPDATE and no row in the registry`),
  ]
}

function shellWord(text: string): string {
  return `'${text.replaceAll('\'', '\'\\\'\'')}'`
}

export function renderUpdate(steps: readonly UpdateStep[]): string {
  return steps.map(({ rebuild, paths }) => {
    const stopped = `[generated:update] stopped at ${paths.join(', ')}: ${commandLine(rebuild)} failed`
    return `pnpm ${rebuild.map(shellWord).join(' ')} || { echo ${shellWord(stopped)} >&2; exit 1; }\n`
  }).join('')
}

export function printUpdate(rows: readonly GeneratedRow[] = GENERATED_ROWS, reasons: Readonly<Record<string, string>> = LEFT_OUT_OF_THE_UPDATE): void {
  const problems = placeProblems(rows, reasons)
  if (problems.length > 0) {
    console.error(problems.join('\n'))
    process.exitCode = 1
  }
  else {
    process.stdout.write(renderUpdate(updateSteps(rows)))
  }
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  printUpdate()
