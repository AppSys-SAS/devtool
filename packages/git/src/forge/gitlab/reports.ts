import type { ForgeFindingSeverity, ForgeQualityFinding, ForgeReports, ForgeSecurityFinding, ForgeSecurityScan, ForgeStatusCheck, ForgeTestCase, ForgeTestSuite } from '@appsys-sas/devtool-shared'
import { absoluteUrl, ForgeError, requestJson } from '../forge.js'
import type { ForgeRepository } from '../../repository.js'
import { optionalField, queryGitlab } from './items.js'

/** The security scans GitLab compares, by their name in the scans a pipeline ran, with their kind for the comparison. */
const SCANS: Record<string, string> = {
  sast: 'SAST',
  dependencyScanning: 'DEPENDENCY_SCANNING',
  secretDetection: 'SECRET_DETECTION',
  containerScanning: 'CONTAINER_SCANNING',
  dast: 'DAST',
  coverageFuzzing: 'COVERAGE_FUZZING',
  apiFuzzing: 'API_FUZZING'
}

/** The severity of each level of a finding of the analysis of the quality of the code. */
const QUALITY_SEVERITIES: Record<string, ForgeFindingSeverity> = {
  BLOCKER: 'critical',
  CRITICAL: 'high',
  MAJOR: 'medium',
  MINOR: 'low',
  INFO: 'info'
}

/** The severities of findings of security scans. */
const SECURITY_SEVERITIES: ReadonlySet<string> = new Set(['info', 'low', 'medium', 'high', 'critical'])

/** The most suites of tests read. */
const SUITES = 50

/** The most tests of a suite read, those that failed coming first. */
const CASES = 100

/** The most findings of the security scans of a pipeline read at once. */
const FINDINGS = 100

/** The fields read of a test of a suite. */
const CASE_FIELDS = 'status name classname file executionTime systemOutput stackTrace recentFailures { count baseBranch }'

/** The fields read of a finding of a security scan. */
const FINDING_FIELDS = `uuid title severity state description scanner { name } identifiers { name url }
  location { __typename
    ... on VulnerabilityLocationSast { file startLine blobPath }
    ... on VulnerabilityLocationSecretDetection { file startLine blobPath }
    ... on VulnerabilityLocationCoverageFuzzing { file startLine blobPath }
    ... on VulnerabilityLocationDependencyScanning { file blobPath dependency { package { name } version } }
    ... on VulnerabilityLocationContainerScanning { image dependency { package { name } version } }
    ... on VulnerabilityLocationDast { requestMethod hostname path }
    ... on VulnerabilityLocationGeneric { description } }`

/** A finding of a security scan, as GitLab gives it. */
interface GitlabFinding {
  uuid: string
  reportType?: string | null
  title: string | null
  severity: string | null
  state: string | null
  description: string | null
  scanner: { name: string | null } | null
  identifiers: { name: string, url: string | null }[] | null
  location: {
    file?: string | null
    startLine?: string | null
    blobPath?: string | null
    dependency?: { package: { name: string | null } | null, version: string | null } | null
    image?: string | null
    requestMethod?: string | null
    hostname?: string | null
    path?: string | null
    description?: string | null
  } | null
}

/** A problem found by the analysis of the quality of the code, as GitLab gives it. */
interface GitlabDegradation {
  description: string | null
  engineName: string | null
  filePath: string | null
  line: number | null
  severity: string | null
  webUrl: string | null
}

/** A suite of tests of a pipeline, as GitLab sums it up. */
interface GitlabSuiteSummary {
  name: string | null
  totalCount: number | null
  failedCount: number | null
  errorCount: number | null
  skippedCount: number | null
  suiteError: string | null
  buildIds: string[] | null
}

/** A test of a suite, as GitLab gives it. */
interface GitlabTestCase {
  status: string | null
  name: string | null
  classname: string | null
  file: string | null
  executionTime: number | null
  systemOutput: string | null
  stackTrace: string | null
  recentFailures: { count: number | null, baseBranch: string | null } | null
}

