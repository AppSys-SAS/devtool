<script lang="ts">
/** The pages the tab read of the reports of a pipeline when the person left it, by `<integration>#<number>#<pipeline>`. */
interface ReportsView {
  findings: unknown
  suites: unknown
}

/** The pages of the views of the reports left last, shown again without reading them when the person comes back. */
const VIEWS = new Map<string, ReportsView>()

/** The most views of reports kept. */
const KEPT_VIEWS = 10
</script>

<script setup lang="ts">
import { type Component, computed, onBeforeUnmount, onDeactivated, ref, useTemplateRef, watch } from 'vue'
import { useIntervalFn, useTimeoutPoll } from '@vueuse/core'
import { Check, ChevronDown, ChevronRight, CircleCheck, CircleMinus, CircleSlash, CircleX, Copy, ExternalLink, LoaderCircle, RefreshCw, TriangleAlert } from '@lucide/vue'
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuTrigger } from 'reka-ui'
import type { ForgeFindingSeverity, ForgeReports, ForgeSecurityFinding, ForgeStatusCheck, ForgeTestCase, ForgeTestSuite } from '@appsys-sas/devtool-shared'
import Hint from '@/components/Hint.vue'
import LoadingRows from '@/components/LoadingRows.vue'
import ForgeFindingRow from '@/components/forge/ForgeFindingRow.vue'
import ForgeLoadMore from '@/components/forge/ForgeLoadMore.vue'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useKeptScroll } from '@/composables/useKeptScroll'
import { isStringList, useKeptState } from '@/composables/useKeptState'
import { useRouteQuery } from '@/composables/useRouteQuery'
import { FORGE_CHECK_STATES, FORGE_SEVERITIES } from '@/lib/forge'
import { formatDuration, formatRelativeDate } from '@/lib/format'
import forgeListsStore from '@/stores/forge-lists'
import wsStore from '@/stores/ws'

const props = defineProps<{
  /** The integration. */
  forgeKey: string
  /** The number of the pull request. */
  number: number
}>()

const emit = defineEmits<{
  /** Asks for the pipelines of the pull request to be shown. */
  pipelines: []
  /** Asks for a file of the repository to be shown in the devtool, at the commit of the pipeline of the reports. */
  file: [path: string, commit: string | null]
}>()

/** Where a report stands, shown by its icon. */
type ReportState = 'success' | 'warning' | 'error' | 'loading' | 'neutral'

/** A report the tab lists. */
interface ReportEntry {
  id: 'security' | 'codeQuality' | 'tests' | 'statusChecks'
  label: string
  state: ReportState
}

/** A list read page by page when asked for. */
interface Paged<T> {
  items: T[]
  next: string | null
  error: string | null
  loading: boolean
}

/** The icon and color of each state of a report. */
const STATES: Record<ReportState, { icon: Component, class: string }> = {
  success: { icon: CircleCheck, class: 'text-emerald-600 dark:text-emerald-500' },
  warning: { icon: TriangleAlert, class: 'text-amber-500' },
  error: { icon: CircleX, class: 'text-destructive' },
  loading: { icon: LoaderCircle, class: 'animate-spin text-muted-foreground' },
  neutral: { icon: CircleMinus, class: 'text-muted-foreground' }
}

/** The icon and color of each state of a test. */
const TEST_STATES: Record<string, { icon: Component, class: string }> = {
  success: { icon: CircleCheck, class: 'text-emerald-600 dark:text-emerald-500' },
  skipped: { icon: CircleSlash, class: 'text-muted-foreground' },
  failed: { icon: CircleX, class: 'text-destructive' },
  error: { icon: CircleX, class: 'text-destructive' }
}

/** The names of the security scans. */
const SCAN_NAMES: Record<string, string> = {
  SAST: 'SAST',
  DEPENDENCY_SCANNING: 'Dependency scanning',
  SECRET_DETECTION: 'Secret detection',
  CONTAINER_SCANNING: 'Container scanning',
  CLUSTER_IMAGE_SCANNING: 'Cluster image scanning',
  DAST: 'DAST',
  COVERAGE_FUZZING: 'Coverage fuzzing',
  API_FUZZING: 'API fuzzing'
}

/** The words of each state of a finding the forge keeps. */
const FINDING_STATES: Record<string, string> = {
  detected: 'Needs triage',
  confirmed: 'Confirmed',
  dismissed: 'Dismissed',
  resolved: 'Resolved'
}

/**
 * The time between two reads of the reports while the forge still compares them, growing by half each time up to its
 * longest, then while the pipeline runs.
 */
const PARSING_EVERY = 3000
const PARSING_LONGEST = 30_000
const RUNNING_EVERY = 10_000

/** The pipelines of the pull request, the last one first. */
const pipelines = computed(() => forgeListsStore.pipelinesOf(props.forgeKey, props.number)?.pipelines ?? [])

/** The pipeline whose reports are shown, by its identifier in the address, null for the last one. */
const pipelineQuery = useRouteQuery('reportPipeline', 'replace')
const chosenPipeline = computed(() => {
  const index = pipelines.value.findIndex(pipeline => pipeline.id === pipelineQuery.value)
  return index > 0 ? pipelines.value[index].id : null
})

