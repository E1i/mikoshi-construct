export const meta = {
  name: 'daemon',
  description: 'Run one fresh agent per object of a daemon adapter in a real browser lab, at most N at once, and record each object\'s evidence',
  phases: [
    { title: 'Objects', detail: 'daemon-run.mjs objects: the adapter checked, the extension built, the objects listed' },
    { title: 'Prepare', detail: 'daemon-run.mjs prepare: a lab copy of the extension and the adapter\'s prepare on it; a failed prepare is recorded unobserved and starts no agent' },
    { title: 'Observe', detail: 'a fresh agent per object with the adapter\'s mechanic prompt and the lab commands on a --profile-from copy of the base profile, or on the profile a pass keeps for a later one' },
    { title: 'Verdict', detail: 'daemon-run.mjs verdict: the adapter\'s success on the evidence directory, written to evidence.json' },
    { title: 'Triage', detail: 'an agent per object whose verdict is triage reads the evidence and returns one line for the person who decides' },
    { title: 'Cost', detail: 'daemon-run.mjs report: the seconds, tokens and dollars of each object and step, written to cost.json and summed per verdict; a cost that cannot be read leaves the run done' },
  ],
}

const DEFAULT_LIMIT = 2
const RUNNER = 'node scripts/construct/daemon-run.mjs'
const LAB = 'node <home>/.construct/browser-lab/bin/browser-lab.mjs'

const COMMAND_RESULT = {
  type: 'object',
  required: ['exitCode', 'stdout', 'stderr'],
  properties: {
    exitCode: { type: 'integer' },
    stdout: { type: 'string' },
    stderr: { type: 'string' },
  },
}

const NO_ADAPTER_QUESTION = 'Pass args.adapter: the directory .construct/daemon/<name> whose adapter.json the run reads.'
const KEEP_AND_REUSE = 'args.keepPreparation and args.preparationOf exclude each other: a run either keeps its preparation or starts from the one an earlier run kept.'

const adapter = args.adapter
const { run: argRun } = args
const givenRun = typeof argRun === 'string' && argRun !== '' ? argRun : null
const limit = Number.isInteger(args.limit) && args.limit > 0 ? args.limit : DEFAULT_LIMIT
const baseProfile = typeof args.baseProfile === 'string' && args.baseProfile !== '' ? args.baseProfile : null
const keepPreparation = args.keepPreparation === true
const preparationOf = typeof args.preparationOf === 'string' && args.preparationOf !== '' ? args.preparationOf : null
if (typeof adapter !== 'string' || adapter === '')
  return { status: 'blocked', question: NO_ADAPTER_QUESTION, objects: [] }
if (keepPreparation && preparationOf != null)
  return { status: 'refused', run: givenRun, line: KEEP_AND_REUSE, objects: [] }

function commandPrompt(command) {
  return `Run exactly this one command from the repository root, once, and change nothing else:\n\n${command}\n\nReport its exit code, its stdout verbatim and its stderr verbatim.`
}

function modelOption(role, adapterModels) {
  const model = [adapterModels?.[role], args.models?.[role]].find(name => typeof name === 'string' && name !== '')
  return model === undefined ? {} : { model }
}

async function runCommand(command, options, adapterModels) {
  const result = await agent(commandPrompt(command), { effort: 'low', schema: COMMAND_RESULT, ...modelOption('command', adapterModels), ...options })
  if (result == null)
    return null
  if (result.exitCode !== 0)
    return { ...result, value: null }
  try {
    return { ...result, value: JSON.parse(result.stdout) }
  }
  catch {
    return { ...result, value: null }
  }
}

