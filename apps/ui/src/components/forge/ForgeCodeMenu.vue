<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import { CodeXml, FileDiff, FileDown, GitBranch, LoaderCircle } from '@lucide/vue'
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuSeparator, DropdownMenuTrigger } from 'reka-ui'
import type { GitRequestDownloadPayload } from '@appsys-sas/devtool-shared'
import Hint from '@/components/Hint.vue'
import ForgeCheckoutDialog from '@/components/forge/ForgeCheckoutDialog.vue'
import { Button } from '@/components/ui/button'
import { forgeRequestRef } from '@/lib/forge'
import gitStore, { forgeChangesKey, requestDownloadKey } from '@/stores/git'
import wsStore from '@/stores/ws'

const props = defineProps<{
  /** The integration the pull request belongs to, `<section>[/<project>]/<slug>`. */
  forgeKey: string
  /** The name of the forge. */
  provider: string | null
  number: number
  /** Its source branch. */
  branch: string
  /** Its last commit, null until it is read. */
  head: string | null
  /** Whether its source branch belongs to another repository. */
  fork: boolean
}>()

const emit = defineEmits<{
  /** Something failed, with why. */
  error: [message: string]
}>()

/** The class of the entries of the menu. */
const ITEM = 'flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none data-highlighted:bg-accent data-disabled:opacity-50'

const checkingOut = ref(false)
/** The branch the pull request merges into while the checkout is opened to resolve their conflicts, null otherwise. */
const resolvingInto = ref<string | null>(null)

/**
 * Opens the checkout of the pull request, which then merges the branch it merges into and opens their conflicts.
 * @param base The branch the pull request merges into.
 */
function resolveConflicts (base: string): void {
  resolvingInto.value = base
  checkingOut.value = true
}

const trigger = useTemplateRef<{ $el: HTMLElement }>('trigger')
/** The button opening the menu, which the menu is placed against, the hint around it holding the anchor otherwise. */
const triggerElement = computed(() => trigger.value?.$el)
/** The format asked of the server and not given yet, null when none is. */
const waiting = ref<'patch' | 'diff' | null>(null)

const repository = computed(() => gitStore.repositoryWithGit(props.forgeKey))
/** The changes of the whole pull request as its Files tab shows them, which give both ends of the patch and the diff. */
const changes = computed(() => gitStore.forgeChanges.value[forgeChangesKey(props.forgeKey, props.number, null)] ?? null)
/** Whether git can make the patch and the diff: a repository shows the pull requests and both ends are known. */
const downloadable = computed(() => repository.value !== null && Boolean(changes.value?.base && changes.value.head))

/**
 * Gives the patch or the diff the server made at the last commit, undefined before it answers.
 * @param format A patch or a diff.
 * @returns The address or why it was refused.
 */
function given (format: 'patch' | 'diff'): GitRequestDownloadPayload | undefined {
  const head = changes.value?.head
  return repository.value && head ? gitStore.requestDownloads.value[requestDownloadKey(repository.value.id, format, head)] : undefined
}

/**
 * Saves the patch or the diff served by the devtool under the number of the pull request.
 * @param address The address of the file.
 * @param format A patch or a diff.
 */
function save (address: string, format: 'patch' | 'diff'): void {
  const link = document.createElement('a')
  link.href = address
  link.download = `${props.provider === 'gitlab' ? 'mr' : 'pr'}-${props.number}.${format}`
  link.click()
}

/**
 * Downloads the patch or the diff of the pull request, git making it once the server is asked for it.
 * @param format A patch or a diff.
 */
function download (format: 'patch' | 'diff'): void {
  const base = changes.value?.base
  const head = changes.value?.head
  if (!repository.value || !base || !head) {
    return
  }
  gitStore.forgetRequestDownload(repository.value.id, format, head)
  waiting.value = format
  wsStore.gitRequestDownloadRead({ repository: repository.value.id, format, ref: forgeRequestRef(props.provider, props.number), base, head })
}

watch(() => (waiting.value ? given(waiting.value) : undefined), answer => {
  const format = waiting.value
  if (!answer || !format) {
    return
  }
  waiting.value = null
  if (answer.address) {
    save(answer.address, format)
  } else {
    emit('error', answer.error ?? `The ${format} could not be made`)
  }
})

defineExpose({ resolveConflicts })
</script>

<template>
  <DropdownMenuRoot>
    <Hint label="Code">
      <DropdownMenuTrigger as-child>
        <Button
          ref="trigger"
          size="icon"
          variant="outline"
          class="size-8"
          aria-label="Code"
        >
          <LoaderCircle
            v-if="waiting"
            class="size-4 animate-spin"
          />
          <CodeXml
            v-else
            class="size-4"
          />
        </Button>
      </DropdownMenuTrigger>
    </Hint>
    <DropdownMenuPortal>
      <DropdownMenuContent
        :reference="triggerElement"
        align="end"
        :side-offset="4"
        :collision-padding="8"
        class="z-50 min-w-60 rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
      >
        <DropdownMenuItem
          :class="ITEM"
          @select="resolvingInto = null; checkingOut = true"
        >
          <GitBranch class="size-4 text-muted-foreground" />
          Check out in the devtool…
        </DropdownMenuItem>
        <DropdownMenuSeparator class="my-1 h-px bg-border" />
        <DropdownMenuItem
          :class="ITEM"
          :disabled="!downloadable || waiting !== null"
          @select="download('patch')"
        >
          <FileDown class="size-4 text-muted-foreground" />
          Download patch
        </DropdownMenuItem>
        <DropdownMenuItem
          :class="ITEM"
          :disabled="!downloadable || waiting !== null"
          @select="download('diff')"
        >
          <FileDiff class="size-4 text-muted-foreground" />
          Download diff
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </DropdownMenuRoot>
  <ForgeCheckoutDialog
    v-model:open="checkingOut"
    :forge-key="forgeKey"
    :provider="provider"
    :number="number"
    :branch="branch"
    :head="head"
    :fork="fork"
    :merge="resolvingInto"
  />
</template>