const read = computed(() => forgeListsStore.reportsOf(props.forgeKey, props.number, chosenPipeline.value))
const reports = computed<ForgeReports | null>(() => read.value?.reports ?? null)
const pipelineDone = computed(() => reports.value?.pipeline !== null && reports.value?.pipeline?.running === false)
const latest = computed(() => reports.value?.pipeline?.latest !== false)

/** Whether the forge still compares a report, which is then read again shortly. */
const parsing = computed(() => Boolean(reports.value && (reports.value.securityPending
  || reports.value.security?.some(scan => scan.parsing)
  || reports.value.codeQuality?.parsing)))

const newFindings = computed(() => (reports.value?.security ?? []).reduce((sum, scan) => sum + scan.added.length, 0))
const qualityChanged = computed(() => (reports.value?.codeQuality?.added.length ?? 0) + (reports.value?.codeQuality?.fixed.length ?? 0))
const failingChecks = computed(() => (reports.value?.statusChecks ?? []).filter(check => check.status === 'failed').length)
const pendingChecks = computed(() => (reports.value?.statusChecks ?? []).filter(check => check.status === 'pending').length)

/** Whether the comparison of the security scans with the target branch is shown, the alternative being every finding. */
const compared = computed(() => latest.value && Boolean(reports.value?.security || reports.value?.securityPending))

/** The reports of the pull request in the order of the forge, those of the pipeline once it ended. */
const entries = computed<ReportEntry[]>(() => {
  const shown = reports.value
  if (!shown) {
    return []
  }
  const list: ReportEntry[] = []
  if (pipelineDone.value && (compared.value || (shown.pipelineFindings ?? 0) > 0)) {
    const scans = shown.security ?? []
    list.push({
      id: 'security',
      label: 'Security scan',
      state: !compared.value
        ? 'warning'
        : shown.securityPending || scans.some(scan => scan.parsing) ? 'loading' : newFindings.value || scans.some(scan => scan.error) ? 'warning' : 'success'
    })
  }
  if (pipelineDone.value && shown.codeQuality) {
    const quality = shown.codeQuality
    list.push({ id: 'codeQuality', label: 'Code quality', state: quality.parsing ? 'loading' : quality.error ? 'error' : quality.added.length ? 'warning' : 'success' })
  }
  if (pipelineDone.value && shown.tests) {
    const tests = shown.tests
    list.push({ id: 'tests', label: 'Test summary', state: tests.suites.some(suite => suite.error) ? 'error' : tests.failed || tests.errors ? 'warning' : tests.total ? 'success' : 'neutral' })
  }
  if (shown.statusChecks) {
    list.push({ id: 'statusChecks', label: 'Status checks', state: failingChecks.value ? 'warning' : pendingChecks.value ? 'loading' : 'success' })
  }
  return list
})

/** The report shown, by its identifier in the address, the first one when it names none of them. */
const reportQuery = useRouteQuery('report', 'replace')
const shownReport = computed(() => entries.value.find(entry => entry.id === reportQuery.value)?.id ?? entries.value[0]?.id ?? null)

/** The empty page shown when no report is listed: no pipeline, a pipeline running, or no report made. */
const emptyState = computed(() => {
  if (!reports.value || entries.value.length) {
    return null
  }
  if (!reports.value.pipeline) {
    return { title: 'No pipeline results yet', text: 'Start a pipeline to generate reports.', pipelines: false }
  }
  if (reports.value.pipeline.running) {
    return { title: 'Pipeline is running', text: 'Reports appear here when the pipeline finishes. This page updates automatically.', pipelines: true }
  }
  return { title: 'No scanning jobs configured', text: 'Add a scanning job to your CI/CD pipeline to see reports here.', pipelines: false }
})

/** The findings the pull request adds by severity, for the summary. */
const severityCounts = computed(() => {
  const added = (reports.value?.security ?? []).flatMap(scan => scan.added)
  const critical = added.filter(finding => finding.severity === 'critical').length
  const high = added.filter(finding => finding.severity === 'high').length
  return { critical, high, other: added.length - critical - high }
})

/** Whether no security scan of the target branch could be compared with those of the pull request. */
const securityNotCompared = computed(() => {
  const scans = reports.value?.security ?? []
  return scans.length > 0 && scans.every(scan => scan.notCompared)
})

/** Which findings of the security scans are listed: those the pull request adds or fixes, or all those of the pipeline. */
const findingsQuery = useRouteQuery('findings', 'replace')
const findingsShown = computed<'new' | 'all'>({
  get: () => (findingsQuery.value === 'all' ? 'all' : 'new'),
  set: value => {
    findingsQuery.value = value === 'all' ? 'all' : null
  }
})
const allFindings = computed(() => !compared.value || findingsShown.value === 'all')

/** The time until the next read while the forge still compares the reports. */
const parsingWait = ref(PARSING_EVERY)

/** Every finding of the pipeline read so far, null until they are first asked for. */
const pipelineFindings = ref<Paged<ForgeSecurityFinding> | null>(null)

