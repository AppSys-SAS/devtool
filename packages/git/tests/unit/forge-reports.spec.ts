import { afterEach, describe, expect, it, vi } from 'vitest'
import { readGitlabFindings, readGitlabReports, readGitlabTestCases } from '../../src/forge/gitlab/reports.js'
import type { ForgeRepository } from '../../src/repository.js'

const GITLAB: ForgeRepository = { host: 'gitlab.example.dev', path: 'team/api', webUrl: 'https://gitlab.example.dev/team/api' }
const PROJECT = 'https://gitlab.example.dev/api/v4/projects/team%2Fapi'

/** A query sent to GitLab, with its variables. */
interface Sent {
  query: string
  variables: Record<string, unknown>
}

afterEach(() => {
  vi.unstubAllGlobals()
})

/**
 * Answers the GraphQL queries in turn and the external status checks, and keeps the queries sent.
 * @param answers The data of each GraphQL query, in order.
 * @param statusChecks The answer to the external status checks.
 * @returns The queries sent, in order.
 */
function answer (answers: unknown[], statusChecks: () => Response = () => new Response('{}', { status: 404 })): Sent[] {
  const sent: Sent[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    if (url === `${PROJECT}/merge_requests/7/status_checks`) {
      return statusChecks()
    }
    const body = JSON.parse(typeof init.body === 'string' ? init.body : '{}') as Sent
    sent.push(body)
    return Response.json({ data: answers[sent.length - 1] })
  }))
  return sent
}

/**
 * Makes a pipeline as GitLab sums up its reports.
 * @param changes What differs from a pipeline that ended with one suite of passing tests.
 * @returns The pipeline.
 */
function pipeline (changes: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'gid://gitlab/Ci::Pipeline/90',
    iid: '12',
    sha: 'a'.repeat(40),
    path: '/team/api/-/pipelines/90',
    active: false,
    codeQualityReportSummary: null,
    securityReportSummary: { sast: { vulnerabilitiesCount: 30 }, dependencyScanning: { vulnerabilitiesCount: 7 }, dast: null },
    enabledSecurityScans: { ready: true, sast: false, dependencyScanning: false },
    testReportSummary: { total: { count: 5, failed: 0, error: 0, skipped: 0, time: 3.5 }, testSuites: { nodes: [{ name: 'unit', totalCount: 5, failedCount: 0, errorCount: 0, skippedCount: 0, suiteError: null, buildIds: ['41'] }] } },
    ...changes
  }
}

/** A finding of a scan, as GitLab gives it. */
const FINDING = {
  uuid: 'f-1',
  title: 'Prototype pollution',
  severity: 'HIGH',
  state: 'DETECTED',
  description: 'A parser lets a key change the prototype.',
  scanner: { name: 'Dependency scanner' },
  identifiers: [{ name: 'CVE-2026-1', url: 'https://cve.example.dev/1' }, { name: 'internal-1', url: null }],
  location: { __typename: 'VulnerabilityLocationDependencyScanning', file: 'package-lock.json', blobPath: '/team/api/-/blob/abc/package-lock.json', dependency: { package: { name: 'parser' }, version: '1.2.3' } }
}

