import { afterEach, describe, expect, it, vi } from 'vitest'
import { LIST_PAGE_SIZE, MAX_LOG_BYTES, readLogTail } from '../../src/forge/forge.js'
import { gitlabLogSections, openGitlabArtifact, readGitlabArtifacts, readGitlabJobLog, readGitlabPipelines } from '../../src/forge/gitlab/pipelines.js'
import { githubLogSections, type GithubStep, jobNeeds, openGithubArtifact, readGithubArtifacts, readGithubJobLog, readGithubPipelines, workflowJobs } from '../../src/forge/github/pipelines.js'
import type { ForgeRepository } from '../../src/repository.js'

const GITLAB: ForgeRepository = { host: 'gitlab.example.dev', path: 'team/api', webUrl: 'https://gitlab.example.dev/team/api' }
const GITHUB: ForgeRepository = { host: 'github.com', path: 'acme/api', webUrl: 'https://github.com/acme/api' }
const ESCAPE = String.fromCodePoint(0x1b)
const BYTE_ORDER_MARK = String.fromCodePoint(0xfeff)

afterEach(() => {
  vi.unstubAllGlobals()
})

/**
 * Answers each request with the answer of the first route its address holds, and keeps the addresses called.
 * @param routes The answers, by a part of the address.
 * @returns The addresses called, in order.
 */
function answer (routes: Record<string, () => Response>): string[] {
  const called: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    called.push(url)
    const route = Object.keys(routes).find(part => url.includes(part))
    return route ? routes[route]() : new Response('{}', { status: 404 })
  }))
  return called
}

/**
 * Writes the marks GitLab puts around a section of a log.
 * @param mark Whether the section starts or ends.
 * @param time When, in seconds.
 * @param name The name of the section.
 * @returns The mark.
 */
function sectionMark (mark: 'start' | 'end', time: number, name: string): string {
  return `section_${mark}:${time}:${name}\r${ESCAPE}[0K`
}

describe('gitlabLogSections', () => {
  it('drops the timestamps of the lines and joins the rest of a line to the line before', () => {
    const raw = [
      '2026-12-15T09:17:01.307910Z 00O first line',
      '2026-12-15T09:17:01.308227Z 00O start of',
      '2026-12-15T09:17:01.308231Z 00O+ the same line',
      '2026-12-15T09:17:01.308240Z 01E an error'
    ].join('\n')

    expect(gitlabLogSections(raw)).toEqual([{ title: null, log: 'first line\nstart of the same line\nan error', duration: null, state: null }])
  })

  it('splits the log in its sections, titled by their first line, the text outside them kept apart', () => {
    const raw = [
      'Running with gitlab-runner',
      `${ESCAPE}[0K${sectionMark('start', 100, 'prepare_executor')}${ESCAPE}[0K${ESCAPE}[36;1mPreparing the executor${ESCAPE}[0;m`,
      'Using Docker',
      `${ESCAPE}[0K${sectionMark('end', 103, 'prepare_executor')}${ESCAPE}[0K${sectionMark('start', 103, 'step_script')}${ESCAPE}[0K${ESCAPE}[36;1mExecuting the script${ESCAPE}[0;m`,
      '$ pnpm test',
      `${sectionMark('end', 160, 'step_script')}`,
      `${ESCAPE}[31;1mERROR: Job failed${ESCAPE}[0;m`
    ].join('\n')

    expect(gitlabLogSections(raw)).toEqual([
      { title: null, log: 'Running with gitlab-runner', duration: null, state: null },
      { title: 'Preparing the executor', log: 'Using Docker', duration: 3, state: 'success' },
      { title: 'Executing the script', log: '$ pnpm test', duration: 57, state: 'success' },
      { title: null, log: `${ESCAPE}[31;1mERROR: Job failed${ESCAPE}[0;m`, duration: null, state: null }
    ])
  })

  it('keeps the sections opened inside a section in its text, their marks left out', () => {
    const raw = [
      `${sectionMark('start', 10, 'step_script')}Executing the script`,
      `${sectionMark('start', 11, 'install[collapsed=true]')}Installing`,
      'added 10 packages',
      `${sectionMark('end', 12, 'install')}$ pnpm test`,
      `${sectionMark('end', 20, 'step_script')}`
    ].join('\n')

    expect(gitlabLogSections(raw)).toEqual([{ title: 'Executing the script', log: 'Installing\nadded 10 packages\n$ pnpm test', duration: 10, state: 'success' }])
  })

  it('marks the last script of a failed job as failed, and a section left open as the job stands', () => {
    const raw = [
      `${sectionMark('start', 1, 'prepare_script')}Preparing`,
      `${sectionMark('end', 2, 'prepare_script')}${sectionMark('start', 2, 'step_script')}Executing`,
      'exit 1',
      `${sectionMark('end', 9, 'step_script')}${sectionMark('start', 9, 'upload_artifacts_on_failure')}Uploading`,
      `${sectionMark('end', 10, 'upload_artifacts_on_failure')}${sectionMark('start', 10, 'cleanup_file_variables')}Cleaning up`
    ].join('\n')
    const ended = `${raw}\n${sectionMark('end', 11, 'cleanup_file_variables')}`

    expect(gitlabLogSections(ended, 'failure').map(section => [section.title, section.state])).toEqual([
      ['Preparing', 'success'],
      ['Executing', 'failure'],
      ['Uploading', 'success'],
      ['Cleaning up', 'success']
    ])
    expect(gitlabLogSections(raw, 'failure').map(section => section.state)).toEqual(['success', 'success', 'success', 'failure'])
    expect(gitlabLogSections(raw, 'running').map(section => section.state)).toEqual(['success', 'success', 'success', 'running'])
  })

  it('keeps a log without timestamps as it is', () => {
    expect(gitlabLogSections('plain\nlog')).toEqual([{ title: null, log: 'plain\nlog', duration: null, state: null }])
  })
})

