<script setup lang="ts">
import { computed, nextTick, onActivated, onDeactivated, onMounted, provide, ref, shallowRef, useTemplateRef, watch, type WritableComputedRef } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useEventListener, useLocalStorage } from '@vueuse/core'
import { Icon } from '@iconify/vue'
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, ChevronRight, ExternalLink, FolderX, Gauge, GitBranch, RefreshCw } from '@lucide/vue'
import LoadingRows from '@/components/LoadingRows.vue'
import type { ForgeKind, GitCheckoutPayload, GitHistoryStart, GitRepositoryIntegration, GitRepositoryPayload } from '@appsys-sas/devtool-shared'
import ForgeItemDetail from '@/components/forge/ForgeItemDetail.vue'
import ForgeItemList from '@/components/forge/ForgeItemList.vue'
import ForgeRefreshButton from '@/components/forge/ForgeRefreshButton.vue'
import ForgeRepositoryPipelines from '@/components/forge/ForgeRepositoryPipelines.vue'
import GitBranches from '@/components/git/GitBranches.vue'
import GitFileHistoryDialog from '@/components/git/GitFileHistoryDialog.vue'
import GitOptimizeDialog from '@/components/git/GitOptimizeDialog.vue'
import GitOrderDialog from '@/components/git/GitOrderDialog.vue'
import GitCheckouts from '@/components/git/GitCheckouts.vue'
import GitStash from '@/components/git/GitStash.vue'
import GitTree from '@/components/git/GitTree.vue'
import SidebarToggle from '@/components/SidebarToggle.vue'
import { Button } from '@/components/ui/button'
import { useArrowKeys } from '@/composables/useArrowKeys'
import { useRouteQuery } from '@/composables/useRouteQuery'
import { FILE_HISTORY, type FileHistoryRequest } from '@/lib/file-history'
import { branchPipelinesRoute, type GitPageRoute, repositoryTabs, tabRoute } from '@/lib/git-page'
import { badgeCount, BADGE_COUNT_CLASS } from '@/lib/shortcuts'
import { cn } from '@/lib/utils'
import commandRunsStore from '@/stores/command-runs'
import configStore from '@/stores/config'
import forgeItemsStore from '@/stores/forge-items'
import gitStore from '@/stores/git'
import wsStore from '@/stores/ws'

const props = defineProps<{
  /** The identifier of the repository shown. */
  repository?: string
  /** The tab shown: checkouts, stash, tree, branches, pulls, pipelines or issues. */
  tab?: string
  /** The number of the pull request or issue shown. */
  number?: string
}>()

const router = useRouter()
const route = useRoute()
const repositories = computed(() => gitStore.repositories.value ?? [])
/** The repositories of the list, the others opening by their address only. */
const listed = computed(() => repositories.value.filter(repository => repository.listed))
/** Whether the address shown is that of the page, rather than of another page while this one is kept aside. */
const onPage = computed(() => route.name === 'git')
/** The window open over the page, `order` or `optimize`, kept in the address so it opens again once the page loads. */
const shownDialog = useRouteQuery('dialog')

/**
 * Gives whether a window over the page is open, kept in the address.
 * @param name The name of the window in the address.
 * @param available Tells whether the window can be shown for what the page shows.
 * @returns Whether it is open; setting it opens or closes the window.
 */
function dialogOpen (name: string, available: () => boolean = () => true): WritableComputedRef<boolean> {
  return computed({
    get: () => onPage.value && shownDialog.value === name && available(),
    set: open => {
      if (!onPage.value) {
        return
      }
      if (open) {
        shownDialog.value = name
      } else if (shownDialog.value === name) {
        shownDialog.value = null
      }
    }
  })
}

/** Whether the window ordering and grouping the repositories is open. */
const orderOpen = dialogOpen('order')
/** The prefixes telling, in the address, whether the history of a file is read from a commit or from a checkout. */
const COMMIT_START = 'commit:'
const CHECKOUT_START = 'checkout:'

/**
 * Writes where the history of a file is read from as a text of the address.
 * @param start Where the history is read from.
 * @returns The hash of the commit or the folder of the checkout, after the prefix telling which.
 */