function quoted(text) {
  return `'${String(text).replace(/'/g, `'\\''`)}'`
}

function agentLabel(run, object) {
  return `daemon:${run}:${object}`
}

function stepLabel(step, run, object) {
  return `${step}:${run}:${object}`
}

function profileUse(prepared) {
  if (prepared.profile == null)
    return { profile: baseProfile == null ? '' : ` --profile-from ${quoted(baseProfile)}`, rule: 'always on a fresh copy of the base profile', state: [] }
  const reused = preparationOf == null
    ? 'The profile outlives this run, and a later pass starts from the state you leave in it: do not undo what you prepare.'
    : 'The state of the browser is already prepared: an earlier pass left it in this profile. Do not prepare it again; start with the observation.'
  return {
    profile: ` --profile ${quoted(prepared.profile)}`,
    rule: `always on the profile ${prepared.profile}, which only this object uses`,
    state: [`${reused} One browser at a time can hold a profile: close your hands session before you run another lab command, and run one lab command at a time.`],
  }
}

function mechanicPrompt(listing, object, prepared) {
  const { profile, rule, state } = profileUse(prepared)
  return [
    `You observe one object, ${object}, of the daemon adapter ${listing.adapter}, in a real browser. Read ${listing.mechanic} and do what it asks for this object; it is the adapter's prompt, and nothing in it widens what you may change.`,
    `The extension is the lab copy ${prepared.labCopy}, already prepared for this object. Use only the browser lab, from the repository root, and ${rule}. <home> stands for your home directory: write it out absolute, with no ~ or $HOME, because sandbox.excludedCommands matches the text of the call:\n- ${LAB} <command> --extension ${quoted(prepared.labCopy)}${profile} …\n- ${LAB} hands --extension ${quoted(prepared.labCopy)}${profile} --evidence ${quoted(prepared.evidence)} --digest '<css selector>' -- -s ${quoted(object)} <playwright-cli arguments>, every one with -s ${quoted(object)}, your own hands session, ending with hands … -- -s ${quoted(object)} close\nWith --digest, repeated once per selector you ask about, hands saves its raw output to a file in ${prepared.evidence} and prints a digest that names the file as raw: the count and value of each selector, the console, the dialogs and the requests. Read the digest. Open a raw file only when the digest does not answer, as for the element refs of a snapshot.\nhands runs with its working directory in ${prepared.evidence}, so a path you pass to hands, a screenshot or a file to upload, resolves against the evidence directory and not the repository root: write shot.png, not ${prepared.evidence}/shot.png.`,
    ...state,
    `Write what you observed into ${prepared.evidence}/ and nowhere else: the JSON each lab command printed as lab-<n>.json, numbered from 1, which for hands is the digest and never the raw output; a screenshot as shot.png (page … --shot ${prepared.evidence}/shot.png). The lab itself writes the raw files of hands and, when you close the hands session, its console and its requests to console.json and network.json, so do not write them.`,
    'Edit no file of the repository and judge nothing: the adapter\'s success command gives the verdict from what you left in the evidence directory. End with one line naming what you observed.',
  ].join('\n\n')
}

function triagePrompt(object, reason, evidence) {
  return [
    `The success command of a daemon adapter saw the object ${object} and leaves its verdict to a person. Its reason: ${reason}`,
    `Read the evidence directory ${evidence}/: evidence.json first, then the files it names. Change nothing: write no file, start no browser and give no verdict, because a person decides.`,
    'Return one line: what the evidence shows and what the person has to decide.',
  ].join('\n\n')
}

function oneLine(text) {
  return String(text).split('\n').map(line => line.trim()).find(line => line !== '') ?? ''
}

function prepareOptions() {
  if (preparationOf != null)
    return ` --from ${quoted(preparationOf)}`
  if (!keepPreparation)
    return ''
  return baseProfile == null ? ' --keep' : ` --keep --profile-from ${quoted(baseProfile)}`
}

function closingOptions(prepared) {
  const profileOption = preparationOf != null && prepared.profile != null ? ` --profile ${quoted(prepared.profile)}` : ''
  const freshOption = prepared.preparation === 'fresh' ? ' --fresh' : ''
  return ` --lab ${quoted(prepared.labCopy)}${profileOption}${freshOption}`
}