/** What GitLab tells of the reports of a pipeline. */
interface GitlabPipelineReports {
  id: string
  iid: string
  sha: string | null
  path: string | null
  active: boolean
  testReportSummary: {
    total: { count: number | null, failed: number | null, error: number | null, skipped: number | null, time: number | null } | null
    testSuites: { nodes: GitlabSuiteSummary[] } | null
  } | null
  codeQualityReportSummary?: { count: number | null } | null
  securityReportSummary?: Record<string, { vulnerabilitiesCount: number | null } | null> | null
  enabledSecurityScans?: Record<string, boolean | null> | null
}

/** What GitLab tells of a merge request and of a pipeline, before the scans and the failed tests are read. */
interface GitlabReportsAnswer {
  project: {
    mergeRequest: {
      targetBranch: string
      headPipeline: GitlabPipelineReports | null
      codequalityReportsComparer?: {
        status: string | null
        report: { newErrors: GitlabDegradation[] | null, resolvedErrors: GitlabDegradation[] | null } | null
      } | null
    } | null
    pipeline?: GitlabPipelineReports | null
  } | null
}

/**
 * Writes the fields read of the reports of a pipeline, without the optional fields an instance refused.
 * @param refused The optional fields left out.
 * @returns The fields.
 */
function pipelineFields (refused: ReadonlySet<string>): string {
  return `id iid sha path active ${optionalField(refused, 'codeQualityReportSummary')} ${optionalField(refused, 'enabledSecurityScans')}
    ${optionalField(refused, 'securityReportSummary')}
    testReportSummary { total { count failed error skipped time } testSuites(first: ${SUITES}) { nodes { name totalCount failedCount errorCount skippedCount suiteError buildIds } } }`
}

/** The comparisons of the security scans and the failed tests of the suites, each under its alias. */
interface GitlabDetailsAnswer {
  project: {
    mergeRequest?: Record<string, {
      status: string | null
      statusReason: string | null
      report: { baseReportCreatedAt: string | null, added: GitlabFinding[] | null, fixed: GitlabFinding[] | null } | null
    } | null> | null
    pipeline?: Record<string, { testCases: { nodes: GitlabTestCase[] } | null } | null> | null
  } | null
}

/**
 * Reads the reports a pipeline of a merge request of GitLab made, as the Reports tab of GitLab shows them: security
 * scans, code quality, tests, and the external status checks. GitLab compares the scans and the code quality with the
 * target branch for the last pipeline only.
 * @param repository The repository.
 * @param token The access token.
 * @param number The number of the merge request.
 * @param pipelineId The global identifier of the pipeline, null for the last one.
 * @returns The reports, null when GitLab knows no such merge request.
 * @throws {ForgeError} When GitLab refuses or fails, or keeps no such pipeline.
 */
