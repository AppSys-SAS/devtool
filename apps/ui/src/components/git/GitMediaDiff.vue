<script setup lang="ts">
import { computed, defineAsyncComponent, reactive, watch } from 'vue'
import GitDiffSides, { type DiffSide } from '@/components/git/GitDiffSides.vue'
import { formatBytes } from '@/lib/format'

const GitPdfPages = defineAsyncComponent(() => import('@/components/git/GitPdfPages.vue'))

const props = defineProps<{
  /** The media type of both versions: an image, a video or a PDF. */
  mime: string
  /** The address of the version before, null when the file did not exist. */
  before: string | null
  /** The address of the version after, null when the file no longer exists. */
  after: string | null
  /** The size of the file before, in bytes. */
  beforeSize: number | null
  /** The size of the file after, in bytes. */
  afterSize: number | null
}>()

/** What the browser told of each version once read: its dimensions, length or pages, or that it cannot be shown. */
const read = reactive<Record<DiffSide, string | 'failed' | null>>({ before: null, after: null })

watch(() => props.before, () => {
  read.before = null
})
watch(() => props.after, () => {
  read.after = null
})

const kind = computed(() => (props.mime === 'application/pdf' ? 'pdf' : props.mime.startsWith('video/') ? 'video' : 'image'))
/** Whether the browser can play the videos of this media type, which are never downloaded otherwise. */
const playable = computed(() => kind.value !== 'video' || document.createElement('video').canPlayType(props.mime) !== '')

/** What is told of each version: what the browser read of it and the size of its file. */
const details = computed(() => Object.fromEntries((['before', 'after'] as const).map(side => {
  const found = read[side]
  const size = side === 'before' ? props.beforeSize : props.afterSize
  return [side, [found === 'failed' ? null : found, size === null ? null : formatBytes(size)].filter(Boolean).join(' · ')]
})))

/**
 * Formats a length of time as minutes and seconds.
 * @param seconds The length.
 * @returns The length, such as `1:05`.
 */
function duration (seconds: number): string {
  const whole = Math.round(seconds)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

/**
 * Keeps the dimensions of an image once the browser read it.
 * @param side The version.
 * @param event The load of its image.
 */
function measureImage (side: DiffSide, event: Event): void {
  const image = event.target as HTMLImageElement
  read[side] = `${image.naturalWidth} × ${image.naturalHeight} px`
}

/**
 * Keeps the dimensions and the length of a video once the browser read them.
 * @param side The version.
 * @param event The load of the data of its video.
 */
function measureVideo (side: DiffSide, event: Event): void {
  const video = event.target as HTMLVideoElement
  read[side] = [video.videoWidth ? `${video.videoWidth} × ${video.videoHeight} px` : null, Number.isFinite(video.duration) ? duration(video.duration) : null].filter(Boolean).join(' · ')
}

/**
 * Keeps how many pages a document holds once read.
 * @param side The version.
 * @param count The pages, null when it cannot be read.
 */
function countPages (side: DiffSide, count: number | null): void {
  read[side] = count === null ? 'failed' : `${count} ${count === 1 ? 'page' : 'pages'}`
}
</script>

<template>
  <GitDiffSides
    v-slot="{ side }"
    :before="before !== null"
    :after="after !== null"
    :details="details"
    data-testid="git-media-diff"
  >
    <GitPdfPages
      v-if="kind === 'pdf'"
      :url="props[side] ?? ''"
      @pages="count => countPages(side, count)"
    />
    <div
      v-else
      class="surface flex min-h-32 flex-1 items-center justify-center overflow-hidden rounded-md border p-2"
      :style="kind === 'image' ? { backgroundImage: 'repeating-conic-gradient(color-mix(in oklab, var(--foreground) 8%, transparent) 0 25%, transparent 0 50%)', backgroundSize: '16px 16px' } : undefined"
    >
      <p
        v-if="!playable"
        class="text-sm text-muted-foreground"
      >
        This browser cannot play {{ mime }} videos.
      </p>
      <p
        v-else-if="read[side] === 'failed'"
        class="text-sm text-muted-foreground"
      >
        This {{ kind === 'video' ? 'video' : 'picture' }} cannot be shown.
      </p>
      <video
        v-else-if="kind === 'video'"
        :src="props[side] ?? undefined"
        controls
        preload="metadata"
        class="max-h-full max-w-full"
        @loadedmetadata="event => measureVideo(side, event)"
        @error="read[side] = 'failed'"
      />
      <img
        v-else
        :src="props[side] ?? undefined"
        :alt="`Picture ${side} the change`"
        class="max-h-full max-w-full object-contain"
        @load="event => measureImage(side, event)"
        @error="read[side] = 'failed'"
      >
    </div>
  </GitDiffSides>
</template>
