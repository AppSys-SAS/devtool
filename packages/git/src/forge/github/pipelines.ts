import type { ForgeArtifact, ForgeCheckState, ForgeJob, ForgeJobLogSection, ForgePipeline, ForgePipelineList, ForgeWorkflow, ForgeWorkflowInput } from '@appsys-sas/devtool-shared'
import { parse } from 'yaml'
import { CHANGE_PAGE_SIZE, type ForgeJobLogRead, MAX_LOG_BYTES, readLogTail, readPages, requestFile, requestJson, requestStream } from '../forge.js'
import type { ForgeRepository } from '../../repository.js'
import { restApi, restInit } from './api.js'

/** The most pages read of the artifacts of a workflow run, and of the workflows of a repository. */
const LISTED_PAGES = 5

/** A person of the REST API of GitHub. */
interface GithubRestUser {
  login: string
  avatar_url: string | null
  html_url: string | null
}

/** A workflow run of GitHub, as its REST API gives it. */
interface GithubRun {
  id: number
  name: string | null
  run_number: number
  status: string | null
  conclusion: string | null
  head_branch: string | null
  head_sha: string | null
  /** The workflow file of the run, or the name of a workflow GitHub runs by itself. */
  path?: string | null
  event: string | null
  created_at: string
  run_started_at: string | null
  updated_at: string
  html_url: string | null
  actor: GithubRestUser | null
  /** Its attempt, from 1, a new one each time it runs again. */
  run_attempt?: number
  /** The pull requests of the repository it ran for, empty for a branch of a fork. */
  pull_requests?: { number: number }[]
  head_repository?: { full_name: string } | null
}

/** A step of a job of GitHub, as its REST API gives it. */
export interface GithubStep {
  name: string
  /** Its place in the job, from 1, which its log is read by. */
  number?: number
  status: string
  conclusion: string | null
  started_at: string | null
  completed_at: string | null
}

/** A job of a workflow run of GitHub, as its REST API gives it. */
interface GithubJob {
  id: number
  name: string
  status: string
  conclusion: string | null
  started_at: string | null
  completed_at: string | null
  html_url: string | null
  steps?: GithubStep[]
}

/** The state of a run, a job or a step of GitHub once completed, by its conclusion. */
const CONCLUSIONS: Record<string, ForgeCheckState> = {
  success: 'success',
  failure: 'failure',
  timed_out: 'failure',
  startup_failure: 'failure',
  cancelled: 'canceled',
  skipped: 'skipped',
  neutral: 'neutral',
  stale: 'neutral',
  action_required: 'manual'
}

/** The conclusions of a run whose failed jobs may be run again. */
const RETRIED = new Set(['failure', 'timed_out', 'startup_failure', 'cancelled'])

/**
 * Tells where a run, a job or a step of GitHub stands.
 * @param status Its status.
 * @param conclusion How it ended, once completed.
 * @returns Its state.
 */
function stateOf (status: string | null, conclusion: string | null): ForgeCheckState {
  if (status === 'completed') {
    return CONCLUSIONS[conclusion ?? ''] ?? 'neutral'
  }
  return status === 'in_progress' ? 'running' : status === 'waiting' ? 'manual' : 'pending'
}

/**
 * Tells how long something of GitHub took.
 * @param start When it started.
 * @param end When it ended, null while it runs.
 * @returns The seconds it took, null while it runs or when it never started.
 */
function seconds (start: string | null, end: string | null): number | null {
  return start && end ? Math.max(0, Math.round((Date.parse(end) - Date.parse(start)) / 1000)) : null
}

/**
 * Reads a job of a workflow run of GitHub.
 * @param job The job as GitHub gives it.
 * @returns The job.
 */
function jobOf (job: GithubJob): ForgeJob {
  return {
    id: String(job.id),
    name: job.name,
    stage: null,
    state: stateOf(job.status, job.conclusion),
    allowFailure: false,
    startedAt: job.started_at,
    duration: seconds(job.started_at, job.completed_at),
    url: job.html_url,
    operations: job.status === 'completed' ? ['retry'] : [],
    needs: []
  }
}

/**
 * Reads the workflow runs of a pull request of GitHub, the last first, with their jobs and steps: the runs of its last
 * commit, and those GitHub ran for it on the earlier commits of its branch.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @param number The number of the pull request.
 * @param count The most runs read.
 * @returns The last runs, and whether older ones follow.
 * @throws {ForgeError} When GitHub refuses or fails.
 */
