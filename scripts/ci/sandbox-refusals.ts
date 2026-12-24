export const REFUSALS = {
  'listen EPERM on the tsx IPC pipe': /listen EPERM: operation not permitted \S*tsx-\d+\/\d+\.pipe/,
  'spawnSync ps EPERM': /spawnSync ps EPERM/,
  'exec /bin/ps from a shell: Operation not permitted': /\/bin\/ps: Operation not permitted/,
  'mkdtemp under /tmp EPERM': /EPERM: operation not permitted, mkdtemp '\/tmp\//,
  'fs.watch EMFILE': /EMFILE: too many open files, watch/,
  'open under ~/.npm/_cacache EPERM': /npm error code EPERM\s+npm error syscall open\s+npm error path \S*\/\.npm\/_cacache\//,
  'npm registry 403': /npm error 403 403 .* - GET https:\/\/registry\.npmjs\.org\//,
  'mkdtemp under $TMPDIR EPERM': /mkdtemp failed on \S+: Operation not permitted/,
  'git worktree add refused': /could not create directory of '?[^'\n]*\.git\/worktrees\/[^\n]*: Operation not permitted/,
  'network EPERM': /(?:connect|listen) EPERM(?:: operation not permitted)? [\d.:]+/,
  'npm registry unresolved': /getaddrinfo (?:ENOTFOUND|EAI_AGAIN|EPERM) registry\.npmjs\.org/,
  'registry 403 through pnpm': /ERR_PNPM_FETCH_403\S*\s+GET https:\/\/registry\.npmjs\.org\//,
  'store lock refused to pnpm': /\bERR_PNPM_STORE_DIR_OPEN_OPERATION_LOCK\b/,
} as const satisfies Record<string, RegExp>

export type Refusal = keyof typeof REFUSALS

export const REFUSALS_CI_JUDGES: readonly Refusal[] = ['npm registry 403', 'npm registry unresolved', 'registry 403 through pnpm', 'network EPERM', 'git worktree add refused', 'store lock refused to pnpm']

export const REFUSED_LINE = /^.*(?:EPERM|operation not permitted|EMFILE: too many open files, watch|npm error 403 403 |ERR_PNPM_STORE_DIR_OPEN_OPERATION_LOCK\b).*$/gim

export const SANDBOX_TRACE_VARIABLE = 'SANDBOX_TRACE'

export interface TraceLine { file: string, test: string, refused: string }

export function lineCiJudges(text: string): string | null {
  const at = REFUSALS_CI_JUDGES.map(refusal => REFUSALS[refusal].exec(text)?.index).find(index => index !== undefined)
  if (at === undefined)
    return null
  const end = text.indexOf('\n', at)
  return text.slice(text.lastIndexOf('\n', at) + 1, end === -1 ? undefined : end).trim()
}

export function refusalsIn(text: string): Refusal[] {
  return (Object.keys(REFUSALS) as Refusal[]).filter(refusal => REFUSALS[refusal].test(text))
}