describe('jobNeeds', () => {
  const workflow = workflowJobs([
    'on: push',
    'jobs:',
    '  build:',
    '    strategy: { matrix: { node: [22, 24] } }',
    '  test:',
    '    name: Test ${{ matrix.os }}',
    '    needs: build',
    '  release:',
    '    uses: ./.github/workflows/release.yml',
    '  publish:',
    '    name: Publish to npm',
    '    needs: [test, release]'
  ].join('\n'))

  it('reads the jobs each job of a run waits for, by name, matrix, expressions or called workflow', () => {
    const jobs = [
      { id: 1, name: 'build (22)' },
      { id: 2, name: 'build (24)' },
      { id: 3, name: 'Test linux' },
      { id: 4, name: 'release / tag' },
      { id: 5, name: 'Publish to npm' },
      { id: 6, name: 'Unknown job' }
    ]

    expect(workflow && Object.fromEntries(jobNeeds(jobs, workflow))).toEqual({ 1: [], 2: [], 3: ['1', '2'], 4: [], 5: ['3', '4'], 6: [] })
  })

  it('reads no jobs from a file that is not a workflow', () => {
    expect(workflowJobs('jobs: [')).toBeNull()
    expect(workflowJobs('name: only a name')).toBeNull()
  })
})

describe('githubLogSections', () => {
  const step = (name: string, started: string, conclusion = 'success'): GithubStep => ({ name, status: 'completed', conclusion, started_at: `2026-12-17T15:10:${started}Z`, completed_at: `2026-12-17T15:10:${started}Z` })
  const line = (time: string, text: string): string => `2026-12-17T15:10:${time}Z ${text}`

  it('splits the log by the steps of its job, its times and the ends of its groups left out', () => {
    const raw = [
      `${BYTE_ORDER_MARK}${line('32.5697120', 'Current runner version')}`,
      line('33.9576990', '##[group]Run actions/checkout@v4'),
      line('33.9602210', 'with: repository'),
      line('33.9602290', '##[endgroup]'),
      line('34.1000000', 'Fetching the repository'),
      line('35.5940856', '##[group]Run pnpm test'),
      line('35.6000000', '##[endgroup]'),
      line('36.0000000', '##[error]Process completed with exit code 1.'),
      line('36.1000000', 'Post job cleanup.'),
      line('36.2000000', 'Removing auth'),
      line('36.3000000', 'Cleaning up orphan processes'),
      ''
    ].join('\n')
    const steps = [
      step('Set up job', '32'),
      step('Run actions/checkout@v4', '33'),
      step('Run pnpm test', '35', 'failure'),
      step('Run the deploy', '36', 'skipped'),
      step('Post Run actions/checkout@v4', '36'),
      step('Complete job', '36')
    ]

    expect(githubLogSections(raw, steps, false)).toEqual([
      { title: 'Set up job', log: 'Current runner version', duration: 0, state: 'success' },
      { title: 'Run actions/checkout@v4', log: `${ESCAPE}[1mRun actions/checkout@v4${ESCAPE}[0m\nwith: repository\nFetching the repository`, duration: 0, state: 'success' },
      { title: 'Run pnpm test', log: `${ESCAPE}[1mRun pnpm test${ESCAPE}[0m\n${ESCAPE}[31mError: Process completed with exit code 1.${ESCAPE}[0m`, duration: 0, state: 'failure' },
      { title: 'Post Run actions/checkout@v4', log: 'Post job cleanup.\nRemoving auth', duration: 0, state: 'success' },
      { title: 'Complete job', log: 'Cleaning up orphan processes', duration: 0, state: 'success' }
    ])
  })

  it('finds a step named apart from its command by the first group opened once it started', () => {
    const raw = [
      line('32.5000000', 'Current runner version'),
      line('33.2000000', '##[group]Run npm run build'),
      line('33.3000000', 'built')
    ].join('\n')

    expect(githubLogSections(raw, [step('Set up job', '32'), step('Build the site', '33')], false).map(section => [section.title, section.log])).toEqual([
      ['Set up job', 'Current runner version'],
      ['Build the site', `${ESCAPE}[1mRun npm run build${ESCAPE}[0m\nbuilt`]
    ])
  })

  it('keeps the text before the first step found of a cut log apart, and the steps cut away empty', () => {
    const raw = [
      line('40.0000000', 'end of the tests'),
      line('41.0000000', 'Post job cleanup.')
    ].join('\n')

    expect(githubLogSections(raw, [step('Set up job', '32'), step('Run pnpm test', '33'), step('Post Run pnpm test', '41')], true)).toEqual([
      { title: null, log: 'end of the tests', duration: null, state: null },
      { title: 'Set up job', log: '', duration: 0, state: 'success' },
      { title: 'Run pnpm test', log: '', duration: 0, state: 'success' },
      { title: 'Post Run pnpm test', log: 'Post job cleanup.', duration: 0, state: 'success' }
    ])
  })
})