export async function readGithubPipelines (repository: ForgeRepository, token: string | null, number: number, count: number): Promise<ForgePipelineList> {
  const api = restApi(repository)
  const init = restInit(token)
  const pull = await requestJson<{ head: { ref: string, sha: string, repo: { full_name: string } | null } }>('GitHub', `${api}/pulls/${number}`, init)
  const fork = pull.head.repo && pull.head.repo.full_name.toLowerCase() !== repository.path.toLowerCase() ? pull.head.repo.full_name : null
  const linkedTo = (run: GithubRun): boolean => (fork
    ? run.head_repository?.full_name === fork
    : run.pull_requests?.some(entry => entry.number === number) === true)
  const ofBranch = `${api}/actions/runs?branch=${encodeURIComponent(pull.head.ref)}${fork ? '&event=pull_request' : ''}&per_page=${CHANGE_PAGE_SIZE}`
  const ofHead = await requestJson<{ workflow_runs: GithubRun[] }>('GitHub', `${api}/actions/runs?head_sha=${encodeURIComponent(pull.head.sha)}&per_page=${CHANGE_PAGE_SIZE}`, init)
  const linked = await readRuns(ofBranch, init, count, linkedTo)
  const runs = [...new Map([...ofHead.workflow_runs, ...linked.runs].map(run => [run.id, run])).values()]
    .sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at))
  return { pipelines: await Promise.all(runs.slice(0, count).map(run => pipelineOf(repository, token, run))), more: runs.length > count, startable: false }
}

/**
 * Reads the last workflow runs of a list of GitHub, page by page, until more than those asked for are found.
 * @param list The address of the list, with its filters and the size of its pages.
 * @param init The options of the requests.
 * @param count How many runs are asked for.
 * @param kept Tells whether a run is one of those asked for.
 * @returns The runs found, more than those asked for when older ones follow, and whether the list goes on unread.
 * @throws {ForgeError} When GitHub refuses or fails.
 */
async function readRuns (list: string, init: RequestInit, count: number, kept: (run: GithubRun) => boolean): Promise<{ runs: GithubRun[], unread: boolean }> {
  const found: GithubRun[] = []
  const pages = Math.ceil((count + 1) / CHANGE_PAGE_SIZE) + 1
  let unread = true
  for (let page = 1; unread && page <= pages && found.length <= count; page += 1) {
    const { workflow_runs: runs } = await requestJson<{ workflow_runs: GithubRun[] }>('GitHub', `${list}&page=${page}`, init)
    found.push(...runs.filter(kept))
    unread = runs.length === CHANGE_PAGE_SIZE
  }
  return { runs: found, unread }
}

/**
 * Reads the last workflow runs of a branch of GitHub, or of the whole repository, the last first, with their jobs; what
 * may be done to them is left out for a person who may not write to the repository.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @param branch The branch, the runs of the branches of the same name of forks left out, null for the whole repository.
 * @param count The most runs read.
 * @returns The runs, whether older ones follow, and whether the person may start a workflow.
 * @throws {ForgeError} When GitHub refuses or fails.
 */
export async function readGithubBranchPipelines (repository: ForgeRepository, token: string | null, branch: string | null, count: number): Promise<ForgePipelineList> {
  const api = restApi(repository)
  const init = restInit(token)
  const own = (run: GithubRun): boolean => branch === null || run.head_repository?.full_name.toLowerCase() === repository.path.toLowerCase()
  const [{ permissions }, { runs, unread }] = await Promise.all([
    requestJson<{ permissions?: { push: boolean } }>('GitHub', api, init),
    readRuns(`${api}/actions/runs?${branch === null ? '' : `branch=${encodeURIComponent(branch)}&`}per_page=${CHANGE_PAGE_SIZE}`, init, count, own)
  ])
  const startable = permissions?.push === true
  const pipelines = await Promise.all(runs.slice(0, count).map(run => pipelineOf(repository, token, run)))
  return {
    pipelines: startable ? pipelines : pipelines.map(pipeline => ({ ...pipeline, operations: [], jobs: pipeline.jobs.map(job => ({ ...job, operations: [] })) })),
    more: runs.length > count || unread,
    startable
  }
}

