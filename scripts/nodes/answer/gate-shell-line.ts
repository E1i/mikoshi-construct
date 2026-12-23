const PNPM_IN_A_TREE = /^pnpm (?:--dir \S+ )?(?:run )?/

const PNPM_IN_A_TREE_ANYWHERE = /\bpnpm (?:--dir \S+ )?(?:run )?/g

function inAnyTree(command: string): string {
  return command.trim().replace(PNPM_IN_A_TREE, 'pnpm ')
}

export function mentionsTheGate(command: string, gate: string): boolean {
  return command.replace(PNPM_IN_A_TREE_ANYWHERE, 'pnpm ').includes(inAnyTree(gate))
}

const LEADING_CD = /^cd\s+\S+\s*(?:;|&&)\s*/
const LEADING_PIPEFAIL = /^set\s+-o\s+pipefail\s*(?:;|&&)\s*/
const FIRST_PIPE = /(?<!\|)\|(?!\|)/

export interface ShellLineGate {
  gate: string
  piped: boolean
  pipefail: boolean
}

function withoutLeadingSetup(command: string): { rest: string, pipefail: boolean } {
  let rest = command.trim()
  let pipefail = false
  for (;;) {
    const fail = LEADING_PIPEFAIL.exec(rest)
    const step = LEADING_CD.exec(rest) ?? fail
    if (step === null)
      return { rest, pipefail }
    pipefail ||= fail !== null
    rest = rest.slice(step[0].length)
  }
}

export function gateInShellLine(command: string, gate: readonly string[]): ShellLineGate | null {
  const { rest, pipefail } = withoutLeadingSetup(command)
  const pipe = FIRST_PIPE.exec(rest)
  const head = (pipe === null ? rest : rest.slice(0, pipe.index)).trim()
  const core = inAnyTree(head)
  const found = gate.find(each => core.startsWith(inAnyTree(each)))
  return found === undefined ? null : { gate: found, piped: pipe !== null, pipefail }
}