describe('readLogTail', () => {
  it('keeps a short log whole', async () => {
    expect(await readLogTail(new Response('a\nb'))).toEqual({ log: 'a\nb', truncated: false })
  })

  it('keeps the end of a long log from its first whole line', async () => {
    const line = `${'x'.repeat(1023)}\n`
    const lines = Math.ceil(MAX_LOG_BYTES / line.length) + 10
    const body = new ReadableStream<Uint8Array>({
      start (controller) {
        for (let index = 0; index < lines; index++) {
          controller.enqueue(new TextEncoder().encode(index === lines - 1 ? 'last' : line))
        }
        controller.close()
      }
    })

    const { log, truncated } = await readLogTail(new Response(body))

    expect(truncated).toBe(true)
    expect(Buffer.byteLength(log)).toBeLessThanOrEqual(MAX_LOG_BYTES)
    expect(log.startsWith('x')).toBe(true)
    expect(log.endsWith('last')).toBe(true)
  })
})

describe('readGitlabPipelines', () => {
  it('reads the pipelines with their jobs by stage and what the person may do to them', async () => {
    answer({
      '/api/graphql': () => Response.json({
        data: {
          project: {
            mergeRequest: {
              pipelines: {
                pageInfo: { hasNextPage: true, endCursor: 'c1' },
                nodes: [{
                  id: 'gid://gitlab/Ci::Pipeline/7',
                  iid: '42',
                  name: null,
                  status: 'FAILED',
                  ref: 'refs/merge-requests/3/head',
                  sha: 'a'.repeat(40),
                  source: 'merge_request_event',
                  createdAt: '2026-12-15T09:00:00Z',
                  duration: 90,
                  path: '/team/api/-/pipelines/7',
                  retryable: true,
                  cancelable: false,
                  user: { username: 'ada', name: 'Ada', avatarUrl: '/uploads/ada.png', webUrl: '/ada' },
                  userPermissions: { updatePipeline: true, cancelPipeline: true },
                  stages: {
                    nodes: [
                      { name: 'build', jobs: { nodes: [{ id: 'gid://gitlab/Ci::Build/11', name: 'compile', status: 'SUCCESS', duration: 30, startedAt: '2026-12-15T09:00:10Z', allowFailure: false, playable: false, retryable: true, cancelable: false, webPath: '/team/api/-/jobs/11', userPermissions: { updateBuild: true, cancelBuild: true } }] } },
                      { name: 'deploy', jobs: { nodes: [{ id: 'gid://gitlab/Ci::Build/12', name: 'release', status: 'MANUAL', duration: null, startedAt: null, allowFailure: true, playable: true, retryable: false, cancelable: false, webPath: null, userPermissions: { updateBuild: true, cancelBuild: false }, needs: { nodes: [{ name: 'compile' }, { name: 'not in the pipeline' }] } }] } }
                    ]
                  }
                }]
              }
            }
          }
        }
      })
    })

    const { pipelines: [pipeline], more } = await readGitlabPipelines(GITLAB, 'token', 3, 1)

    expect(more).toBe(true)
    const body = vi.mocked(fetch).mock.calls[0][1]?.body
    expect(typeof body === 'string' && (JSON.parse(body) as { variables: Record<string, unknown> }).variables).toMatchObject({ first: 1, after: null })
    expect(pipeline).toMatchObject({
      id: 'gid://gitlab/Ci::Pipeline/7',
      label: '#42',
      state: 'failure',
      author: { username: 'ada', avatarUrl: 'https://gitlab.example.dev/uploads/ada.png' },
      url: 'https://gitlab.example.dev/team/api/-/pipelines/7',
      operations: ['retry']
    })
    expect(pipeline.jobs.map(job => [job.name, job.stage, job.state, job.operations, job.needs])).toEqual([
      ['compile', 'build', 'success', ['retry'], []],
      ['release', 'deploy', 'manual', ['play'], ['gid://gitlab/Ci::Build/11']]
    ])
  })

  it('reads more pipelines than a page holds by pages, following the cursor GitLab gives', async () => {
    const node = (id: number): Record<string, unknown> => ({ id: `gid://gitlab/Ci::Pipeline/${id}`, iid: String(id), name: null, status: 'SUCCESS', ref: 'main', sha: 'a'.repeat(40), source: 'push', createdAt: '2026-12-15T09:00:00Z', duration: 1, path: null, retryable: false, cancelable: false, user: null, userPermissions: { updatePipeline: false, cancelPipeline: false }, stages: { nodes: [] } })
    const asked: { first: number, after: string | null }[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      const { variables } = JSON.parse(String(init.body as string)) as { variables: { first: number, after: string | null } }
      asked.push({ first: variables.first, after: variables.after })
      const start = variables.after === null ? 0 : Number(variables.after)
      const ids = Array.from({ length: Math.min(variables.first, 70 - start) }, (_entry, index) => 100 - start - index)
      return Response.json({ data: { project: { mergeRequest: { pipelines: { pageInfo: { hasNextPage: start + ids.length < 70, endCursor: String(start + ids.length) }, nodes: ids.map(node) } } } } })
    }))

    const read = await readGitlabPipelines(GITLAB, 'token', 3, 2 * LIST_PAGE_SIZE)

    expect(read.pipelines).toHaveLength(2 * LIST_PAGE_SIZE)
    expect(read.more).toBe(true)
    expect(asked).toEqual([{ first: LIST_PAGE_SIZE, after: null }, { first: LIST_PAGE_SIZE, after: String(LIST_PAGE_SIZE) }])
    expect((await readGitlabPipelines(GITLAB, 'token', 3, 3 * LIST_PAGE_SIZE)).more).toBe(false)
  })
})

