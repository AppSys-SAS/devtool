<script setup lang="ts">
import { computed } from 'vue'
import { Eye, EyeOff } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import type { GitRefKind, GitRefVisibilityState } from '@/composables/useGitRefVisibility'
import { cn } from '@/lib/utils'

const props = defineProps<{
  /** The visibility of the references of the repository. */
  state: GitRefVisibilityState
  /** The kind of the reference. */
  kind: GitRefKind
  /** Its name. */
  name: string
}>()

const hidden = computed(() => props.state.isHidden(props.kind, props.name))
const byGroup = computed(() => hidden.value && props.state.isHiddenByGroup(props.kind, props.name))
</script>

<template>
  <Button
    size="icon"
    variant="ghost"
    :class="cn('size-6 shrink-0', !hidden && 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100', byGroup && 'cursor-default opacity-50')"
    :aria-disabled="byGroup"
    :title="byGroup ? 'Hidden with its whole group, shown again from the Branches filter of the Tree' : hidden ? `Show ${name} in the history` : `Hide ${name} in the history`"
    :aria-label="hidden ? `Show ${name} in the history` : `Hide ${name} in the history`"
    :aria-pressed="hidden"
    data-ref-visibility
    @click.stop="!byGroup && state.setHidden(kind, name, !hidden)"
    @keydown.enter.stop
    @keydown.space.stop
  >
    <EyeOff
      v-if="hidden"
      class="size-3.5"
    />
    <Eye
      v-else
      class="size-3.5"
    />
  </Button>
</template>
