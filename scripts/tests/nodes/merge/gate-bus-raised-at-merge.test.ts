import type { GhResponse, GitHub, GitHubPut } from '../../../ports/github.js'
import type { MergeBench } from '../../bus/merge-bench.js'
import { Buffer } from 'node:buffer'
import { afterEach, describe, expect, it } from 'vitest'
import { appendEvent } from '../../../core/db.js'
import { BOARD_ALARM, CARD_ADMITTED, COMMAND_EXECUTED, OWNER_WAIT_OPENED, WITNESS_RECORDED } from '../../../core/events.js'
import { GATE_BUS_COMMAND, MergeExecutor } from '../../../nodes/merge/merge-executor.js'
import { GATE_BUS_RECORD, GATE_BUS_ROW, gateBusCarriedBy, gateBusRaiseAtMerge, gateBusRaisedOn } from '../../../policy/derived-files.js'
import { busContract, candidateRules, cardTransitions, requiredCheckAt } from '../../../supervisor/composition.js'
import { SILENT_MS } from '../../../supervisor/liveness-sites.js'
import { MAIN_1, REPO, sha } from '../../bus/github-fake.js'
import { eventsOf, liveBench, RUN } from '../../bus/merge-bench.js'

const benches: MergeBench[] = []

afterEach(() => {
  for (const bench of benches.splice(0))
    bench.close()
})

const ON_MAIN = 699
const RATCHET_ENDPOINT = `${REPO}/contents/${GATE_BUS_RECORD}`

interface Fixture {
  card: number
  pr: number
  head: string
  witnesses: string[]
  added: string[]
  ratchetPatch?: string
}

const PR_2090: Fixture = { card: 2470, pr: 2090, head: sha('b'), witnesses: ['scripts/tests/bus/witness-of-2470.test.ts'], added: ['scripts/tests/bus/witness-of-2470.test.ts'] }
const PR_2093: Fixture = { card: 2482, pr: 2093, head: sha('c'), witnesses: ['scripts/tests/bus/witness-of-2482.test.ts'], added: ['scripts/tests/bus/witness-of-2482.test.ts'] }

function carrying(from: number, to: number): string {
  return `@@ -52,3 +52,3 @@\n   "boundary:a->b": 3,\n-  "${GATE_BUS_ROW}": ${from},\n+  "${GATE_BUS_ROW}": ${to},\n   "threshold": 800\n`
}

function rendered(gateBus: number): string {
  return `${JSON.stringify({ 'boundary:a->b': 3, [GATE_BUS_ROW]: gateBus, 'threshold': 800 }, null, 2)}\n`
}

function ok(body: unknown, status = 200): GhResponse {
  return { status, headers: { 'x-ratelimit-remaining': '4000' }, body }
}

class MainRatchet {
  text = rendered(ON_MAIN)
  blob = 1
  writes: string[] = []
  movedUnderTheFirstWrite = false

  gateBus(): number {
    return (JSON.parse(this.text) as Record<string, number>)[GATE_BUS_ROW]!
  }
}

function executorOver(made: MergeBench, main: MainRatchet, fixtures: readonly Fixture[]): MergeExecutor {
  const added = new Set(fixtures.flatMap(fixture => fixture.added))
  const client: GitHub = (endpoint) => {
    if (endpoint.startsWith(`${RATCHET_ENDPOINT}?ref=`))
      return ok({ content: Buffer.from(main.text).toString('base64'), sha: `blob-${main.blob}` })
    const content = /^repos\/\{owner\}\/\{repo\}\/contents\/(.+)\?ref=/.exec(endpoint)?.[1]
    if (content !== undefined && added.has(content))
      return ok({ content: Buffer.from('it').toString('base64') })
    const response = made.gitHub.client(endpoint)
    if (!/\/pulls\/\d+\/files\?/.test(endpoint))
      return response
    return { ...response, body: (response.body as { filename: string }[]).map(file => added.has(file.filename) ? { ...file, status: 'added' } : file) }
  }
  const put: GitHubPut = (endpoint, fields) => {
    if (endpoint !== RATCHET_ENDPOINT)
      return made.gitHub.put(endpoint, fields)
    if (main.movedUnderTheFirstWrite) {
      main.movedUnderTheFirstWrite = false
      main.blob += 1
    }
    if (fields.sha !== `blob-${main.blob}`)
      return ok({ message: 'is at a newer sha' }, 409)
    main.text = Buffer.from(fields.content!, 'base64').toString('utf8')
    main.blob += 1
    main.writes.push(fields.message!)
    return ok({ commit: { sha: sha('e') } }, 201)
  }
  return new MergeExecutor({ bus: busContract(), cards: cardTransitions(), rules: candidateRules(), silentMs: SILENT_MS, db: made.db, gitHub: client, put, publish: made.gitHub.publish, clock: made.clock.now, run: RUN, overlaps: () => false, requiredCheck: () => requiredCheckAt() })
}