describe('readGitlabJobLog', () => {
  it('reads the log of the job the global identifier names, as GitLab pages show it', async () => {
    const open = `section_start:1:step_script\r${ESCAPE}[0KExecuting`
    const called = answer({
      '/jobs/11/trace': () => new Response(`2026-12-15T09:17:01.307910Z 00O done\n2026-12-15T09:17:01.307920Z 00O ${open}`),
      '/jobs/11': () => Response.json({ status: 'running' })
    })

    expect(await readGitlabJobLog(GITLAB, 'token', 'gid://gitlab/Ci::Build/11')).toEqual({
      sections: [{ title: null, log: 'done', duration: null, state: null }, { title: 'Executing', log: '', duration: null, state: 'running' }],
      truncated: false,
      later: false
    })
    expect([...called].sort()).toEqual(['https://gitlab.example.dev/api/v4/projects/team%2Fapi/jobs/11', 'https://gitlab.example.dev/api/v4/projects/team%2Fapi/jobs/11/trace'])
  })

  it('refuses an identifier that names no job', async () => {
    answer({})

    await expect(readGitlabJobLog(GITLAB, 'token', 'gid://gitlab/Ci::Pipeline/7')).rejects.toThrow('is not a job')
  })
})

describe('readGithubPipelines', () => {
  it('reads the workflow runs of the last commit with their jobs, linked by the jobs they wait for', async () => {
    const called = answer({
      '/contents/.github/workflows/ci.yml?ref=': () => new Response('jobs:\n  test: {}\n  deploy:\n    needs: test\n'),
      '/pulls/7': () => Response.json({ head: { ref: 'feature', sha: 'b'.repeat(40), repo: { full_name: 'acme/api' } } }),
      '/actions/runs?branch=': () => Response.json({ workflow_runs: [] }),
      '/actions/runs?head_sha=': () => Response.json({
        workflow_runs: [
          { id: 5, name: 'CI', run_number: 12, status: 'completed', conclusion: 'failure', head_branch: 'feature', head_sha: 'b'.repeat(40), path: '.github/workflows/ci.yml', event: 'pull_request', created_at: '2026-12-15T09:00:00Z', run_started_at: '2026-12-15T09:00:00Z', updated_at: '2026-12-15T09:02:00Z', html_url: 'https://github.com/acme/api/actions/runs/5', actor: { login: 'ada', avatar_url: null, html_url: null } },
          { id: 6, name: 'Lint', run_number: 3, status: 'in_progress', conclusion: null, head_branch: 'feature', head_sha: 'b'.repeat(40), event: 'pull_request', created_at: '2026-12-15T09:00:00Z', run_started_at: null, updated_at: '2026-12-15T09:01:00Z', html_url: null, actor: null }
        ]
      }),
      '/actions/runs/5/jobs': () => Response.json({
        jobs: [
          { id: 51, name: 'test', status: 'completed', conclusion: 'failure', started_at: '2026-12-15T09:00:05Z', completed_at: '2026-12-15T09:01:05Z', html_url: null },
          { id: 52, name: 'deploy', status: 'completed', conclusion: 'skipped', started_at: null, completed_at: null, html_url: null }
        ]
      }),
      '/actions/runs/6/jobs': () => Response.json({ jobs: [{ id: 61, name: 'lint', status: 'in_progress', conclusion: null, started_at: '2026-12-15T09:00:05Z', completed_at: null, html_url: null }] })
    })

    const { pipelines } = await readGithubPipelines(GITHUB, 'token', 7, 30)

    expect(called).toContain(`https://api.github.com/repos/acme/api/actions/runs?head_sha=${'b'.repeat(40)}&per_page=100`)
    expect(pipelines.map(pipeline => [pipeline.label, pipeline.state, pipeline.duration, pipeline.operations])).toEqual([
      ['#12', 'failure', 120, ['rerun', 'retry']],
      ['#3', 'running', null, ['cancel']]
    ])
    expect(pipelines[0].jobs[0]).toMatchObject({ id: '51', state: 'failure', duration: 60, operations: ['retry'], needs: [] })
    expect(pipelines[0].jobs[1]).toMatchObject({ id: '52', state: 'skipped', needs: ['51'] })
    expect(called).toContain(`https://api.github.com/repos/acme/api/contents/.github/workflows/ci.yml?ref=${'b'.repeat(40)}`)
    expect(pipelines[1].jobs[0]).toMatchObject({ state: 'running', duration: null, operations: [] })
  })

  /**
   * Writes a workflow run that ended, as the REST API of GitHub lists it.
   * @param id Its identifier.
   * @param created When it was created.
   * @param fields What differs.
   * @returns The run.
   */
  function run (id: number, created: string, fields: Record<string, unknown> = {}): Record<string, unknown> {
    return { id, name: 'CI', run_number: id, run_attempt: 1, status: 'completed', conclusion: 'success', head_branch: 'feature', head_sha: `${id}`.padStart(40, '0'), event: 'pull_request', created_at: created, run_started_at: created, updated_at: created, html_url: null, actor: null, pull_requests: [{ number: 8 }], head_repository: { full_name: 'acme/api' }, ...fields }
  }

  it('reads the runs of the earlier commits of the pull request too, the last first, the jobs of an ended attempt read once', async () => {
    const routes = {
      '/pulls/8': () => Response.json({ head: { ref: 'feature', sha: 'f'.repeat(40), repo: { full_name: 'acme/api' } } }),
      '/actions/runs?head_sha=': () => Response.json({ workflow_runs: [run(13, '2026-12-15T09:00:00Z', { head_sha: 'f'.repeat(40) })] }),
      '/actions/runs?branch=feature': () => Response.json({
        workflow_runs: [
          run(13, '2026-12-15T09:00:00Z', { head_sha: 'f'.repeat(40) }),
          run(12, '2026-12-14T09:00:00Z'),
          run(11, '2026-12-13T09:00:00Z', { pull_requests: [{ number: 4 }] }),
          run(10, '2026-12-12T09:00:00Z', { event: 'push', pull_requests: [] }),
          run(9, '2026-12-11T09:00:00Z', { status: 'in_progress', conclusion: null })
        ]
      }),
      '/jobs': () => Response.json({ jobs: [{ id: 1, name: 'test', status: 'completed', conclusion: 'success', started_at: null, completed_at: null, html_url: null }] })
    }
    const called = answer(routes)

    const read = await readGithubPipelines(GITHUB, 'token', 8, 30)
    expect(read.pipelines.map(pipeline => [pipeline.label, pipeline.sha?.slice(-2)])).toEqual([['#13', 'ff'], ['#12', '12'], ['#9', '09']])
    expect(read.more).toBe(false)
    expect(called).toContain('https://api.github.com/repos/acme/api/actions/runs?branch=feature&per_page=100&page=1')

    const again = answer(routes)
    await readGithubPipelines(GITHUB, 'token', 8, 30)
    expect(again.filter(url => url.includes('/jobs'))).toEqual(['https://api.github.com/repos/acme/api/actions/runs/9/jobs?filter=latest&per_page=100'])
    expect((await readGithubPipelines(GITHUB, 'token', 8, 2)).more).toBe(true)
  })

  it('reads the next pages of runs of the branch while those of the pull request do not fill the count asked', async () => {
    const page = (first: number): Record<string, unknown>[] => Array.from({ length: 100 }, (_entry, index) => run(first - index, new Date(Date.UTC(2026, 0, 1) + (first - index) * 60_000).toISOString(), index % 2 ? { pull_requests: [] } : {}))
    const called = answer({
      '/pulls/8': () => Response.json({ head: { ref: 'feature', sha: 'f'.repeat(40), repo: { full_name: 'acme/api' } } }),
      '/actions/runs?head_sha=': () => Response.json({ workflow_runs: [] }),
      '&page=1': () => Response.json({ workflow_runs: page(1000) }),
      '&page=2': () => Response.json({ workflow_runs: page(900) }),
      '&page=3': () => Response.json({ workflow_runs: page(800) }),
      '/jobs': () => Response.json({ jobs: [] })
    })

    const read = await readGithubPipelines(GITHUB, 'token', 8, 60)

    expect(read.pipelines).toHaveLength(60)
    expect(read.more).toBe(true)
    expect(called.filter(url => url.includes('&page='))).toHaveLength(2)
  })

  it('reads the pull request runs of a branch of a fork by its repository, GitHub linking none to the pull request', async () => {
    const called = answer({
      '/pulls/5': () => Response.json({ head: { ref: 'main', sha: 'e'.repeat(40), repo: { full_name: 'ada/api' } } }),
      '/actions/runs?head_sha=': () => Response.json({ workflow_runs: [] }),
      '/actions/runs?branch=main&event=pull_request': () => Response.json({
        workflow_runs: [
          run(22, '2026-12-14T09:00:00Z', { head_branch: 'main', pull_requests: [], head_repository: { full_name: 'ada/api' } }),
          run(21, '2026-12-13T09:00:00Z', { head_branch: 'main', pull_requests: [], head_repository: { full_name: 'bob/api' } })
        ]
      }),
      '/jobs': () => Response.json({ jobs: [] })
    })

    expect((await readGithubPipelines(GITHUB, null, 5, 30)).pipelines.map(pipeline => pipeline.label)).toEqual(['#22'])
    expect(called).toContain('https://api.github.com/repos/acme/api/actions/runs?branch=main&event=pull_request&per_page=100&page=1')
  })
})

