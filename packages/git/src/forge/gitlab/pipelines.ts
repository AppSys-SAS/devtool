import type { ForgeArtifact, ForgeCheckState, ForgeJob, ForgeJobLogSection, ForgeJobOperation, ForgePipeline, ForgePipelineList, ForgePipelineOperation } from '@appsys-sas/devtool-shared'
import { absoluteUrl, CHANGE_PAGE_SIZE, ForgeError, type ForgeJobLogRead, LIST_PAGE_SIZE, readLogTail, readPages, requestFile, requestJson, requestStream } from '../forge.js'
import type { ForgeRepository } from '../../repository.js'
import { checkState, type GitlabUserNode, queryGitlab, USER_FIELDS, userOf } from './items.js'

/** The most pages of jobs read for the archives of a pipeline. */
const ARTIFACT_PAGES = 5

/** The global identifier of a job of GitLab, holding its number. */
const JOB_ID = /^gid:\/\/gitlab\/Ci::(?:Build|Bridge|Processable)\/(\d+)$/

/**
 * The prefix GitLab gives each line of a log with timestamps: the time, the stream, then a space, or `+` for the rest
 * of the line before.
 */
const LOG_LINE_PREFIX = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z [\da-f]{2}[EO]([+ ])/

/** The escape character starting the terminal sequences of a log. */
const ESCAPE = String.fromCodePoint(0x1b)

/**
 * The marks of GitLab opening and closing a section of a log, which its pages fold: whether it opens, when, and the
 * name of the section.
 */
const LOG_SECTION = new RegExp(String.raw`section_(start|end):(\d+):([^\r\n\[]+)(?:\[[^\]\r\n]*\])?\r${ESCAPE}\[0K`, 'g')

/** The terminal sequences of a line, left out of the title of a section. */
const TERMINAL_SEQUENCES = new RegExp(String.raw`${ESCAPE}\[[\d;?]*[A-Za-z]`, 'g')

/** The line breaks and line clearings GitLab writes around the marks of a section, left out of the edges of its text. */
const EDGE_BREAKS = new RegExp(String.raw`^(?:\n|${ESCAPE}\[0K)+|(?:\n|${ESCAPE}\[0K)+$`, 'g')

/**
 * Splits a log of GitLab in the sections its pages fold, the timestamps of its lines and the marks of its sections left
 * out: each section titled by its first line, the text outside the sections kept as untitled parts. A section ended
 * passed, but the last script of a failed job; a section left open stands as the job does, running while it runs.
 * @param raw The log as GitLab serves it, or its end.
 * @param state Where the job stands, null when unknown.
 * @returns The parts of the log, in their order.
 */
export function gitlabLogSections (raw: string, state: ForgeCheckState | null = null): ForgeJobLogSection[] {
  let text = ''
  for (const [index, line] of raw.split('\n').entries()) {
    const prefix = LOG_LINE_PREFIX.exec(line)
    text += prefix?.[1] === '+' || index === 0 ? '' : '\n'
    text += prefix ? line.slice(prefix[0].length) : line
  }
  const sections: { section: ForgeJobLogSection, name: string | null }[] = []
  let current: ForgeJobLogSection = { title: null, log: '', duration: null, state: null }
  let name: string | null = null
  let started = 0
  let depth = 0
  let last = 0
  const close = (): void => {
    if (current.title !== null || current.log.replace(TERMINAL_SEQUENCES, '').trim()) {
      sections.push({ section: { ...current, log: current.log.replace(EDGE_BREAKS, '') }, name })
    }
  }
  for (const mark of text.matchAll(LOG_SECTION)) {
    current.log += text.slice(last, mark.index)
    last = mark.index + mark[0].length
    if (mark[1] === 'start') {
      depth += 1
      if (depth === 1) {
        close()
        const lineEnd = text.indexOf('\n', last)
        const header = text.slice(last, lineEnd === -1 ? text.length : lineEnd)
        current = { title: header.replace(TERMINAL_SEQUENCES, '').replace(LOG_SECTION, '').trim() || mark[3], log: '', duration: null, state: null }
        name = mark[3]
        started = Number(mark[2])
        last = lineEnd === -1 ? text.length : lineEnd + 1
      }
    } else if (depth > 0) {
      depth -= 1
      if (depth === 0) {
        current.duration = Math.max(0, Number(mark[2]) - started)
        current.state = 'success'
        close()
        current = { title: null, log: '', duration: null, state: null }
        name = null
      }
    }
  }
  current.log += text.slice(last)
  if (current.title !== null) {
    current.state = state === 'failure' || state === 'canceled' ? state : 'running'
  }
  close()
  const scripts = sections.filter(entry => entry.name?.startsWith('step_') === true && entry.section.state === 'success')
  const script = scripts.at(-1)
  if (state === 'failure' && script && !sections.some(entry => entry.section.state === 'failure')) {
    script.section.state = 'failure'
  }
  return sections.map(entry => entry.section)
}

