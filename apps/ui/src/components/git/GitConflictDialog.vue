<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { DialogContent, DialogDescription, DialogOverlay, DialogRoot, DialogTitle } from 'reka-ui'
import { CircleCheck, RotateCw, X } from '@lucide/vue'
import type { AgentDefinition, GitCheckoutPayload, GitRepositoryPayload } from '@appsys-sas/devtool-shared'
import { isConflict } from '@appsys-sas/devtool-shared'
import AgentButton from '@/components/agents/AgentButton.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import GitActionLine from '@/components/git/GitActionLine.vue'
import GitConflictPanes from '@/components/git/GitConflictPanes.vue'
import GitRefusal from '@/components/git/GitRefusal.vue'
import LoadingRows from '@/components/LoadingRows.vue'
import { Button } from '@/components/ui/button'
import { DialogPortal } from '@/components/ui/dialog'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { isTextOrNull, useKeptState } from '@/composables/useKeptState'
import { startAgent } from '@/lib/agents'
import { cn } from '@/lib/utils'
import gitStore, { checkoutKey } from '@/stores/git'
import wsStore from '@/stores/ws'

const props = defineProps<{
  repository: GitRepositoryPayload
  checkout: GitCheckoutPayload
}>()

const open = defineModel<boolean>('open', { required: true })

/** The file in conflict shown, kept for the session of the browser tab. */
const selected = useKeptState(() => `git-conflicts:${JSON.stringify([props.repository.id, props.checkout.path])}:file`, () => null, isTextOrNull)
/** Counts the readings of the file shown, its editors made again at each. */
const reading = ref(0)
const abortOpen = ref(false)
const skipOpen = ref(false)
/** The agent asked to start, waiting for its prompt. */
const pendingAgent = ref<AgentDefinition | null>(null)
/** Gives up waiting for the prompt of the agent started last. */
let promptTimer: ReturnType<typeof setTimeout> | undefined
const agentError = ref<string | null>(null)
/** Whether the result of the file shown differs from the file read, lost by leaving it. */
const dirty = ref(false)
/** What leaving the file shown does, once confirmed. */
const leaving = ref<(() => void) | null>(null)
const leaveOpen = ref(false)

/** How long the prompt of an agent may take to come before the agent is given up. */
const PROMPT_WAIT_MS = 15000

const files = computed(() => props.checkout.changes.filter(isConflict))
const conflict = computed(() => (selected.value ? gitStore.conflicts.value[checkoutKey(props.checkout.path, selected.value)] ?? null : null))
const busy = computed(() => props.checkout.action?.status === 'running')
const operation = computed(() => props.checkout.operation)
const name = computed(() => (props.checkout.main ? 'Main folder' : props.checkout.path.split('/').pop() ?? props.checkout.path))
const title = computed(() => (operation.value ? `${operation.value.charAt(0).toUpperCase()}${operation.value.slice(1)} in progress` : 'Conflicts in the checkout'))

/**
 * Reads again the versions of the file shown, what was picked in the file left behind dropped; they are asked for once
 * the connection to the server is ready.
 */
function read (): void {
  dirty.value = false
  if (!selected.value) {
    return
  }
  gitStore.forgetConflict(props.checkout.path, selected.value)
  if (wsStore.ready.value) {
    wsStore.gitConflictRead(props.repository.id, props.checkout.path, selected.value)
  }
  reading.value++
}

watch(wsStore.ready, ready => {
  if (ready && open.value && !conflict.value) {
    read()
  }
})

/**
 * Leaves the file shown, once confirmed when its result would be lost.
 * @param leave What leaving does.
 */
function guard (leave: () => void): void {
  if (dirty.value) {
    leaving.value = leave
    leaveOpen.value = true
  } else {
    leave()
  }
}

/**
 * Leaves the file shown as confirmed.
 */
function leave (): void {
  const action = leaving.value
  leaving.value = null
  dirty.value = false
  action?.()
}

/**
 * Closes the tool, once confirmed when a result would be lost, never on an Escape meant for an editor.
 * @param event The key pressed, for Escape.
 */
function close (event?: KeyboardEvent): void {
  event?.preventDefault()
  if (!(event?.target instanceof Element && event.target.closest('.monaco-editor'))) {
    guard(() => {
      open.value = false
    })
  }
}