describe('readGitlabArtifacts', () => {
  it('lists the archive of each job of a pipeline that kept one, expired once its date passed', async () => {
    const called = answer({
      '/pipelines/7/jobs': () => Response.json([
        { id: 71, name: 'build', artifacts_file: { filename: 'artifacts.zip', size: 2048 }, artifacts_expire_at: '2026-12-20T00:00:00Z' },
        { id: 72, name: 'lint', artifacts_file: null, artifacts_expire_at: null },
        { id: 73, name: 'report', artifacts_file: { filename: 'artifacts.zip', size: 10 }, artifacts_expire_at: '2026-12-01T00:00:00Z' },
        { id: 74, name: 'kept', artifacts_file: { filename: 'artifacts.zip', size: 5 }, artifacts_expire_at: null }
      ])
    })

    expect(await readGitlabArtifacts(GITLAB, 'token', 'gid://gitlab/Ci::Pipeline/7', Date.parse('2026-12-18T00:00:00Z'))).toEqual([
      { id: 'gid://gitlab/Ci::Build/71', name: 'artifacts.zip', size: 2048, job: 'build', expired: false },
      { id: 'gid://gitlab/Ci::Build/73', name: 'artifacts.zip', size: 10, job: 'report', expired: true },
      { id: 'gid://gitlab/Ci::Build/74', name: 'artifacts.zip', size: 5, job: 'kept', expired: false }
    ])
    expect(called).toEqual(['https://gitlab.example.dev/api/v4/projects/team%2Fapi/pipelines/7/jobs?include_retried=false&per_page=100&page=1'])
  })

  it('follows GitLab to the storage it redirects an archive to, its token sent to GitLab only', async () => {
    const calls: { url: string, headers: unknown, redirect: unknown }[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({ url, headers: init.headers, redirect: init.redirect })
      if (url.includes('storage.example.dev/second')) {
        return new Response('PK')
      }
      return new Response(null, { status: 302, headers: { location: url.includes('storage') ? '/second' : 'https://storage.example.dev/first' } })
    }))

    const answer = await openGitlabArtifact(GITLAB, 'secret', { id: 'gid://gitlab/Ci::Build/71', name: 'artifacts.zip', size: 2, job: 'build', expired: false })

    expect(await answer?.text()).toBe('PK')
    expect(calls).toEqual([
      { url: 'https://gitlab.example.dev/api/v4/projects/team%2Fapi/jobs/71/artifacts', headers: { 'PRIVATE-TOKEN': 'secret' }, redirect: 'manual' },
      { url: 'https://storage.example.dev/first', headers: undefined, redirect: 'manual' },
      { url: 'https://storage.example.dev/second', headers: undefined, redirect: 'manual' }
    ])
  })

  it('keeps the token of a request GitLab redirects on its own origin, and refuses an invalid redirect', async () => {
    const calls: { url: string, headers: unknown }[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({ url, headers: init.headers })
      return url.endsWith('/moved') ? new Response('PK') : new Response(null, { status: 303, headers: { location: '/moved' } })
    }))
    const artifact = { id: 'gid://gitlab/Ci::Build/71', name: 'artifacts.zip', size: 2, job: 'build', expired: false }

    expect(await (await openGitlabArtifact(GITLAB, 'secret', artifact))?.text()).toBe('PK')
    expect(calls[1]).toEqual({ url: 'https://gitlab.example.dev/moved', headers: { 'PRIVATE-TOKEN': 'secret' } })

    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 302, headers: { location: 'http://[bad' } })))
    await expect(openGitlabArtifact(GITLAB, 'secret', artifact)).rejects.toThrow('invalid address')
  })

  it('refuses an identifier that names no pipeline', async () => {
    answer({})

    await expect(readGitlabArtifacts(GITLAB, 'token', 'gid://gitlab/Ci::Build/7')).rejects.toThrow('is not a pipeline')
  })

  it('opens the archive of a job, null once GitLab no longer holds it', async () => {
    const called = answer({ '/jobs/71/artifacts': () => new Response('PK') })
    const artifact = { id: 'gid://gitlab/Ci::Build/71', name: 'artifacts.zip', size: 2, job: 'build', expired: false }

    expect(await (await openGitlabArtifact(GITLAB, 'token', artifact))?.text()).toBe('PK')
    expect(called).toEqual(['https://gitlab.example.dev/api/v4/projects/team%2Fapi/jobs/71/artifacts'])
    expect(await openGitlabArtifact(GITLAB, 'token', { ...artifact, id: 'gid://gitlab/Ci::Build/72' })).toBeNull()
    await expect(openGitlabArtifact(GITLAB, 'token', { ...artifact, id: '../71' })).rejects.toThrow('is not a job')
  })
})

