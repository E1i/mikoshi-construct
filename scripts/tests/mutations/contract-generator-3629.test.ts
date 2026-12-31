/* eslint-disable test/prefer-lowercase-title -- card #3629 asks each title to be the id of its mutation */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { tagCli } from '../../contract/json-samples.js'
import { commandsFromHelp, tagSurfaceReading } from '../../contract/surface.js'
import { InMemoryPrograms } from '../../ports/child-process.js'

vi.mock('node:child_process', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:child_process')>()
  return {
    ...real,
    spawnSync: () => {
      throw new Error('a program was started past the port in memory')
    },
  }
})

const TREE = '/tag-tree'
const ROOT_HELP = 'A tool (construct v1)\n\nUSAGE construct doctor\n'
const DOCTOR_HELP = 'Checks (construct doctor v1)\n\nOPTIONS\n\n  --json  Print JSON\n'

it('Me7f477dcea2dddac03dd74096a9644444b4c3cdcc06fa86e9caad7c84843af56', () => {
  const homes: { home: string, stood: boolean }[] = []
  commandsFromHelp(tagCli(TREE), new InMemoryPrograms(({ args, options }) => {
    const home = options.env?.HOME ?? ''
    homes.push({ home: path.basename(home), stood: existsSync(home) })
    return { output: args.includes('doctor') ? DOCTOR_HELP : ROOT_HELP }
  }))
  const own = { home: expect.stringMatching(/^construct-help-/), stood: true }
  expect(homes).toEqual([own, own])
})

it('M88a37a701140baf65042f011c19ba1c8dd67424d1e986c1192d3f03e51ac8b39', () => {
  const programs = new InMemoryPrograms(({ args }) => args.includes('doctor') ? { output: '{"answeredBy":"the port"}' } : { exitCode: 1 })
  expect(tagSurfaceReading(TREE, programs).jsonKeys).toMatchObject({ doctor: { noManifest: { root: 'object', keys: ['answeredBy'] } } })
})