function startText (start: GitHistoryStart): string {
  return 'commit' in start ? COMMIT_START + start.commit : CHECKOUT_START + start.checkout
}

/**
 * Reads where the history of a file is read from out of a text of the address.
 * @param text The text, as {@link startText} writes it.
 * @returns Where the history is read from, null when the text tells none.
 */
function startOf (text: string | null): GitHistoryStart | null {
  if (text?.startsWith(COMMIT_START) && text.length > COMMIT_START.length) {
    return { commit: text.slice(COMMIT_START.length) }
  }
  if (text?.startsWith(CHECKOUT_START) && text.length > CHECKOUT_START.length) {
    return { checkout: text.slice(CHECKOUT_START.length) }
  }
  return null
}

/** The history of a file shown in its window, null before one is asked for. */
const fileHistory = shallowRef<FileHistoryRequest | null>(null)
const fileHistoryOpen = ref(false)
provide(FILE_HISTORY, request => {
  fileHistory.value = request
  fileHistoryOpen.value = true
})
/** The file whose history the window shows, where it is read from and the checkout compared with, kept in the address so the window opens again once the page loads. */
const historyPath = useRouteQuery('history')
const historyStart = useRouteQuery('historyStart')
const historyCheckout = useRouteQuery('historyCheckout')
watch([onPage, () => props.repository, historyPath, historyStart, historyCheckout], ([shownPage, repository, path, start, checkout]) => {
  if (!shownPage) {
    return
  }
  const from = startOf(start)
  if (!repository || !path || !from) {
    fileHistoryOpen.value = false
    return
  }
  const request = fileHistory.value
  if (!fileHistoryOpen.value || request?.repository !== repository || request.path !== path || startText(request.start) !== start || request.checkout !== checkout) {
    fileHistory.value = { repository, path, start: from, checkout }
    fileHistoryOpen.value = true
  }
}, { immediate: true })
watch([fileHistory, fileHistoryOpen], ([request, open]) => {
  if (!onPage.value) {
    return
  }
  const shown = open ? request : null
  const start = shown ? startText(shown.start) : null
  if (historyStart.value !== start) {
    historyStart.value = start
  }
  if (historyCheckout.value !== (shown?.checkout ?? null)) {
    historyCheckout.value = shown?.checkout ?? null
  }
  if (historyPath.value !== (shown?.path ?? null)) {
    historyPath.value = shown?.path ?? null
  }
})
/** The groups of the list folded, by name, kept in this browser. */
const foldedGroups = useLocalStorage<string[]>('devtool-git-folded-groups', [])

/**
 * Folds a group of the list, or unfolds it.
 * @param group The name of the group.
 */
function toggleGroup (group: string): void {
  foldedGroups.value = foldedGroups.value.includes(group) ? foldedGroups.value.filter(entry => entry !== group) : [...foldedGroups.value, group]
}
/** The repository of the list shown last, given back when the page opens without naming one. */
const lastRepository = useLocalStorage('devtool-git-last-repository', '')
/** The tab shown last in each repository, by its identifier, given back when the repository is opened again. */
const lastTabs = useLocalStorage<Record<string, string>>('devtool-git-last-tabs', {})
/**
 * The repository shown: the one the address names, or, while the page opens without naming one, the one shown last,
 * so that its tabs stay as they were left until the address names it.
 */
const current = computed<GitRepositoryPayload | null>(() => (props.repository
  ? repositories.value.find(repository => repository.id === props.repository)
  : listed.value.find(repository => repository.id === lastRepository.value)) ?? null)
/**
 * Whether the list of the repositories shows: when it holds one, or when the page has nothing else to show; before they
 * are read, unless the address names a repository the list did not show last.
 */
const listShown = computed(() => (gitStore.repositories.value
  ? listed.value.length > 0 || current.value === null
  : !props.repository || props.repository === lastRepository.value))