function cardLine(fixture: Fixture): string {
  return `#${fixture.card} gate-bus-fixture-${fixture.card} [implement/netwatch/S/cheap/auto] · depends — · blocks —`
}

function admitted(made: MergeBench, fixture: Fixture): void {
  const witnesses = [{ id: 'W1', run: `pnpm exec vitest run ${fixture.witnesses.join(' ')}`, test: null, head: 'pass', base: 'fail', proves: 'the new witness' }]
  const files = [...fixture.witnesses, ...(fixture.ratchetPatch === undefined ? [] : [GATE_BUS_RECORD])]
  const text = `card: ${cardLine(fixture)}\nbranch: feat/card-${fixture.card}\ntouches: ${files.join(', ')}\ncontinue: stop\nwho: shift\n\nwitnesses: ${JSON.stringify(witnesses)}\n`
  const ts = made.clock.now().toISOString()
  appendEvent(made.db, { ts, type: CARD_ADMITTED, actor: 'policy', cardId: fixture.card, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${fixture.card}`, payload: { lane: `lane-${fixture.card}`, decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${fixture.card}`, bodySha: `body-${fixture.card}`, text }, legacy: false })
  appendEvent(made.db, { ts, type: WITNESS_RECORDED, actor: 'worker:witness:witness-1', cardId: fixture.card, pr: fixture.pr, head: fixture.head, dedupeKey: `${WITNESS_RECORDED}:${fixture.card}`, payload: { head: fixture.head, base: MAIN_1, cardBody: `body-${fixture.card}`, verdict: 'green', detail: 'green' }, legacy: false })
  made.gitHub.open({ number: fixture.pr, head: fixture.head, review: 'success', files, body: cardLine(fixture), ...(fixture.ratchetPatch === undefined ? {} : { patches: { [GATE_BUS_RECORD]: fixture.ratchetPatch } }) })
  made.tick()
}

function benchOver(fixtures: readonly Fixture[]): { made: MergeBench, main: MainRatchet, executor: MergeExecutor } {
  const made = liveBench()
  benches.push(made)
  const main = new MainRatchet()
  return { made, main, executor: executorOver(made, main, fixtures) }
}

function mergedInOrder(order: readonly Fixture[], underAShard = false): MainRatchet {
  const { made, main, executor } = benchOver(order)
  if (underAShard)
    made.issueShard()
  for (const fixture of order) {
    admitted(made, fixture)
    expect(executor.merge(made.lease()!), `#${fixture.pr}`).toMatchObject({ kind: 'merged' })
  }
  return main
}

