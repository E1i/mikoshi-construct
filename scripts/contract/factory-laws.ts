import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

export interface LawWitness {
  file: string
  title: string
}

export interface CardLaw {
  card: number
  witness: LawWitness | null
}

export interface FactoryClass {
  law: string
  laws: readonly CardLaw[]
}

export interface UnwitnessedClass {
  id: string
  gaps: readonly string[]
}

export type FactoryLaws = Readonly<Record<string, FactoryClass>>

export const FACTORY_LAWS_KEY = 'factory-laws-unwitnessed'

const TEST_FUNCTIONS = new Set(['it', 'test'])
const SUITE_FUNCTIONS = new Set(['describe', 'suite'])
const PROVES_NOTHING = new Set(['skip', 'todo', 'fails'])

function held(card: number, file: string, title: string): CardLaw {
  return { card, witness: { file, title } }
}

export const FACTORY_LAWS: FactoryLaws = {
  C1: {
    law: 'The factory checks what a card or a session really did against the authority of the owner, and never stops a card because reality differs from a prediction.',
    laws: [
      held(3022, 'scripts/tests/nodes/launch/launch-widens-within-the-concept.test.ts', 'launch widens a direct importer of a touch and records scope.widened on the admission'),
      held(3022, 'scripts/tests/nodes/launch/launch-widens-within-the-concept.test.ts', 'launch widens the registry row of a module file the card creates'),
      held(3023, 'scripts/tests/policy/moved-line-is-not-a-new-command.test.ts', 'a command line moved unchanged from one file to another is not a new command'),
    ],
  },
  C2: {
    law: 'The consumer smoke reads the real result of every role on the candidate head, and a red caused by the environment is reported as such and can be rerun on the same head.',
    laws: [
      held(3017, 'scripts/tests/release/consumer-smoke.test.ts', 'a missing tool posts error and names the capability, not failure'),
      held(3017, 'scripts/tests/release/consumer-smoke.test.ts', 'a git push that printed a fatal line is failed even when the call reported no error'),
      held(3024, 'scripts/tests/release/smoke-on-version-head.test.ts', 'an error status starts the smoke again on the same head until three errors stand on it'),
      held(3024, 'scripts/tests/release/smoke-on-version-head.test.ts', 'a failure status is final for its head'),
    ],
  },
  C3: {
    law: 'Every owner move written into the bus wakes the window that must act on it, quiet mode included.',
    laws: [
      held(3025, 'scripts/tests/window/owner-move-wakes-the-window.test.ts', 'a quiet watch wakes on every owner move the bus records'),
      held(3025, 'scripts/tests/window/owner-move-wakes-the-window.test.ts', 'an owner answer that queues nothing on a stopped card or on no card raises one alarm for the window'),
    ],
  },
  C5: {
    law: 'One command rebuilds every file derived from the tree, so a new file needs no registration by hand in a generated record.',
    laws: [
      held(3026, 'scripts/tests/core/generated-update.test.ts', 'every registered derived file is rebuilt by generated:update or carries a reason'),
    ],
  },
  C6: {
    law: 'The gate gives the same verdict in any tree and in any session that runs it.',
    laws: [
      held(2907, 'scripts/tests/scratch/session-env-cleared.test.ts', 'the shared test setup clears every variable that names the launching session'),
      held(3027, 'scripts/tests/nodes/witness/killed-check-is-not-red.test.ts', 'a witness the host kills once is run again and takes the second verdict'),
      held(3027, 'scripts/tests/ports/bin-launcher.test.ts', 'a launcher killed with 137 is recreated with the same content and the step is repeated once'),
      held(3098, 'scripts/tests/ports/every-bin-launch-is-repaired.test.ts', 'every start of a launcher goes through the repair or carries its reason'),
      held(3028, 'scripts/tests/ports/tree-with-foreign-modules.test.ts', 'a tree whose package links into a neighbour tree is not whole and is installed again'),
      held(3147, 'scripts/tests/ports/native-files-load.test.ts', 'an install leaves executables and .node files as copies and the other files linked'),
      held(3147, 'scripts/tests/ports/native-files-load.test.ts', 'a native file that does not load is replaced by a fresh copy before the session starts'),
      held(3195, 'scripts/tests/ports/native-files-load.test.ts', 'every launcher of a tree is a fresh copy before the session starts'),
      held(3195, 'scripts/tests/ports/native-files-load.test.ts', 'a tree whose vitest, tsc or eslint does not start gets no session'),
    ],
  },
  C8: {
    law: 'Every command the factory shows comes from one registry that knows where it runs, and each one works from the installed package.',
    laws: [
      held(3029, 'scripts/tests/supervisor/consumer-commands-resolve.test.ts', 'every bin of the package has a registry row and every row names a bin of the package'),
      held(3029, 'tests/package-factory.test.ts', 'every registered command answers --help from the installed package'),
    ],
  },
  C9: {
    law: 'What a shipped tool leaves in a consumer tree is covered by the files sync owns, and the rules a repository gets follow the stacks detected in it, not the preset.',
    laws: [
      held(3030, 'tests/tool-output-ignored.test.ts', 'the shipped gitignore ignores every folder a shipped tool writes'),
      held(3030, 'tests/tool-output-ignored.test.ts', 'every shipped eslint config ignores every folder a shipped tool writes'),
      held(2966, 'tests/sync-replay.test.ts', 'a monorepo gets .claude/rules/css.md with a web package apps/web and does not get it without one'),
    ],
  },
  C13: {
    law: 'A card number is unique over the whole history of the bus, a draft is admitted once, and every edit of a written card has one standard command.',
    laws: [
      held(3018, 'tests/intake-factory-numbers.test.ts', 'the same draft admitted twice is refused and names the card it already is: %s'),
      held(3020, 'scripts/tests/bus/card-amend-request.test.ts', 'an amend with --clear-unclear removes the answered unclear line and keeps the others'),
      held(3020, 'scripts/tests/bus/card-amend-request.test.ts', 'an amend with --revive queues a dropped card again under its own number'),
    ],
  },
  C14: {
    law: 'A wait or an alarm is closed by the same event that removes its cause.',
    laws: [
      held(3032, 'scripts/tests/supervisor/wait-lifts.test.ts', 'an alarm is cleared once when its card merges, its pull request closes or its head moves'),
      held(3032, 'scripts/tests/supervisor/wait-lifts.test.ts', 'a stop on a question is lifted by an amend of its card and queues the launch again'),
    ],
  },
  C16: {
    law: 'A card with a review pass on its head and green required checks reaches the merge without a human or names why it does not, and an owner who accepts it as is sends it to the merge; a card no session could write is refused at admission, not at launch; a technical refusal that does not lift itself raises an alarm at once and wakes the window.',
    laws: [
      held(3033, 'scripts/tests/bus/merge-node.test.ts', 'a ready pull request unmerged past the limit raises one ready_unmerged alarm that names why it was skipped'),
      held(3033, 'scripts/tests/bus/merge-node.test.ts', 'every open pull request with a pass on its head is a merge candidate or a skip with a reason'),
      held(2444, 'scripts/tests/window/round-limit-answer-keeps-a-cut.test.ts', 'accept past the round limit queues the merge, opens no answer round and leaves the card body unchanged'),
      held(3080, 'scripts/tests/intake/closed-path-is-refused-at-admission.test.ts', 'a shift card whose touches reach a path closed to card sessions is refused at admission and admits nothing'),
      held(3080, 'scripts/tests/intake/closed-path-is-refused-at-admission.test.ts', 'a window card with the same path and a shift card with an owner patched hook are admitted'),
      held(3079, 'scripts/tests/bus/merge-refusal-wakes-the-window.test.ts', 'a merge refused with outside_touches raises one alarm at once that names the paths, while its task waits in the queue'),
      held(3079, 'scripts/tests/bus/merge-refusal-wakes-the-window.test.ts', 'a launch refused with sandbox_unmet stops the card and raises one alarm that names the paths'),
    ],
  },
  C20: {
    law: 'A card with no live task does not hold its lane against others, and every window request ends done or refused.',
    laws: [
      held(3021, 'scripts/tests/bus/startable-without-holder-starts.test.ts', 'a card starts past a sessionless holder of its lane that depends on it through another card'),
      held(3021, 'scripts/tests/bus/no-silent-waits-requests.test.ts', 'a window request that throws is refused with its error and the next request is executed'),
    ],
  },
  C21: {
    law: 'When the end of a mode term switches a node off, one owner wait opens at that moment and the older shard waits close.',
    laws: [
      held(2919, 'scripts/tests/supervisor/term-end-opens-owner-wait.test.ts', 'the term end opens one owner wait naming the time, the ready PRs and the renew command'),
      held(2919, 'scripts/tests/supervisor/term-end-opens-owner-wait.test.ts', 'a second tick after the term end opens no second wait and older shard waits are closed'),
    ],
  },
  C24: {
    law: 'A dependency never holds a card without a recorded blocker, and the alarm on an idle slot reads the same predicate as launch.',
    laws: [
      held(2679, 'scripts/tests/bus/lane-chain-only-real-overlap.test.ts', 'a planned card launch holds for a beating session, a hold or a standing tree raises no idle_slot alarm'),
      held(3019, 'tests/intake-depends-bus.test.ts', 'a draft whose depends names a card the bus does not hold is refused and nothing is admitted'),
      held(3019, 'scripts/tests/bus/reducer.test.ts', 'a queued card whose parent has no body in the bus raises one dependency_absent alarm that names both'),
    ],
  },
  C26: {
    law: 'Once the owner chooses a GitHub account by flag, every write of the factory runs under it, in any repository.',
    laws: [
      held(3034, 'scripts/tests/supervisor/gh-account-flag.test.ts', 'a git push of a node carries the token of the chosen account in its environment and not in its arguments'),
      held(3034, 'scripts/tests/supervisor/gh-account-flag.test.ts', 'every command that reaches the remote runs under the chosen account, and a local one does not'),
    ],
  },
  C30: {
    law: 'A stop whose question names an owner decision opens an owner wait on its first occurrence and is never sent back to an answer round.',
    laws: [
      held(3035, 'scripts/tests/nodes/owner-only-question-mutations.test.ts', 'an answer question that asks for a re-cut or names a decision the owner kept opens an owner wait on its first occurrence: %s'),
      held(3035, 'scripts/tests/bus/outside-touches-stop.test.ts', 'a launch stop that asks to widen to an R1 path is question.owner and opens an owner wait'),
      held(3035, 'scripts/tests/nodes/owner-only-question-mutations.test.ts', 'a second question on the same closed wait opens an owner wait and is not denied again'),
    ],
  },
}

