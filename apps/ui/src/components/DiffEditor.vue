<script setup lang="ts">
import { onBeforeUnmount, onMounted, useId, useTemplateRef, watch } from 'vue'
import type { GitChosenLines } from '@appsys-sas/devtool-shared'
import * as monaco from '@/lib/monaco'

const props = defineProps<{
  /** The path of the file, which gives the language. */
  path: string
  before: string
  after: string
  /** Whether both versions are shown side by side, else in one column. */
  sideBySide?: boolean
}>()

const emit = defineEmits<{
  /** Tells the changed lines selected, and those of the change the cursor is in. */
  choose: [selected: GitChosenLines, change: GitChosenLines]
}>()

const container = useTemplateRef<HTMLDivElement>('container')
const instance = useId()
let editor: monaco.editor.IStandaloneDiffEditor | null = null

/**
 * Gives the numbers of the lines an editor has selected, a selection ending at the start of a line leaving it out.
 * @param side The editor.
 * @returns The lines.
 */
function selectedLines (side: monaco.editor.ICodeEditor): Set<number> {
  const lines = new Set<number>()
  for (const selection of side.getSelections() ?? []) {
    const last = selection.endColumn === 1 && selection.endLineNumber > selection.startLineNumber ? selection.endLineNumber - 1 : selection.endLineNumber
    for (let line = selection.startLineNumber; line <= last; line++) {
      lines.add(line)
    }
  }
  return lines
}

/**
 * Gives the numbers of the lines from a first to a last, none when the last is 0.
 * @param first The first line.
 * @param last The last line, 0 for none.
 * @returns The lines.
 */
function span (first: number, last: number): number[] {
  return last === 0 ? [] : Array.from({ length: last - first + 1 }, (_, index) => first + index)
}

/**
 * Tells the changed lines selected in both versions, a change touched in the version after taking its lines removed
 * with it, and the lines of the change the cursor of the version after is in.
 */
function tellChosen (): void {
  if (!editor) {
    return
  }
  const after = selectedLines(editor.getModifiedEditor())
  const before = selectedLines(editor.getOriginalEditor())
  const cursor = editor.getModifiedEditor().getPosition()?.lineNumber ?? 0
  const selected: GitChosenLines = { before: [], after: [] }
  const change: GitChosenLines = { before: [], after: [] }
  for (const line of editor.getLineChanges() ?? []) {
    const added = span(line.modifiedStartLineNumber, line.modifiedEndLineNumber)
    const removed = span(line.originalStartLineNumber, line.originalEndLineNumber)
    const anchor = added.length ? added : [line.modifiedStartLineNumber, line.modifiedStartLineNumber + 1]
    const touched = anchor.some(entry => after.has(entry))
    selected.after.push(...added.filter(entry => after.has(entry)))
    selected.before.push(...removed.filter(entry => touched || before.has(entry)))
    if (anchor.includes(cursor)) {
      change.before.push(...removed)
      change.after.push(...added)
    }
  }
  emit('choose', selected, change)
}

/**
 * Shows the two versions of the file, the models shown before disposed.
 */
function showModels (): void {
  if (!editor) {
    return
  }
  const previous = editor.getModel()
  editor.setModel({
    original: monaco.editor.createModel(props.before, undefined, monaco.Uri.file(`/${instance}/before/${props.path}`)),
    modified: monaco.editor.createModel(props.after, undefined, monaco.Uri.file(`/${instance}/after/${props.path}`))
  })
  previous?.original.dispose()
  previous?.modified.dispose()
}

onMounted(() => {
  if (!container.value) {
    return
  }
  editor = monaco.editor.createDiffEditor(container.value, {
    readOnly: true,
    automaticLayout: true,
    minimap: { enabled: false },
    renderSideBySide: props.sideBySide ?? false,
    useInlineViewWhenSpaceIsLimited: false,
    scrollBeyondLastLine: false
  })
  editor.getModifiedEditor().onDidChangeCursorSelection(tellChosen)
  editor.getOriginalEditor().onDidChangeCursorSelection(tellChosen)
  editor.onDidUpdateDiff(tellChosen)
  showModels()
})

watch(() => [props.path, props.before, props.after], showModels)
watch(() => props.sideBySide, sideBySide => editor?.updateOptions({ renderSideBySide: sideBySide ?? false }))

onBeforeUnmount(() => {
  const model = editor?.getModel()
  editor?.dispose()
  model?.original.dispose()
  model?.modified.dispose()
  editor = null
})
</script>

<template>
  <div
    ref="container"
    class="size-full overflow-hidden"
  />
</template>