/** Names the view of the reports shown, to keep it when the person leaves it. */
const viewKey = (): string => `${props.forgeKey}#${props.number}#${chosenPipeline.value ?? ''}`
/** The pages of these reports read when the person left them last, shown again without reading them. */
const leftView = pipelineQuery.value && !pipelines.value.length ? null : VIEWS.get(viewKey()) ?? null
if (leftView) {
  pipelineFindings.value = leftView.findings as Paged<ForgeSecurityFinding> | null
}

/** The tests read of each suite opened, by its jobs. */
const suitePages = ref<Record<string, Paged<ForgeTestCase>>>((leftView?.suites as Record<string, Paged<ForgeTestCase>> | undefined) ?? {})

const content = useTemplateRef<HTMLElement>('content')

/** What the person opened in the reports of a pipeline, kept for the session. */
interface ReportsKept {
  /** How many tests were read of each suite opened, by the name of the suite. */
  suites: Record<string, number>
  /** How many findings of the whole pipeline were read. */
  findings: number
  /** The keys of the rows opened. */
  opened: string[]
}

/**
 * Tells whether a value read back is what the person opened in the reports of a pipeline.
 * @param value The value.
 * @returns Whether it is one.
 */
function isReportsKept (value: unknown): value is ReportsKept {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const { suites, findings, opened } = value as Record<string, unknown>
  return typeof suites === 'object' && suites !== null && !Array.isArray(suites)
    && Object.values(suites).every(count => Number.isInteger(count) && Number(count) >= 0)
    && Number.isInteger(findings) && Number(findings) >= 0
    && isStringList(opened)
}

/** Names the reports of the pipeline shown, what the person opened in them kept under it. */
const keptKey = (): string => `forge-reports:${props.forgeKey}#${props.number}#${reports.value?.pipeline?.id ?? ''}`
const kept = useKeptState(keptKey, (): ReportsKept => ({ suites: {}, findings: 0, opened: [] }), isReportsKept)
useKeptScroll(() => content.value, keptKey)

/**
 * Follows the person opening or closing a row of the reports.
 * @param event The toggle of the row.
 */
function followToggle (event: Event): void {
  const row = event.target
  const key = row instanceof HTMLDetailsElement ? row.dataset.key : undefined
  if (!(row instanceof HTMLDetailsElement) || !key || row.open === kept.value.opened.includes(key)) {
    return
  }
  kept.value = { ...kept.value, opened: row.open ? [...kept.value.opened, key] : kept.value.opened.filter(entry => entry !== key) }
}

/**
 * Opens the rows of the reports the person left opened, once they are shown.
 */
function reopenRows (): void {
  for (const key of kept.value.opened) {
    const row = content.value?.querySelector<HTMLDetailsElement>(`details[data-key="${CSS.escape(key)}"]`)
    if (row && !row.open) {
      row.open = true
    }
  }
}

/**
 * Gives a list read page by page as it stands once no page is being read, a page being read then read again.
 * @param page The list.
 * @returns The list, no page being read.
 */
function idle<T> (page: Paged<T>): Paged<T> {
  return { ...page, loading: false }
}

/**
 * Keeps the pages of the reports read, to show them again without reading them when the person comes back; a page
 * being read is read again then.
 */
function keepView (): void {
  const key = viewKey()
  VIEWS.delete(key)
  VIEWS.set(key, {
    findings: pipelineFindings.value && idle(pipelineFindings.value),
    suites: Object.fromEntries(Object.entries(suitePages.value).map(([name, page]) => [name, idle(page)]))
  })
  for (const oldest of VIEWS.keys()) {
    if (VIEWS.size <= KEPT_VIEWS) {
      break
    }
    VIEWS.delete(oldest)
  }
}

/** The files of the tests that failed, to run them again locally. */
const failedFiles = computed(() => [...new Set((reports.value?.tests?.suites ?? []).flatMap(suite => suite.cases).map(test => test.file).filter((file): file is string => Boolean(file)))].join(' '))

/** Whether the files of the failed tests were just copied. */
const copied = ref(false)

const pipelineTrigger = useTemplateRef<{ $el: HTMLElement }>('pipelineTrigger')
/** The button the menu of the pipelines opens from, which the hint around it hides from the menu. */
const pipelineAnchor = computed(() => pipelineTrigger.value?.$el)

/**
 * Asks for a file of the repository to be shown, at the commit of the pipeline of the reports.
 * @param path The path of the file.
 */
function openFile (path: string): void {
  emit('file', path, reports.value?.pipeline?.sha ?? null)
}

/**
 * Reads the reports again.
 */
function refresh (): void {
  if (wsStore.ready.value) {
    forgeListsStore.readReports(props.forgeKey, props.number, chosenPipeline.value)
  }
}

/**
 * Reads the next page of every finding of the security scans of the pipeline shown.
 */
