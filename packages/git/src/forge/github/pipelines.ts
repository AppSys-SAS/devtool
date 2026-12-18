import type { ForgeArtifact, ForgeCheckState, ForgeJob, ForgeJobLogSection, ForgePipeline } from '@appsys-sas/devtool-shared'
import { parse } from 'yaml'
import { CHANGE_PAGE_SIZE, readLogTail, readPages, requestFile, requestJson, requestStream } from '../forge.js'
import type { ForgeRepository } from '../../repository.js'
import { restApi, restInit } from './api.js'

/** The most workflow runs of a commit read, the last first. */
const RUNS = 20
/** The most pages of artifacts read for a workflow run. */
const ARTIFACT_PAGES = 5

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
}

/** A step of a job of GitHub, as its REST API gives it. */
export interface GithubStep {
  name: string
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
 * Reads the workflow runs of the last commit of a pull request of GitHub, the last first, with their jobs and steps.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @param head The whole hash of the last commit of the pull request.
 * @returns The runs.
 * @throws {ForgeError} When GitHub refuses or fails.
 */
export async function readGithubPipelines (repository: ForgeRepository, token: string | null, head: string): Promise<ForgePipeline[]> {
  const api = restApi(repository)
  const init = restInit(token)
  const { workflow_runs: runs } = await requestJson<{ workflow_runs: GithubRun[] }>('GitHub', `${api}/actions/runs?head_sha=${encodeURIComponent(head)}&per_page=${RUNS}`, init)
  return Promise.all(runs.map(async run => {
    const [{ jobs }, workflow] = await Promise.all([
      requestJson<{ jobs: GithubJob[] }>('GitHub', `${api}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`, init),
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
  }))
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
  const read = (async () => {
    const response = await requestFile('GitHub', `${restApi(repository)}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(sha)}`, restInit(token, 'application/vnd.github.raw+json'))
    if (!response || Number(response.headers.get('content-length') ?? 0) > MAX_WORKFLOW_BYTES) {
      await response?.body?.cancel()
      return null
    }
    return workflowJobs(await response.text())
  })().catch(() => {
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
 * Reads the jobs of a workflow file of GitHub: the name each shows and the jobs it waits for.
 * @param text The workflow file.
 * @returns The jobs by their identifier in the file, null when it is not a workflow.
 */
export function workflowJobs (text: string): Map<string, WorkflowJob> | null {
  let parsed: unknown
  try {
    parsed = parse(text)
  } catch {
    return null
  }
  const jobs = parsed !== null && typeof parsed === 'object' && 'jobs' in parsed ? parsed.jobs : null
  if (jobs === null || typeof jobs !== 'object') {
    return null
  }
  return new Map(Object.entries(jobs).map(([id, job]: [string, unknown]): [string, WorkflowJob] => {
    const fields = job !== null && typeof job === 'object' ? job as Record<string, unknown> : {}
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
 * Splits a log of GitHub by the steps of its job, as the page of the job shows them, its times left out.
 * @param raw The log, or its end, as GitHub serves it.
 * @param steps The steps of the job, in the order they ran.
 * @param truncated Whether the log is only the end of the whole log.
 * @returns The text before the first step found, when the log is cut, then each step that ran, with its text.
 */
export function githubLogSections (raw: string, steps: GithubStep[], truncated: boolean): ForgeJobLogSection[] {
  const lines = raw.replace(/\r?\n$/, '').split(/\r?\n/).map((line): GithubLogLine => {
    const time = LOG_TIME.exec(line)
    return { time: time ? Date.parse(time[1]) : null, text: time ? line.slice(time[0].length) : line.replace(/^\uFEFF/, '') }
  })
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
 * @returns The end of the log by step and whether it was cut, the steps empty for a job that wrote nothing yet.
 * @throws {ForgeError} When GitHub refuses or fails.
 */
export async function readGithubJobLog (repository: ForgeRepository, token: string | null, job: string): Promise<{ sections: ForgeJobLogSection[], truncated: boolean }> {
  const path = `${restApi(repository)}/actions/jobs/${encodeURIComponent(job)}`
  const [read, response] = await Promise.all([
    requestJson<GithubJob>('GitHub', path, restInit(token)),
    requestFile('GitHub', `${path}/logs`, restInit(token))
  ])
  const { log, truncated } = response ? await readLogTail(response) : { log: '', truncated: false }
  return { sections: githubLogSections(log, read.steps ?? [], truncated), truncated }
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
  const listed = await readPages(async page => (await requestJson<{ artifacts: GithubArtifact[] }>('GitHub', `${restApi(repository)}/actions/runs/${encodeURIComponent(run)}/artifacts?per_page=${CHANGE_PAGE_SIZE}&page=${page}`, restInit(token))).artifacts, ARTIFACT_PAGES)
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