/** Whether the window optimizing the repository shown is open, closed when another repository is shown. */
const optimizeOpen = dialogOpen('optimize', () => current.value?.missing === false && !current.value.limited)
watch(() => props.repository, () => {
  optimizeOpen.value = false
})
/** The tabs of the repository shown. */
const tabs = computed(() => (current.value ? repositoryTabs(current.value) : []))
/** The tab shown: the one the address names, the one shown last while the address names no repository, else the first. */
const tab = computed(() => props.tab || (props.repository ? '' : lastTabs.value[current.value?.id ?? '']) || tabs.value[0]?.name || '')
const forgeTab = computed(() => {
  const kind = tabs.value.find(entry => entry.name === tab.value)?.kind
  return kind && current.value ? integrationOf(current.value, kind) : null
})
const forgeState = computed(() => (forgeTab.value ? forgeItemsStore.get(forgeTab.value.key) : null))

/**
 * Gives the integration of a kind of a repository.
 * @param repository The repository.
 * @param kind The kind.
 * @returns The integration, null when it has none of that kind.
 */
function integrationOf (repository: GitRepositoryPayload, kind: ForgeKind): GitRepositoryIntegration | null {
  return repository.integrations.find(entry => entry.integration.type === kind) ?? null
}

/**
 * Counts the items of each integration of a repository the filters with `badge` keep, as the sidebar counts them.
 * @param repository The repository.
 * @returns The integrations counting items, with their number.
 */
function badges (repository: GitRepositoryPayload): (GitRepositoryIntegration & { count: number })[] {
  return repository.integrations
    .map(entry => ({ ...entry, count: entry.integration.badge ? badgeCount(entry.integration, forgeItemsStore.get(entry.key)) : 0 }))
    .filter(entry => entry.count > 0)
}

/**
 * Gives the main working tree of a repository.
 * @param repository The repository.
 * @returns The checkout, null when it has none, as a bare repository.
 */
function mainOf (repository: GitRepositoryPayload): GitCheckoutPayload | null {
  return repository.checkouts.find(checkout => checkout.main) ?? null
}

/**
 * Counts the items of an integration of a repository its filters with `badge` keep, as the sidebar counts them.
 * @param repository The repository.
 * @param kind The kind of items.
 * @returns Their number, null when nothing is counted, before they are read, or when the integration counts nothing.
 */
function tabCount (repository: GitRepositoryPayload, kind: ForgeKind): number | null {
  const entry = integrationOf(repository, kind)
  const state = entry ? forgeItemsStore.get(entry.key) : null
  const count = entry?.integration.badge && state?.updatedAt ? badgeCount(entry.integration, state) : 0
  return count > 0 ? count : null
}

/**
 * Tells whether a repository holds changes not committed in any of its checkouts.
 * @param repository The repository.
 * @returns True when one of its checkouts has a change.
 */
function dirty (repository: GitRepositoryPayload): boolean {
  return repository.checkouts.some(checkout => checkout.changes.length > 0)
}

/**
 * Describes the sections and projects leading to a repository, each section followed by its projects.
 * @param repository The repository.
 * @returns The description, such as `Acme · Web, API`.
 */
function ownersOf (repository: GitRepositoryPayload): string {
  const sections = new Map<string, string[]>()
  for (const owner of repository.owners) {
    sections.set(owner.section, [...sections.get(owner.section) ?? [], ...(owner.project ? [owner.name] : [])])
  }
  return [...sections].map(([section, projects]) => {
    const name = configStore.projects.value?.[section]?.name ?? section
    return projects.length ? `${name} · ${projects.join(', ')}` : name
  }).join(' ; ')
}

/**
 * Brings back the missing folder of a repository of the configuration in a terminal, the repositories read again once
 * it ends.
 * @param repository The repository.
 */
function restore (repository: GitRepositoryPayload): void {
  if (!repository.restore || !repository.declared) {
    return
  }
  commandRunsStore.start({
    projectSlug: null,
    directorySlug: null,
    args: repository.restore.args,
    env: {},
    killSignal: null,
    notifications: true,
    name: `${repository.restore.name} ${repository.name}`,
    restoreRepository: repository.declared,
    onFinished: () => wsStore.reconfigure()
  })
}

/** Whether the page is shown, rather than kept aside while another page is. */
const active = ref(true)

/**
 * Gives the page of a repository, on the tab shown last in it while the repository still has it, else on its first.
 * @param repository The repository.
 * @returns The route.
 */
