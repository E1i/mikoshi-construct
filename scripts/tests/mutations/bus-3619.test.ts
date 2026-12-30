/* eslint-disable test/prefer-lowercase-title -- card #3619 asks each title to be the id of its mutation */
import type { PreviousObservation } from '../../core/observations.js'
import { expect, it } from 'vitest'
import { PR_OBSERVED } from '../../core/events/events.js'
import { failuresOfTheLastObservation, pathsOfTheLastObservation, previousObservationOf } from '../../core/observations.js'

const HEAD = 'a'.repeat(40)
const PATHS = ['src/cli.ts', 'src/program.ts']
const CHECKS = ['lint']
const OTHER_CHECKS = ['test']
const FAILURES = ['lint: no-undef in src/cli.ts']

function observed(payload: Readonly<Record<string, unknown>>): PreviousObservation {
  return previousObservationOf({ id: 1, ts: '2026-12-31T00:00:00.000Z', type: PR_OBSERVED, card_id: 7, pr: 70, head: HEAD, dedupe_key: 'pr:70:observed', payload: JSON.stringify(payload) })
}

it('Ma27c77b2a077a9e8b7f401173f569cfb58a76fc672b6210f34bbda280a91a43a', () => {
  expect(pathsOfTheLastObservation(null, HEAD)).toBeNull()
})

it('Mf49224c396cc0ba516d1aeb87dc5bbf2c0b630210314bd32b29dc7faf36efd72', () => {
  expect(pathsOfTheLastObservation(observed({ paths: PATHS }), HEAD)).toEqual({ paths: PATHS, pathsTruncated: false })
})

it('M21d7cc359b866a5fbfa5e097b58ada50bd8fbe3eb0da6719bc72a0c7073f3898', () => {
  expect(pathsOfTheLastObservation(observed({ paths: PATHS }), HEAD)?.paths).toEqual(PATHS)
})

it('M2737667b6ef216a4ac21408891ff7ae5be2fb148cd0884346b8706ccb38ca28c', () => {
  expect(pathsOfTheLastObservation(observed({ paths: [1, 2] }), HEAD)).toBeNull()
})

it('M67d4efbd828fb96b59b8b9181da358fd654b9dbc29a77c86cf26419aba16d46b', () => {
  expect(pathsOfTheLastObservation(observed({ paths: 'src/cli.ts' }), HEAD)).toBeNull()
})

it('Mb4b1c0c3cec7066f17658568c707303ca9258b24d379b8713f8a00b738b39967', () => {
  expect(pathsOfTheLastObservation(observed({ paths: ['src/cli.ts', 2] }), HEAD)).toBeNull()
})

it('Md281f8ac1df7e9da64ea3d96fe7257272000da1523bf45949ad4d8dce2318293', () => {
  expect(pathsOfTheLastObservation(observed({ paths: PATHS }), HEAD)?.paths).toEqual(PATHS)
})

it('M6e886f2c543575120c547777b7c11b741540c3738bde675103586b1a2ba7f4e1', () => {
  expect(pathsOfTheLastObservation(observed({}), HEAD)).toBeNull()
})

it('Ma54d68aa462c26040f1e86f395edb4b409bfc88a11b775eb5709e4788e1e03a1', () => {
  expect(pathsOfTheLastObservation(observed({ paths: [] }), HEAD)).toEqual({ paths: [], pathsTruncated: false })
})

it('Md28142d89c44d5bdfdf5d8fbdb80e84e643d3f81659a5c50e6d42496adc46d2b', () => {
  expect(pathsOfTheLastObservation(observed({ paths: PATHS, pathsTruncated: true }), HEAD)?.pathsTruncated).toBe(true)
})

it('Mf5dcd1799a6814bbb274b2d9c78d66b0ac2608a61ee9ac2b3cd3459cb5d652f2', () => {
  expect(pathsOfTheLastObservation(observed({ paths: PATHS, pathsTruncated: true }), HEAD)).toEqual({ paths: PATHS, pathsTruncated: true })
})

it('M671d417e4e9903882592b67d5bb0bcfebe985ed83b74ac793b23126d7493df54', () => {
  expect(failuresOfTheLastObservation(observed({ failed_checks: CHECKS, failures: FAILURES }), HEAD, CHECKS)).toEqual(FAILURES)
})

it('M8afad5313b7d3077d347f741b9386272ed509b2321fa8003d729dd1dd2c9b5af', () => {
  expect(failuresOfTheLastObservation(observed({ failures: FAILURES }), HEAD, [])).toEqual(FAILURES)
})

it('M4e5c6dc0508dbe9842b39bae00f4d09b6f05941f625f10b938b0a339ca341f58', () => {
  expect(failuresOfTheLastObservation(observed({ failed_checks: CHECKS, failures: FAILURES }), HEAD, CHECKS)).toEqual(FAILURES)
})

it('M7943f47d34fec82508a922b38e2d6891d148d4d87ef9a630f85e43f91aebc3d2', () => {
  expect(failuresOfTheLastObservation(observed({ failed_checks: CHECKS, failures: FAILURES }), HEAD, OTHER_CHECKS)).toBeNull()
})
