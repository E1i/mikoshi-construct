/* eslint-disable test/prefer-lowercase-title -- card #3561 asks each title to be the id of its mutation */
import type { Lease } from '../../nodes/review/depth-sources.js'
import type { DryRunTarget } from '../../nodes/review/review-worker.js'
import type { RoleStamp } from '../../ports/client/contract.js'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'
import { PREFIX } from '../../nodes/review/review-session.js'
import { DRY_RUN_FLAG, dryRunTarget } from '../../nodes/review/review-worker.js'
import { recordReviewSessionBegan } from '../../nodes/review/reviewer.js'
import { UNREAD_GAUGES } from '../../ports/client/contract.js'
import { cardBody, sha } from '../bus/github-fake.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const REVIEW_ROOT = path.join(REPO_ROOT, 'scripts/nodes/review/review-root.ts')
const REVIEW_ROOT_URL = pathToFileURL(REVIEW_ROOT).href
const PROGRAM_LIMIT_MS = 60_000
const TEST_LIMIT_MS = 90_000
const TS = '2026-12-29T12:00:00.000Z'
const PR = 3561
const HEAD = sha('b')
const REFUSAL = 'the client is signed out'
const NO_ISOLATION = 'no sandbox on this machine'
const REFUSED_CLIENT = { code: 1, said: [`${PREFIX}${DRY_RUN_FLAG} ${PR}: the client is refused: ${REFUSAL}; nothing reviewed`] }
const STOPPED_AT_ISOLATION = { code: 1, said: [`${PREFIX}${DRY_RUN_FLAG} ${PR}: no runtime isolation: ${NO_ISOLATION}; nothing reviewed`] }
const SWITCHED_OFF = 'switched off; start it with'
const STAMPED_LINE = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z \[bus:review\] switched off/
const LEASE: Lease = { taskKey: 'review:now', queue: 'review', cardId: 1, pr: PR, head: HEAD, leaseGen: 1, actor: 'worker:review:w' }
const STAMP: RoleStamp = { role: 'review', role_version: 1, instruction_sha: sha('c') }

function printedBy(script: string, env: NodeJS.ProcessEnv = {}): string {
  const home = mkdtempSync(path.join(tmpdir(), 'node-review-3561-'))
  try {
    const { stdout, stderr } = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', '--input-type=module', '--eval', script], { cwd: REPO_ROOT, encoding: 'utf8', timeout: PROGRAM_LIMIT_MS, env: { ...process.env, CONSTRUCT_BUS_DB: path.join(home, 'bus.db'), ...env } })
    expect(stdout, stderr).not.toBe('')
    return stdout
  }
  finally {
    rmSync(home, { recursive: true, force: true })
  }
}

function dryRunUnderClient(refusal: string | null): unknown {
  return JSON.parse(printedBy(`
    const { runReview } = await import(${JSON.stringify(REVIEW_ROOT_URL)})
    const said = []
    console.error = line => said.push(line)
    const code = await runReview(${JSON.stringify([DRY_RUN_FLAG, String(PR)])}, {
      clientRefusal: () => ${JSON.stringify(refusal)},
      isolation: () => ({ level: 'none', why: ${JSON.stringify(NO_ISOLATION)} }),
    })
    process.stdout.write(JSON.stringify({ code, said }))
  `))
}

function printedByMain(argv: string[], env: NodeJS.ProcessEnv = {}): string {
  return printedBy(`
    console.error = console.log
    process.argv = ${JSON.stringify(argv)}
    await import(${JSON.stringify(REVIEW_ROOT_URL)})
  `, env)
}

function targetAt({ status = 200, head = HEAD, body = cardBody(PR) }: { status?: number, head?: string, body?: string } = {}): DryRunTarget {
  return dryRunTarget(() => ({ status, headers: {}, body: { head: { sha: head }, body } }), PR)
}

function beganKeyOf(lease: Lease, session: string): string | undefined {
  const keys: (string | undefined)[] = []
  recordReviewSessionBegan((draft) => {
    keys.push(draft.dedupeKey)
    return true
  }, TS, lease, session, UNREAD_GAUGES, STAMP)
  return keys[0]
}

