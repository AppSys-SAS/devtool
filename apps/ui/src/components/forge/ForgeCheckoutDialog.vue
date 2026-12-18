<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Copy, LoaderCircle } from '@lucide/vue'
import { DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogRoot, DialogTitle } from 'reka-ui'
import { WORKTREES_FOLDER_NAME } from '@appsys-sas/devtool-shared'
import GitActionLine from '@/components/git/GitActionLine.vue'
import { Button, buttonVariants } from '@/components/ui/button'
import { DialogPortal } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { forgeRequestRef } from '@/lib/forge'
import gitStore, { checkoutKey } from '@/stores/git'
import wsStore from '@/stores/ws'

const props = defineProps<{
  /** The integration the pull request belongs to, `<section>[/<project>]/<slug>`. */
  forgeKey: string
  /** The name of the forge, which gives the reference it keeps of the pull request. */
  provider: string | null
  number: number
  /** Its source branch, the local branch checked out. */
  branch: string
  /** Its last commit, null until it is read. */
  head: string | null
  /** Whether its source branch belongs to another repository. */
  fork: boolean
}>()

const open = defineModel<boolean>('open', { default: false })

const where = ref<'main' | 'worktree'>('main')
/** The local branch checked out, the source branch by default, another name for a fork whose branch name is taken. */
const localBranch = ref('')
const name = ref('')
/** What copying the commands gave: copied, or why the clipboard refused them; null before any copy. */
const copied = ref<string | null>(null)
/** Whether the checkout was asked for since the dialog opened, its outcome then shown. */
const started = ref(false)

const repository = computed(() => gitStore.repositoryShowing(props.forgeKey))
const main = computed(() => repository.value?.checkouts.find(checkout => checkout.main) ?? null)
const requestRef = computed(() => forgeRequestRef(props.provider, props.number))
/** The checkout the branch is checked out in once done: the main working tree, or the new worktree. */
const target = computed(() => {
  if (!repository.value || !main.value) {
    return null
  }
  return where.value === 'main' ? main.value : repository.value.checkouts.find(checkout => checkout.path === `${repository.value?.path}/${WORKTREES_FOLDER_NAME}/${name.value.trim()}`) ?? null
})
const refused = computed(() => (started.value && repository.value && main.value ? gitStore.results.value[checkoutKey(repository.value.id, main.value.path)] ?? null : null))
const running = computed(() => main.value?.action?.status === 'running')
/** Whether the branch there holds commits the pull request does not, so that it is only moved forward by a pull. */
const diverged = computed(() => started.value && main.value?.action?.status === 'failed' && main.value.action.output.includes('Not possible to fast-forward'))
const commands = computed(() => [
  `git fetch origin ${requestRef.value}`,
  `git switch -c ${localBranch.value.trim() || props.branch} FETCH_HEAD`,
  props.provider === 'gitlab' ? `# or: glab mr checkout ${props.number}` : `# or: gh pr checkout ${props.number}`
].join('\n'))

watch(open, value => {
  if (value) {
    where.value = 'main'
    localBranch.value = props.branch
    name.value = props.branch.replaceAll('/', '-')
    started.value = false
    copied.value = null
  }
})

/**
 * Checks out the last commit of the pull request where it was chosen, its outcome shown below.
 */
function checkout (): void {
  if (!repository.value || !main.value || !props.head) {
    return
  }
  started.value = true
  wsStore.gitRun({
    repository: repository.value.id,
    checkout: main.value.path,
    action: 'requestCheckout',
    ref: requestRef.value,
    head: props.head,
    branch: localBranch.value.trim(),
    fork: props.fork,
    worktree: where.value === 'worktree' ? name.value.trim() : null
  })
}

/**
 * Pulls the branch checked out where it was chosen, merging or rebasing it onto the branch it follows.
 * @param mode How its commits and those of the branch it follows are put together.
 */
function pull (mode: 'merge' | 'rebase'): void {
  if (repository.value && target.value) {
    wsStore.gitRun({ repository: repository.value.id, checkout: target.value.path, action: 'pull', mode })
  }
}

/**
 * Copies the commands checking the pull request out by hand.
 */
