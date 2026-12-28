import type { CommonOptions } from '@clack/prompts'
import type { AiTarget, MutationsRun, Preset, PresetId } from '../presets/index.js'
import type { Lore } from './lore/index.js'
import { cancel, confirm, isCancel, multiselect, select, text } from '@clack/prompts'
import { AI_TARGET_LABELS } from '../presets/index.js'

export interface Prompter {
  preset: (choices: Preset[], initial?: PresetId) => Promise<PresetId | undefined>
  aiTarget: (initial: AiTarget) => Promise<AiTarget | undefined>
  projectName: (initial: string) => Promise<string | undefined>
  review: (initial: boolean) => Promise<boolean | undefined>
  lanes: (initial: number) => Promise<number | undefined>
  mutations: (initial: MutationsRun) => Promise<MutationsRun | undefined>
  confirm: (message: string) => Promise<boolean | undefined>
  harnessCommand: (candidates: string[]) => Promise<string | null | undefined>
}

type SingleAiTarget = Exclude<AiTarget, 'both'>

const PROJECT_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]*$/

export function isValidProjectName(value: string): boolean {
  return PROJECT_NAME_PATTERN.test(value)
}

const LANE_COUNT_PATTERN = /^[1-9]\d*$/

function laneCountOf(value: string): number | undefined {
  const trimmed = value.trim()
  if (!LANE_COUNT_PATTERN.test(trimmed))
    return undefined
  const count = Number(trimmed)
  return Number.isSafeInteger(count) ? count : undefined
}

export function parseLaneCount(value: string): number {
  const count = laneCountOf(value)
  if (count == null)
    throw new Error(`invalid lane count "${value}" (a whole number, 1 or more)`)
  return count
}

export function toAiTarget(selected: SingleAiTarget[]): AiTarget {
  if (selected.includes('claude') && selected.includes('cursor'))
    return 'both'
  return selected.includes('cursor') ? 'cursor' : 'claude'
}

export function fromAiTarget(target: AiTarget): SingleAiTarget[] {
  return target === 'both' ? ['claude', 'cursor'] : [target]
}

const YES = /^y(?:es)?$/i
const NO = /^no?$/i

export function pickedCandidate(answer: string, count: number): number | null | undefined {
  const trimmed = answer.trim()
  if (YES.test(trimmed))
    return 0
  if (NO.test(trimmed))
    return null
  const number = /^\d+$/.test(trimmed) ? Number(trimmed) : 0
  return number >= 1 && number <= count ? number - 1 : undefined
}

export type PromptStreams = Pick<CommonOptions, 'input' | 'output'>

export function createClackPrompter(lore: Lore, streams: PromptStreams = {}): Prompter {
  const settle = <T>(value: T): Exclude<T, symbol> | undefined => {
    if (isCancel(value)) {
      cancel(lore.cancelled, streams)
      return undefined
    }
    return value as Exclude<T, symbol>
  }

  return {
    async preset(choices, initial) {
      const answer = await select<PresetId>({
        ...streams,
        message: lore.askPreset,
        options: choices.map(choice => ({
          value: choice.id,
          label: choice.label,
          hint: choice.available ? choice.description : lore.presetUnavailable,
          disabled: !choice.available,
        })),
        initialValue: initial,
      })
      return settle(answer)
    },
    async aiTarget(initial) {
      const answer = await multiselect<SingleAiTarget>({
        ...streams,
        message: lore.askAi,
        options: [
          { value: 'claude', label: AI_TARGET_LABELS.claude },
          { value: 'cursor', label: AI_TARGET_LABELS.cursor },
        ],
        initialValues: fromAiTarget(initial),
        required: true,
      })
      const selected = settle(answer)
      return selected == null ? undefined : toAiTarget(selected)
    },
    async projectName(initial) {
      const answer = await text({
        ...streams,
        message: lore.askName,
        initialValue: initial,
        validate: value => (isValidProjectName(value ?? '') ? undefined : lore.nameInvalid),
      })
      const value = settle(answer)
      return value?.trim()
    },
    async review(initial) {
      return settle(await confirm({ ...streams, message: lore.askReview, initialValue: initial }))
    },
    async lanes(initial) {
      const answer = settle(await text({
        ...streams,
        message: lore.askLanes,
        initialValue: String(initial),
        validate: value => (laneCountOf(value ?? '') === undefined ? lore.lanesInvalid : undefined),
      }))
      return answer == null ? undefined : laneCountOf(answer)
    },
    async mutations(initial) {
      const answer = await select<MutationsRun>({
        ...streams,
        message: lore.askMutations,
        options: [
          { value: 'off', label: 'off', hint: lore.askMutationsOff },
          { value: 'ci', label: 'ci', hint: lore.askMutationsCi },
        ],
        initialValue: initial,
      })
      return settle(answer)
    },
    async confirm(message) {
      return settle(await confirm({ ...streams, message, initialValue: true }))
    },
    async harnessCommand(candidates) {
      const picked = settle(await text({
        ...streams,
        message: lore.askHarnessCandidate(candidates.length),
        validate: value => (pickedCandidate(value ?? '', candidates.length) === undefined ? lore.harnessCandidateInvalid(candidates.length) : undefined),
      }))
      if (picked == null)
        return undefined
      const index = pickedCandidate(picked, candidates.length)
      return index == null ? null : candidates[index]
    },
  }
}