/** A job of GitLab, as {@link readGitlabPipelines} reads it. */
interface GitlabJobNode {
  id: string | null
  name: string | null
  status: string | null
  duration: number | null
  startedAt: string | null
  allowFailure: boolean
  playable: boolean
  retryable: boolean
  cancelable: boolean
  webPath: string | null
  userPermissions: { updateBuild: boolean, cancelBuild: boolean }
  needs?: { nodes: { name: string | null }[] } | null
}

/** A pipeline of GitLab, as {@link readGitlabPipelines} reads it. */
interface GitlabPipelineNode {
  id: string
  iid: string
  name: string | null
  status: string
  ref: string | null
  sha: string | null
  source: string | null
  createdAt: string
  updatedAt: string | null
  duration: number | null
  path: string | null
  /** The project it runs in, the fork for a merge request coming from one, null when the person does not see it. */
  project: { fullPath: string } | null
  retryable: boolean
  cancelable: boolean
  user: GitlabUserNode | null
  userPermissions: { updatePipeline: boolean, cancelPipeline: boolean }
}

/** A stage of a pipeline of GitLab, with its jobs. */
interface GitlabStageNode {
  name: string | null
  jobs: { nodes: GitlabJobNode[] }
}

/** A page of a list of pipelines of GitLab. */
interface GitlabPipelinePage {
  nodes: GitlabPipelineNode[]
  pageInfo: { hasNextPage: boolean, endCursor: string | null }
}

/** What is read of each page of a list of pipelines, their jobs read apart, GitLab taking seconds for those of a few. */
const PIPELINE_PAGE_FIELDS = `pageInfo { hasNextPage endCursor } nodes { id iid name status ref sha source createdAt updatedAt duration path retryable cancelable
    project { fullPath } user { ${USER_FIELDS} } userPermissions { updatePipeline cancelPipeline } }`

/** The query reading the jobs of a pipeline by stage. */
const JOBS_QUERY = `query ($path: ID!, $iid: ID!) { project(fullPath: $path) { pipeline(iid: $iid) {
  stages { nodes { name jobs { nodes { id name status duration startedAt allowFailure playable retryable cancelable webPath
    userPermissions { updateBuild cancelBuild } needs { nodes { name } } } } } }
} } }`

/** How many pipelines have their jobs read at once. */
const JOB_READS = 10

/** The statuses of a pipeline that ended, whose jobs no longer change until it runs again. */
const ENDED: ReadonlySet<string> = new Set(['SUCCESS', 'FAILED', 'CANCELED', 'SKIPPED'])

/** The most ended pipelines whose jobs are kept. */
const KEPT_PIPELINE_JOBS = 200

/** The states of a job still to change, a pipeline holding one not being kept whatever its own status. */
const CHANGING: ReadonlySet<ForgeCheckState> = new Set(['pending', 'running'])

