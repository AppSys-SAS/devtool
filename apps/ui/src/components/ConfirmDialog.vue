<script setup lang="ts">
import { ref, useTemplateRef, watch } from 'vue'
import {
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogOverlay,
  AlertDialogRoot,
  AlertDialogTitle
} from 'reka-ui'
import { buttonVariants } from '@/components/ui/button'
import { DialogPortal } from '@/components/ui/dialog'

const props = defineProps<{
  title: string
  confirmLabel: string
  /** Whether the action cannot be confirmed now. */
  disabled?: boolean
  /** The label of a second way to go on, none for only one. */
  alternateLabel?: string
  /** Whether the action loses nothing, its button then not drawn as destructive. */
  safe?: boolean
  /** The words of the button closing it without acting, Cancel by default. */
  cancelLabel?: string
  /** Whether Enter confirms wherever the focus is, Escape still closing it. */
  enterConfirms?: boolean
}>()

const open = defineModel<boolean>('open', { required: true })

const emit = defineEmits<{
  confirm: []
  alternate: []
}>()

/** Whether the focus was moved with Tab since the window opened, Enter then acting on the button reached. */
const tabbed = ref(false)

/** The content of the window, once open. */
const content = useTemplateRef<{ $el: HTMLElement | undefined }>('content')

/**
 * Moves the focus, once the window opened, to the element of its content marked `data-autofocus`, such as a field to
 * fill, after the window gave it to its cancel button.
 */
function focusField (): void {
  setTimeout(() => content.value?.$el?.querySelector<HTMLElement>('[data-autofocus]')?.focus(), 0)
}
watch(open, () => {
  tabbed.value = false
})

/**
 * Notes that the focus moves with Tab.
 * @param event The key pressed.
 */
function noteTab (event: KeyboardEvent): void {
  if (event.key === 'Tab') {
    tabbed.value = true
  }
}

/**
 * Confirms on Enter when the window asks it and the action can be confirmed, as its confirm button would; a key held
 * down, or Enter on a button reached with Tab, is left alone.
 * @param event The key pressed.
 */
function confirmOnEnter (event: KeyboardEvent): void {
  if (!props.enterConfirms || !open.value || event.isComposing || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) {
    return
  }
  if (tabbed.value && event.target instanceof HTMLButtonElement) {
    return
  }
  if (event.repeat) {
    event.preventDefault()
    event.stopPropagation()
    return
  }
  event.preventDefault()
  event.stopPropagation()
  if (props.disabled) {
    return
  }
  emit('confirm')
  open.value = false
}
</script>

<template>
  <AlertDialogRoot v-model:open="open">
    <DialogPortal>
      <AlertDialogOverlay class="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50" />
      <AlertDialogContent
        ref="content"
        class="bg-background data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 fixed top-1/2 left-1/2 z-50 grid max-h-[calc(100dvh-2rem)] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] gap-4 rounded-lg border p-6 wrap-anywhere shadow-lg sm:max-w-lg"
        @keydown.capture="noteTab"
        @keydown.enter.capture="confirmOnEnter"
        @open-auto-focus="focusField"
      >
        <AlertDialogTitle class="text-lg font-semibold">
          {{ title }}
        </AlertDialogTitle>
        <AlertDialogDescription
          as="div"
          class="-m-1 min-h-0 overflow-y-auto p-1 text-sm break-words text-muted-foreground"
        >
          <slot />
        </AlertDialogDescription>
        <div class="flex justify-end gap-2">
          <AlertDialogCancel :class="buttonVariants({ variant: 'outline' })">
            {{ cancelLabel ?? "Cancel" }}
          </AlertDialogCancel>
          <AlertDialogAction
            v-if="alternateLabel"
            :class="buttonVariants({ variant: 'outline' })"
            :disabled="disabled"
            @click="emit('alternate')"
          >
            {{ alternateLabel }}
          </AlertDialogAction>
          <AlertDialogAction
            :class="buttonVariants({ variant: safe ? 'default' : 'destructive' })"
            :disabled="disabled"
            @click="emit('confirm')"
          >
            {{ confirmLabel }}
          </AlertDialogAction>
        </div>
      </AlertDialogContent>
    </DialogPortal>
  </AlertDialogRoot>
</template>