describe('readGithubArtifacts', () => {
  it('lists the artifacts of a workflow run and opens one as its archive', async () => {
    const called = answer({
      '/actions/runs/5/artifacts': () => Response.json({ total_count: 2, artifacts: [{ id: 51, name: 'coverage', size_in_bytes: 1359, expired: false }, { id: 52, name: 'old', size_in_bytes: 4, expired: true }] }),
      '/actions/artifacts/51/zip': () => new Response('PK')
    })

    const artifacts = await readGithubArtifacts(GITHUB, 'token', '5')

    expect(artifacts).toEqual([{ id: '51', name: 'coverage', size: 1359, job: null, expired: false }, { id: '52', name: 'old', size: 4, job: null, expired: true }])
    expect(await (await openGithubArtifact(GITHUB, 'token', artifacts[0]))?.text()).toBe('PK')
    expect(called).toEqual(['https://api.github.com/repos/acme/api/actions/runs/5/artifacts?per_page=100&page=1', 'https://api.github.com/repos/acme/api/actions/artifacts/51/zip'])
  })
})

describe('readGithubJobLog', () => {
  const setUp = { name: 'Set up job', number: 1, status: 'completed', conclusion: 'success', started_at: '2026-12-15T09:00:00Z', completed_at: '2026-12-15T09:00:02Z' }

  it('reads the log of a job by its steps once GitHub has it', async () => {
    answer({
      '/actions/jobs/51/logs': () => new Response('2026-12-15T09:00:00.1000000Z line'),
      '/actions/jobs/51': () => Response.json({ id: 51, status: 'completed', steps: [setUp] })
    })
    expect(await readGithubJobLog(GITHUB, 'token', '51')).toEqual({ sections: [{ title: 'Set up job', log: 'line', duration: 2, state: 'success' }], truncated: false, later: false })
  })

  it('reads the log of each step that ended while the job runs, every step shown with where it stands', async () => {
    const steps = [
      setUp,
      { name: 'Skipped', number: 2, status: 'completed', conclusion: 'skipped', started_at: null, completed_at: null },
      { name: 'Run pnpm test', number: 3, status: 'in_progress', conclusion: null, started_at: '2026-12-15T09:00:02Z', completed_at: null },
      { name: 'Post job', number: 4, status: 'queued', conclusion: null, started_at: null, completed_at: null }
    ]
    const routes = {
      '/actions/jobs/53/logs': () => new Response('', { status: 404 }),
      '/actions/jobs/53/steps/1/logs': () => new Response(`${BYTE_ORDER_MARK}2026-12-15T09:00:00.1000000Z ##[group]Set up job\n2026-12-15T09:00:01.1000000Z ready\n`),
      '/actions/jobs/53/steps/': () => new Response('', { status: 404 }),
      '/actions/jobs/53': () => Response.json({ id: 53, status: 'in_progress', completed_at: null, steps })
    }
    const now = Date.parse('2026-12-15T09:00:12Z')
    const called = answer(routes)

    expect(await readGithubJobLog(GITHUB, 'token', '53', now)).toEqual({
      sections: [
        { title: 'Set up job', log: `${ESCAPE}[1mSet up job${ESCAPE}[0m\nready`, duration: 2, state: 'success' },
        { title: 'Skipped', log: '', duration: null, state: 'skipped' },
        { title: 'Run pnpm test', log: '', duration: 10, state: 'running' },
        { title: 'Post job', log: '', duration: null, state: 'pending' }
      ],
      truncated: false,
      later: true
    })
    expect(called.filter(url => url.includes('/steps/'))).toEqual(['https://api.github.com/repos/acme/api/actions/jobs/53/steps/1/logs'])

    const again = answer(routes)
    expect((await readGithubJobLog(GITHUB, 'token', '53', now)).sections[0].log).toContain('ready')
    expect(again.filter(url => url.includes('/steps/'))).toEqual([])
  })

  it('reads the log of each step of a job that ended while GitHub has no log of the whole job, waiting for nothing more', async () => {
    answer({
      '/actions/jobs/54/logs': () => new Response('', { status: 404 }),
      '/actions/jobs/54/steps/1/logs': () => new Response('2026-12-15T09:00:01.1000000Z ready'),
      '/actions/jobs/54': () => Response.json({ id: 54, status: 'completed', completed_at: '2026-12-15T09:00:02Z', steps: [setUp] })
    })

    expect(await readGithubJobLog(GITHUB, 'token', '54')).toEqual({
      sections: [{ title: 'Set up job', log: 'ready', duration: 2, state: 'success' }],
      truncated: false,
      later: false
    })
  })
})