async function readPipelineFindings (): Promise<void> {
  const pipeline = reports.value?.pipeline
  const page = pipelineFindings.value ?? { items: [], next: null, error: null, loading: false }
  if (!pipeline || page.loading) {
    return
  }
  pipelineFindings.value = { ...page, loading: true }
  const answer = await forgeListsStore.readFindings(props.forgeKey, props.number, pipeline.id, page.next)
  if (!pipelineFindings.value || reports.value?.pipeline?.id !== pipeline.id) {
    return
  }
  pipelineFindings.value = { items: [...page.items, ...answer.findings], next: answer.error ? page.next : answer.next, error: answer.error, loading: false }
  if (pipelineFindings.value.items.length > kept.value.findings) {
    kept.value = { ...kept.value, findings: pipelineFindings.value.items.length }
  }
}

/**
 * Names a suite of tests by the jobs whose results it gathers.
 * @param suite The suite.
 * @returns Its name.
 */
function suiteKey (suite: ForgeTestSuite): string {
  return suite.jobs.join(',') || suite.name
}

/**
 * Opens or closes a suite of tests, its first tests read the first time it opens.
 * @param suite The suite.
 */
async function toggleSuite (suite: ForgeTestSuite): Promise<void> {
  const name = suiteKey(suite)
  if (suitePages.value[name]) {
    suitePages.value = Object.fromEntries(Object.entries(suitePages.value).filter(([opened]) => opened !== name))
    kept.value = { ...kept.value, suites: Object.fromEntries(Object.entries(kept.value.suites).filter(([opened]) => opened !== name)) }
    return
  }
  kept.value = { ...kept.value, suites: { ...kept.value.suites, [name]: 0 } }
  await openSuite(suite)
}

/**
 * Shows a suite of tests opened, reading its first tests.
 * @param suite The suite.
 */
async function openSuite (suite: ForgeTestSuite): Promise<void> {
  suitePages.value = { ...suitePages.value, [suiteKey(suite)]: { items: [], next: null, error: null, loading: false } }
  await readSuite(suite)
}

/**
 * Reads the next page of the tests of an opened suite.
 * @param suite The suite.
 */
async function readSuite (suite: ForgeTestSuite): Promise<void> {
  const name = suiteKey(suite)
  const page = suitePages.value[name]
  const pipeline = reports.value?.pipeline
  if (!page || page.loading || !pipeline) {
    return
  }
  suitePages.value = { ...suitePages.value, [name]: { ...page, loading: true } }
  const answer = await forgeListsStore.readTestCases(props.forgeKey, props.number, pipeline.id, suite.jobs, page.next)
  const current = suitePages.value[name]
  if (!current || reports.value?.pipeline?.id !== pipeline.id) {
    return
  }
  const items = [...current.items, ...answer.cases]
  suitePages.value = { ...suitePages.value, [name]: { items, next: answer.error ? current.next : answer.next, error: answer.error, loading: false } }
  const wanted = kept.value.suites[name]
  if (wanted !== undefined && items.length > wanted) {
    kept.value = { ...kept.value, suites: { ...kept.value.suites, [name]: items.length } }
  }
}

/**
 * Copies the files of the tests that failed, separated by spaces.
 */
async function copyFailed (): Promise<void> {
  await navigator.clipboard.writeText(failedFiles.value)
  copied.value = true
  setTimeout(() => {
    copied.value = false
  }, 2000)
}

/**
 * Writes a count with the word it counts, in the plural when it is not one.
 * @param count The count.
 * @param word The word, in the singular.
 * @param plural The word in the plural, the singular with an `s` when omitted.
 * @returns The words, such as `3 failed tests`.
 */
function counted (count: number, word: string, plural = `${word}s`): string {
  return `${count} ${count === 1 ? word : plural}`
}

/**
 * Tells how a suite or all suites of tests did, as the forge sums them up.
 * @param totals The counts of the tests.
 * @param totals.total How many tests ran.
 * @param totals.failed How many failed.
 * @param totals.errors How many broke.
 * @returns The words, such as `2 failed, 1 error, 120 total tests`.
 */
function testWords (totals: { total: number, failed: number, errors: number }): string {
  const parts = [
    totals.failed ? `${totals.failed} failed` : '',
    totals.errors ? counted(totals.errors, 'error') : ''
  ].filter(Boolean)
  return `${parts.length ? parts.join(', ') : 'no failed tests'}, ${counted(totals.total, 'total test')}`
}

/**
 * Tells what the external status checks report.
 * @param checks The checks.
 * @returns The words.
 */
function checkWords (checks: ForgeStatusCheck[]): string {
  if (!failingChecks.value && !pendingChecks.value) {
    return checks.length ? 'Status checks all passed' : 'Status checks'
  }
  return ['Status checks:', [failingChecks.value ? `${failingChecks.value} failed` : '', pendingChecks.value ? `${pendingChecks.value} pending` : ''].filter(Boolean).join(', ')].join(' ')
}

/**
 * Orders findings by severity, most severe first.
 * @param findings The findings.
 * @returns The findings sorted.
 */
function bySeverity<T extends { severity: ForgeFindingSeverity }> (findings: T[]): T[] {
  const order = Object.keys(FORGE_SEVERITIES)
  return [...findings].sort((first, second) => order.indexOf(first.severity) - order.indexOf(second.severity))
}

/**
 * Gives the findings of a security scan, those added before those fixed, each with whether it was fixed.
 * @param added The findings the pull request adds.
 * @param fixed The findings it fixes.
 * @returns The findings.
 */
