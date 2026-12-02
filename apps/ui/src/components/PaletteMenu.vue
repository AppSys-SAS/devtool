<script setup lang="ts">
import { computed } from 'vue'
import { Check, Monitor, Moon, Palette, Sun } from '@lucide/vue'
import { DropdownMenuContent, DropdownMenuGroup, DropdownMenuItemIndicator, DropdownMenuLabel, DropdownMenuPortal, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuRoot, DropdownMenuTrigger } from 'reka-ui'
import { Button } from '@/components/ui/button'
import appearanceStore from '@/stores/appearance'

/** The names of the modes, as the buttons say them. */
const MODE_NAMES = { auto: 'Auto', light: 'Light', dark: 'Dark' }

const imposed = computed(() => appearanceStore.imposedMode.value)
const shownName = computed(() => appearanceStore.families.value.flatMap(family => family.palettes).find(palette => palette.slug === appearanceStore.palette.value)?.name ?? '')
const modeTitle = computed(() => (imposed.value
  ? `${shownName.value} sets the ${imposed.value} mode`
  : `Mode: ${MODE_NAMES[appearanceStore.chosenMode.value]}`))
const modeIcon = computed(() => {
  const mode = imposed.value ?? appearanceStore.chosenMode.value
  return mode === 'auto' ? Monitor : mode === 'light' ? Sun : Moon
})

/**
 * Shows the palette picked in the menu.
 * @param slug The palette, reka giving any value its items hold.
 */
function choose (slug: unknown): void {
  if (typeof slug === 'string') {
    appearanceStore.choose(slug)
  }
}

/**
 * Gives the keyboard to the palette shown when the menu opens, scrolling the menu to it.
 * @param event The focus the menu is about to take, on its content.
 */
function focusShown (event: Event): void {
  const shown = event.target instanceof HTMLElement ? event.target.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]') : null
  if (shown) {
    event.preventDefault()
    shown.focus()
  }
}
</script>

<template>
  <span
    class="flex shrink-0"
    :title="modeTitle"
  >
    <Button
      size="icon"
      variant="ghost"
      class="size-8"
      :aria-label="modeTitle"
      :disabled="imposed !== null"
      @click="appearanceStore.toggleMode()"
    >
      <component
        :is="modeIcon"
        class="size-3.5"
      />
    </Button>
  </span>
  <DropdownMenuRoot>
    <DropdownMenuTrigger as-child>
      <Button
        size="icon"
        variant="ghost"
        class="size-8 shrink-0"
        :title="`Palette: ${shownName}`"
        :aria-label="`Palette: ${shownName}`"
      >
        <Palette class="size-3.5" />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuPortal>
      <DropdownMenuContent
        side="top"
        align="end"
        :side-offset="4"
        :collision-padding="8"
        class="z-50 max-h-(--reka-dropdown-menu-content-available-height) min-w-56 overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
        @open-auto-focus="focusShown"
      >
        <DropdownMenuRadioGroup
          :model-value="appearanceStore.palette.value"
          @update:model-value="choose"
        >
          <DropdownMenuGroup
            v-for="family in appearanceStore.families.value"
            :key="family.name"
          >
            <DropdownMenuLabel class="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">
              {{ family.name }}
            </DropdownMenuLabel>
            <DropdownMenuRadioItem
              v-for="palette in family.palettes"
              :key="palette.slug"
              :value="palette.slug"
              class="relative flex cursor-pointer items-center gap-2 rounded-sm py-1.5 pr-2 pl-7 text-sm outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
            >
              <DropdownMenuItemIndicator class="absolute left-2 inline-flex items-center">
                <Check class="size-3.5" />
              </DropdownMenuItemIndicator>
              <span class="min-w-0 flex-1 truncate">{{ palette.name }}</span>
              <span
                v-if="palette.mode"
                class="flex items-center gap-1 text-xs text-muted-foreground"
              >
                <component
                  :is="palette.mode === 'light' ? Sun : Moon"
                  class="size-3"
                />
                {{ MODE_NAMES[palette.mode] }}
              </span>
            </DropdownMenuRadioItem>
          </DropdownMenuGroup>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </DropdownMenuRoot>
</template>