/** The jobs of the pipelines that ended, by who read them, pipeline and last change, the last kept last. */
let endedPipelineJobs = new Map<string, GitlabStageNode[]>()

/**
 * Forgets the jobs kept of the pipelines that ended, those of the reads still running included.
 */
export function forgetGitlabJobs (): void {
  endedPipelineJobs = new Map()
}

/** The query reading the pipelines of a merge request. */
const REQUEST_PIPELINES_QUERY = `query ($path: ID!, $iid: String!, $first: Int!, $after: String) { project(fullPath: $path) { mergeRequest(iid: $iid) {
  pipelines(first: $first, after: $after) { ${PIPELINE_PAGE_FIELDS} }
} } }`

/** The query reading the pipelines of a branch, or of the whole project without one. */
const PROJECT_PIPELINES_QUERY = `query ($path: ID!, $ref: String, $first: Int!, $after: String) { project(fullPath: $path) {
  pipelines(ref: $ref, first: $first, after: $after) { ${PIPELINE_PAGE_FIELDS} }
} }`

/** The query reading whether the person may start a pipeline, and the open merge requests of a branch. */
const BRANCH_QUERY = `query ($path: ID!, $branches: [String!], $ofBranch: Boolean!) { project(fullPath: $path) { userPermissions { createPipeline }
  mergeRequests(sourceBranches: $branches, state: opened) @include(if: $ofBranch) { nodes { iid sourceProjectId targetProjectId } }
} }`

/**
 * Reads a job of GitLab.
 * @param job The job as GitLab gives it.
 * @param stage The stage it runs in.
 * @param origin The origin of the instance.
 * @returns The job, null for a job GitLab gives no identifier.
 */
function jobOf (job: GitlabJobNode, stage: string | null, origin: string): ForgeJob | null {
  if (!job.id) {
    return null
  }
  const operations: ForgeJobOperation[] = [
    ...(job.playable && job.userPermissions.updateBuild ? ['play' as const] : []),
    ...(job.retryable && !job.playable && job.userPermissions.updateBuild ? ['retry' as const] : []),
    ...(job.cancelable && job.userPermissions.cancelBuild ? ['cancel' as const] : [])
  ]
  return {
    id: job.id,
    name: job.name ?? '',
    stage,
    state: checkState(job.status),
    allowFailure: job.allowFailure,
    startedAt: job.startedAt,
    duration: job.duration,
    url: absoluteUrl(job.webPath, origin),
    operations,
    needs: []
  }
}

/**
 * Reads the last pipelines of a merge request of GitLab, the last first, with their stages and jobs.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @param number The number of the merge request.
 * @param count The most pipelines read, by pages of {@link LIST_PAGE_SIZE}, GitLab serving at most a hundred at once.
 * @returns The pipelines, none when the merge request does not exist, and whether older ones follow.
 * @throws {ForgeError} When GitLab refuses or fails.
 */
export async function readGitlabPipelines (repository: ForgeRepository, token: string | null, number: number, count: number): Promise<ForgePipelineList> {
  const { nodes, more } = await readRequestPages(repository, token, String(number), count)
  return { pipelines: await withJobs(repository, token, nodes), more, startable: false }
}

/**
 * Reads the first pipelines of a merge request of GitLab, without their jobs.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @param iid The number of the merge request.
 * @param count The most pipelines read.
 * @returns The pipelines, and whether others follow.
 * @throws {ForgeError} When GitLab refuses or fails.
 */
async function readRequestPages (repository: ForgeRepository, token: string | null, iid: string, count: number): Promise<{ nodes: GitlabPipelineNode[], more: boolean }> {
  return readPipelinePages(count, async page => {
    const answer = await queryGitlab<{ project: { mergeRequest: { pipelines: GitlabPipelinePage | null } | null } | null }>(repository, token, () => REQUEST_PIPELINES_QUERY, { path: repository.path, iid, ...page })
    return answer.project?.mergeRequest?.pipelines ?? null
  })
}