const TARGET = { cardId: PR + 100, pr: PR, head: HEAD }

it('M77829eea090ad4fd2c0c5c8af4a92da2c7918d03881d6a7b494cce71081a83d6', () => {
  expect(dryRunUnderClient(REFUSAL)).toEqual(REFUSED_CLIENT)
}, TEST_LIMIT_MS)

it('M2294df711a79864dc567ef28624ffcad6cd4639ceca36b5d67b974289b05f459', () => {
  expect(dryRunUnderClient(REFUSAL)).toEqual(REFUSED_CLIENT)
}, TEST_LIMIT_MS)

it('Maaede80589e2025e57acfd3db3406808075ea0ecc90afae236b1c3366930d4f1', () => {
  expect(dryRunUnderClient(REFUSAL)).toEqual(REFUSED_CLIENT)
}, TEST_LIMIT_MS)

it('Me9809f77d6406b6d3043daac74ffd7932b001d75052f7432adc2a9b4b8332def', () => {
  expect(dryRunUnderClient(null)).toEqual(STOPPED_AT_ISOLATION)
}, TEST_LIMIT_MS)

it('Md204706e940daf56e4750e593b235336830899675146b71a68857019c70a66c0', () => {
  expect(dryRunUnderClient(REFUSAL)).toEqual(REFUSED_CLIENT)
}, TEST_LIMIT_MS)

it('Me722b2db45bdeb3cfc56b9955fe0ff13fed8388bcc69ffd786aa5f268346f976', () => {
  expect(printedByMain([process.execPath, REVIEW_ROOT], { BUS_LOG_STAMP: '1' })).toMatch(STAMPED_LINE)
}, TEST_LIMIT_MS)

it('M0fbe4bfa37560c0d9126c2fe2bcc91ed37bb5f4ad19ad5d396d137ded01a1cca', () => {
  expect(printedByMain([DRY_RUN_FLAG, REVIEW_ROOT])).toContain(SWITCHED_OFF)
}, TEST_LIMIT_MS)

it('M42b409aaa8702cf889fd00429c2a30296e8b46469defaabc97ac61853fadc112', () => {
  expect(() => targetAt({ status: 404 })).toThrow(`GitHub answered 404 for pull request #${PR}`)
})

it('M6886f71e030ce970554fe407092d914d1cdaaff590fa5bad66c9907fc77eda0a', () => {
  expect(() => targetAt({ status: 404 })).toThrow(`GitHub answered 404 for pull request #${PR}`)
})

it('M90f94dbb5ca3a4dc0fed9255b1a72dcf454a74f00b2e26f86819071045133cfa', () => {
  expect(targetAt()).toMatchObject(TARGET)
})

it('M19d522d520daf7bc614401c884d0c35921c440707e0bf508d849549122a2bafc', () => {
  expect(targetAt()).toMatchObject(TARGET)
})

it('M850c9b58187a9b6c8d8627717e5ae2ee3bdbe6da0584f5dbc485ebc856c55a23', () => {
  expect(() => targetAt({ head: 'abc' })).toThrow(`pull request #${PR} has no head sha on GitHub`)
})

it('M07527bafcb47f70852adf4c8311dc989f071aceb76a64185730569b1799fc445', () => {
  expect(targetAt()).toMatchObject(TARGET)
})

it('M6572a99bf259e9f845cd572d1ce1bf47cd8d12dc9027a83249c1fd944b76be4e', () => {
  expect(() => targetAt({ body: 'a description without a card' })).toThrow(`the first line of pull request #${PR} names no card`)
})

it('Mee8ac9b463fc799e88be6cc90169064078ceae48649fd37ec3b5df12704c503b', () => {
  const first = beganKeyOf(LEASE, 'reviewer-1')
  expect(beganKeyOf(LEASE, 'reviewer-1')).toBe(first)
  expect(beganKeyOf({ ...LEASE, leaseGen: 2 }, 'reviewer-1')).not.toBe(first)
  expect(beganKeyOf(LEASE, 'reviewer-2')).not.toBe(first)
})
