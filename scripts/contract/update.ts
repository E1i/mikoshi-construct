import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { BUS_VERSION, BUS_VERSION_RECORD } from '../core/bus-version.js'
import { openBus } from '../core/db.js'
import { repositoryRoot } from '../core/layout/built-entry.js'
import { GENERATED_FILES } from '../core/layout/generated-files.js'
import { claudeAdapterWith } from '../ports/client/claude/adapter.js'
import { settingsFlag, shiftSettings } from '../ports/shift-settings.js'
import { generateFactory, renderFactory } from './factory.js'
import { CONCEPT_FOLDER, conceptFiles, renderFactoryIndex } from './factory/by-concept.js'
import { withLaws } from './factory/laws.js'
import { generateSurface, renderSurface } from './surface.js'

const REPO_ROOT = repositoryRoot(import.meta.dirname, '../..')
const SURFACE_FILE = path.join(REPO_ROOT, GENERATED_FILES.surface.path)
const FACTORY_FILE = path.join(REPO_ROOT, GENERATED_FILES.factory.path)
const CONCEPTS_DIR = path.join(REPO_ROOT, CONCEPT_FOLDER)
const client = claudeAdapterWith({ shiftSettings, settingsFlag })

writeFileSync(SURFACE_FILE, renderSurface(generateSurface()))
console.warn(`[contract] ${path.relative(process.cwd(), SURFACE_FILE)}`)
const factoryText = renderFactory(withLaws(generateFactory({ id: client.id, isClient: client.processes.isClient }, { version: BUS_VERSION, versionRecord: BUS_VERSION_RECORD, open: openBus })))
const concepts = conceptFiles(JSON.parse(factoryText) as object)
writeFileSync(FACTORY_FILE, renderFactoryIndex(concepts))
console.warn(`[contract] ${path.relative(process.cwd(), FACTORY_FILE)}`)
mkdirSync(CONCEPTS_DIR, { recursive: true })
for (const file of readdirSync(CONCEPTS_DIR).filter(file => !(file in concepts)))
  rmSync(path.join(CONCEPTS_DIR, file), { recursive: true, force: true })
for (const [file, text] of Object.entries(concepts))
  writeFileSync(path.join(CONCEPTS_DIR, file), text)
console.warn(`[contract] ${path.relative(process.cwd(), CONCEPTS_DIR)}/ (${Object.keys(concepts).length} concept files)`)