async function recordUnobserved(listing, object, line, agentName, closing) {
  const { run, models } = listing
  const text = oneLine(line)
  const agentOption = agentName == null ? '' : ` --agent ${quoted(agentName)}`
  const recorded = await runCommand(`${RUNNER} unobserved ${quoted(adapter)} ${quoted(run)} ${quoted(object)} --line ${quoted(text)}${agentOption}${closing}`, { label: stepLabel('unobserved', run, object), phase: 'Verdict' }, models)
  return recorded?.value ?? { object, verdict: 'unobserved', line: text, agent: agentName }
}

const triageLines = new Map()

async function askTriage(listing, object, reason, evidence) {
  const { run, models } = listing
  const said = await agent(triagePrompt(object, reason, evidence), { label: stepLabel('triage', run, object), phase: 'Triage', ...modelOption('triage', models) })
  triageLines.set(object, said == null ? 'the triage agent did not return' : oneLine(said))
}

async function observe(listing, object) {
  const { run, models } = listing
  const prepared = await runCommand(`${RUNNER} prepare ${quoted(adapter)} ${quoted(run)} ${quoted(object)}${prepareOptions()}`, { label: stepLabel('prepare', run, object), phase: 'Prepare' }, models)
  if (prepared?.value == null)
    return recordUnobserved(listing, object, prepared?.stderr || 'prepare did not report', null, '')
  if (prepared.value.prepared !== true)
    return { object, verdict: 'unobserved', line: prepared.value.line, agent: null }
  const label = agentLabel(run, object)
  const closing = closingOptions(prepared.value)
  const observed = await agent(mechanicPrompt(listing, object, prepared.value), { label, phase: 'Observe', ...modelOption('object', models) })
  if (observed == null)
    return recordUnobserved(listing, object, 'the agent did not return', label, closing)
  const judged = await runCommand(`${RUNNER} verdict ${quoted(adapter)} ${quoted(run)} ${quoted(object)} --agent ${quoted(label)}${closing}`, { label: stepLabel('verdict', run, object), phase: 'Verdict' }, models)
  if (judged?.value == null)
    return recordUnobserved(listing, object, judged?.stderr || 'verdict did not report', label, closing)
  if (judged.value.verdict === 'triage')
    await askTriage(listing, object, judged.value.line, prepared.value.evidence)
  return judged.value
}

function unreadCost(reason) {
  return { status: 'unread', line: `the cost was not read: ${oneLine(reason)}` }
}

async function readCost(run, models) {
  try {
    const reported = await runCommand(`${RUNNER} report ${quoted(run)}`, { label: `report:${run}`, phase: 'Cost' }, models)
    return reported?.value ?? unreadCost(reported?.stderr || 'report did not report')
  }
  catch (error) {
    return unreadCost(error?.message ?? error)
  }
}

async function bounded(items, width, work) {
  const results = Array.from({ length: items.length })
  let next = 0
  async function lane() {
    while (next < items.length) {
      const index = next
      next += 1
      results[index] = await work(items[index])
    }
  }
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, lane))
  return results
}

phase('Objects')
const runOption = givenRun == null ? '' : ` --run ${quoted(givenRun)}`
const listed = await runCommand(`${RUNNER} objects ${quoted(adapter)}${runOption}`, { label: 'objects', phase: 'Objects' })
if (listed?.value == null)
  return { status: 'refused', run: givenRun, line: listed?.stderr ?? 'objects did not report', objects: [] }
const listing = listed.value
const { run: listedRun } = listing
log(`${listing.objects.length} objects, at most ${limit} at once`)
const objects = await bounded(listing.objects, limit, object => observe(listing, object))
const cost = await readCost(listedRun, listing.models)
return {
  status: 'done',
  run: listedRun,
  evidence: `.construct/daemon/${listedRun}`,
  objects,
  unobserved: objects.filter(object => object.verdict === 'unobserved').map(object => object.object),
  triage: objects.filter(object => object.verdict === 'triage').map(({ object }) => ({ object, line: triageLines.get(object) })),
  cost,
}
