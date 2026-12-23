<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, Copy, Ellipsis, ExternalLink, FileCode } from '@lucide/vue'
import type { ForgeCommit } from '@appsys-sas/devtool-shared'
import Hint from '@/components/Hint.vue'
import LoadingRows from '@/components/LoadingRows.vue'
import GitAuthorAvatar from '@/components/git/GitAuthorAvatar.vue'
import GitCommitAuthor from '@/components/git/GitCommitAuthor.vue'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { isStringList, useKeptState } from '@/composables/useKeptState'
import { FORGE_CHECK_STATES } from '@/lib/forge'
import { formatRelativeDate } from '@/lib/format'
import { shortHash } from '@/lib/git'
import gitStore, { forgeChangesKey } from '@/stores/git'

const props = defineProps<{
  /** The integration the pull request belongs to, `<section>[/<project>]/<slug>`. */
  forgeKey: string
  number: number
}>()

const emit = defineEmits<{
  /** Asks for the files a commit changes to be shown. */
  browse: [hash: string]
}>()

const read = computed(() => gitStore.forgeChanges.value[forgeChangesKey(props.forgeKey, props.number, null)] ?? null)

/** The commits by the day they were made, the newest day and commit first. */
const days = computed(() => {
  const found = new Map<string, ForgeCommit[]>()
  for (const commit of [...(read.value?.commits ?? [])].reverse()) {
    const day = new Date(commit.date).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
    found.set(day, [...(found.get(day) ?? []), commit])
  }
  return [...found.entries()].map(([day, commits]) => ({ day, commits }))
})

/** The hashes of the commits whose whole message is shown, kept for the pull request. */
const openedHashes = useKeptState(() => `forge-commits-opened:${props.forgeKey}#${props.number}`, () => [], isStringList)
const opened = computed(() => new Set(openedHashes.value))
/** The hash of the commit just copied, null when none. */
const copied = ref<string | null>(null)

/**
 * Shows or hides the whole message of a commit.
 * @param hash The hash of the commit.
 */
function toggle (hash: string): void {
  openedHashes.value = opened.value.has(hash) ? openedHashes.value.filter(entry => entry !== hash) : [...openedHashes.value, hash]
}

/**
 * Copies the whole hash of a commit, telling it was copied for a moment.
 * @param hash The hash of the commit.
 */
async function copy (hash: string): Promise<void> {
  await navigator.clipboard.writeText(hash)
  copied.value = hash
  setTimeout(() => {
    if (copied.value === hash) {
      copied.value = null
    }
  }, 1500)
}
</script>

<template>
  <LoadingRows
    v-if="!read"
    label="Reading the commits"
    :rows="4"
    icon
  />
  <p
    v-else-if="read.error"
    class="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
  >
    {{ read.error }}
  </p>
  <p
    v-else-if="!days.length"
    class="text-sm text-muted-foreground"
  >
    No commits.
  </p>
  <div
    v-else
    class="space-y-5"
  >
    <section
      v-for="group in days"
      :key="group.day"
      class="space-y-2"
    >
      <h3 class="text-sm font-medium text-muted-foreground">
        Commits on {{ group.day }}
      </h3>
      <ol class="divide-y rounded-lg border bg-card">
        <li
          v-for="commit in group.commits"
          :key="commit.hash"
          class="flex items-start gap-3 px-4 py-3"
        >
          <GitAuthorAvatar
            class="mt-0.5 shrink-0"
            :name="commit.author"
            :email="commit.author"
            :url="commit.avatarUrl"
            :size="28"
            :data-forge-user="commit.username"
          />
          <div class="min-w-0 flex-1 space-y-1">
            <div class="flex items-start gap-1.5">
              <p class="min-w-0 text-sm font-medium break-words">
                {{ commit.subject }}
              </p>
              <Hint
                v-if="commit.body"
                :label="opened.has(commit.hash) ? 'Hide the message' : 'Show the whole message'"
              >
                <button
                  type="button"
                  class="mt-0.5 inline-flex shrink-0 rounded-sm bg-muted px-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                  :aria-expanded="opened.has(commit.hash)"
                  aria-label="Show the whole message"
                  @click="toggle(commit.hash)"
                >
                  <Ellipsis class="size-3.5" />
                </button>
              </Hint>
            </div>
            <p class="text-xs text-muted-foreground">
              <GitCommitAuthor
                class="text-foreground"
                :repository="gitStore.repositoryShowing(forgeKey)?.id ?? null"
                :commit="commit"
              /> authored {{ formatRelativeDate(new Date(commit.date).toISOString()) }}
            </p>
            <pre
              v-if="commit.body && opened.has(commit.hash)"
              class="mt-2 font-mono text-xs whitespace-pre-wrap text-muted-foreground"
            >{{ commit.body }}</pre>
          </div>
          <div class="flex shrink-0 items-center gap-1.5">
            <Badge
              v-if="commit.verified !== null"
              variant="outline"
              :class="commit.verified ? 'border-emerald-600/40 text-emerald-700 dark:text-emerald-400' : 'text-muted-foreground'"
            >
              {{ commit.verified ? "Verified" : "Unverified" }}
            </Badge>
            <Hint
              v-if="commit.checks"
              :label="FORGE_CHECK_STATES[commit.checks].label"
            >
              <component
                :is="FORGE_CHECK_STATES[commit.checks].icon"
                class="size-4"
                :class="FORGE_CHECK_STATES[commit.checks].class"
              />
            </Hint>
            <span class="ml-1 flex items-center rounded-md border">
              <code class="px-1.5 font-mono text-xs">{{ shortHash(commit.hash) }}</code>
              <Hint :label="copied === commit.hash ? 'Copied' : 'Copy the hash of the commit'">
                <button
                  type="button"
                  class="inline-flex border-l p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                  aria-label="Copy the hash of the commit"
                  @click="copy(commit.hash)"
                >
                  <component
                    :is="copied === commit.hash ? Check : Copy"
                    class="size-3.5"
                  />
                </button>
              </Hint>
            </span>
            <Hint label="Browse the files of the commit">
              <Button
                size="icon"
                variant="ghost"
                class="size-7"
                aria-label="Browse the files of the commit"
                :disabled="!commit.parents.length"
                @click="emit('browse', commit.hash)"
              >
                <FileCode class="size-4" />
              </Button>
            </Hint>
            <Hint
              v-if="commit.url"
              label="Open the commit on the forge"
            >
              <Button
                as="a"
                size="icon"
                variant="ghost"
                class="size-7"
                :href="commit.url"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Open the commit on the forge"
              >
                <ExternalLink class="size-4" />
              </Button>
            </Hint>
          </div>
        </li>
      </ol>
    </section>
  </div>
</template>