/**
 * Reads a workflow run of GitHub, with its jobs, each linked to the jobs it waits for.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @param run The run.
 * @returns The run.
 * @throws {ForgeError} When GitHub refuses or fails.
 */
async function pipelineOf (repository: ForgeRepository, token: string | null, run: GithubRun): Promise<ForgePipeline> {
  const [jobs, workflow] = await Promise.all([
    runJobs(restApi(repository), restInit(token), run),
    run.path && run.head_sha ? readWorkflowJobs(repository, token, run.path, run.head_sha) : null
  ])
  const needs = workflow ? jobNeeds(jobs, workflow) : new Map<number, string[]>()
  const completed = run.status === 'completed'
  return {
    id: String(run.id),
    label: `#${run.run_number}`,
    name: run.name,
    state: stateOf(run.status, run.conclusion),
    ref: run.head_branch,
    sha: run.head_sha,
    source: run.event,
    author: run.actor ? { username: run.actor.login, name: run.actor.login, avatarUrl: run.actor.avatar_url, url: run.actor.html_url } : null,
    createdAt: run.created_at,
    duration: completed ? seconds(run.run_started_at ?? run.created_at, run.updated_at) : null,
    url: run.html_url,
    operations: completed ? ['rerun' as const, ...(RETRIED.has(run.conclusion ?? '') ? ['retry' as const] : [])] : ['cancel' as const],
    jobs: jobs.map(job => ({ ...jobOf(job), needs: needs.get(job.id) ?? [] }))
  }
}

/** The most attempts of runs whose jobs are kept. */
const KEPT_RUN_JOBS = 200

/** The jobs of the attempts of runs that ended, which GitHub no longer changes, by attempt, the last kept last. */
const endedRunJobs = new Map<string, GithubJob[]>()

/**
 * Reads the jobs of the last attempt of a workflow run of GitHub, those of an attempt that ended read once.
 * @param api The address of the repository in the REST API.
 * @param init The options of the requests.
 * @param run The run.
 * @returns Its jobs.
 * @throws {ForgeError} When GitHub refuses or fails.
 */
async function runJobs (api: string, init: RequestInit, run: GithubRun): Promise<GithubJob[]> {
  const key = `${api}/${run.id}/${run.run_attempt ?? 1}`
  const kept = endedRunJobs.get(key)
  if (kept) {
    return kept
  }
  const { jobs } = await requestJson<{ jobs: GithubJob[] }>('GitHub', `${api}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`, init)
  if (run.status === 'completed' && jobs.length > 0 && jobs.every(job => job.status === 'completed')) {
    endedRunJobs.set(key, jobs)
    for (const old of [...endedRunJobs.keys()].slice(0, -KEPT_RUN_JOBS)) {
      endedRunJobs.delete(old)
    }
  }
  return jobs
}

/** A job of a workflow file of GitHub: the names its runs show, and the identifiers of the jobs it waits for. */
interface WorkflowJob {
  /** The names its runs show, each expression of its name standing for any text. */
  name: RegExp
  needs: string[]
}

/** An expression of a workflow file of GitHub, which its runs replace with a value. */
const EXPRESSION = /\$\{\{.*?\}\}/g

/** The most workflow files kept read, by repository, path and commit. */
const KEPT_WORKFLOWS = 64

/** The jobs of the workflow files read, by repository, path and commit, the last read last. */
const workflows = new Map<string, Promise<Map<string, WorkflowJob> | null>>()

/** The most bytes of a workflow file read. */
const MAX_WORKFLOW_BYTES = 1024 * 1024

/**
 * Reads the jobs of a workflow file of GitHub at a commit, kept for the next reads of the same commit.
 * @param repository The repository.
 * @param token The access token.
 * @param path The path of the workflow file.
 * @param sha The commit.
 * @returns The jobs by their identifier in the file, null when the file cannot be read or is not a workflow.
 */
function readWorkflowJobs (repository: ForgeRepository, token: string | null, path: string, sha: string): Promise<Map<string, WorkflowJob> | null> {
  const name = `${repository.webUrl}\n${path}\n${sha}`
  const kept = workflows.get(name)
  if (kept) {
    return kept
  }
  const read = readWorkflowFile(repository, token, path, sha).then(text => (text === null ? null : workflowJobs(text))).catch(() => {
    workflows.delete(name)
    return null
  })
  workflows.set(name, read)
  for (const oldest of workflows.keys()) {
    if (workflows.size <= KEPT_WORKFLOWS) {
      break
    }
    workflows.delete(oldest)
  }
  return read
}

