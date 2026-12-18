<script setup lang="ts">
import { computed } from 'vue'
import { ChevronLeft, ChevronRight, ExternalLink, X } from '@lucide/vue'
import { DialogClose, DialogContent, DialogOverlay, DialogRoot, DialogTitle } from 'reka-ui'
import { DialogPortal } from '@/components/ui/dialog'

const props = defineProps<{
  /** The images the viewer goes through, in the order of the page. */
  images: { src: string, alt: string }[]
}>()

/** The place of the image shown among the images, null when the viewer is closed. */
const index = defineModel<number | null>({ required: true })

const image = computed(() => (index.value === null ? null : props.images[index.value] ?? null))
const open = computed({
  get: () => image.value !== null,
  set: (value: boolean) => {
    if (!value) {
      index.value = null
    }
  }
})

/**
 * Shows the image before or after the one shown, going round at both ends.
 * @param step 1 for the next image, -1 for the previous one.
 */
function move (step: number): void {
  if (index.value !== null && props.images.length > 1) {
    index.value = (index.value + step + props.images.length) % props.images.length
  }
}
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal>
      <DialogOverlay class="data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/85" />
      <DialogContent
        class="fixed inset-4 z-50 flex flex-col items-center justify-center gap-3 outline-none"
        @click.self="open = false"
        @keydown.left.prevent="move(-1)"
        @keydown.right.prevent="move(1)"
      >
        <DialogTitle class="sr-only">
          {{ image?.alt || "Image" }}
        </DialogTitle>
        <img
          v-if="image"
          :key="image.src"
          :src="image.src"
          :alt="image.alt"
          class="max-h-[calc(100%-3rem)] max-w-[calc(100%-7rem)] rounded-md object-contain shadow-lg"
        >
        <template v-if="images.length > 1">
          <button
            type="button"
            class="absolute top-1/2 left-2 flex size-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/25"
            aria-label="Previous image"
            title="Previous image (Left arrow)"
            @click="move(-1)"
          >
            <ChevronLeft class="size-6" />
          </button>
          <button
            type="button"
            class="absolute top-1/2 right-2 flex size-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/25"
            aria-label="Next image"
            title="Next image (Right arrow)"
            @click="move(1)"
          >
            <ChevronRight class="size-6" />
          </button>
        </template>
        <div class="flex items-center gap-3 text-xs text-white/80">
          <span
            v-if="images.length > 1 && index !== null"
            class="tabular-nums"
          >{{ index + 1 }} / {{ images.length }}</span>
          <span
            v-if="image?.alt"
            class="max-w-[60vw] truncate"
          >{{ image.alt }}</span>
          <a
            v-if="image"
            :href="image.src"
            target="_blank"
            rel="noopener noreferrer"
            class="flex items-center gap-1 hover:text-white"
          ><ExternalLink class="size-3.5" />Open the file</a>
          <DialogClose class="flex items-center gap-1 hover:text-white">
            <X class="size-3.5" />Close
          </DialogClose>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