export async function readGitlabReports (repository: ForgeRepository, token: string | null, number: number, pipelineId: string | null): Promise<ForgeReports | null> {
  const origin = new URL(repository.webUrl).origin
  const [answer, statusChecks] = await Promise.all([
    queryGitlab<GitlabReportsAnswer>(repository, token, refused => `query ($path: ID!, $iid: String!${pipelineId ? ', $pipeline: CiPipelineID!' : ''}) { project(fullPath: $path) {
      mergeRequest(iid: $iid) { targetBranch ${optionalField(refused, 'codequalityReportsComparer')} headPipeline { ${pipelineFields(refused)} } }
      ${pipelineId ? `pipeline(id: $pipeline) { ${pipelineFields(refused)} }` : ''} } }`,
    { path: repository.path, iid: String(number), ...(pipelineId ? { pipeline: pipelineId } : {}) }),
    readStatusChecks(repository, token, number)
  ])
  const request = answer.project?.mergeRequest
  if (!request) {
    return null
  }
  const pipeline = pipelineId ? answer.project?.pipeline ?? null : request.headPipeline
  if (pipelineId && !pipeline) {
    throw new ForgeError(404, 'GitLab keeps no such pipeline')
  }
  const latest = !pipeline || pipeline.id === request.headPipeline?.id
  const reports: ForgeReports = {
    pipeline: pipeline ? { id: pipeline.id, label: `#${pipeline.iid}`, sha: pipeline.sha, url: absoluteUrl(pipeline.path, origin), running: pipeline.active, latest } : null,
    target: request.targetBranch,
    security: null,
    securityPending: false,
    pipelineFindings: pipeline?.securityReportSummary
      ? Object.values(pipeline.securityReportSummary).reduce((sum, scanner) => sum + (scanner?.vulnerabilitiesCount ?? 0), 0)
      : null,
    codeQuality: null,
    tests: null,
    statusChecks
  }
  if (!pipeline || pipeline.active) {
    return reports
  }
  const enabled = latest ? pipeline.enabledSecurityScans : null
  const scans = enabled?.ready ? Object.keys(SCANS).filter(scan => enabled[scan]).map(scan => SCANS[scan]) : []
  const summaries = pipeline.testReportSummary?.testSuites?.nodes ?? []
  const failing = summaries.filter(suite => ((suite.failedCount ?? 0) + (suite.errorCount ?? 0)) > 0 && suite.buildIds?.length)
  const variables = { path: repository.path, ...(scans.length ? { iid: String(number) } : {}), ...(failing.length ? { pipeline: pipeline.iid } : {}) }
  const details = scans.length || failing.length
    ? await queryGitlab<GitlabDetailsAnswer>(repository, token, refused => detailsQuery(refused.has('findingReportsComparer') ? [] : scans, failing), variables)
    : null
  if (enabled && !enabled.ready) {
    reports.securityPending = true
  } else if (scans.length && details?.project?.mergeRequest) {
    const compared = details.project.mergeRequest
    reports.security = scans.map(type => securityScan(type, compared[type] ?? null, origin))
  }
  const comparer = latest ? request.codequalityReportsComparer : null
  const added = (comparer?.report?.newErrors ?? []).map(finding => qualityFinding(finding, origin))
  const fixed = (comparer?.report?.resolvedErrors ?? []).map(finding => qualityFinding(finding, origin))
  if (comparer && (pipeline.codeQualityReportSummary || added.length || fixed.length)) {
    reports.codeQuality = { parsing: comparer.status === 'PARSING', error: comparer.status === 'ERROR' ? 'GitLab could not compare the code quality reports' : null, added, fixed }
  }
  const total = pipeline.testReportSummary?.total
  reports.tests = {
    total: total?.count ?? 0,
    failed: total?.failed ?? 0,
    errors: total?.error ?? 0,
    skipped: total?.skipped ?? 0,
    time: total?.count ? total.time ?? null : null,
    suites: summaries.map(suite => testSuite(suite, details?.project?.pipeline?.[`suite${failing.indexOf(suite)}`]?.testCases?.nodes ?? []))
  }
  return reports
}

/**
 * Writes the query of the comparisons of the security scans of a merge request and of the failed tests of the suites
 * of its last pipeline, declaring only the variables it uses.
 * @param scans The kinds of scans compared.
 * @param failing The suites whose failed tests are read.
 * @returns The query.
 */
function detailsQuery (scans: string[], failing: GitlabSuiteSummary[]): string {
  const comparisons = scans.map(type => `${type}: findingReportsComparer(reportType: ${type}) {
    status statusReason report { baseReportCreatedAt added { ${FINDING_FIELDS} } fixed { ${FINDING_FIELDS} } } }`)
  const suites = failing.map((suite, index) => `suite${index}: testSuite(buildIds: ${JSON.stringify(suite.buildIds)}) {
    testCases(first: ${CASES}) { nodes { ${CASE_FIELDS} } } }`)
  const variables = ['$path: ID!', scans.length ? '$iid: String!' : '', failing.length ? '$pipeline: ID' : ''].filter(Boolean).join(', ')
  return `query (${variables}) { project(fullPath: $path) { id
    ${scans.length ? `mergeRequest(iid: $iid) { ${comparisons.join(' ')} }` : ''}
    ${failing.length ? `pipeline(iid: $pipeline) { ${suites.join(' ')} }` : ''} } }`
}

/**
 * Reads the external status checks of a merge request of GitLab.
 * @param repository The repository.
 * @param token The access token.
 * @param number The number of the merge request.
 * @returns The checks, null when the project has none or the edition of GitLab none.
 * @throws {ForgeError} When GitLab fails.
 */