function repositoryRoute (repository: GitRepositoryPayload): GitPageRoute {
  const last = lastTabs.value[repository.id]
  return repositoryTabs(repository).some(entry => entry.name === last) ? tabRoute(repository.id, last) : { name: 'git', params: { repository: repository.id } }
}

const repositoryList = useTemplateRef<HTMLElement>('repositoryList')
const moveWithArrows = useArrowKeys(listed, {
  container: repositoryList,
  chosen: repository => repository.id === current.value?.id,
  choosable: () => true,
  choose: repository => {
    void router.push(repositoryRoute(repository))
  }
})
onActivated(() => {
  if (!active.value) {
    active.value = true
    if (wsStore.ready.value) {
      wsStore.gitRead(true)
    }
  }
})
onDeactivated(() => {
  active.value = false
})
useEventListener(window, 'focus', () => active.value && wsStore.ready.value && wsStore.gitRead(true))
watch([listed, () => props.repository, active], ([list, id, shown]) => {
  if (!shown || !list.length || repositories.value.some(repository => repository.id === id)) {
    return
  }
  void router.replace(repositoryRoute(list.find(repository => repository.id === lastRepository.value) ?? list[0]))
}, { immediate: true })
watch([current, () => props.repository, () => props.tab, active], ([repository, id, shownTab, shown]) => {
  if (!shown || !repository || repository.id !== id) {
    return
  }
  if (repository.listed) {
    lastRepository.value = id
  }
  lastTabs.value = { ...lastTabs.value, [id]: shownTab ?? '' }
  if (shownTab && tabs.value.length && !tabs.value.some(entry => entry.name === shownTab)) {
    void router.replace(tabRoute(id, tabs.value[0].name))
  }
}, { immediate: true })
onMounted(() => {
  void import('@/components/DiffEditor.vue')
  void import('@/lib/monaco').then(monaco => monaco.warmDiffWorker())
})
watch([() => current.value?.id, () => current.value?.limited, active], ([id, limited, shown]) => {
  if (shown && id && !limited && !current.value?.missing && current.value?.error === null) {
    void nextTick(() => {
      wsStore.gitBranchListRead(id)
      wsStore.gitStashListRead(id)
    })
  }
}, { immediate: true })
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <div class="flex items-center gap-2 border-b px-2 py-1.5">
      <SidebarToggle side="left" />
      <GitBranch class="size-4 shrink-0" />
      <span class="min-w-0 flex-1 truncate text-sm font-medium">Git</span>
      <Button
        v-if="listShown"
        size="icon"
        variant="ghost"
        class="size-7"
        title="Order and group the repositories"
        aria-label="Order and group the repositories"
        @click="orderOpen = true"
      >
        <ArrowUpDown class="size-3.5" />
      </Button>
      <GitOrderDialog v-model:open="orderOpen" />
      <GitFileHistoryDialog
        v-if="fileHistory"
        v-model:open="fileHistoryOpen"
        :request="fileHistory"
      />
      <Button
        v-if="listShown"
        size="icon"
        variant="ghost"
        class="size-7"
        title="Read the repositories again"
        :disabled="gitStore.reading.value"
        @click="wsStore.gitRead()"
      >
        <RefreshCw class="size-3.5" />
      </Button>
      <SidebarToggle side="right" />
    </div>
    <div class="flex min-h-0 flex-1">
      <nav
        v-if="listShown"
        ref="repositoryList"
        class="flex w-56 shrink-0 flex-col gap-0.5 overflow-y-auto border-r p-2 outline-none"
        tabindex="-1"
        @keydown="moveWithArrows"
      >
        <LoadingRows
          v-if="!gitStore.repositories.value"
          label="Reading the repositories"
          :rows="4"
          two-lines
        />
        <p
          v-else-if="!listed.length"
          class="p-2 text-sm text-muted-foreground"
        >
          No repository.
        </p>
        <template
          v-for="(row, index) in listed"
          :key="row.id"
        >
          <button
            v-if="row.group !== null && row.group !== listed[index - 1]?.group"
            type="button"
            class="mt-2 flex items-center gap-1 rounded-sm px-1 py-0.5 text-left text-xs font-medium text-muted-foreground hover:text-foreground"
            :aria-expanded="!foldedGroups.includes(row.group)"
            @click="toggleGroup(row.group)"
          >
            <ChevronRight
              v-if="foldedGroups.includes(row.group)"
              class="size-3.5 shrink-0"
            />
            <ChevronDown
              v-else
              class="size-3.5 shrink-0"
            />
            <span class="min-w-0 truncate">{{ row.group }}</span>
          </button>
          <RouterLink
            v-if="row.group === null || !foldedGroups.includes(row.group) || row.id === current?.id"
            :to="repositoryRoute(row)"
            data-arrow-row
            :class="cn('flex flex-col gap-0.5 rounded-md border border-transparent px-2.5 py-1.5 hover:bg-accent/50', row.id === current?.id && 'border-border bg-accent', row.missing && 'opacity-60')"
            :data-repository="row.id"
          >
            <span class="flex min-w-0 items-center gap-1.5">
              <span
                class="min-w-0 flex-1 truncate text-sm"
                :title="row.name"
              >{{ row.name }}</span>
              <span
                v-if="dirty(row)"
                class="size-2 shrink-0 rounded-full bg-amber-500"
                title="Changes not committed"
              />
            </span>
            <span
              v-if="row.missing"
              class="truncate text-xs text-muted-foreground"
            >Missing on this machine</span>
            <span
              v-else-if="row.error"
              class="truncate text-xs text-destructive"
              :title="row.error"
            >{{ row.error }}</span>
            <span
              v-else
              class="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
            >
              <span
                v-if="row.limited"
                class="min-w-0 truncate"
              >{{ repositoryTabs(row).map(entry => entry.label).join(', ') }}</span>
              <template v-else>
                <GitBranch class="size-3 shrink-0" />
                <span
                  class="min-w-0 truncate"
                  :title="mainOf(row)?.branch"
                >{{ mainOf(row)?.branch || 'detached HEAD' }}</span>
                <span
                  v-if="mainOf(row)?.ahead"
                  class="flex shrink-0 items-center text-emerald-600"
                ><ArrowUp class="size-3" />{{ mainOf(row)?.ahead }}</span>
                <span
                  v-if="mainOf(row)?.behind"
                  class="flex shrink-0 items-center text-amber-600"
                ><ArrowDown class="size-3" />{{ mainOf(row)?.behind }}</span>
              </template>
              <span class="flex-1" />
              <template
                v-for="entry in badges(row)"
                :key="entry.key"
              >
                <span
                  class="flex shrink-0 items-center gap-0.5"
                  :title="`${entry.integration.name}: ${entry.count}`"
                >
                  <Icon
                    :icon="entry.integration.icon"
                    class="size-3"
                  />
                  <span :class="BADGE_COUNT_CLASS">{{ entry.count }}</span>
                </span>
              </template>
            </span>
          </RouterLink>
        </template>
      </nav>
      <LoadingRows
        v-if="!listShown && !gitStore.repositories.value"
        class="min-w-0 flex-1 p-4"
        label="Reading the repositories"
        two-lines
      />
      <main
        v-if="current"
        class="flex min-w-0 flex-1 flex-col"
      >
        <header class="shrink-0 px-4 pt-3">
          <div class="flex items-center gap-2">
            <h1
              class="min-w-0 flex-1 truncate text-lg font-semibold"
              :title="current.name"
            >
              {{ current.name }}
            </h1>
            <Button
              v-if="!current.missing && !current.limited"
              size="sm"
              variant="ghost"
              class="h-7 shrink-0 gap-1.5 text-xs"
              title="Make git faster on this repository"
              @click="optimizeOpen = true"
            >
              <Gauge class="size-3.5" />
              Optimize
            </Button>
          </div>
          <GitOptimizeDialog
            v-model:open="optimizeOpen"
            :repository="current"
          />
          <p
            class="truncate text-xs text-muted-foreground"
            :title="`${ownersOf(current)} ${current.path}`"
          >
            <template v-if="current.owners.length">
              {{ ownersOf(current) }} ·
            </template>{{ current.path }}
          </p>
          <div
            v-if="!current.missing"
            class="@container/forge-bar mt-2 flex items-center gap-1 border-b"
          >
            <nav class="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] @max-4xl/forge-bar:gap-0 [&::-webkit-scrollbar]:hidden">
              <RouterLink
                v-for="entry in tabs"
                :key="entry.name"
                :to="tabRoute(current.id, entry.name)"
                :class="cn('-mb-px flex shrink-0 items-center gap-1.5 border-b-2 border-transparent px-3 py-2 text-sm text-muted-foreground hover:text-foreground @max-4xl/forge-bar:px-2', tab === entry.name && 'border-foreground text-foreground')"
              >
                {{ entry.label }}
                <span
                  v-if="entry.kind && entry.items && tabCount(current, entry.kind) !== null"
                  class="rounded-full bg-muted px-1.5 text-[11px] tabular-nums text-muted-foreground"
                >{{ tabCount(current, entry.kind) }}</span>
              </RouterLink>
            </nav>
            <template v-if="forgeTab">
              <ForgeRefreshButton
                v-if="tab !== 'pipelines'"
                :state="forgeState"
              />
              <Button
                as-child
                size="icon"
                variant="ghost"
                class="size-7"
              >
                <a
                  :href="forgeTab.integration.url"
                  target="_blank"
                  rel="noopener"
                  :title="`Open on ${forgeTab.integration.provider?.label ?? 'the forge'}`"
                >
                  <ExternalLink class="size-3.5" />
                </a>
              </Button>
            </template>
          </div>
        </header>
        <section
          v-if="current.missing"
          class="m-4 flex max-w-xl flex-col items-start gap-3 rounded-lg border border-dashed p-4 text-sm"
        >
          <span class="flex items-center gap-2 font-medium">
            <FolderX class="size-4" />
            Missing on this machine
          </span>
          <span class="text-muted-foreground">The devtool expects it in <code class="break-all">{{ current.declared }}</code>.</span>
          <Button
            v-if="current.restore"
            size="sm"
            @click="restore(current)"
          >
            {{ current.restore.name }}
          </Button>
          <span
            v-else
            class="text-muted-foreground"
          >Add a <code>restore</code> command to its entry of <code>adt.git.repositories</code> to bring it back from here.</span>
        </section>
        <p
          v-else-if="current.error"
          class="m-4 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
        >
          {{ current.error }}
        </p>
        <KeepAlive
          v-else-if="tabs.some(entry => entry.name === tab) && (!forgeTab || forgeState)"
          :max="10"
          :exclude="['ForgeItemDetail', 'ForgeItemList', 'ForgeRepositoryPipelines']"
        >
          <GitCheckouts
            v-if="tab === 'checkouts'"
            :key="`checkouts:${current.id}`"
            :repository="current"
            @open-pull-request="item => router.push(tabRoute(current!.id, 'pulls', item))"
          />
          <GitTree
            v-else-if="tab === 'tree'"
            :key="`tree:${current.id}`"
            :repository="current"
          />
          <GitBranches
            v-else-if="tab === 'branches'"
            :key="`branches:${current.id}`"
            :repository="current"
            @open-pull-request="item => router.push(tabRoute(current!.id, 'pulls', item))"
            @open-pipelines="branch => router.push(branchPipelinesRoute(current!.id, branch))"
          />
          <GitStash
            v-else-if="tab === 'stash'"
            :key="`stash:${current.id}`"
            :repository="current"
          />
          <ForgeRepositoryPipelines
            v-else-if="forgeTab && tab === 'pipelines'"
            :key="`pipelines:${current.id}`"
            :repository="current.id"
            :integration="forgeTab.integration"
            :forge-key="forgeTab.key"
          />
          <ForgeItemDetail
            v-else-if="forgeTab && forgeState && number"
            :integration="forgeTab.integration"
            :place="{ ...forgeTab.place, repository: current.id }"
            :state="forgeState"
            :forge-key="forgeTab.key"
            :list-route="tabRoute(current.id, tab)"
            :number="Number(number)"
          />
          <ForgeItemList
            v-else-if="forgeTab && forgeState"
            :integration="forgeTab.integration"
            :place="{ ...forgeTab.place, repository: current.id }"
            :state="forgeState"
            :item-route="item => tabRoute(current!.id, tab, item)"
          />
        </KeepAlive>
      </main>
    </div>
  </div>
</template>
