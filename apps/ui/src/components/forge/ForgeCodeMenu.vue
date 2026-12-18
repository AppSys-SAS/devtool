<script setup lang="ts">
import { ref } from 'vue'
import { ChevronDown, GitBranch } from '@lucide/vue'
import { DropdownMenuContent, DropdownMenuItem, DropdownMenuPortal, DropdownMenuRoot, DropdownMenuTrigger } from 'reka-ui'
import ForgeCheckoutDialog from '@/components/forge/ForgeCheckoutDialog.vue'
import { Button } from '@/components/ui/button'

defineProps<{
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

/** The class of the entries of the menu. */
const ITEM = 'flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none data-highlighted:bg-accent'

const checkingOut = ref(false)
</script>

<template>
  <DropdownMenuRoot>
    <DropdownMenuTrigger as-child>
      <Button
        size="sm"
        variant="outline"
        class="h-8 gap-1.5"
      >
        Code
        <ChevronDown class="size-3.5 opacity-60" />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuPortal>
      <DropdownMenuContent
        align="end"
        :side-offset="4"
        :collision-padding="8"
        class="z-50 min-w-60 rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
      >
        <DropdownMenuItem
          :class="ITEM"
          @select="checkingOut = true"
        >
          <GitBranch class="size-4 text-muted-foreground" />
          Check out in the devtool…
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
  />
</template>