async function copyCommands (): Promise<void> {
  try {
    await navigator.clipboard.writeText(commands.value)
    copied.value = 'Copied'
  } catch (error) {
    copied.value = `Could not copy: ${error instanceof Error ? error.message : String(error)}`
  }
}
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50" />
      <DialogContent
        class="bg-background data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed top-1/2 left-1/2 z-50 grid max-h-[calc(100dvh-2rem)] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto rounded-lg border p-6 shadow-lg sm:max-w-lg"
      >
        <DialogTitle class="text-lg font-semibold">
          Check out <code class="font-mono text-base">{{ branch }}</code>
        </DialogTitle>
        <DialogDescription class="text-sm text-muted-foreground">
          The devtool fetches the last commit of the {{ provider === "gitlab" ? "merge request" : "pull request" }} and checks it out on the local branch{{ fork ? ", which follows nothing as it comes from a fork" : "" }}.
        </DialogDescription>
        <p
          v-if="!repository || !main"
          class="rounded-md border border-dashed p-3 text-sm text-muted-foreground"
        >
          No repository of the devtool shows these {{ provider === "gitlab" ? "merge requests" : "pull requests" }}: check it out with the commands below.
        </p>
        <form
          v-else
          class="space-y-3 text-sm"
          @submit.prevent="checkout"
        >
          <label class="flex flex-col gap-1.5">
            <span class="text-xs text-muted-foreground">Local branch</span>
            <Input
              v-model="localBranch"
              class="h-8 font-mono text-xs"
            />
          </label>
          <label class="flex items-start gap-2">
            <input
              v-model="where"
              type="radio"
              value="main"
              class="mt-1"
            >
            <span>
              Switch the main folder
              <span class="block text-xs text-muted-foreground">
                Now on {{ main.branch || "a detached commit" }}{{ main.changes.length ? `, with ${main.changes.length} uncommitted change${main.changes.length === 1 ? "" : "s"} git keeps when they touch other files` : "" }}.
              </span>
            </span>
          </label>
          <label class="flex items-start gap-2">
            <input
              v-model="where"
              type="radio"
              value="worktree"
              class="mt-1"
            >
            <span class="min-w-0 flex-1">
              In a new worktree
              <Input
                v-if="where === 'worktree'"
                v-model="name"
                class="mt-1.5 h-8 font-mono text-xs"
                aria-label="Name of the worktree"
              />
            </span>
          </label>
          <div class="flex justify-end gap-2">
            <DialogClose :class="buttonVariants({ variant: 'ghost', size: 'sm' })">
              Close
            </DialogClose>
            <Button
              type="submit"
              size="sm"
              class="gap-1.5"
              :disabled="!head || running || !localBranch.trim() || (where === 'worktree' && !name.trim())"
            >
              <LoaderCircle
                v-if="running"
                class="size-3.5 animate-spin"
              />
              Check out
            </Button>
          </div>
          <p
            v-if="refused"
            class="text-xs text-destructive"
          >
            {{ refused }}
          </p>
          <GitActionLine
            v-if="started && main.action"
            :action="main.action"
            @stop="wsStore.gitAction(repository.id, main.path, true)"
            @dismiss="wsStore.gitAction(repository.id, main.path, false)"
          />
          <div
            v-if="diverged"
            class="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs"
          >
            <p>{{ localBranch }} holds commits the {{ provider === "gitlab" ? "merge request" : "pull request" }} does not: it was not moved.</p>
            <div
              v-if="!fork && target"
              class="flex gap-2"
            >
              <Button
                type="button"
                size="sm"
                variant="outline"
                class="h-7"
                @click="pull('merge')"
              >
                Pull with a merge
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                class="h-7"
                @click="pull('rebase')"
              >
                Pull with a rebase
              </Button>
            </div>
          </div>
        </form>
        <div class="space-y-1.5">
          <div class="flex items-center justify-between text-xs text-muted-foreground">
            <span>Or by hand</span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              class="h-6 gap-1.5 px-2 text-xs"
              @click="copyCommands"
            >
              <Copy class="size-3.5" />
              {{ copied === "Copied" ? "Copied" : "Copy" }}
            </Button>
          </div>
          <p
            v-if="copied && copied !== 'Copied'"
            class="text-xs text-destructive"
          >
            {{ copied }}
          </p>
          <pre class="overflow-x-auto rounded-md bg-muted/50 p-3 font-mono text-xs">{{ commands }}</pre>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
