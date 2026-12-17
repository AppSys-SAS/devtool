<script setup lang="ts">
import { onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'
import * as monaco from '@/lib/monaco'

const props = defineProps<{
  path: string
  /** Whether the file cannot be edited now; false by default. */
  readOnly?: boolean
}>()

const content = defineModel<string>({ required: true })

const emit = defineEmits<{
  save: []
}>()

const container = useTemplateRef<HTMLDivElement>('container')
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
    automaticLayout: true,
    wordWrap: wordWrapOf(model),
    hideCursorInOverviewRuler: true,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    tabSize: 2,
    readOnly: props.readOnly ?? false,
    lineNumbersMinChars: monaco.lineNumberDigits(model)
  })
  editor.onDidChangeModelContent(() => {
    if (!pending) {
      content.value = editor?.getValue() ?? ''
    }
  })
  editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
    if (!pending && !props.readOnly) {
      emit('save')
    }
  })
})

/** The number of the last file asked to be shown, an older one given up. */
let showing = 0
/** The model of the file asked to be shown, shown once its language is loaded. */
let pending: monaco.editor.ITextModel | null = null

watch(
  () => props.path,
  path => {
    if (!editor) {
      return
    }
    showing += 1
    pending?.dispose()
    pending = null
    const previous = editor.getModel()
    if (previous?.uri.toString() === monaco.Uri.file(path).toString()) {
      editor.updateOptions({ readOnly: props.readOnly ?? false })
      return
    }
    const asked = showing
    const model = createModel(path, content.value)
    pending = model
    editor.updateOptions({ readOnly: true })
    void monaco.colorAhead(model).then(() => {
      if (asked !== showing || !editor) {
        return
      }
      pending = null
      editor.setModel(model)
      editor.updateOptions({ wordWrap: wordWrapOf(model), readOnly: props.readOnly ?? false, lineNumbersMinChars: monaco.lineNumberDigits(model) })
      editor.render(true)
      previous?.dispose()
    })
  }
)

watch(() => props.readOnly, readOnly => editor?.updateOptions({ readOnly: (readOnly ?? false) || pending !== null }))

watch(content, value => {
  const model = pending ?? editor?.getModel()
  if (model && model.getValue() !== value) {
    model.setValue(value)
  }
})

onBeforeUnmount(() => {
  showing += 1
  pending?.dispose()
  pending = null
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
