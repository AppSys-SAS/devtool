<script setup lang="ts">
import { onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import { getDocument, GlobalWorkerOptions, type PDFDocumentLoadingTask } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

GlobalWorkerOptions.workerSrc = workerUrl

/** The most pages drawn of a document, the others only counted. */
const MAX_PAGES = 30

const props = defineProps<{
  /** The address of the document. */
  url: string
}>()

const emit = defineEmits<{
  /** Tells how many pages the document holds once read, null when it cannot be read. */
  pages: [count: number | null]
}>()

const host = useTemplateRef<HTMLElement>('host')
const failed = ref(false)
const hidden = ref(0)
let task: PDFDocumentLoadingTask | null = null
let generation = 0

/**
 * Draws the first pages of the document as wide as the area, each on a canvas of its own, a newer document
 * stopping an older drawing.
 * @param url The address of the document.
 */
async function draw (url: string): Promise<void> {
  const current = ++generation
  void task?.destroy()
  failed.value = false
  hidden.value = 0
  host.value?.replaceChildren()
  task = getDocument({ url })
  try {
    const pdf = await task.promise
    if (current !== generation) {
      return
    }
    emit('pages', pdf.numPages)
    hidden.value = Math.max(0, pdf.numPages - MAX_PAGES)
    for (let number = 1; number <= Math.min(pdf.numPages, MAX_PAGES) && current === generation; number += 1) {
      const page = await pdf.getPage(number)
      const width = host.value?.clientWidth ?? 0
      const natural = page.getViewport({ scale: 1 })
      const viewport = page.getViewport({ scale: (Math.max(width, 200) * window.devicePixelRatio) / natural.width })
      const canvas = document.createElement('canvas')
      canvas.width = Math.floor(viewport.width)
      canvas.height = Math.floor(viewport.height)
      canvas.className = 'w-full rounded-sm border bg-white'
      canvas.dataset.page = String(number)
      if (current !== generation) {
        return
      }
      host.value?.append(canvas)
      await page.render({ canvas, viewport }).promise
    }
  } catch {
    if (current === generation) {
      failed.value = true
      emit('pages', null)
    }
  }
}

watch(() => props.url, url => void draw(url))
watch(host, element => {
  if (element) {
    void draw(props.url)
  }
}, { once: true })
onBeforeUnmount(() => {
  generation += 1
  void task?.destroy()
})
</script>

<template>
  <div class="flex min-h-32 flex-1 flex-col gap-2 overflow-auto">
    <p
      v-if="failed"
      class="text-sm text-muted-foreground"
    >
      This document cannot be shown.
    </p>
    <div
      ref="host"
      class="flex flex-col gap-2"
    />
    <p
      v-if="hidden"
      class="text-xs text-muted-foreground"
    >
      {{ hidden }} more {{ hidden === 1 ? 'page' : 'pages' }} not drawn.
    </p>
  </div>
</template>