/**
 * Reads the last pipelines of a branch of GitLab, those of its open merge requests among them, or those of the whole
 * project, the last first, with their stages and jobs.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @param branch The branch, null for the whole project.
 * @param count The most pipelines read.
 * @returns The pipelines, whether older ones follow, and whether the person may start one.
 * @throws {ForgeError} When GitLab refuses or fails.
 */
export async function readGitlabBranchPipelines (repository: ForgeRepository, token: string | null, branch: string | null, count: number): Promise<ForgePipelineList> {
  const [{ project }, ofRef] = await Promise.all([
    queryGitlab<{ project: { userPermissions: { createPipeline: boolean }, mergeRequests?: { nodes: { iid: string, sourceProjectId: number, targetProjectId: number }[] } | null } | null }>(repository, token, () => BRANCH_QUERY, { path: repository.path, branches: branch === null ? null : [branch], ofBranch: branch !== null }),
    readPipelinePages(count, async page => {
      const answer = await queryGitlab<{ project: { pipelines: GitlabPipelinePage | null } | null }>(repository, token, () => PROJECT_PIPELINES_QUERY, { path: repository.path, ref: branch, ...page })
      return answer.project?.pipelines ?? null
    })
  ])
  if (!project) {
    throw new ForgeError(404, `GitLab: no project ${repository.path}`)
  }
  const requests = (project.mergeRequests?.nodes ?? []).filter(request => request.sourceProjectId === request.targetProjectId)
  const reads = [ofRef, ...await Promise.all(requests.map(async request => readRequestPages(repository, token, request.iid, count)))]
  const nodes = [...new Map(reads.flatMap(read => read.nodes).map(node => [node.id, node])).values()]
    .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))
  return {
    pipelines: await withJobs(repository, token, nodes.slice(0, count)),
    more: nodes.length > count || reads.some(read => read.more),
    startable: project.userPermissions.createPipeline
  }
}

/**
 * Reads the first pipelines of a list of GitLab, page by page, without their jobs.
 * @param count The most pipelines read.
 * @param read Reads a page of the list, null when there is no such list.
 * @returns The pipelines, and whether others follow.
 * @throws {ForgeError} When GitLab refuses or fails.
 */
async function readPipelinePages (count: number, read: (page: { first: number, after: string | null }) => Promise<GitlabPipelinePage | null>): Promise<{ nodes: GitlabPipelineNode[], more: boolean }> {
  const nodes: GitlabPipelineNode[] = []
  let after: string | null = null
  let more = true
  while (more && nodes.length < count) {
    const page: GitlabPipelinePage | null = await read({ first: Math.min(LIST_PAGE_SIZE, count - nodes.length), after })
    nodes.push(...page?.nodes ?? [])
    const next: string | null = page?.pageInfo.endCursor ?? null
    more = page?.pageInfo.hasNextPage === true && next !== null && next !== after
    after = next
  }
  return { nodes, more }
}

/**
 * Reads the jobs of pipelines of GitLab, those of {@link JOB_READS} pipelines at once.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @param nodes The pipelines as GitLab lists them.
 * @returns The pipelines with their jobs, in the same order.
 * @throws {ForgeError} When GitLab refuses or fails.
 */
async function withJobs (repository: ForgeRepository, token: string | null, nodes: GitlabPipelineNode[]): Promise<ForgePipeline[]> {
  const origin = new URL(repository.webUrl).origin
  const pipelines: ForgePipeline[] = []
  for (let start = 0; start < nodes.length; start += JOB_READS) {
    pipelines.push(...await Promise.all(nodes.slice(start, start + JOB_READS).map(async node => pipelineOf(node, await readStages(repository, token, node), origin))))
  }
  return pipelines
}