interface Callee {
  name: string
  modifiers: readonly string[]
}

function calleeOf(expression: ts.Expression, modifiers: readonly string[] = []): Callee | null {
  if (ts.isIdentifier(expression))
    return { name: expression.text, modifiers }
  if (ts.isPropertyAccessExpression(expression))
    return calleeOf(expression.expression, [...modifiers, expression.name.text])
  if (ts.isCallExpression(expression))
    return calleeOf(expression.expression, modifiers)
  return ts.isTaggedTemplateExpression(expression) ? calleeOf(expression.tag, modifiers) : null
}

function titleOf(call: ts.CallExpression): string | null {
  const [title, ...rest] = call.arguments
  const hasBody = rest.some(argument => !ts.isObjectLiteralExpression(argument))
  return title !== undefined && hasBody && ts.isStringLiteralLike(title) ? title.text : null
}

function switchesOff(option: ts.ObjectLiteralElementLike): boolean {
  if (option.name === undefined || !(ts.isIdentifier(option.name) || ts.isStringLiteralLike(option.name)) || !PROVES_NOTHING.has(option.name.text))
    return false
  return !(ts.isPropertyAssignment(option) && option.initializer.kind === ts.SyntaxKind.FalseKeyword)
}

function provesNothing(call: ts.CallExpression, { modifiers }: Callee): boolean {
  return modifiers.some(modifier => PROVES_NOTHING.has(modifier))
    || call.arguments.some(argument => ts.isObjectLiteralExpression(argument) && argument.properties.some(switchesOff))
}

