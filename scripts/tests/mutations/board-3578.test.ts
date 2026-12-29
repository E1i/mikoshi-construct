/* eslint-disable test/prefer-lowercase-title -- card #3578 asks each title to be the id of its mutation */
import type { BusFacts, OverheadReading } from '../../../src/commands/board/bus.js'
import type { ModuleDeclaration } from '../../core/layout/declarations.js'
import { DatabaseSync } from 'node:sqlite'
import vm from 'node:vm'
import { expect, it } from 'vitest'
import { BUS_PICKER_ATTRIBUTES, BUS_PICKER_SCRIPT } from '../../cli/board-page/bus-picker.js'
import { contourOfFile } from '../../cli/board-page/card-contour.js'
import { Rejection } from '../../core/events/stored-event.js'
import { boardOnTheFake } from '../bus/board-on-fake.js'
import { busOnFakeStore } from '../bus/bus-fake.js'

const { openBus } = busOnFakeStore(DatabaseSync, Rejection)

const NOW = new Date('2026-12-30T10:00:00.000Z')
const GIVEN_OVERHEAD: OverheadReading = { cards: [], days: [{ day: 'a day only this reading names' }] as unknown as OverheadReading['days'] }
const OPENER = 'opener'
const ROWS = ['first', 'second', 'third']
const ADDRESS = '?token=t'
const EVERY_CHANGE_UNDER_THE_SLOT = { subtree: true, childList: true, characterData: true, attributes: true }
const EACH_PACKAGE_FOLDER: ModuleDeclaration = { module: 'packages', layer: 'any', paths: ['packages/*/'], exclude: [], shared: [] }

interface PickerElement {
  dataset: Record<string, string>
  textContent: string
  getAttribute: (name: string) => string | null
  setAttribute: (name: string, value: string) => void
  closest: (selector: string) => PickerElement | null
  focus: () => void
}

type Modifiers = Partial<Record<'metaKey' | 'ctrlKey' | 'altKey', boolean>>

function unfoldedPicker(checked: string = ROWS[0]!) {
  let focused: string | null = null
  const elementOf = (name: string, attributes: Record<string, string>): PickerElement => {
    const held = new Map(Object.entries(attributes))
    const element: PickerElement = {
      dataset: { folded: 'folded', unfolded: 'unfolded' },
      textContent: '',
      getAttribute: attribute => held.get(attribute) ?? null,
      setAttribute: (attribute, value) => void held.set(attribute, value),
      closest: selector => held.has(selector.slice(1, -1)) ? element : null,
      focus: () => {
        focused = name
      },
    }
    return element
  }
  const elements = new Map([
    [OPENER, elementOf(OPENER, { [BUS_PICKER_ATTRIBUTES.open]: '' })],
    ...ROWS.map(name => [name, elementOf(name, { [BUS_PICKER_ATTRIBUTES.row]: name, 'aria-checked': String(name === checked) })] as const),
  ])
  const tree = { hidden: true, querySelectorAll: () => ROWS.map(name => elements.get(name)) }
  const listeners = new Map<string, (event: object) => void>()
  const observed: object[] = []
  const location = { search: ADDRESS }
  const document = {
    querySelector: () => elements.get(OPENER),
    querySelectorAll: () => [{}],
    getElementById: () => tree,
    addEventListener: (type: string, listener: (event: object) => void) => listeners.set(type, listener),
  }
  const MutationObserver = class {
    observe(_slot: object, options: object): void {
      observed.push({ ...options })
    }
  }
  vm.runInNewContext(BUS_PICKER_SCRIPT, { document, location, URLSearchParams, window: { MutationObserver }, MutationObserver })
  listeners.get('click')!({ target: elements.get(OPENER) })
  return {
    location,
    observed,
    tree,
    focused: () => focused,
    press: (key: string, on: string, modifiers: Modifiers = {}): boolean => {
      let taken = false
      listeners.get('keydown')!({ target: elements.get(on), key, ...modifiers, preventDefault: () => {
        taken = true
      } })
      return taken
    },
  }
}

function overheadOfTheFacts(given?: OverheadReading): BusFacts['overhead'] {
  const db = openBus(':memory:')
  try {
    return boardOnTheFake(db).facts(NOW, given === undefined ? undefined : () => given).overhead
  }
  finally {
    db.close()
  }
}

it('M8d1f50ee2d99b8869d3013eb922c59b086950792d19aa5193ac2351cdb39147d', () => {
  const picker = unfoldedPicker()
  picker.press('ArrowLeft', 'first')
  expect(picker.focused()).toBe('third')
})

it('M493572977a251f743ff6438146f7ad27d09cbfa149624b1e3023c7f952e87b2d', () => {
  expect(unfoldedPicker('second').focused()).toBe('second')
})

it('Ma13e62ab777135aae7ac2d313121abe923228d88f95edb6f933b05dbe62f3eaf', () => {
  const picker = unfoldedPicker()
  const taken = (['metaKey', 'ctrlKey', 'altKey'] as const).map(modifier => picker.press('ArrowDown', 'first', { [modifier]: true }))
  expect([taken, picker.focused()]).toEqual([[false, false, false], 'first'])
})

it('M6e71a9d842d3fafbe938520795fc7bad907c7c92ea042ecc77a359bf4c07076f', () => {
  const picker = unfoldedPicker()
  expect([picker.press('Escape', OPENER), picker.tree.hidden]).toEqual([true, true])
})

it('M7f4e17b36736e09bcaa203ff66faba666f5eaaf01ef76800a0be85d71bc6fa76', () => {
  const picker = unfoldedPicker()
  picker.press(' ', 'second')
  expect(picker.location.search).toBe(`${ADDRESS}&repo=second`)
})

it('M252fc63eda1cfe505d55ebdc0768953b381daacf6f842ad0f7c19fe5eb25387c', () => {
  expect(unfoldedPicker().observed).toEqual([EVERY_CHANGE_UNDER_THE_SLOT])
})

it('M3884eb2d37f6b06498478d67b796f52252278e8ec330c9430b920b818d13db95', () => {
  expect(overheadOfTheFacts(GIVEN_OVERHEAD)).toEqual(GIVEN_OVERHEAD)
})

it('M584e367ba28d9066860a9b784b6ec7c33b8c7ecad684e3d91c2b459f914710f9', () => {
  expect(() => overheadOfTheFacts()).not.toThrow()
})

it('Mcd6c3e60db39950152d0fb94fc36e33310c024f47cf50d090a27bc54848f184d', () => {
  expect(overheadOfTheFacts(GIVEN_OVERHEAD)).toEqual(GIVEN_OVERHEAD)
})

it('M22ba3b6d33caf42ee6436e0bb22030633f83fb9febb35b8eca3dce9aaf8776bd', () => {
  expect(contourOfFile('packages/api/**', [EACH_PACKAGE_FOLDER])).toBe('packages')
})

it('M2c2b54d49c415f347e48f3e365ac56a598483d9540e215564b1aaa85b24944d5', () => {
  expect(contourOfFile('packages/api/**', [EACH_PACKAGE_FOLDER])).toBe('packages')
})

it('M68900e0b0a85644e4e31cdc19c902c308005a7b3dd36e15540c25fc96fa72207', () => {
  expect(contourOfFile('packages/api/**', [EACH_PACKAGE_FOLDER])).toBe('packages')
})
