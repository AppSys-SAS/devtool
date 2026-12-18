<script setup lang="ts">
import type { Component } from 'vue'
import { ChevronRight } from '@lucide/vue'
import { ContextMenuContent, ContextMenuItem, ContextMenuPortal, ContextMenuRoot, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger, ContextMenuTrigger } from 'reka-ui'
import MenuLabel from '@/components/MenuLabel.vue'
import { cn } from '@/lib/utils'

/** An entry of a menu running an action, or a separator. */
export type ContextMenuAction
  = | { label: string, icon?: Component, destructive?: boolean, disabled?: boolean, run: () => void }
    | 'separator'

/** An entry of the menu, a separator, or a submenu of actions. */
export type ContextMenuEntry
  = | ContextMenuAction
    | { label: string, icon?: Component, disabled?: boolean, entries: ContextMenuAction[] }

defineProps<{
  /** The entries, in order; none leaves the menu of the browser. */
  entries: ContextMenuEntry[]
}>()

const ITEM_CLASS = 'flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground'
const CONTENT_CLASS = 'z-50 min-w-44 max-w-[28rem] rounded-md border bg-popover p-1 text-popover-foreground shadow-md'
</script>

<template>
  <ContextMenuRoot>
    <ContextMenuTrigger
      as-child
      :disabled="!entries.length"
    >
      <slot />
    </ContextMenuTrigger>
    <ContextMenuPortal>
      <ContextMenuContent
        :collision-padding="8"
        :class="CONTENT_CLASS"
      >
        <template
          v-for="(entry, index) in entries"
          :key="index"
        >
          <ContextMenuSeparator
            v-if="entry === 'separator'"
            class="my-1 h-px bg-border"
          />
          <ContextMenuSub v-else-if="'entries' in entry">
            <ContextMenuSubTrigger
              :disabled="entry.disabled || !entry.entries.length"
              :class="cn(ITEM_CLASS, 'data-[state=open]:bg-accent')"
            >
              <component
                :is="entry.icon"
                v-if="entry.icon"
                class="size-3.5 shrink-0"
              />
              <MenuLabel :text="entry.label" />
              <ChevronRight class="ml-auto size-3.5 shrink-0" />
            </ContextMenuSubTrigger>
            <ContextMenuPortal>
              <ContextMenuSubContent
                :collision-padding="8"
                :class="cn(CONTENT_CLASS, 'max-h-80 overflow-y-auto')"
              >
                <template
                  v-for="(child, position) in entry.entries"
                  :key="position"
                >
                  <ContextMenuSeparator
                    v-if="child === 'separator'"
                    class="my-1 h-px bg-border"
                  />
                  <ContextMenuItem
                    v-else
                    :disabled="child.disabled"
                    :class="cn(ITEM_CLASS, child.destructive && 'text-destructive data-[highlighted]:text-destructive')"
                    @select="child.run"
                  >
                    <component
                      :is="child.icon"
                      v-if="child.icon"
                      class="size-3.5 shrink-0"
                    />
                    <MenuLabel :text="child.label" />
                  </ContextMenuItem>
                </template>
              </ContextMenuSubContent>
            </ContextMenuPortal>
          </ContextMenuSub>
          <ContextMenuItem
            v-else
            :disabled="entry.disabled"
            :class="cn(ITEM_CLASS, entry.destructive && 'text-destructive data-[highlighted]:text-destructive')"
            @select="entry.run"
          >
            <component
              :is="entry.icon"
              v-if="entry.icon"
              class="size-3.5 shrink-0"
            />
            <MenuLabel :text="entry.label" />
          </ContextMenuItem>
        </template>
      </ContextMenuContent>
    </ContextMenuPortal>
  </ContextMenuRoot>
</template>
