import { readFileSync } from 'node:fs'
import path from 'node:path'

export const PAGE_SCRIPT_FILES: readonly string[] = [
  path.join(import.meta.dirname, 'patch.js'),
  path.join(import.meta.dirname, 'process-state.js'),
  path.join(import.meta.dirname, 'table-view.js'),
  path.join(import.meta.dirname, 'blind-spots-view.js'),
  path.join(import.meta.dirname, 'script.js'),
  path.join(import.meta.dirname, 'round-clock.js'),
]

const BETWEEN_SCRIPTS = '\n;\n'

export const PAGE_SCRIPTS = PAGE_SCRIPT_FILES.map(file => readFileSync(file, 'utf8')).join(BETWEEN_SCRIPTS)