describe('readGitlabReports', () => {
  it('compares the scans and the code quality of the last pipeline, with the tests that failed and the status checks', async () => {
    const sent = answer([
      {
        project: {
          mergeRequest: {
            targetBranch: 'main',
            headPipeline: pipeline({
              enabledSecurityScans: { ready: true, sast: true, dependencyScanning: true, secretDetection: false },
              testReportSummary: { total: { count: 5, failed: 1, error: 0, skipped: 1, time: 3.5 }, testSuites: { nodes: [{ name: 'unit', totalCount: 5, failedCount: 1, errorCount: 0, skippedCount: 1, suiteError: null, buildIds: ['41'] }] } },
              codeQualityReportSummary: { count: 1 }
            }),
            codequalityReportsComparer: { status: 'PARSED', report: { newErrors: [{ description: 'Too complex', engineName: 'eslint', filePath: 'src/a.ts', line: 4, severity: 'MAJOR', webUrl: '/team/api/-/blob/abc/src/a.ts#L4' }], resolvedErrors: [] } }
          }
        }
      },
      {
        project: {
          id: 'gid://gitlab/Project/1',
          mergeRequest: {
            SAST: { status: 'PARSING', statusReason: null, report: null },
            DEPENDENCY_SCANNING: { status: 'PARSED', statusReason: null, report: { baseReportCreatedAt: '2026-12-01T00:00:00Z', added: [FINDING], fixed: [] } }
          },
          pipeline: {
            suite0: {
              testCases: {
                nodes: [
                  { status: 'failed', name: 'logs in', classname: 'auth', file: 'test/auth.spec.ts', executionTime: 0.2, systemOutput: 'expected 200', stackTrace: null, recentFailures: { count: 2, baseBranch: 'main' } },
                  { status: 'success', name: 'logs out', classname: 'auth', file: 'test/auth.spec.ts', executionTime: 0.1, systemOutput: null, stackTrace: null, recentFailures: null }
                ]
              }
            }
          }
        }
      }
    ], () => Response.json([{ id: 3, name: 'Compliance', external_url: 'https://checks.example.dev', status: 'failed' }, { id: 4, name: 'Docs', external_url: null, status: 'unknown' }]))

    const reports = await readGitlabReports(GITLAB, 'token', 7, null)

    expect(reports).toMatchObject({
      pipeline: { id: 'gid://gitlab/Ci::Pipeline/90', label: '#12', sha: 'a'.repeat(40), url: 'https://gitlab.example.dev/team/api/-/pipelines/90', running: false, latest: true },
      target: 'main',
      securityPending: false,
      pipelineFindings: 37,
      statusChecks: [{ id: '3', name: 'Compliance', url: 'https://checks.example.dev', status: 'failed' }, { id: '4', name: 'Docs', url: null, status: 'failed' }]
    })
    expect(reports?.security).toEqual([
      { type: 'SAST', parsing: true, error: null, notCompared: false, added: [], fixed: [] },
      {
        type: 'DEPENDENCY_SCANNING',
        parsing: false,
        error: null,
        notCompared: false,
        added: [{
          id: 'f-1',
          type: 'DEPENDENCY_SCANNING',
          title: 'Prototype pollution',
          severity: 'high',
          state: 'detected',
          description: 'A parser lets a key change the prototype.',
          scanner: 'Dependency scanner',
          location: 'parser 1.2.3 in package-lock.json',
          file: 'package-lock.json',
          url: 'https://gitlab.example.dev/team/api/-/blob/abc/package-lock.json',
          identifiers: [{ name: 'CVE-2026-1', url: 'https://cve.example.dev/1' }, { name: 'internal-1', url: null }]
        }],
        fixed: []
      }
    ])
    expect(reports?.codeQuality).toEqual({
      parsing: false,
      error: null,
      added: [{ severity: 'medium', description: 'Too complex', engine: 'eslint', file: 'src/a.ts', line: 4, url: 'https://gitlab.example.dev/team/api/-/blob/abc/src/a.ts#L4' }],
      fixed: []
    })
    expect(reports?.tests).toEqual({
      total: 5,
      failed: 1,
      errors: 0,
      skipped: 1,
      time: 3.5,
      suites: [{
        name: 'unit',
        total: 5,
        failed: 1,
        errors: 0,
        skipped: 1,
        error: null,
        jobs: ['41'],
        cases: [{ name: 'logs in', classname: 'auth', file: 'test/auth.spec.ts', status: 'failed', time: 0.2, output: 'expected 200', trace: null, recentFailures: { count: 2, branch: 'main' } }]
      }]
    })
    expect(sent[1].query).toContain('query ($path: ID!, $iid: String!, $pipeline: ID)')
    expect(sent[1].query).toContain('suite0: testSuite(buildIds: ["41"])')
    expect(sent[1].variables).toEqual({ path: 'team/api', iid: '7', pipeline: '12' })
  })

  it('reads only the tests of an earlier pipeline, the forge comparing the last one alone', async () => {
    const earlier = pipeline({ id: 'gid://gitlab/Ci::Pipeline/80', iid: '11', enabledSecurityScans: { ready: true, sast: true } })
    const sent = answer([{
      project: {
        mergeRequest: { targetBranch: 'main', headPipeline: pipeline(), codequalityReportsComparer: { status: 'PARSED', report: { newErrors: [{ description: 'Old', engineName: null, filePath: null, line: null, severity: 'MINOR', webUrl: null }], resolvedErrors: [] } } },
        pipeline: earlier
      }
    }])

    const reports = await readGitlabReports(GITLAB, 'token', 7, 'gid://gitlab/Ci::Pipeline/80')

    expect(reports).toMatchObject({ pipeline: { id: 'gid://gitlab/Ci::Pipeline/80', label: '#11', latest: false }, security: null, securityPending: false, codeQuality: null, pipelineFindings: 37 })
    expect(reports?.tests?.total).toBe(5)
    expect(sent).toHaveLength(1)
    expect(sent[0].query).toContain('pipeline(id: $pipeline)')
    expect(sent[0].variables).toEqual({ path: 'team/api', iid: '7', pipeline: 'gid://gitlab/Ci::Pipeline/80' })
  })

  it('refuses a pipeline GitLab does not keep, and gives nothing for a merge request it does not know', async () => {
    answer([{ project: { mergeRequest: { targetBranch: 'main', headPipeline: pipeline() }, pipeline: null } }])
    await expect(readGitlabReports(GITLAB, 'token', 7, 'gid://gitlab/Ci::Pipeline/1')).rejects.toThrow('no such pipeline')

    answer([{ project: { mergeRequest: null } }])
    expect(await readGitlabReports(GITLAB, 'token', 7, null)).toBeNull()
  })

  it('tells only the pipeline while it runs, and every test of an ended pipeline even when no job published any', async () => {
    const running = answer([{ project: { mergeRequest: { targetBranch: 'main', headPipeline: pipeline({ active: true }) } } }])
    expect(await readGitlabReports(GITLAB, 'token', 7, null)).toMatchObject({ pipeline: { running: true }, security: null, codeQuality: null, tests: null, statusChecks: null })
    expect(running).toHaveLength(1)

    answer([{ project: { mergeRequest: { targetBranch: 'main', headPipeline: pipeline({ testReportSummary: { total: { count: 0, failed: 0, error: 0, skipped: 0, time: 0 }, testSuites: { nodes: [] } } }) } } }])
    expect((await readGitlabReports(GITLAB, 'token', 7, null))?.tests).toEqual({ total: 0, failed: 0, errors: 0, skipped: 0, time: null, suites: [] })
  })

  it('waits while GitLab works out which scans ran', async () => {
    answer([{ project: { mergeRequest: { targetBranch: 'main', headPipeline: pipeline({ enabledSecurityScans: { ready: false, sast: true } }) } } }])

    expect(await readGitlabReports(GITLAB, 'token', 7, null)).toMatchObject({ security: null, securityPending: true })
  })
})

