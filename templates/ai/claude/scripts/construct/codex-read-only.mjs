import { spawnSync } from 'node:child_process'
import process from 'node:process'

const USAGE = 'usage: node scripts/construct/codex-read-only.mjs <tree> <prompt>'
const REFUSED = 2

export function readOnlyArgs(argv) {
  const [tree, prompt, ...extra] = argv
  if (tree === undefined || prompt === undefined || extra.length > 0 || tree === '' || tree.startsWith('-'))
    return null
  return ['exec', '--json', '-s', 'read-only', '-C', tree, '--', prompt]
}

const args = readOnlyArgs(process.argv.slice(2))
if (args === null) {
  process.stderr.write(`${USAGE}\n`)
  process.exitCode = REFUSED
}
else {
  const ran = spawnSync('codex', args, { stdio: 'inherit' })
  process.exitCode = ran.status ?? 1
}
