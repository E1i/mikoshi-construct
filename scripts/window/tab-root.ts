import { readFileSync, realpathSync } from 'node:fs'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { misaddressedPromptRefusal, PROMPT_REFUSED_EXIT } from './tab.js'

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const refusal = misaddressedPromptRefusal(readFileSync(0, 'utf8'), process.env, process.cwd())
  if (refusal !== null) {
    console.error(refusal)
    process.exitCode = PROMPT_REFUSED_EXIT
  }
}