describe('gate:bus is raised by the bus at the merge, by D-883, on the merge result', () => {
  it('two pull requests that each add one bus witness file merge in either order and gate:bus ends at 701', () => {
    for (const order of [[PR_2090, PR_2093], [PR_2093, PR_2090]]) {
      const main = mergedInOrder(order)
      expect(main.gateBus(), order.map(fixture => fixture.pr).join(' then ')).toBe(ON_MAIN + 2)
      expect(main.writes).toEqual([
        expect.stringContaining(`${GATE_BUS_ROW} 699 → 700 at the merge of #${order[0]!.pr} under D-883`),
        expect.stringContaining(`${GATE_BUS_ROW} 700 → 701 at the merge of #${order[1]!.pr} under D-883`),
      ])
    }
  })

  it('a raise that meets a ratchet main moved under it is measured again on main and still lands once', () => {
    const { made, main, executor } = benchOver([PR_2090])
    main.movedUnderTheFirstWrite = true
    admitted(made, PR_2090)
    expect(executor.merge(made.lease()!)).toMatchObject({ kind: 'merged' })
    expect(main.gateBus()).toBe(ON_MAIN + 1)
    expect(eventsOf(made.db, COMMAND_EXECUTED).filter(event => event.command === GATE_BUS_COMMAND)).toEqual([expect.objectContaining({ ok: true, status: 201, text: expect.stringContaining(`${GATE_BUS_ROW} 699 → 700`) })])
  })

  it('a merge whose raise cannot be written stays merged and raises a board alarm', () => {
    const { made, main, executor } = benchOver([PR_2090])
    main.text = '{}\n'
    admitted(made, PR_2090)
    expect(executor.merge(made.lease()!)).toMatchObject({ kind: 'merged' })
    expect(main.writes).toEqual([])
    expect(eventsOf(made.db, BOARD_ALARM)).toEqual([expect.objectContaining({ reason: GATE_BUS_COMMAND })])
  })

  it('growth beyond the new witness files stays with the owner', () => {
    const beyond: Fixture = { ...PR_2090, ratchetPatch: carrying(ON_MAIN, ON_MAIN + 2) }
    const { made, main, executor } = benchOver([beyond])
    made.issueShard()
    admitted(made, beyond)
    expect(executor.merge(made.lease()!)).toMatchObject({ kind: 'denied', denial: { kind: 'authority', rule: 'ratchet_grows' } })
    expect(eventsOf(made.db, OWNER_WAIT_OPENED)).toContainEqual(expect.objectContaining({ need: 'merge', pr: beyond.pr, text: expect.stringContaining(`raises ${GATE_BUS_ROW} from 699 to 701`) }))
    expect(main.writes).toEqual([])
    expect(main.gateBus()).toBe(ON_MAIN)

    const named = { ...PR_2093, witnesses: [...PR_2093.witnesses, 'scripts/tests/bus/already-on-main.test.ts'] }
    expect(mergedInOrder([named]).gateBus()).toBe(ON_MAIN + 1)

    const carried = mergedInOrder([{ ...PR_2093, ratchetPatch: carrying(ON_MAIN, ON_MAIN + 1) }], true)
    expect(carried.writes).toEqual([])
  })

  it('the count is one per new witness file the merge result holds, less what the pull request already carries', () => {
    const runs = [`pnpm exec vitest run ${PR_2090.witnesses[0]} ${PR_2093.witnesses[0]}`]
    const both = (file: string): boolean => file.endsWith('.test.ts')
    expect(gateBusRaiseAtMerge(runs, both, undefined)).toEqual({ by: 2, files: [...PR_2090.witnesses, ...PR_2093.witnesses] })
    expect(gateBusRaiseAtMerge(runs, file => file === PR_2090.witnesses[0], undefined)).toEqual({ by: 1, files: PR_2090.witnesses })
    expect(gateBusRaiseAtMerge(runs, both, carrying(699, 700))).toEqual({ by: 1, files: [...PR_2090.witnesses, ...PR_2093.witnesses] })
    expect(gateBusRaiseAtMerge(runs, both, carrying(699, 701))).toBeNull()
    expect(gateBusRaiseAtMerge(runs, () => false, undefined)).toBeNull()
    expect(gateBusCarriedBy(carrying(700, 699))).toBe(0)
    expect(gateBusRaisedOn(rendered(699), { by: 1, files: [] })).toEqual({ text: rendered(700), from: 699, to: 700 })
    expect(gateBusRaisedOn('{}', { by: 1, files: [] })).toBeNull()
  })
})
