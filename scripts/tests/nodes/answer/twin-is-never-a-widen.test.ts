import { describe, expect, it } from 'vitest'
import { twinsAdmittedBySource } from '../../../nodes/answer/stream-edits.js'

const TOUCHED = 'scripts/a.ts'
const FACTORY = 'contract/factory.json'
const MODULE_FILES = 'contract/module-files.json'
const SOURCE = 'scripts/core/quality/layer-map.ts'
const SCOPE = { touches: [TOUCHED], creates: [] }

type TwinWiden = typeof import('../../../nodes/answer/twin-widen.js')

async function twinWiden(): Promise<TwinWiden> {
  return import('../../../nodes/answer/twin-widen.js')
}

describe('a registered derived twin is never a touches widen', () => {
  it('a context-warn stop on contract/factory.json alone opens no widen stop', async () => {
    const { outsideTouchesStopOf } = await twinWiden()
    expect(outsideTouchesStopOf([FACTORY])).toEqual({ kind: 'regenerate', twins: [FACTORY] })
  })

  it('a widen naming a twin and a source widens only the source', async () => {
    const { questionWidenOf } = await twinWiden()
    expect(questionWidenOf(SCOPE, [SOURCE, FACTORY])).toEqual({ uncovered: [SOURCE], widened: [SOURCE] })
  })

  it('a context-warn stop naming a twin and a source widens only the source', async () => {
    const { outsideTouchesStopOf } = await twinWiden()
    expect(outsideTouchesStopOf([SOURCE, FACTORY])).toEqual({ kind: 'widen', paths: [SOURCE] })
  })

  it('a question widen naming only twins leaves nothing uncovered and widens nothing', async () => {
    const { questionWidenOf } = await twinWiden()
    expect(questionWidenOf(SCOPE, [FACTORY, MODULE_FILES])).toEqual({ uncovered: [], widened: [] })
  })

  it('a source already in the touches is widened but not uncovered', async () => {
    const { questionWidenOf } = await twinWiden()
    expect(questionWidenOf(SCOPE, [TOUCHED, FACTORY])).toEqual({ uncovered: [], widened: [TOUCHED] })
  })

  it('with no admitted scope every source is uncovered and no twin is', async () => {
    const { questionWidenOf } = await twinWiden()
    expect(questionWidenOf(null, [SOURCE, FACTORY])).toEqual({ uncovered: [SOURCE], widened: [SOURCE] })
  })
})

describe('an answer that regenerates a twin of a touched source', () => {
  const UI_VERSION = 'scripts/cli/board-page/ui-version.json'
  const FACTORY_PART = 'contract/factory/ports.modules~c.jsonl'
  const FOREIGN = 'scripts/cli/board-root.ts'
  const KNOWN_VIOLATIONS = '.dependency-cruiser-known-violations.json'

  it('follows the twin by its source instead of widening or refusing it', () => {
    expect(twinsAdmittedBySource([UI_VERSION, FACTORY_PART, FOREIGN], ['scripts/cli/board-page/live-cards.ts'])).toEqual({ bySource: [UI_VERSION, FACTORY_PART], outside: [FOREIGN] })
  })

  it('follows the board boundary part from the board port the card touches', () => {
    const boardBoundary = 'contract/factory/ports.boundary~commands+2fb.jsonl'
    expect(twinsAdmittedBySource([boardBoundary], ['src/commands/board/bus.ts'])).toEqual({ bySource: [boardBoundary], outside: [] })
  })

  it('keeps a twin whose source the touches do not reach outside', () => {
    expect(twinsAdmittedBySource([UI_VERSION], ['docs/cli.md'])).toEqual({ bySource: [], outside: [UI_VERSION] })
  })

  it('never lets the twin admit itself, nor the owner-grown violation baseline', () => {
    expect(twinsAdmittedBySource([UI_VERSION], [UI_VERSION])).toEqual({ bySource: [], outside: [UI_VERSION] })
    expect(twinsAdmittedBySource([KNOWN_VIOLATIONS], ['scripts/**', 'src/**'])).toEqual({ bySource: [], outside: [KNOWN_VIOLATIONS] })
  })
})