/**
 * Reads a workflow file of GitHub.
 * @param repository The repository.
 * @param token The access token.
 * @param path The path of the workflow file.
 * @param ref The commit or branch it is read at.
 * @returns Its text, null when there is none or it is larger than {@link MAX_WORKFLOW_BYTES}.
 * @throws {ForgeError} When GitHub refuses or fails.
 */
async function readWorkflowFile (repository: ForgeRepository, token: string | null, path: string, ref: string): Promise<string | null> {
  const response = await requestFile('GitHub', `${restApi(repository)}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(ref)}`, restInit(token, 'application/vnd.github.raw+json'))
  if (!response || Number(response.headers.get('content-length') ?? 0) > MAX_WORKFLOW_BYTES) {
    await response?.body?.cancel()
    return null
  }
  return response.text()
}

/**
 * Gives the fields of a value of a YAML file.
 * @param value The value.
 * @returns Its fields, none when it is not a map.
 */
function fieldsOf (value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

/**
 * Reads the fields of a workflow file of GitHub.
 * @param text The workflow file.
 * @returns Its fields, none when it is not a valid file.
 */
function workflowFields (text: string): Record<string, unknown> {
  try {
    return fieldsOf(parse(text))
  } catch {
    return {}
  }
}

/** A workflow of a repository of GitHub, as the REST API lists it. */
interface GithubWorkflow {
  id: number
  name: string
  path: string
  state: string
}

/** The folder of the workflow files of a repository, the workflows GitHub runs by itself having other paths. */
const WORKFLOWS_FOLDER = '.github/workflows/'

/**
 * Lists the workflows a person may start on a branch of GitHub: those whose file on the branch takes the
 * `workflow_dispatch` event.
 * @param repository The repository.
 * @param token The access token.
 * @param branch The branch.
 * @returns The workflows, with the inputs each asks.
 * @throws {ForgeError} When GitHub refuses or fails.
 */
export async function readGithubWorkflows (repository: ForgeRepository, token: string | null, branch: string): Promise<ForgeWorkflow[]> {
  const { entries } = await readPages(async page => (await requestJson<{ workflows: GithubWorkflow[] }>('GitHub', `${restApi(repository)}/actions/workflows?per_page=${CHANGE_PAGE_SIZE}&page=${page}`, restInit(token))).workflows, LISTED_PAGES)
  const found = await Promise.all(entries.filter(workflow => workflow.state === 'active' && workflow.path.startsWith(WORKFLOWS_FOLDER)).map(async workflow => {
    const text = await readWorkflowFile(repository, token, workflow.path, branch)
    const inputs = text === null ? null : dispatchInputs(text)
    return inputs ? [{ id: String(workflow.id), name: workflow.name, inputs }] : []
  }))
  return found.flat()
}

/**
 * Reads the inputs a workflow of GitHub asks when a person starts it.
 * @param text The workflow file.
 * @returns The inputs, null when a person cannot start it.
 */
export function dispatchInputs (text: string): ForgeWorkflowInput[] | null {
  const { on } = workflowFields(text)
  if (on === 'workflow_dispatch' || (Array.isArray(on) && on.includes('workflow_dispatch'))) {
    return []
  }
  const events = fieldsOf(on)
  if (!('workflow_dispatch' in events)) {
    return null
  }
  return Object.entries(fieldsOf(fieldsOf(events.workflow_dispatch).inputs)).map(([name, input]) => {
    const fields = fieldsOf(input)
    const type = fields.type === 'boolean' || fields.type === 'number' || fields.type === 'choice' ? fields.type : 'string'
    const options = type === 'choice' && Array.isArray(fields.options) ? fields.options.map(String).filter(Boolean) : []
    const none = type === 'boolean' ? 'false' : options[0] ?? ''
    return {
      name,
      description: typeof fields.description === 'string' ? fields.description : null,
      type,
      required: fields.required === true,
      default: ['string', 'number', 'boolean'].includes(typeof fields.default) ? String(fields.default) : none,
      options
    }
  })
}

/**
 * Reads the jobs of a workflow file of GitHub: the name each shows and the jobs it waits for.
 * @param text The workflow file.
 * @returns The jobs by their identifier in the file, null when it is not a workflow.
 */
export function workflowJobs (text: string): Map<string, WorkflowJob> | null {
  const { jobs } = workflowFields(text)
  if (jobs === null || typeof jobs !== 'object') {
    return null
  }
  return new Map(Object.entries(jobs).map(([id, job]: [string, unknown]): [string, WorkflowJob] => {
    const fields = fieldsOf(job)
    const needs = typeof fields.needs === 'string' ? [fields.needs] : Array.isArray(fields.needs) ? fields.needs.filter((need): need is string => typeof need === 'string') : []
    const written = typeof fields.name === 'string' ? fields.name : id
    const pattern = written.split(EXPRESSION).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)).join('.+?')
    return [id, { name: new RegExp(String.raw`^(?:${pattern})(?: \(.*\)| / .*)?$`, 's'), needs }]
  }))
}