async function readStatusChecks (repository: ForgeRepository, token: string | null, number: number): Promise<ForgeStatusCheck[] | null> {
  const project = `${new URL(repository.webUrl).origin}/api/v4/projects/${encodeURIComponent(repository.path)}`
  try {
    const checks = await requestJson<{ id: number, name: string, external_url: string | null, status: string }[]>('GitLab', `${project}/merge_requests/${number}/status_checks`, token ? { headers: { 'PRIVATE-TOKEN': token } } : {})
    return checks.length
      ? checks.map(check => ({ id: String(check.id), name: check.name, url: check.external_url, status: check.status === 'passed' || check.status === 'pending' ? check.status : 'failed' }))
      : null
  } catch (error) {
    if (error instanceof ForgeError && [401, 403, 404].includes(error.status)) {
      return null
    }
    throw error
  }
}

/**
 * Reads the comparison of one security scan of a merge request.
 * @param type The kind of scan.
 * @param compared The comparison as GitLab gives it, null when it gave none.
 * @param origin The origin of the instance, from which the addresses are resolved.
 * @returns The scan.
 */
function securityScan (type: string, compared: NonNullable<NonNullable<NonNullable<GitlabDetailsAnswer['project']>['mergeRequest']>[string]> | null, origin: string): ForgeSecurityScan {
  const parsing = compared?.status === 'PARSING'
  const report = compared?.report
  return {
    type,
    parsing,
    error: compared?.status === 'ERROR' || (!compared && !parsing) ? compared?.statusReason ?? 'GitLab could not compare the scans' : null,
    notCompared: report ? report.baseReportCreatedAt === null : false,
    added: (report?.added ?? []).map(finding => securityFinding({ ...finding, reportType: type }, origin)),
    fixed: (report?.fixed ?? []).map(finding => securityFinding({ ...finding, reportType: type }, origin))
  }
}

/**
 * Reads a page of all the findings of the security scans of a pipeline of GitLab, new or not and whatever their
 * state, the most severe first.
 * @param repository The repository.
 * @param token The access token.
 * @param pipelineId The global identifier of the pipeline.
 * @param after Where the page starts, null for the first one.
 * @returns The findings, with where the next page starts, null after the last one.
 * @throws {ForgeError} When GitLab refuses or fails, or keeps no such pipeline.
 */
export async function readGitlabFindings (repository: ForgeRepository, token: string | null, pipelineId: string, after: string | null): Promise<{ findings: ForgeSecurityFinding[], next: string | null }> {
  const answer = await queryGitlab<{ project: { pipeline: { securityReportFindings: { nodes: GitlabFinding[], pageInfo: { hasNextPage: boolean, endCursor: string | null } } | null } | null } | null }>(repository, token, () => `query ($path: ID!, $pipeline: CiPipelineID!, $after: String) { project(fullPath: $path) { pipeline(id: $pipeline) {
    securityReportFindings(first: ${FINDINGS}, after: $after, sort: severity_desc, state: [DETECTED, CONFIRMED, DISMISSED, RESOLVED]) {
      nodes { reportType ${FINDING_FIELDS} } pageInfo { hasNextPage endCursor } } } } }`,
  { path: repository.path, pipeline: pipelineId, after })
  const page = answer.project?.pipeline?.securityReportFindings
  if (!page) {
    throw new ForgeError(404, 'GitLab keeps no findings for this pipeline')
  }
  const origin = new URL(repository.webUrl).origin
  return { findings: page.nodes.map(finding => securityFinding(finding, origin)), next: page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null }
}

/**
 * Reads a finding of a security scan.
 * @param finding The finding as GitLab gives it.
 * @param origin The origin of the instance, from which the addresses are resolved.
 * @returns The finding.
 */
