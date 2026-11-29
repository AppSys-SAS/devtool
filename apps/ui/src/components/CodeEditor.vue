<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'
import { useColorMode } from '@vueuse/core'
import * as monaco from '@/lib/monaco'

const props = defineProps<{
  path: string
}>()

const content = defineModel<string>({ required: true })

const emit = defineEmits<{
  save: []
}>()

const container = useTemplateRef<HTMLDivElement>('container')
const colorMode = useColorMode({ storageKey: 'devtool-color-mode' })
const theme = computed(() => (colorMode.state.value === 'dark' ? 'vs-dark' : 'vs'))
let editor: monaco.editor.IStandaloneCodeEditor | null = null

/**
 * Creates the model of a file, its language guessed from its extension.
 * @param path The path of the file.
 * @param value Its content.
 * @returns The model.
 */
function createModel (path: string, value: string): monaco.editor.ITextModel {
  return monaco.editor.createModel(value, undefined, monaco.Uri.file(path))
}

/**
 * Tells how the lines of a model wrap: Markdown prose at the edge of the editor, code never.
 * @param model The model.
 * @returns The word wrap of the model.
 */
function wordWrapOf (model: monaco.editor.ITextModel): 'on' | 'off' {
  return model.getLanguageId() === 'markdown' ? 'on' : 'off'
}

onMounted(() => {
  if (!container.value) {
    return
  }

  const model = createModel(props.path, content.value)
  editor = monaco.editor.create(container.value, {
    model,
    theme: theme.value,
    automaticLayout: true,
    wordWrap: wordWrapOf(model),
    hideCursorInOverviewRuler: true,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    tabSize: 2
  })
  editor.onDidChangeModelContent(() => {
    content.value = editor?.getValue() ?? ''
  })
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => emit('save'))
})

watch(
  () => props.path,
  path => {
    if (!editor) {
      return
    }
    const previous = editor.getModel()
    const model = createModel(path, content.value)
    editor.setModel(model)
    editor.updateOptions({ wordWrap: wordWrapOf(model) })
    previous?.dispose()
  }
)

watch(theme, value => monaco.editor.setTheme(value))

watch(content, value => {
  if (editor && editor.getValue() !== value) {
    editor.setValue(value)
  }
})

onBeforeUnmount(() => {
  editor?.getModel()?.dispose()
  editor?.dispose()
  editor = null
})
</script>

<template>
  <div
    ref="container"
    class="h-full w-full"
  />
</template>