function scanFindings (added: ForgeSecurityFinding[], fixed: ForgeSecurityFinding[]): { finding: ForgeSecurityFinding, fixed: boolean }[] {
  return [...bySeverity(added).map(finding => ({ finding, fixed: false })), ...bySeverity(fixed).map(finding => ({ finding, fixed: true }))]
}

watch([() => props.forgeKey, () => props.number, chosenPipeline, wsStore.ready], refresh, { immediate: true })
watch([() => props.forgeKey, () => props.number, () => reports.value?.pipeline?.id], ([key, number], [beforeKey, beforeNumber, beforePipeline]) => {
  if (key === beforeKey && number === beforeNumber && beforePipeline === undefined) {
    return
  }
  suitePages.value = {}
  pipelineFindings.value = null
  parsingWait.value = PARSING_EVERY
})
watch([() => reports.value?.tests?.suites, suitePages, kept], ([suites]) => {
  for (const suite of suites ?? []) {
    const name = suiteKey(suite)
    const wanted = kept.value.suites[name]
    const page = suitePages.value[name]
    if (wanted === undefined || page?.loading || page?.error) {
      continue
    }
    if (!page) {
      void openSuite(suite)
    } else if (page.next !== null && page.items.length < wanted) {
      void readSuite(suite)
    }
  }
}, { immediate: true })
watch([pipelineFindings, kept], ([page]) => {
  if (page && !page.loading && !page.error && page.next !== null && page.items.length < kept.value.findings) {
    void readPipelineFindings()
  }
})
watch([kept, read, suitePages, pipelineFindings, shownReport, content], reopenRows, { immediate: true, flush: 'post' })
onDeactivated(keepView)
onBeforeUnmount(keepView)
watch([allFindings, shownReport, () => reports.value?.pipeline?.id], () => {
  if (allFindings.value && shownReport.value === 'security' && !pipelineFindings.value) {
    void readPipelineFindings()
  }
}, { immediate: true })
useTimeoutPoll(() => {
  if (!parsing.value) {
    parsingWait.value = PARSING_EVERY
    return
  }
  refresh()
  parsingWait.value = Math.min(parsingWait.value * 1.5, PARSING_LONGEST)
}, parsingWait, { immediate: true })
useIntervalFn(() => {
  if (reports.value?.pipeline?.running) {
    refresh()
  }
}, RUNNING_EVERY)
</script>

