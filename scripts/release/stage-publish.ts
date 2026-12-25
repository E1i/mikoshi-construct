import type { ProgramEnd, ProgramResult, Programs } from '../ports/child-process.js'
import type { RegistryFetchers } from './registry.js'
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { text } from 'node:stream/consumers'
import { fileURLToPath } from 'node:url'
import { processPrograms } from '../ports/child-process.js'
import { checkVersion, REGISTRY } from './registry.js'
import { STAGE_RECORD_FILE, stageIdFrom } from './stage.js'

const NPM = 'npm'
const STAGE_ARGS = ['stage', 'publish', '--json', '--ignore-scripts', '--access', 'public', '--tag', 'latest'] as const

export interface StageOptions {
  root?: string
  fetchers?: RegistryFetchers
  programs?: Programs
}

export type PublishEnd = ProgramEnd & Pick<ProgramResult, 'output'>

export async function startPublish(programs: Programs = processPrograms): Promise<PublishEnd> {
  const publish = programs.start(NPM, STAGE_ARGS, { output: 'piped', errors: 'terminal' })
  const [output, end] = await Promise.all([publish.output === null ? '' : text(publish.output), publish.ended])
  return { ...end, output }
}

function publishedOutput({ exitCode, startError, runError, output }: PublishEnd): string {
  const broken = startError ?? runError
  if (broken !== null)
    throw new Error(broken.message)
  if (exitCode !== 0)
    throw new Error(`Command failed: ${[NPM, ...STAGE_ARGS].join(' ')}`)
  return output
}

export async function stageVersion({ root = process.cwd(), fetchers = REGISTRY, programs = processPrograms }: StageOptions = {}): Promise<string> {
  const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { name: string, version: string }
  const specifier = `${manifest.name}@${manifest.version}`
  const onRegistry = await checkVersion({ packageName: manifest.name, version: manifest.version }, fetchers)

  if (onRegistry === 'unreachable')
    throw new Error(`The registry could not be asked about ${specifier}, so whether to stage it is undetermined.`)
  if (onRegistry !== 'absent')
    return `${specifier} is already on the registry; nothing to stage.`

  const stageId = stageIdFrom(publishedOutput(await startPublish(programs)), manifest.name)
  writeFileSync(path.join(root, STAGE_RECORD_FILE), `${JSON.stringify({ version: manifest.version, stageId })}\n`)
  return `${specifier} is staged as ${stageId} and awaits approval.`
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  console.log(await stageVersion())