watch(open, isOpen => {
  if (isOpen) {
    selected.value = files.value.find(change => change.path === selected.value)?.path ?? files.value[0]?.path ?? null
    read()
  }
}, { immediate: true })

watch(files, list => {
  if (open.value && !list.some(change => change.path === selected.value)) {
    selected.value = list[0]?.path ?? null
    read()
  }
})

/**
 * Shows a file in conflict.
 * @param path The path of the file.
 */
function select (path: string): void {
  if (path !== selected.value) {
    guard(() => {
      selected.value = path
      read()
    })
  }
}

/**
 * Resolves the file shown, a content being written only while the file is still the one it was built from.
 * @param take With the content given, one side as it is, or by deleting it.
 * @param content The content, for `content`.
 * @param seen The fingerprint of the file the result was built from.
 */
function resolve (take: 'content' | 'ours' | 'theirs' | 'delete', content: string, seen: string | null): void {
  if (selected.value) {
    wsStore.gitRun({ repository: props.repository.id, checkout: props.checkout.path, action: 'conflictResolve', path: selected.value, take, content, seen })
  }
}

/**
 * Ends, abandons, or goes on past the current commit of the operation in conflict.
 * @param action Continue, abort or skip.
 */
function run (action: 'conflictAbort' | 'conflictContinue' | 'conflictSkip'): void {
  wsStore.gitRun({ repository: props.repository.id, checkout: props.checkout.path, action })
}

/**
 * Starts an agent resolving every conflict of the checkout, once its prompt is read.
 * @param agent The agent.
 */
function startResolver (agent: AgentDefinition): void {
  agentError.value = null
  pendingAgent.value = agent
  gitStore.forgetConflictPrompt(props.checkout.path)
  wsStore.gitConflictPromptRead(props.repository.id, props.checkout.path)
  clearTimeout(promptTimer)
  promptTimer = setTimeout(() => {
    pendingAgent.value = null
    agentError.value = 'The prompt of the agent did not come: start it again.'
  }, PROMPT_WAIT_MS)
}