<template>
  <div class="@container/reports flex min-h-0 flex-1 flex-col">
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border bg-card">
      <div class="flex items-center gap-2 border-b px-3 py-1.5 text-xs">
        <DropdownMenuRoot v-if="pipelines.length > 1">
          <Hint label="Show the reports of another pipeline">
            <DropdownMenuTrigger as-child>
              <Button
                ref="pipelineTrigger"
                size="sm"
                variant="ghost"
                class="h-7 gap-1.5 px-2"
                aria-label="Pipeline of the reports"
              >
                Pipeline {{ reports?.pipeline?.label ?? pipelines[0]?.label }}
                <span
                  v-if="latest"
                  class="text-muted-foreground"
                >(latest)</span>
                <ChevronDown class="size-3.5 text-muted-foreground" />
              </Button>
            </DropdownMenuTrigger>
          </Hint>
          <DropdownMenuPortal>
            <DropdownMenuContent
              :reference="pipelineAnchor"
              align="start"
              :side-offset="4"
              :collision-padding="8"
              class="z-50 max-h-80 w-80 overflow-y-auto rounded-md border bg-popover p-1 text-sm text-popover-foreground shadow-md"
            >
              <DropdownMenuItem
                v-for="(pipeline, index) in pipelines"
                :key="pipeline.id"
                class="flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 outline-none data-highlighted:bg-accent"
                @select="pipelineQuery = index ? pipeline.id : null"
              >
                <component
                  :is="FORGE_CHECK_STATES[pipeline.state].icon"
                  class="size-4 shrink-0"
                  :class="FORGE_CHECK_STATES[pipeline.state].class"
                />
                <span class="font-medium">{{ pipeline.label }}</span>
                <span class="min-w-0 flex-1 truncate text-xs text-muted-foreground">{{ index ? formatRelativeDate(pipeline.createdAt) : "latest" }}</span>
                <Check
                  v-if="(chosenPipeline ?? pipelines[0].id) === pipeline.id"
                  class="size-3.5 shrink-0"
                />
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenuPortal>
        </DropdownMenuRoot>
        <span
          v-else
          class="px-2 font-medium"
        >Reports</span>
        <span class="flex-1" />
        <Hint label="Read again">
          <Button
            size="icon"
            variant="ghost"
            class="size-6"
            aria-label="Read the reports again"
            @click="refresh"
          >
            <RefreshCw class="size-3.5" />
          </Button>
        </Hint>
      </div>
      <div class="flex min-h-0 flex-1 flex-col @3xl/reports:flex-row">
        <nav
          v-if="entries.length"
          class="flex max-h-40 w-full shrink-0 flex-col overflow-auto border-b py-1 @3xl/reports:max-h-none @3xl/reports:w-56 @3xl/reports:border-r @3xl/reports:border-b-0"
        >
          <button
            v-for="entry in entries"
            :key="entry.id"
            type="button"
            class="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-accent/60"
            :class="entry.id === shownReport && 'bg-accent font-medium'"
            @click="reportQuery = entry.id"
          >
            <component
              :is="STATES[entry.state].icon"
              class="size-4 shrink-0"
              :class="STATES[entry.state].class"
            />
            <span class="truncate">{{ entry.label }}</span>
          </button>
        </nav>
        <section
          ref="content"
          class="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto"
          @toggle.capture="followToggle"
        >
          <p
            v-if="read?.error"
            class="m-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
          >
            {{ read.error }}
          </p>
          <LoadingRows
            v-if="!read"
            label="Reading the reports"
            :rows="4"
            icon
          />
          <div
            v-else-if="emptyState"
            class="m-auto flex max-w-sm flex-col items-center gap-2 p-6 text-center"
            role="status"
            aria-live="polite"
          >
            <p class="font-medium">
              {{ emptyState.title }}
            </p>
            <p class="text-sm text-muted-foreground">
              {{ emptyState.text }}
            </p>
            <Button
              v-if="emptyState.pipelines"
              size="sm"
              variant="outline"
              class="mt-2"
              @click="emit('pipelines')"
            >
              View running pipeline
            </Button>
          </div>
          <template v-else-if="reports && shownReport === 'security'">
            <header class="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-3">
              <div class="min-w-64 flex-1 text-sm">
                <template v-if="compared">
                  <p v-if="reports.securityPending">
                    Security scanning is loading
                  </p>
                  <p v-else-if="!newFindings">
                    Security scanning detected no new potential vulnerabilities
                  </p>
                  <p v-else>
                    Security scanning detected <strong>{{ newFindings }}</strong> new potential {{ newFindings === 1 ? "vulnerability" : "vulnerabilities" }}{{ securityNotCompared ? " for the source branch only" : "" }}
                  </p>
                  <p
                    v-if="newFindings"
                    class="mt-0.5 text-xs text-muted-foreground"
                  >
                    <span class="text-red-700 dark:text-red-400">{{ severityCounts.critical }} critical</span>,
                    <span class="text-orange-700 dark:text-orange-400">{{ severityCounts.high }} high</span>
                    and {{ severityCounts.other }} {{ severityCounts.other === 1 ? "other" : "others" }}
                  </p>
                  <p
                    v-if="securityNotCompared"
                    class="mt-0.5 text-xs text-muted-foreground"
                  >
                    No security scans on <code>{{ reports.target }}</code> to compare with.
                  </p>
                </template>
                <template v-else>
                  <p>
                    The security scans of pipeline {{ reports.pipeline?.label }} hold <strong>{{ reports.pipelineFindings }}</strong> {{ reports.pipelineFindings === 1 ? "finding" : "findings" }}
                  </p>
                  <p
                    v-if="!latest"
                    class="mt-0.5 text-xs text-muted-foreground"
                  >
                    The forge compares the scans with <code>{{ reports.target }}</code> for the latest pipeline only.
                  </p>
                </template>
              </div>
              <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
                <div
                  v-if="compared && reports.pipelineFindings"
                  class="flex shrink-0 overflow-hidden rounded-md border text-xs"
                  role="group"
                  aria-label="Findings listed"
                >
                  <button
                    type="button"
                    class="px-2 py-1"
                    :class="findingsShown === 'new' ? 'bg-accent font-medium' : 'text-muted-foreground hover:bg-accent/60'"
                    :aria-pressed="findingsShown === 'new'"
                    @click="findingsShown = 'new'"
                  >
                    New in this merge request
                  </button>
                  <button
                    type="button"
                    class="border-l px-2 py-1"
                    :class="findingsShown === 'all' ? 'bg-accent font-medium' : 'text-muted-foreground hover:bg-accent/60'"
                    :aria-pressed="findingsShown === 'all'"
                    @click="findingsShown = 'all'"
                  >
                    All in the pipeline ({{ reports.pipelineFindings }})
                  </button>
                </div>
                <a
                  v-if="reports.pipeline?.url"
                  :href="`${reports.pipeline.url}/security`"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="flex shrink-0 items-center gap-1 text-xs text-primary hover:underline"
                >View pipeline findings <ExternalLink class="size-3" /></a>
              </div>
            </header>
            <template v-if="!allFindings">
              <div
                v-for="scan in reports.security ?? []"
                :key="scan.type"
                class="border-b last:border-b-0"
              >
                <p class="flex items-center gap-2 bg-muted/40 px-4 py-1.5 text-xs font-medium">
                  {{ SCAN_NAMES[scan.type] ?? scan.type }}
                  <span class="font-normal text-muted-foreground">
                    {{ scan.parsing ? "is loading" : scan.error ? "" : scan.added.length ? counted(scan.added.length, "new finding") : "no new findings" }}{{ scan.fixed.length ? `, ${scan.fixed.length} fixed` : "" }}
                  </span>
                  <LoaderCircle
                    v-if="scan.parsing"
                    class="size-3 animate-spin text-muted-foreground"
                  />
                  <span
                    v-if="scan.error"
                    class="font-normal text-destructive"
                  >{{ scan.error }}</span>
                </p>
                <ForgeFindingRow
                  v-for="{ finding, fixed } in scanFindings(scan.added, scan.fixed)"
                  :key="`${fixed}:${finding.id}`"
                  :data-key="`${scan.type}:${fixed}:${finding.id}`"
                  :finding="finding"
                  :badge="fixed ? 'Fixed' : 'New'"
                  @open="openFile"
                />
              </div>
            </template>
            <template v-else>
              <ForgeFindingRow
                v-for="finding in pipelineFindings?.items ?? []"
                :key="finding.id"
                :data-key="`all:${finding.id}`"
                :finding="finding"
                :scan="finding.type ? SCAN_NAMES[finding.type] ?? finding.type : null"
                :badge="finding.state ? FINDING_STATES[finding.state] ?? finding.state : null"
                @open="openFile"
              />
              <ForgeLoadMore
                v-if="pipelineFindings"
                :read="pipelineFindings.items.length"
                :total="reports.pipelineFindings"
                noun="findings"
                :loading="pipelineFindings.loading"
                :more="pipelineFindings.next !== null"
                :error="pipelineFindings.error"
                @next="readPipelineFindings"
              />
            </template>
          </template>
          <template v-else-if="reports?.codeQuality && shownReport === 'codeQuality'">
            <header class="border-b px-4 py-3 text-sm">
              <p v-if="reports.codeQuality.parsing">
                Code quality is loading
              </p>
              <p
                v-else-if="reports.codeQuality.error"
                class="text-destructive"
              >
                {{ reports.codeQuality.error }}
              </p>
              <p v-else-if="!qualityChanged">
                Code Quality hasn't changed.
              </p>
              <p v-else>
                Code Quality scans found
                <template v-if="reports.codeQuality.added.length">
                  <strong>{{ reports.codeQuality.added.length }}</strong> new {{ reports.codeQuality.added.length === 1 ? "finding" : "findings" }}
                </template>
                <template v-if="reports.codeQuality.added.length && reports.codeQuality.fixed.length">
                  and
                </template>
                <template v-if="reports.codeQuality.fixed.length">
                  <strong>{{ reports.codeQuality.fixed.length }}</strong> fixed {{ reports.codeQuality.fixed.length === 1 ? "finding" : "findings" }}
                </template>.
              </p>
            </header>
            <ul class="divide-y">
              <li
                v-for="(finding, index) in [...bySeverity(reports.codeQuality.added).map(entry => ({ entry, fixed: false })), ...bySeverity(reports.codeQuality.fixed).map(entry => ({ entry, fixed: true }))]"
                :key="index"
                class="flex items-center gap-2 px-4 py-2 text-sm"
              >
                <Badge
                  variant="outline"
                  class="w-16 shrink-0 justify-center text-[11px]"
                  :class="FORGE_SEVERITIES[finding.entry.severity].class"
                >
                  {{ FORGE_SEVERITIES[finding.entry.severity].label }}
                </Badge>
                <span class="min-w-0 flex-1">
                  <span class="block truncate">{{ finding.entry.engine ? `${finding.entry.engine} - ` : "" }}{{ finding.entry.description }}</span>
                  <button
                    v-if="finding.entry.file && !finding.fixed"
                    type="button"
                    class="text-left text-xs text-primary hover:underline"
                    @click="openFile(finding.entry.file)"
                  >
                    in {{ finding.entry.file }}{{ finding.entry.line ? `:${finding.entry.line}` : "" }}
                  </button>
                  <span
                    v-else-if="finding.entry.file"
                    class="text-xs text-muted-foreground"
                  >in {{ finding.entry.file }}{{ finding.entry.line ? `:${finding.entry.line}` : "" }}</span>
                </span>
                <Badge
                  v-if="finding.fixed"
                  variant="outline"
                  class="shrink-0 text-[11px]"
                >
                  Fixed
                </Badge>
              </li>
            </ul>
          </template>
          <template v-else-if="reports?.tests && shownReport === 'tests'">
            <header class="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-3">
              <p
                v-if="!reports.tests.total && !reports.tests.suites.length"
                class="min-w-0 flex-1 text-sm"
              >
                Test summary: no test results
                <span class="block text-xs text-muted-foreground">No job of pipeline {{ reports.pipeline?.label }} published a test report (JUnit).</span>
              </p>
              <p
                v-else
                class="min-w-0 flex-1 text-sm"
              >
                Test summary: {{ testWords(reports.tests) }}
                <span
                  v-if="reports.tests.time !== null"
                  class="text-xs whitespace-nowrap text-muted-foreground"
                > · {{ formatDuration(Math.round(reports.tests.time)) }}</span>
              </p>
              <Hint
                v-if="failedFiles"
                :label="copied ? 'Copied' : 'Copy failed test names to run locally'"
              >
                <Button
                  size="sm"
                  variant="outline"
                  class="h-7 gap-1.5"
                  @click="copyFailed"
                >
                  <component
                    :is="copied ? Check : Copy"
                    class="size-3.5"
                  />
                  Copy failed tests
                </Button>
              </Hint>
              <a
                v-if="reports.pipeline?.url"
                :href="`${reports.pipeline.url}/test_report`"
                target="_blank"
                rel="noopener noreferrer"
                class="flex items-center gap-1 text-xs text-primary hover:underline"
              >Full report <ExternalLink class="size-3" /></a>
            </header>
            <div
              v-for="suite in reports.tests.suites"
              :key="suiteKey(suite)"
              class="border-b last:border-b-0"
            >
              <button
                type="button"
                class="flex w-full items-center gap-1.5 bg-muted/40 px-4 py-1.5 text-left text-xs hover:bg-accent/60"
                :aria-expanded="Boolean(suitePages[suiteKey(suite)])"
                :disabled="!suite.jobs.length"
                @click="toggleSuite(suite)"
              >
                <ChevronRight
                  class="size-3.5 shrink-0 text-muted-foreground transition-transform"
                  :class="suitePages[suiteKey(suite)] && 'rotate-90'"
                />
                <span
                  v-if="suite.error"
                  class="text-destructive"
                >An error occurred while loading {{ suite.name || "the report" }} results: {{ suite.error }}</span>
                <span v-else>
                  <span class="font-medium">{{ suite.name }}</span>: {{ testWords(suite) }}
                </span>
              </button>
              <details
                v-for="(test, index) in suitePages[suiteKey(suite)]?.items ?? suite.cases"
                :key="index"
                :data-key="`test:${suiteKey(suite)}:${index}`"
                class="border-t first:border-t-0"
              >
                <summary class="flex cursor-pointer list-none items-center gap-2 px-4 py-2 text-sm hover:bg-accent/40">
                  <component
                    :is="(TEST_STATES[test.status] ?? TEST_STATES.failed).icon"
                    class="size-4 shrink-0"
                    :class="(TEST_STATES[test.status] ?? TEST_STATES.failed).class"
                  />
                  <span class="min-w-0 flex-1">
                    <span class="block truncate">{{ test.name }}</span>
                    <span
                      v-if="test.recentFailures"
                      class="block text-xs text-muted-foreground"
                    >Failed {{ counted(test.recentFailures.count, "time") }} in {{ test.recentFailures.branch }} in the last 14 days</span>
                  </span>
                  <Badge
                    v-if="test.status === 'error'"
                    variant="outline"
                    class="shrink-0 text-[11px]"
                  >
                    Error
                  </Badge>
                </summary>
                <div class="space-y-2 px-4 pt-1 pb-3 pl-10 text-xs">
                  <p v-if="test.file">
                    <span class="text-muted-foreground">File:</span> <code>{{ test.file }}</code>
                  </p>
                  <p v-if="test.classname && test.classname !== test.name">
                    <span class="text-muted-foreground">Class:</span> {{ test.classname }}
                  </p>
                  <p v-if="test.time !== null">
                    <span class="text-muted-foreground">Duration:</span> {{ test.time < 1 ? `${Math.round(test.time * 1000)} ms` : formatDuration(Math.round(test.time)) }}
                  </p>
                  <pre
                    v-if="test.output"
                    class="max-h-80 overflow-auto rounded-md border bg-muted/40 p-2 whitespace-pre-wrap"
                  >{{ test.output }}</pre>
                  <pre
                    v-if="test.trace"
                    class="max-h-80 overflow-auto rounded-md border bg-muted/40 p-2 whitespace-pre-wrap"
                  >{{ test.trace }}</pre>
                </div>
              </details>
              <ForgeLoadMore
                v-if="suitePages[suiteKey(suite)]"
                :read="suitePages[suiteKey(suite)].items.length"
                :total="suite.total"
                noun="tests"
                :loading="suitePages[suiteKey(suite)].loading"
                :more="suitePages[suiteKey(suite)].next !== null"
                :error="suitePages[suiteKey(suite)].error"
                @next="readSuite(suite)"
              />
            </div>
          </template>
          <template v-else-if="reports?.statusChecks && shownReport === 'statusChecks'">
            <header class="border-b px-4 py-3 text-sm">
              {{ checkWords(reports.statusChecks) }}
            </header>
            <ul class="divide-y">
              <li
                v-for="check in reports.statusChecks"
                :key="check.id"
                class="flex items-center gap-2 px-4 py-2 text-sm"
              >
                <component
                  :is="STATES[check.status === 'passed' ? 'success' : check.status === 'pending' ? 'loading' : 'error'].icon"
                  class="size-4 shrink-0"
                  :class="STATES[check.status === 'passed' ? 'success' : check.status === 'pending' ? 'loading' : 'error'].class"
                />
                <span class="min-w-0 flex-1">
                  <span class="block truncate">{{ check.name }}<small
                    v-if="check.url"
                    class="ml-1.5 text-muted-foreground"
                  >{{ check.url }}</small></span>
                  <span class="block text-xs text-muted-foreground">Status Check ID: {{ check.id }}</span>
                </span>
              </li>
            </ul>
          </template>
        </section>
      </div>
    </div>
  </div>
</template>