/**
 * Finds the jobs of a run of GitHub each job waits for, from the jobs of its workflow file.
 * @param jobs The jobs of the run.
 * @param workflow The jobs of its workflow file, by their identifier.
 * @returns The identifiers of the jobs of the run each job waits for, by the number of the job.
 */
export function jobNeeds (jobs: Pick<GithubJob, 'id' | 'name'>[], workflow: Map<string, WorkflowJob>): Map<number, string[]> {
  const byFileJob = new Map<string, number[]>()
  const fileJobOf = new Map<number, string>()
  for (const job of jobs) {
    const found = [...workflow].find(([, entry]) => entry.name.test(job.name)) ?? (workflow.has(job.name) ? [job.name] : null)
    if (found) {
      fileJobOf.set(job.id, found[0])
      byFileJob.set(found[0], [...(byFileJob.get(found[0]) ?? []), job.id])
    }
  }
  return new Map(jobs.map(job => {
    const fileJob = fileJobOf.get(job.id)
    const waited = fileJob ? workflow.get(fileJob)?.needs ?? [] : []
    return [job.id, waited.flatMap(need => (byFileJob.get(need) ?? []).map(String))]
  }))
}

/** The time GitHub writes before each line of a log, and the space after it. */
const LOG_TIME = /^\uFEFF?(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z) ?/