/**
 * Reads the jobs of a pipeline of GitLab by stage, those of a pipeline that ended with every job read once until it
 * changes again, in the project it runs in, the number of a pipeline naming another one elsewhere.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @param pipeline The pipeline as GitLab lists it.
 * @returns The stages, none when the pipeline no longer exists or runs in a project the person does not see.
 * @throws {ForgeError} When GitLab refuses or fails.
 */
async function readStages (repository: ForgeRepository, token: string | null, pipeline: GitlabPipelineNode): Promise<GitlabStageNode[]> {
  if (!pipeline.project) {
    return []
  }
  const key = [repository.webUrl, token, pipeline.id, pipeline.status, pipeline.updatedAt].join('\0')
  const ended = endedPipelineJobs
  const kept = ended.get(key)
  if (kept) {
    return kept
  }
  const answer = await queryGitlab<{ project: { pipeline: { stages: { nodes: GitlabStageNode[] } | null } | null } | null }>(repository, token, () => JOBS_QUERY, { path: pipeline.project.fullPath, iid: pipeline.iid })
  const stages = answer.project?.pipeline?.stages?.nodes ?? []
  if (pipeline.updatedAt && ENDED.has(pipeline.status) && !stages.some(stage => stage.jobs.nodes.some(job => CHANGING.has(checkState(job.status))))) {
    ended.set(key, stages)
    for (const old of [...ended.keys()].slice(0, -KEPT_PIPELINE_JOBS)) {
      ended.delete(old)
    }
  }
  return stages
}

/**
 * Reads a pipeline of GitLab, with its jobs.
 * @param pipeline The pipeline as GitLab gives it.
 * @param stages Its stages, with their jobs.
 * @param origin The origin of the instance.
 * @returns The pipeline.
 */
function pipelineOf (pipeline: GitlabPipelineNode, stages: GitlabStageNode[], origin: string): ForgePipeline {
  const operations: ForgePipelineOperation[] = [
    ...(pipeline.retryable && pipeline.userPermissions.updatePipeline ? ['retry' as const] : []),
    ...(pipeline.cancelable && pipeline.userPermissions.cancelPipeline ? ['cancel' as const] : [])
  ]
  return {
    id: pipeline.id,
    label: `#${pipeline.iid}`,
    name: pipeline.name,
    state: checkState(pipeline.status),
    ref: pipeline.ref,
    sha: pipeline.sha,
    source: pipeline.source,
    author: pipeline.user ? userOf(pipeline.user, origin) : null,
    createdAt: pipeline.createdAt,
    duration: pipeline.duration,
    url: absoluteUrl(pipeline.path, origin),
    operations,
    jobs: linkedJobs(stages.flatMap(stage => stage.jobs.nodes.map(job => ({ node: job, stage: stage.name }))), origin)
  }
}

/**
 * Reads the jobs of a pipeline of GitLab, each with the jobs of the pipeline it waits for.
 * @param jobs The jobs as GitLab gives them, with the stage each runs in.
 * @param origin The origin of the instance.
 * @returns The jobs, those GitLab gives no identifier left out.
 */
function linkedJobs (jobs: { node: GitlabJobNode, stage: string | null }[], origin: string): ForgeJob[] {
  const read = jobs.flatMap(({ node, stage }) => {
    const job = jobOf(node, stage, origin)
    return job ? [{ job, needs: (node.needs?.nodes ?? []).flatMap(need => (need.name ? [need.name] : [])) }] : []
  })
  const byName = new Map(read.map(({ job }) => [job.name, job.id]))
  return read.map(({ job, needs }) => ({ ...job, needs: needs.flatMap(name => byName.get(name) ?? []) }))
}

/**
 * Reads the end of the log of a job of GitLab.
 * @param repository The repository.
 * @param token The access token, null to read as an anonymous person.
 * @param job The global identifier of the job.
 * @returns The end of the log by section, as written so far, no section for a job that wrote nothing yet.
 * @throws {ForgeError} For an identifier that is not one of a job, or when GitLab refuses or fails.
 */