function titlesUnder(node: ts.Node): string[] {
  const below = (): string[] => {
    const titles: string[] = []
    ts.forEachChild(node, (child) => {
      titles.push(...titlesUnder(child))
    })
    return titles
  }
  const callee = ts.isCallExpression(node) ? calleeOf(node.expression) : null
  if (!ts.isCallExpression(node) || callee === null || !(TEST_FUNCTIONS.has(callee.name) || SUITE_FUNCTIONS.has(callee.name)))
    return below()
  if (provesNothing(node, callee))
    return []
  const title = TEST_FUNCTIONS.has(callee.name) ? titleOf(node) : null
  return title === null ? below() : [title]
}

export function liveTestTitles(file: string, text: string): string[] {
  return titlesUnder(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true))
}

export function witnessGap(root: string, { file, title }: LawWitness): string | null {
  const where = path.join(root, file)
  if (!existsSync(where))
    return `${file} is not in the tree`
  return liveTestTitles(file, readFileSync(where, 'utf8')).includes(title) ? null : `${file} holds no live test titled "${title}"`
}

export function unwitnessedClasses(laws: FactoryLaws, gapOf: (witness: LawWitness) => string | null): UnwitnessedClass[] {
  return Object.entries(laws).flatMap(([id, { laws: rows }]) => {
    const gaps = rows.length === 0
      ? ['no card holds its law']
      : rows.flatMap(({ card, witness }) => {
          const gap = witness === null ? 'no witness yet' : gapOf(witness)
          return gap === null ? [] : [`#${card}: ${gap}`]
        })
    return gaps.length === 0 ? [] : [{ id, gaps }]
  })
}

export function unwitnessedInTree(root: string, laws: FactoryLaws = FACTORY_LAWS): UnwitnessedClass[] {
  return unwitnessedClasses(laws, witness => witnessGap(root, witness))
}

export function factoryLawNumbers(root: string, laws: FactoryLaws = FACTORY_LAWS): Record<string, number> {
  return { [FACTORY_LAWS_KEY]: unwitnessedInTree(root, laws).length }
}

export function factoryLawsGrowthCause(root: string, laws: FactoryLaws = FACTORY_LAWS): string {
  const classes = unwitnessedInTree(root, laws).map(({ id, gaps }) => `${id} (${gaps.join('; ')})`)
  return `the classes without a witnessed law are ${classes.join(', ')}. The row only falls: restore the witness, or name the test that holds the law now in scripts/contract/factory-laws.ts`
}