function securityFinding (finding: GitlabFinding, origin: string): ForgeSecurityFinding {
  const location = finding.location
  const severity = finding.severity?.toLowerCase() ?? 'unknown'
  const dependency = location?.dependency ? [location.dependency.package?.name, location.dependency.version].filter(Boolean).join(' ') : ''
  const where = location?.file ? `${location.file}${location.startLine ? `:${location.startLine}` : ''}` : location?.image ?? ''
  const address = location?.hostname || location?.path ? [location.requestMethod, `${location.hostname ?? ''}${location.path ?? ''}`].filter(Boolean).join(' ') : ''
  return {
    id: finding.uuid,
    type: finding.reportType ?? null,
    title: finding.title ?? 'Untitled finding',
    severity: SECURITY_SEVERITIES.has(severity) ? severity as ForgeFindingSeverity : 'unknown',
    state: finding.state?.toLowerCase() ?? null,
    description: finding.description || null,
    scanner: finding.scanner?.name ?? null,
    location: (dependency ? (where ? `${dependency} in ${where}` : dependency) : where || address || location?.description) || null,
    file: location?.file || null,
    url: location?.blobPath ? absoluteUrl(`${location.blobPath}${location.startLine && !location.blobPath.includes('#') ? `#L${location.startLine}` : ''}`, origin) : null,
    identifiers: (finding.identifiers ?? []).map(identifier => ({ name: identifier.name, url: identifier.url || null }))
  }
}

/**
 * Reads a problem found by the analysis of the quality of the code.
 * @param finding The problem as GitLab gives it.
 * @param origin The origin of the instance, from which the addresses are resolved.
 * @returns The problem.
 */
function qualityFinding (finding: GitlabDegradation, origin: string): ForgeQualityFinding {
  return {
    severity: QUALITY_SEVERITIES[finding.severity?.toUpperCase() ?? ''] ?? 'unknown',
    description: finding.description ?? '',
    engine: finding.engineName || null,
    file: finding.filePath || null,
    line: finding.line ?? null,
    url: absoluteUrl(finding.webUrl, origin)
  }
}

/**
 * Reads a suite of tests with the tests of it that failed or broke.
 * @param suite The suite as GitLab sums it up.
 * @param cases Its tests GitLab gave, those that failed first.
 * @returns The suite.
 */
function testSuite (suite: GitlabSuiteSummary, cases: GitlabTestCase[]): ForgeTestSuite {
  return {
    name: suite.name ?? '',
    total: suite.totalCount ?? 0,
    failed: suite.failedCount ?? 0,
    errors: suite.errorCount ?? 0,
    skipped: suite.skippedCount ?? 0,
    error: suite.suiteError || null,
    jobs: suite.buildIds ?? [],
    cases: cases.filter(test => test.status === 'failed' || test.status === 'error').map(testCase)
  }
}

/**
 * Reads a test of a suite.
 * @param test The test as GitLab gives it.
 * @returns The test.
 */
function testCase (test: GitlabTestCase): ForgeTestCase {
  return {
    name: test.name ?? '',
    classname: test.classname || null,
    file: test.file || null,
    status: test.status ?? 'failed',
    time: test.executionTime ?? null,
    output: test.systemOutput || null,
    trace: test.stackTrace || null,
    recentFailures: test.recentFailures?.count ? { count: test.recentFailures.count, branch: test.recentFailures.baseBranch ?? '' } : null
  }
}

/**
 * Reads a page of the tests of a suite of a pipeline of GitLab, those that failed first.
 * @param repository The repository.
 * @param token The access token.
 * @param pipelineId The global identifier of the pipeline.
 * @param jobs The jobs whose results the suite gathers.
 * @param after Where the page starts, null for the first one.
 * @returns The tests, with where the next page starts, null after the last one.
 * @throws {ForgeError} When GitLab refuses or fails, or keeps no such suite.
 */
export async function readGitlabTestCases (repository: ForgeRepository, token: string | null, pipelineId: string, jobs: string[], after: string | null): Promise<{ cases: ForgeTestCase[], next: string | null }> {
  const answer = await queryGitlab<{ project: { pipeline: { testSuite: { testCases: { nodes: GitlabTestCase[], pageInfo: { hasNextPage: boolean, endCursor: string | null } } | null } | null } | null } | null }>(repository, token, () => `query ($path: ID!, $pipeline: CiPipelineID!, $jobs: [ID!]!, $after: String) { project(fullPath: $path) { pipeline(id: $pipeline) {
    testSuite(buildIds: $jobs) { testCases(first: ${CASES}, after: $after) { nodes { ${CASE_FIELDS} } pageInfo { hasNextPage endCursor } } } } } }`,
  { path: repository.path, pipeline: pipelineId, jobs, after })
  const page = answer.project?.pipeline?.testSuite?.testCases
  if (!page) {
    throw new ForgeError(404, 'GitLab keeps no such suite of tests')
  }
  return { cases: page.nodes.map(testCase), next: page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null }
}