export async function readGitlabJobLog (repository: ForgeRepository, token: string | null, job: string): Promise<ForgeJobLogRead> {
  const number = JOB_ID.exec(job)?.[1]
  if (!number) {
    throw new ForgeError(400, `GitLab: ${job} is not a job`)
  }
  const path = `${new URL(repository.webUrl).origin}/api/v4/projects/${encodeURIComponent(repository.path)}/jobs/${number}`
  const init = token ? { headers: { 'PRIVATE-TOKEN': token } } : {}
  const [read, response] = await Promise.all([requestJson<{ status: string | null }>('GitLab', path, init), requestFile('GitLab', `${path}/trace`, init)])
  if (!response) {
    return { sections: [], truncated: false, later: false }
  }
  const { log, truncated } = await readLogTail(response)
  return { sections: gitlabLogSections(log, checkState(read.status?.toUpperCase() ?? null)), truncated, later: false }
}

/** The global identifier of a pipeline of GitLab, its number for the REST API captured. */
const PIPELINE_ID = /^gid:\/\/gitlab\/Ci::Pipeline\/(\d+)$/

/** A job of a pipeline of GitLab with its archive, as the REST API lists it. */
interface GitlabArtifactJob {
  id: number
  name: string
  artifacts_file: { filename: string, size: number } | null
  artifacts_expire_at: string | null
}

/**
 * Lists the archives the jobs of a pipeline of GitLab kept, one per job that made one.
 * @param repository The repository.
 * @param token The access token.
 * @param pipelineId The global identifier of the pipeline.
 * @param now The present time, in milliseconds, the archives kept until before it being expired.
 * @returns The archives, by job.
 * @throws {ForgeError} For an identifier that is not one of a pipeline, or when GitLab refuses or fails.
 */
export async function readGitlabArtifacts (repository: ForgeRepository, token: string | null, pipelineId: string, now = Date.now()): Promise<ForgeArtifact[]> {
  const number = PIPELINE_ID.exec(pipelineId)?.[1]
  if (!number) {
    throw new ForgeError(400, `GitLab: ${pipelineId} is not a pipeline`)
  }
  const project = `${new URL(repository.webUrl).origin}/api/v4/projects/${encodeURIComponent(repository.path)}`
  const init = token ? { headers: { 'PRIVATE-TOKEN': token } } : {}
  const jobs = await readPages(async page => requestJson<GitlabArtifactJob[]>('GitLab', `${project}/pipelines/${number}/jobs?include_retried=false&per_page=${CHANGE_PAGE_SIZE}&page=${page}`, init), ARTIFACT_PAGES)
  return jobs.entries.flatMap(job => (job.artifacts_file
    ? [{ id: `gid://gitlab/Ci::Build/${job.id}`, name: job.artifacts_file.filename, size: job.artifacts_file.size, job: job.name, expired: job.artifacts_expire_at !== null && Date.parse(job.artifacts_expire_at) < now }]
    : []))
}

/**
 * Opens the archive a job of GitLab kept.
 * @param repository The repository.
 * @param token The access token.
 * @param artifact The archive, as {@link readGitlabArtifacts} listed it, under the global identifier of its job.
 * @returns The answer of GitLab, null when it no longer holds the archive.
 * @throws {ForgeError} For an identifier that is not one of a job, or when GitLab refuses or fails.
 */
export async function openGitlabArtifact (repository: ForgeRepository, token: string | null, artifact: ForgeArtifact): Promise<Response | null> {
  const number = JOB_ID.exec(artifact.id)?.[1]
  if (!number) {
    throw new ForgeError(400, `GitLab: ${artifact.id} is not a job`)
  }
  const project = `${new URL(repository.webUrl).origin}/api/v4/projects/${encodeURIComponent(repository.path)}`
  return requestStream('GitLab', `${project}/jobs/${number}/artifacts`, token ? { headers: { 'PRIVATE-TOKEN': token } } : {})
}