onBeforeUnmount(() => clearTimeout(promptTimer))
watch(() => gitStore.conflictPrompts.value[props.checkout.path], payload => {
  const agent = pendingAgent.value
  if (!payload || !agent) {
    return
  }
  clearTimeout(promptTimer)
  pendingAgent.value = null
  if (payload.prompt === null) {
    agentError.value = payload.error
    return
  }
  startAgent(agent, { projectSlug: null, directorySlug: null, path: props.checkout.path, repository: props.repository.id, checkout: props.checkout.path }, payload.prompt, `Resolve conflicts · ${name.value}`)
})
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="fixed inset-0 z-50 bg-black/50" />
      <DialogContent
        class="fixed inset-6 z-50 flex min-h-0 flex-col gap-3 rounded-lg border bg-background p-4 shadow-lg"
        data-git-conflicts
        @escape-key-down="close"
        @pointer-down-outside="event => event.preventDefault()"
        @focus-outside="event => event.preventDefault()"
      >
        <div class="flex shrink-0 flex-wrap items-start gap-2">
          <div class="min-w-0 flex-1">
            <DialogTitle class="text-base font-semibold">
              {{ title }} · {{ name }}
            </DialogTitle>
            <DialogDescription class="text-xs text-muted-foreground">
              {{ files.length ? `${files.length} ${files.length === 1 ? 'file' : 'files'} in conflict.` : 'Every conflict is resolved.' }}
              <template v-if="operation">
                {{ operation === 'merge' ? 'Continue commits the merge.' : `Continue goes on with the ${operation}.` }} Abort brings the checkout back to how it was before.
              </template>
              <template v-else>
                The files resolved stay changed in the checkout; a stash applied is kept.
              </template>
            </DialogDescription>
          </div>
          <AgentButton
            v-if="files.length"
            label="Resolve with AI"
            icon="lucide:sparkles"
            :compact="false"
            @start="startResolver"
          />
          <Button
            v-if="operation"
            size="sm"
            variant="outline"
            class="h-7 px-2 text-xs text-destructive"
            :disabled="busy"
            @click="abortOpen = true"
          >
            Abort
          </Button>
          <Button
            v-if="operation && operation !== 'merge'"
            size="sm"
            variant="outline"
            class="h-7 px-2 text-xs"
            :disabled="busy"
            :title="`Leave out the commit the ${operation} stopped on, its changes dropped, and go on`"
            @click="skipOpen = true"
          >
            Skip
          </Button>
          <Button
            v-if="operation"
            size="sm"
            class="h-7 gap-1 px-2.5 text-xs"
            :disabled="busy || files.length > 0"
            :title="files.length ? 'Resolve every file first' : `Continue the ${operation}`"
            @click="run('conflictContinue')"
          >
            Continue
          </Button>
          <Button
            size="icon"
            variant="ghost"
            class="size-7"
            title="Close"
            @click="close()"
          >
            <X class="size-4" />
          </Button>
        </div>
        <GitActionLine
          v-if="checkout.action"
          :action="checkout.action"
          @stop="wsStore.gitAction(repository.id, checkout.path, true)"
          @dismiss="wsStore.gitAction(repository.id, checkout.path, false)"
        />
        <GitRefusal
          :repository="repository.id"
          :checkout="checkout.path"
        />
        <p
          v-if="agentError || pendingAgent"
          :class="cn('shrink-0 text-xs', agentError ? 'text-destructive' : 'text-muted-foreground')"
        >
          {{ agentError ?? 'Starting the agent…' }}
        </p>
        <ResizablePanelGroup
          v-if="files.length"
          direction="horizontal"
          auto-save-id="git-conflict-files"
          class="min-h-0 flex-1"
        >
          <ResizablePanel
            :default-size="18"
            :min-size="10"
          >
            <ul class="h-full space-y-0.5 overflow-y-auto pr-2">
              <li
                v-for="change in files"
                :key="change.path"
              >
                <button
                  type="button"
                  :class="cn('flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs hover:bg-accent/60', change.path === selected && 'bg-accent')"
                  :title="change.path"
                  @click="select(change.path)"
                >
                  <span class="shrink-0 font-mono text-amber-600">{{ change.status }}</span>
                  <span class="truncate">{{ change.path }}</span>
                </button>
              </li>
            </ul>
          </ResizablePanel>
          <ResizableHandle />
          <ResizablePanel
            :default-size="82"
            :min-size="40"
            class="flex min-h-0 min-w-0 flex-col gap-2 pl-2"
          >
            <div
              v-if="!conflict || conflict.error"
              class="flex shrink-0 items-center gap-2 text-xs"
            >
              <span class="truncate font-mono">{{ selected }}</span>
              <Button
                size="icon"
                variant="ghost"
                class="size-6"
                title="Read the file again"
                @click="read"
              >
                <RotateCw class="size-3.5" />
              </Button>
            </div>
            <p
              v-if="conflict?.error"
              class="text-sm text-destructive"
            >
              {{ conflict.error }}
            </p>
            <GitConflictPanes
              v-else-if="conflict"
              :key="`${conflict.path}:${reading}:${conflict.seen ?? ''}`"
              :conflict="conflict"
              :operation="operation"
              :busy="busy"
              @resolve="resolve"
              @reload="guard(read)"
              @dirty="value => dirty = value"
            />
            <LoadingRows
              v-else
              label="Reading the file"
              :rows="14"
              dense
            />
          </ResizablePanel>
        </ResizablePanelGroup>
        <div
          v-else
          class="flex flex-1 flex-col items-center justify-center gap-2 text-sm text-muted-foreground"
        >
          <CircleCheck class="size-8 text-valid" />
          <p>{{ operation ? `No conflict left: continue the ${operation}, or abort it.` : 'No conflict left.' }}</p>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
  <ConfirmDialog
    v-model:open="leaveOpen"
    title="Leave this file"
    confirm-label="Leave it"
    @confirm="leave"
  >
    <p>What you picked and typed in the result of {{ selected }} is lost: it is not written until you mark it resolved.</p>
  </ConfirmDialog>
  <ConfirmDialog
    v-model:open="abortOpen"
    :title="`Abort the ${operation ?? 'operation'}`"
    confirm-label="Abort"
    @confirm="run('conflictAbort')"
  >
    <p>The checkout goes back to how it was before the {{ operation }}: the files resolved so far are lost.</p>
  </ConfirmDialog>
  <ConfirmDialog
    v-model:open="skipOpen"
    title="Skip this commit"
    confirm-label="Skip"
    @confirm="run('conflictSkip')"
  >
    <p>The {{ operation }} leaves out the commit it stopped on and goes on with the next: its changes, and the files resolved for it, are dropped.</p>
  </ConfirmDialog>
</template>