describe('readGitlabTestCases', () => {
  it('reads a page of the tests of a suite, with where the next one starts', async () => {
    const sent = answer([{ project: { pipeline: { testSuite: { testCases: { nodes: [{ status: 'success', name: 'adds', classname: null, file: null, executionTime: null, systemOutput: null, stackTrace: null, recentFailures: null }], pageInfo: { hasNextPage: true, endCursor: 'c2' } } } } } }])

    expect(await readGitlabTestCases(GITLAB, 'token', 'gid://gitlab/Ci::Pipeline/90', ['41'], 'c1')).toEqual({
      cases: [{ name: 'adds', classname: null, file: null, status: 'success', time: null, output: null, trace: null, recentFailures: null }],
      next: 'c2'
    })
    expect(sent[0].variables).toEqual({ path: 'team/api', pipeline: 'gid://gitlab/Ci::Pipeline/90', jobs: ['41'], after: 'c1' })

    answer([{ project: { pipeline: null } }])
    await expect(readGitlabTestCases(GITLAB, 'token', 'gid://gitlab/Ci::Pipeline/90', ['41'], null)).rejects.toThrow('no such suite')
  })
})

describe('readGitlabFindings', () => {
  it('reads a page of every finding of a pipeline, dismissed ones included, the most severe first', async () => {
    const sent = answer([{ project: { pipeline: { securityReportFindings: { nodes: [{ ...FINDING, reportType: 'SAST', state: 'DISMISSED', location: { __typename: 'VulnerabilityLocationSast', file: 'src/a.ts', startLine: '9', blobPath: '/team/api/-/blob/abc/src/a.ts' } }], pageInfo: { hasNextPage: false, endCursor: 'c9' } } } } }])

    const page = await readGitlabFindings(GITLAB, 'token', 'gid://gitlab/Ci::Pipeline/90', null)

    expect(page.next).toBeNull()
    expect(page.findings[0]).toMatchObject({ type: 'SAST', state: 'dismissed', location: 'src/a.ts:9', file: 'src/a.ts', url: 'https://gitlab.example.dev/team/api/-/blob/abc/src/a.ts#L9' })
    expect(sent[0].query).toContain('sort: severity_desc, state: [DETECTED, CONFIRMED, DISMISSED, RESOLVED]')

    answer([{ project: { pipeline: { securityReportFindings: { nodes: [{ ...FINDING, location: { __typename: 'VulnerabilityLocationSast', file: 'src/a.ts', startLine: '9', blobPath: '/team/api/-/blob/abc/src/a.ts#L9' } }], pageInfo: { hasNextPage: false, endCursor: null } } } } }])
    expect((await readGitlabFindings(GITLAB, 'token', 'gid://gitlab/Ci::Pipeline/90', null)).findings[0].url).toBe('https://gitlab.example.dev/team/api/-/blob/abc/src/a.ts#L9')
  })
})