/** The commands of the runner GitHub writes in a log, as its pages draw them, with the terminal colors drawing them. */
const LOG_COMMANDS: [RegExp, string][] = [
  [/^##\[group\]/, '\u001B[1m'],
  [/^##\[error\]/, '\u001B[31mError: '],
  [/^##\[warning\]/, '\u001B[33mWarning: '],
  [/^##\[notice\]/, '\u001B[36mNotice: '],
  [/^##\[debug\]/, '\u001B[90m'],
  [/^##\[command\]/, '\u001B[36m']
]

/** A line of a log of GitHub, its time read apart. */
interface GithubLogLine {
  /** When it was written, in milliseconds, null when it has no time. */
  time: number | null
  text: string
}

/**
 * Writes a line of a log of GitHub as its pages draw it: the commands of the runner as words and colors.
 * @param text The line, its time left out.
 * @returns The line, null for a line GitHub does not draw.
 */
function drawnLine (text: string): string | null {
  if (text.startsWith('##[endgroup]')) {
    return null
  }
  const command = LOG_COMMANDS.find(([mark]) => mark.test(text))
  return command ? `${command[1]}${text.replace(command[0], '')}\u001B[0m` : text
}

/**
 * Finds the line a step of a job of GitHub starts at: the group GitHub opens with the name of the step, the line it
 * writes before each post step and before the end of the job, else the first group opened once the step started.
 * @param lines The lines of the log.
 * @param from The first line the step may start at.
 * @param step The step.
 * @returns The index of the line, null when the log holds none of the step.
 */
function stepStart (lines: GithubLogLine[], from: number, step: GithubStep): number | null {
  const marks = step.name === 'Complete job' ? ['Cleaning up orphan processes'] : step.name.startsWith('Post ') ? ['Post job cleanup.', `##[group]${step.name}`] : [`##[group]${step.name}`]
  const named = lines.findIndex((line, index) => index >= from && marks.includes(line.text))
  if (named !== -1) {
    return named
  }
  const started = step.started_at ? Date.parse(step.started_at) : Number.NaN
  const timed = lines.findIndex((line, index) => index >= from && line.time !== null && line.time >= started && line.text.startsWith('##[group]'))
  return timed === -1 ? null : timed
}

/**
 * Reads the lines of a log of GitHub, each with the time GitHub wrote it.
 * @param raw The log, or its end, as GitHub serves it.
 * @returns Its lines, their times taken out of their text.
 */
function logLines (raw: string): GithubLogLine[] {
  return raw.replace(/\r?\n$/, '').split(/\r?\n/).map((line): GithubLogLine => {
    const time = LOG_TIME.exec(line)
    return { time: time ? Date.parse(time[1]) : null, text: time ? line.slice(time[0].length) : line.replace(/^\uFEFF/, '') }
  })
}

/**
 * Splits a log of GitHub by the steps of its job, as the page of the job shows them, its times left out.
 * @param raw The log, or its end, as GitHub serves it.
 * @param steps The steps of the job, in the order they ran.
 * @param truncated Whether the log is only the end of the whole log.
 * @returns The text before the first step found, when the log is cut, then each step that ran, with its text.
 */
export function githubLogSections (raw: string, steps: GithubStep[], truncated: boolean): ForgeJobLogSection[] {
  const lines = logLines(raw)
  const ran = steps.filter(step => step.status !== 'queued' && step.status !== 'pending' && step.conclusion !== 'skipped')
  const starts: { step: GithubStep, at: number | null }[] = []
  let from = 0
  for (const [index, step] of ran.entries()) {
    const at = index === 0 && !truncated ? 0 : stepStart(lines, from, step)
    starts.push({ step, at })
    from = at === null ? from : at + 1
  }
  const found = starts.filter((start): start is { step: GithubStep, at: number } => start.at !== null)
  const text = (start: number, end: number): string => lines.slice(start, end).flatMap(line => drawnLine(line.text) ?? []).join('\n')
  const first = found[0]?.at ?? lines.length
  const before: ForgeJobLogSection[] = first > 0 && raw ? [{ title: null, log: text(0, first), duration: null, state: null }] : []
  return [
    ...before,
    ...starts.map(({ step, at }): ForgeJobLogSection => {
      const next = at === null ? null : found.find(start => start.at > at)?.at ?? lines.length
      return { title: step.name, log: at === null || next === null ? '' : text(at, next), duration: seconds(step.started_at, step.completed_at), state: stateOf(step.status, step.conclusion) }
    })
  ]
}

/**
 * Reads the end of the log of a job of GitHub, which GitHub serves from a short-lived address it redirects to, split
 * by the steps of the job.
 * @param repository The repository.
 * @param token The access token.
 * @param job The number of the job.
 * @param now The time of the read, in milliseconds.
 * @returns The end of the log by step, or, while GitHub has no log of the whole job, every step with where it stands
 * and the log of each step that ended.
 * @throws {ForgeError} When GitHub refuses or fails.
 */
export async function readGithubJobLog (repository: ForgeRepository, token: string | null, job: string, now = Date.now()): Promise<ForgeJobLogRead> {
  const path = `${restApi(repository)}/actions/jobs/${encodeURIComponent(job)}`
  const [read, response] = await Promise.all([
    requestJson<GithubJob>('GitHub', path, restInit(token)),
    requestFile('GitHub', `${path}/logs`, restInit(token))
  ])
  if (response) {
    const { log, truncated } = await readLogTail(response)
    return { sections: githubLogSections(log, read.steps ?? [], truncated), truncated, later: false }
  }
  const kept = stepLogs.get(path) ?? new Map<number, { log: string, truncated: boolean }>()
  const at = new Date(now).toISOString()
  const sections = await Promise.all((read.steps ?? []).map(async step => {
    const done = step.status === 'completed' && step.conclusion !== 'skipped' ? step.number : undefined
    const known = done === undefined ? undefined : kept.get(done)
    const written = done === undefined ? null : known ?? await readStepLog(path, token, done)
    if (done !== undefined && written && !known) {
      keepStepLog(path, done, written)
    }
    return {
      section: {
        title: step.name,
        log: written?.log ?? '',
        duration: seconds(step.started_at, step.completed_at ?? (step.status === 'in_progress' ? at : null)),
        state: stateOf(step.status, step.conclusion)
      },
      truncated: written?.truncated ?? false
    }
  }))
  return { sections: sections.map(entry => entry.section), truncated: sections.some(entry => entry.truncated), later: read.status !== 'completed' }
}

/** The logs of the steps of the last jobs read whose steps alone GitHub gives, by job then by step number. */
const stepLogs = new Map<string, Map<number, { log: string, truncated: boolean }>>()

/** The most characters the step logs kept hold, as much as a few logs of whole jobs. */
const KEPT_STEP_LOG_LENGTH = 4 * MAX_LOG_BYTES

/** How many characters the step logs kept hold. */
let stepLogLength = 0

/**
 * Gives the logs kept of the steps of a job, which GitHub never changes once a step ended, the job made the last read.
 * @param path The address of the job in the REST API.
 * @returns The logs kept, by step number.
 */
function keptStepLogs (path: string): Map<number, { log: string, truncated: boolean }> {
  const kept = stepLogs.get(path) ?? new Map<number, { log: string, truncated: boolean }>()
  stepLogs.delete(path)
  stepLogs.set(path, kept)
  return kept
}

/**
 * Keeps the log of a step of a job that ended, dropping the logs of the jobs read least lately past
 * {@link KEPT_STEP_LOG_LENGTH}, a log that would not fit even then left unkept.
 * @param path The address of the job in the REST API.
 * @param step The number of the step.
 * @param written Its text and whether it was cut.
 */
function keepStepLog (path: string, step: number, written: { log: string, truncated: boolean }): void {
  const logs = keptStepLogs(path)
  stepLogLength -= logs.get(step)?.log.length ?? 0
  logs.delete(step)
  for (const [oldest, others] of [...stepLogs]) {
    if (stepLogLength + written.log.length <= KEPT_STEP_LOG_LENGTH) {
      break
    }
    if (oldest !== path) {
      stepLogs.delete(oldest)
      stepLogLength -= [...others.values()].reduce((sum, entry) => sum + entry.log.length, 0)
    }
  }
  if (stepLogLength + written.log.length <= KEPT_STEP_LOG_LENGTH) {
    logs.set(step, written)
    stepLogLength += written.log.length
  }
}

/**
 * Reads the end of the log of a step of a job of GitHub that ended, as the page of the job draws it.
 * @param path The address of the job in the REST API.
 * @param token The access token.
 * @param step The number of the step.
 * @returns Its text and whether it was cut, null while GitHub has no log of it.
 * @throws {ForgeError} When GitHub refuses or fails.
 */
async function readStepLog (path: string, token: string | null, step: number): Promise<{ log: string, truncated: boolean } | null> {
  const response = await requestFile('GitHub', `${path}/steps/${step}/logs`, restInit(token))
  if (!response) {
    return null
  }
  const { log, truncated } = await readLogTail(response)
  return { log: logLines(log).flatMap(line => drawnLine(line.text) ?? []).join('\n'), truncated }
}

/** An artifact of a workflow run of GitHub, as the REST API lists it. */
interface GithubArtifact {
  id: number
  name: string
  size_in_bytes: number
  expired: boolean
}

/**
 * Lists the artifacts a workflow run of GitHub kept.
 * @param repository The repository.
 * @param token The access token.
 * @param run The number of the workflow run.
 * @returns The artifacts.
 * @throws {ForgeError} When GitHub refuses or fails.
 */
export async function readGithubArtifacts (repository: ForgeRepository, token: string | null, run: string): Promise<ForgeArtifact[]> {
  const listed = await readPages(async page => (await requestJson<{ artifacts: GithubArtifact[] }>('GitHub', `${restApi(repository)}/actions/runs/${encodeURIComponent(run)}/artifacts?per_page=${CHANGE_PAGE_SIZE}&page=${page}`, restInit(token))).artifacts, LISTED_PAGES)
  return listed.entries.map(artifact => ({ id: String(artifact.id), name: artifact.name, size: artifact.size_in_bytes, job: null, expired: artifact.expired }))
}

/**
 * Opens an artifact of a workflow run of GitHub, which GitHub serves as a zip archive from a short-lived address it
 * redirects to.
 * @param repository The repository.
 * @param token The access token.
 * @param artifact The artifact, as {@link readGithubArtifacts} listed it.
 * @returns The answer, null when GitHub no longer holds the artifact.
 * @throws {ForgeError} When GitHub refuses or fails.
 */
export async function openGithubArtifact (repository: ForgeRepository, token: string | null, artifact: ForgeArtifact): Promise<Response | null> {
  return requestStream('GitHub', `${restApi(repository)}/actions/artifacts/${encodeURIComponent(artifact.id)}/zip`, restInit(token))
}
