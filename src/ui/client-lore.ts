import { constructCommand } from '../../scripts/core/command-registry/owner-commands.js'

type Source = 'machine' | 'repository' | 'default'

interface ClientLabels {
  file: string
  checkout: string
  client: string
  role: (role: string) => string
  roleModel: (role: string) => string
  model: string
  provider: string
  home: string
}

export interface ClientLore {
  clientLabels: ClientLabels
  clientFile: (file: string, there: boolean) => string
  clientValue: (value: string, from: Source) => string
  clientProvider: (provider: string, reached: { host: string, keyVariable: string } | null) => string
  clientHome: (home: string) => string
  clientWritten: (file: string) => string
  clientSwitched: string
  clientCarried: (file: string) => string
  clientKept: (checkout: string, file: string) => string
  clientNothingToCarry: string
  clientRefused: (reason: string) => string
  clientBranchRefused: (file: string, why: string) => string
  clientMachineFileRefused: (file: string, why: string) => string
  clientRoleInvalid: (roles: string) => string
  clientValueEmpty: (flag: string) => string
  clientHomeNotAbsolute: string
  clientIdReserved: (id: string) => string
  clientIdUnknown: (id: string, known: readonly string[]) => string
  clientCarryOverAlone: string
  clientMissing: string
  clientMissingAdapter: (id: string) => string
  clientMissingModel: (provider: string) => string
  clientMissingProvider: (provider: string, file: string) => string
  clientMissingVariable: (variable: string, provider: string) => string
  clientMissingGitName: string
  clientMissingGitEmail: string
  clientMissingGhLogin: string
  doctorClient: (id: string, from: Source) => string
  doctorClientRefused: (file: string, why: string) => string
}

const SOURCE_WORDS: Readonly<Record<Source, string>> = {
  machine: 'this checkout\'s entry in the machine file',
  repository: 'the client branch of construct.json',
  default: 'the default, nothing names one',
}

const LABELS: ClientLabels = {
  file: 'Machine file',
  checkout: 'Checkout',
  client: 'Client',
  role: role => `Client for ${role}`,
  roleModel: role => `Model for ${role}`,
  model: 'Model',
  provider: 'Provider',
  home: 'Home of the client',
}

const SHARED = {
  clientLabels: LABELS,
  clientFile: (file, there) => there ? file : `${file} (not there yet)`,
  clientValue: (value, from) => `${value} — from ${SOURCE_WORDS[from]}`,
  clientProvider: (provider, reached) => reached === null ? provider : `${provider} at ${reached.host}, key in $${reached.keyVariable}`,
  clientHome: home => `${home} — from the client's entry in the machine file`,
  clientBranchRefused: (file, why) => `the client branch of ${file} is refused: ${why}`,
  clientMachineFileRefused: (file, why) => `the machine file ${file} is refused: ${why}`,
  clientRoleInvalid: roles => `--role takes <role>=<client>, and the roles are ${roles}`,
  clientValueEmpty: flag => `--${flag} takes a value, and it is empty`,
  clientHomeNotAbsolute: '--home takes an absolute folder',
  clientIdReserved: id => `${id} names a branch of the machine file and no client`,
  clientIdUnknown: (id, known) => `no client adapter and no description for ${id}; known: ${known.join(', ')}, or describe it in construct.clients/${id}.json`,
  clientCarryOverAlone: '--carry-over takes no other value: it copies the client branch of construct.json as it stands',
  clientMissingAdapter: id => `no adapter and no description for the client ${id}: name a known one with ${constructCommand('client')} --id <id>, or describe it in construct.clients/${id}.json`,
  clientMissingModel: provider => `the provider ${provider} stands with no model: ${constructCommand('client')} --model <model>`,
  clientMissingProvider: (provider, file) => `the provider ${provider} is not in ${file}: add it there under providers as "${provider}": { "host": "<host>", "keyVariable": "<NAME_OF_THE_VARIABLE>" }`,
  clientMissingVariable: (variable, provider) => `$${variable}, the key of the provider ${provider}, is not set here: export ${variable} in your shell`,
  clientMissingGitName: 'git has no name here: git config --global user.name "<your name>"',
  clientMissingGitEmail: 'git has no email here: git config --global user.email "<your email>"',
  clientMissingGhLogin: 'gh has no login here: gh auth login',
} satisfies Partial<ClientLore>

export const CLIENT_LORE: ClientLore = {
  ...SHARED,
  clientWritten: file => `NEURAL LINK REWIRED // written to ${file}; the repository is unchanged`,
  clientSwitched: 'The model and provider of the earlier client were dropped with it.',
  clientCarried: file => `NEURAL LINK CARRIED OVER // the client branch now stands in ${file}. construct.json is unchanged and other checkouts still read it; once each has its own entry, these lines may go in a commit:`,
  clientKept: (checkout, file) => `ALREADY JACKED // ${checkout} has an entry in ${file}; it was not overwritten and nothing was written.`,
  clientNothingToCarry: 'construct.json names no client, so there is nothing to carry over; nothing was written.',
  clientRefused: reason => `BAD SIGNAL // ${reason}; nothing was written`,
  clientMissing: 'Missing here, each with your next step:',
  doctorClient: (id, from) => `Netrunner here: ${id} — from ${SOURCE_WORDS[from]}. ${constructCommand('client')} shows and changes it.`,
  doctorClientRefused: (file, why) => `No session starts here: ${file} is refused: ${why}. Correct that field; ${constructCommand('client')} then shows what is in force.`,
}

export const PLAIN_CLIENT_LORE: ClientLore = {
  ...SHARED,
  clientWritten: file => `Written to ${file}; the repository is unchanged.`,
  clientSwitched: 'The model and provider of the earlier client were dropped with it.',
  clientCarried: file => `The client branch is copied to ${file}. construct.json is unchanged and other checkouts still read it; once each has its own entry, these lines may be removed in a commit:`,
  clientKept: (checkout, file) => `${checkout} already has an entry in ${file}; it was not overwritten and nothing was written.`,
  clientNothingToCarry: 'construct.json names no client, so there is nothing to carry over; nothing was written.',
  clientRefused: reason => `Refused: ${reason}. Nothing was written.`,
  clientMissing: 'Missing here, each with your next step:',
  doctorClient: (id, from) => `Client here: ${id} — from ${SOURCE_WORDS[from]}. ${constructCommand('client')} shows and changes it.`,
  doctorClientRefused: (file, why) => `No session starts here: ${file} is refused: ${why}. Correct that field; ${constructCommand('client')} then shows what is in force.`,
}
